import { accountsForEmail, openTenantIds, pickLoginAccount, workspaceChoices } from '../lib/login-accounts.js';
import { loginEmail } from '../lib/login-email.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { issueTokens, issueTwoFaSetupToken, durationSeconds } from '../services/token.service.js';
import crypto from 'crypto';
import { withTenant, dbPlatform } from '../db/client.js';
import { hashPassword, verifyPassword, needsRehash } from '../lib/password.js';
import { enforcePasswordPolicy } from '../lib/password-policy.js';
import { verifyTotp } from '../lib/totp.js';
import { MailService } from '../services/mail.service.js';
import { WhatsAppIntegration } from '../integrations/whatsapp.js';
import { CommEventsService } from '../services/comm-events.service.js';
import { env } from '../config/env.js';
import { PlatformAdminService } from '../services/platform-admin.service.js';
import { COOKIE_NAMES, setSessionCookies, clearSessionCookies, setSuperCookies, clearSuperCookies } from '../lib/cookies.js';
import { verifyCsrf } from '../middleware/csrf.js';
import { recordAuthEvent } from '../lib/audit-chain.js';
import { emitDomainEvent } from '../services/domain-events.service.js';
import { getPlatformSecuritySettings, ipMatchesAllowlist } from '../lib/platform-settings.js';
import { computedHolidays } from '../services/holiday-calendar.service.js';
import type { LoginInput, CustomerOTPInput, CustomerVerifyInput, SafeUser, JWTPayload, OrgLoginInput, SafeOrgUser } from '@hudumika/types';

// Customer OTPs stay in process memory only for short-lived authentication attempts.
const OTP_STORE = new Map<string, { otp: string; expiresAt: number }>();

// Every schema below guards a fully unauthenticated route — no JWT stands
// between the internet and these handlers, so a malformed/malicious body
// (wrong type, missing field, absurd length) previously reached DB queries
// and bcrypt-equivalent hashing with zero shape checking at all.
const loginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
  totp: z.string().max(20).optional(),
  /** The workspace chosen when this email and password open accounts in several. */
  tenant_id: z.string().uuid().optional(),
});
const acceptInviteSchema = z.object({
  token: z.string().min(1).max(500),
  name: z.string().trim().min(1).max(200),
  password: z.string().min(8).max(200),
});
const forgotPasswordSchema = z.object({ email: z.string().trim().email().max(320) });
const resetPasswordSchema = z.object({
  token: z.string().min(1).max(500),
  password: z.string().min(8).max(200),
});
const recoveryRequestSchema = z.object({ email: z.string().trim().email().max(320) });
const recoveryCompleteSchema = z.object({
  token: z.string().min(1).max(500),
  password: z.string().min(8).max(200),
});
const customerOtpSchema = z.object({ phone_wa: z.string().trim().min(5).max(30) });
const customerVerifySchema = z.object({
  phone_wa: z.string().trim().min(5).max(30),
  otp: z.string().trim().min(1).max(20),
});
const orgLoginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
});
const verifyPasswordSchema = z.object({
  password: z.string().min(1).max(200),
  totp: z.string().max(20).optional(),
});
const changeEmailSchema = z.object({
  current_password: z.string().min(1).max(200),
  new_email: z.string().trim().email().max(320),
});

/**
 * SuperAdmin ▸ Settings ▸ Security & Sessions' maxLoginAttempts/lockoutMinutes
 * — saved for a long time, read by nothing. Counts FAILED hr_login_history
 * rows since this account's last SUCCESS; once that count reaches the
 * configured threshold, login is refused (regardless of whether the
 * password submitted this time is actually correct — checked before
 * verifyPassword() runs, so a correct password during lockout gets the same
 * "too many attempts" response as a wrong one, and the expensive PBKDF2
 * comparison never runs while locked) until lockoutMinutes have passed since
 * the most recent failure. maxLoginAttempts = 0 (the untouched default)
 * disables this entirely.
 */
async function checkLoginLockout(tenantId: string, userId: string): Promise<{ locked: boolean; retryAfterMinutes?: number }> {
  const { maxLoginAttempts, lockoutMinutes } = await getPlatformSecuritySettings();
  if (maxLoginAttempts <= 0) return { locked: false };
  return withTenant(tenantId, async (trx) => {
    const lastSuccess = await trx.selectFrom('hr_login_history').select('created_at')
      .where('tenant_id', '=', tenantId).where('user_id', '=', userId).where('status', '=', 'SUCCESS')
      .orderBy('created_at', 'desc').executeTakeFirst();
    let q = trx.selectFrom('hr_login_history').select('created_at')
      .where('tenant_id', '=', tenantId).where('user_id', '=', userId).where('status', '=', 'FAILED');
    if (lastSuccess) q = q.where('created_at', '>', lastSuccess.created_at);
    const recentFailures = await q.orderBy('created_at', 'desc').limit(maxLoginAttempts).execute();
    if (recentFailures.length < maxLoginAttempts) return { locked: false };
    const lockedUntilMs = new Date(recentFailures[0].created_at).getTime() + lockoutMinutes * 60_000;
    if (Date.now() >= lockedUntilMs) return { locked: false };
    return { locked: true, retryAfterMinutes: Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 60_000)) };
  });
}

function parseDevice(userAgent: string): { label: string; type: string } {
  const ua = userAgent || '';
  const type = /Mobile|Android|iPhone/i.test(ua) ? 'Mobile' : /iPad|Tablet/i.test(ua) ? 'Tablet' : 'Desktop';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  return { label: `${browser} on ${os}`, type };
}

// Returns the hr_devices row id for this login, so callers can stamp it into
// the JWT as `device_id` — that's what lets a single session later be
// "signed out" for real (see hr_devices.revoked_at, checked in middleware/auth.ts).
export async function recordLogin(tenantId: string, userId: string, status: 'SUCCESS' | 'FAILED', ip: string, userAgent: string): Promise<string | null> {
  // A worker kept without sign-in (Axis, migration 911) must not get a session
  // by any route — password, phone code, passkey, Google or SSO all pass
  // through here. Checked before the try below, which swallows errors: a
  // swallowed refusal would hand out a session with no device to revoke.
  if (status === 'SUCCESS') {
    const who = await withTenant(tenantId, (trx) => trx.selectFrom('users').select('can_login')
      .where('tenant_id', '=', tenantId).where('id', '=', userId).executeTakeFirst());
    if (who && who.can_login === false) {
      throw Object.assign(new Error('This worker record doesn’t have sign-in access. Ask your HR administrator.'), { statusCode: 403 });
    }
  }
  try {
    return await withTenant(tenantId, async (trx) => {
      await trx.insertInto('hr_login_history').values({ tenant_id: tenantId, user_id: userId, ip, user_agent: userAgent, status }).execute();
      if (status !== 'SUCCESS') return null;
      /**
       * users.last_login_at, which nothing had ever written.
       *
       * The column exists, /v1/hr/staff selects it, and the staff screens
       * display it — so every person in every workspace read "Never", forever.
       * Login history went to hr_login_history and hr_devices and stopped
       * there. A tenant administrator asking "who has not used this since we
       * bought it" needs this one field to be true.
       */
      await trx.updateTable('users')
        .set({ last_login_at: new Date() })
        .where('id', '=', userId)
        .where('tenant_id', '=', tenantId)
        .execute();

      // Unconditional: recordLogin used to return null when the client sent no
      // User-Agent, and a token with no device_id skips the revocation check in
      // middleware/auth.ts entirely — an unrevokable session. A nameless client
      // gets a row too, so "Sign out" can always reach it.
      const ua = userAgent || 'unknown-client';
      const { label, type } = parseDevice(ua);
      const existing = await trx.selectFrom('hr_devices').select('id')
        .where('user_id', '=', userId).where('user_agent', '=', ua).executeTakeFirst();
      if (existing) {
        // A fresh login re-authenticates the device — clears any prior revocation
        // rather than leaving a token that would 401 on its very next request.
        await trx.updateTable('hr_devices').set({ last_used_at: new Date(), revoked_at: null }).where('id', '=', existing.id).execute();
        return existing.id;
      } else {
        // Has this person signed in from anywhere before? On a first ever
        // sign-in every device is new, and telling them so is noise.
        const knownDevice = await trx.selectFrom('hr_devices').select('id')
          .where('user_id', '=', userId).where('tenant_id', '=', tenantId).executeTakeFirst();
        const created = await trx.insertInto('hr_devices').values({
          tenant_id: tenantId, user_id: userId, device_label: label, device_type: type, user_agent: ua, trusted: true,
        }).returning('id').executeTakeFirst();
        // Every sign-in method (password, code, magic link, passkey, Google,
        // SSO) comes through here, so this is the one place the alert covers
        // them all. If it was them, they dismiss it; if not, this is how they
        // find out.
        if (knownDevice) {
          const { NotificationService } = await import('../services/notification.service.js');
          await NotificationService.createNotificationInTrx(trx, {
            tenantId, userId, app: 'ondi', type: 'security',
            title: 'New sign-in to your account',
            message: `${label}${ip ? ` from ${ip}` : ''} signed in for the first time. If this was not you, change your password and sign that device out.`,
            link: '/ondi/personal/devices', entityType: 'device', entityId: created?.id ?? undefined,
          });
        }
        return created?.id ?? null;
      }
    });
  } catch { /* login/device tracking must never block auth */ }
  return null;
}

// Ondi feature-gap pass (M4) — a real, successful login is the anti-abuse
// backstop for recovery-contact recovery: it's direct proof the account
// isn't actually locked out, so any request still 'pending' (awaiting the
// contact) or 'approved' (in its cooldown) for this user is stale and gets
// cancelled outright. Same "never block auth" contract as recordLogin.
export async function cancelPendingRecoveryRequests(tenantId: string, userId: string): Promise<void> {
  try {
    await withTenant(tenantId, trx => trx.updateTable('ondi_recovery_requests')
      .set({ status: 'cancelled', responded_at: new Date() })
      .where('user_id', '=', userId)
      .where('status', 'in', ['pending', 'approved'])
      .execute());
  } catch { /* best-effort */ }
}

// Gives an impersonation session the same hr_devices row a real login gets,
// so it can /auth/refresh past its first hour and be revoked early from
// Workspace ▸ Security — see AccessClaims.device_id's own doc comment.
// Deliberately narrower than recordLogin(): it never touches
// hr_login_history or users.last_login_at, since the person who actually
// signed in was the SuperAdmin, not the target — those must keep telling
// the truth about when the target themself last logged in.
// Only ever called with a real users.id — the legacy customer-OTP shape
// (sub = customers.id) has no such row, and hr_devices.user_id is a hard FK
// to users(id), so that branch stays device-less, exactly as a real legacy
// customer login already is (see POST /auth/customer/verify above, which
// never calls recordLogin either).
async function registerImpersonationDevice(tenantId: string, userId: string, actorName: string, userAgent: string): Promise<string | null> {
  try {
    return await withTenant(tenantId, async (trx) => {
      const ua = userAgent || 'unknown-client';
      const label = `Impersonated by ${actorName || 'SuperAdmin'}`;
      const existing = await trx.selectFrom('hr_devices').select('id')
        .where('user_id', '=', userId).where('user_agent', '=', ua).executeTakeFirst();
      if (existing) {
        await trx.updateTable('hr_devices').set({ last_used_at: new Date(), revoked_at: null }).where('id', '=', existing.id).execute();
        return existing.id;
      }
      const created = await trx.insertInto('hr_devices').values({
        tenant_id: tenantId, user_id: userId, device_label: label, device_type: 'Desktop', user_agent: ua, trusted: false,
      }).returning('id').executeTakeFirst();
      return created?.id ?? null;
    });
  } catch { return null; } // device tracking must never block impersonation
}

/** Workspace ▸ Settings ▸ Configure Features ▸ Customers ▸ "Enable Customer
 *  Portal" toggle (now surfaced from NexusHR ▸ Team, see Team.tsx) — the one
 *  real, enforced control from that settings section; default true (a
 *  workspace with no explicit setting keeps working exactly as before this
 *  gate existed), matching FeatCustomersSection's own `portal ?? true`. */
async function customerPortalEnabled(tenantId: string): Promise<boolean> {
  return withTenant(tenantId, async (trx) => {
    const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', tenantId).executeTakeFirst();
    const settings = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    const portal = (settings as Record<string, any>)['feat-customers']?.portal;
    return portal !== false;
  });
}

export async function authRoutes(fastify: FastifyInstance) {
  /**
   * POST /auth/login
   * Login for staff members (ADMIN, MANAGER, OFFICER, FINANCE)
   */
  // The plugin-wide limiter (1200/min per IP, registered in index.ts) is sized
  // for normal app traffic, not a credential-stuffing deterrent — at that
  // ceiling an attacker gets 20 guesses/second against one account. Login and
  // OTP endpoints get their own much tighter per-IP ceiling on top of it.
  fastify.post('/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { email, password, totp, tenant_id: chosenTenant } = loginSchema.parse(request.body) as LoginInput & { tenant_id?: string };
    const ip = request.ip;
    const userAgent = String(request.headers['user-agent'] || '');

    // Every active account for this email: the same address can belong to several workspaces.
    // Pre-tenant: the tenant isn't known until this resolves — dbPlatform (lib/login-accounts.ts).
    const all = await accountsForEmail(email);
    const candidates = chosenTenant ? all.filter(u => u.tenant_id === chosenTenant) : all;
    if (candidates.length === 0) {
      return reply.status(401).send({ error: 'Invalid email or password' });
    }

    // Locked accounts sit out; if every one is locked, say so.
    const unlocked: typeof candidates = [];
    let firstLock: { retryAfterMinutes?: number } | null = null;
    for (const c of candidates) {
      const lockout = await checkLoginLockout(c.tenant_id, c.id);
      if (lockout.locked) firstLock ??= lockout; else unlocked.push(c);
    }
    if (unlocked.length === 0 && firstLock) {
      return reply.status(429).send({
        error: `Too many failed attempts. Try again in ${firstLock.retryAfterMinutes} minute(s).`,
        code: 'ACCOUNT_LOCKED',
        retry_after_minutes: firstLock.retryAfterMinutes,
      });
    }

    // Node-native crypto check. A failure counts against every account it was tried on; a
    // password that opens one account never counts against the others.
    const matched = unlocked.filter(c => verifyPassword(password, c.password_hash));
    if (matched.length === 0) {
      for (const c of unlocked) await recordLogin(c.tenant_id, c.id, 'FAILED', ip, userAgent);
      return reply.status(401).send({ error: 'Invalid email or password' });
    }

    // Proven: if the password opens accounts in more than one workspace, the person chooses.
    const pick = pickLoginAccount(matched, chosenTenant, await openTenantIds(matched.map(m => m.tenant_id)));
    if (pick.kind === 'none') return reply.status(401).send({ error: 'Invalid email or password' });
    if (pick.kind === 'choose') {
      return reply.status(200).send({ requires_workspace: true, workspaces: await workspaceChoices(pick.candidates) });
    }
    const user = pick.user;

    // SuperAdmin ▸ Settings ▸ Security & Sessions' IP allowlist, checked here
    // too (not just per-request in middleware/auth.ts) so a disallowed IP is
    // refused outright instead of being handed a token it can never actually
    // use. SUPER_ADMIN exempt, same reasoning as the per-request gate.
    if (user.role !== 'SUPER_ADMIN') {
      const { ipAllowlist } = await getPlatformSecuritySettings();
      if (ipAllowlist.length > 0 && !ipMatchesAllowlist(ip, ipAllowlist)) {
        await recordLogin(user.tenant_id, user.id, 'FAILED', ip, userAgent);
        return reply.status(403).send({ error: 'Access from this network is not permitted.', code: 'IP_NOT_ALLOWED' });
      }
    }

    /**
     * Seeded throwaway accounts must not be usable in production.
     *
     * The six that prompted this — one per access level, so that
     * role-differentiated behaviour could be tested at all, since a SUPER_ADMIN
     * passes every check — have since been promoted to real staff of their
     * tenant on that company's own domain. No account matches this rule today.
     *
     * It stays because the seed scripts that created them still exist, and the
     * next batch of throwaways would otherwise reach production the same way.
     * .test is reserved by RFC 2606 precisely so it can never resolve, which
     * makes it safe to refuse outright: no real customer can ever hold one.
     */
    if (env.APP_ENV === 'production' && /@hudumika\.test$/i.test(user.email ?? '')) {
      await recordLogin(user.tenant_id, user.id, 'FAILED', ip, userAgent);
      return reply.status(403).send({
        error: 'This is a seeded test account and cannot be used in production.',
      });
    }

    // A suspended tenant's staff must not be able to sign in at all — checked
    // here (after password match, so an invalid password still just says
    // "Invalid email or password" rather than confirming the account exists
    // and revealing the tenant's suspended status) and again on every
    // subsequent request by middleware/auth.ts's authenticate() decorator,
    // which is what actually stops an already-issued token from continuing
    // to work after suspension. SUPER_ADMIN is exempt, same bypass as every
    // other platform-wide gate in that decorator.
    if (user.role !== 'SUPER_ADMIN') {
      const tenant = await dbPlatform.selectFrom('tenants').select('active').where('id', '=', user.tenant_id).executeTakeFirst();
      if (tenant && tenant.active === false) {
        await recordLogin(user.tenant_id, user.id, 'FAILED', ip, userAgent);
        return reply.status(403).send({ error: "This organization's account has been suspended. Contact Hudumika support.", code: 'TENANT_SUSPENDED' });
      }
    }

    // Transparent rehash-on-login: the password is already known-good (it
    // just matched), so this is the one safe moment to silently replace a
    // hash created under a weaker/older iteration count with a current one —
    // no forced reset, no bulk migration, every account upgrades itself the
    // next time its owner actually signs in.
    if (needsRehash(user.password_hash)) {
      await withTenant(user.tenant_id, trx => trx.updateTable('users').set({ password_hash: hashPassword(password) }).where('id', '=', user.id).execute());
    }

    // Second factor — only gates login once the user has actually completed
    // setup+verification in Workspace ▸ Security (user_totp.enabled). Not
    // sent back with a fake "verified" state: the client must submit a real
    // TOTP code that verifyTotp() checks before a token is ever issued.
    const totpRow = await withTenant(user.tenant_id, trx => trx.selectFrom('user_totp').select(['secret', 'enabled'])
      .where('user_id', '=', user.id).executeTakeFirst());
    if (totpRow?.enabled) {
      if (!totp) {
        return reply.status(200).send({ requires_2fa: true });
      }
      if (!verifyTotp(totpRow.secret, totp)) {
        await recordLogin(user.tenant_id, user.id, 'FAILED', ip, userAgent);
        return reply.status(401).send({ error: 'Invalid authentication code' });
      }
    } else if (user.role !== 'SUPER_ADMIN' && (await getPlatformSecuritySettings()).twoFaPolicy === 'required') {
      // SuperAdmin ▸ Settings ▸ Security & Sessions' "Required" 2FA policy —
      // the account has correctly authenticated with a password but has no
      // authenticator set up yet. Rather than refuse login outright (which
      // would need its own escape hatch to ever complete setup) or silently
      // issue a full session anyway (which would make "Required" a lie), a
      // real session is withheld and a narrow, 15-minute setup-only token is
      // issued instead — accepted by nothing except the 2FA setup/verify
      // routes (see middleware/auth.ts's TWOFA_SETUP_ALLOWED_ROUTES).
      const setupToken = issueTwoFaSetupToken(fastify, {
        sub: user.id, tenant_id: user.tenant_id, role: user.role, email: loginEmail(user), name: user.name,
      });
      return reply.status(200).send({
        requires_2fa_setup: true,
        setup_token: setupToken,
        message: 'Your organization requires two-factor authentication. Set up an authenticator app to continue.',
      });
    }

    const deviceId = await recordLogin(user.tenant_id, user.id, 'SUCCESS', ip, userAgent);

    // Ondi feature-gap pass (M4): a real, normal login is exactly the proof
    // that the account isn't actually locked out — cancel any recovery
    // request still pending/approved for this user rather than leaving it
    // to complete after its cooldown regardless. Never blocks login itself.
    cancelPendingRecoveryRequests(user.tenant_id, user.id).catch(() => { /* best-effort */ });

    // Generate JWT
    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: user.id,
      tenant_id: user.tenant_id,
      role: user.role,
      email: loginEmail(user),
      name: user.name,
      ...(deviceId ? { device_id: deviceId } : {}),
    };

    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = {
      id: user.id,
      tenant_id: user.tenant_id,
      email: loginEmail(user),
      role: user.role,
      name: user.name,
      phone: user.phone || undefined,
      avatar_url: user.avatar_url || undefined,
      profile: user.profile ? (typeof user.profile === 'string' ? JSON.parse(user.profile) : user.profile) : undefined,
      location_id: user.location_id || undefined,
      active: user.active,
      created_at: user.created_at.toISOString(),
      updated_at: user.updated_at.toISOString(),
    };

    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/accept-invite
   * Completes an HR invitation: creates the real user and logs them in.
   */
  fastify.post('/accept-invite', async (request, reply) => {
    const { token, name, password } = acceptInviteSchema.parse(request.body);

    // Pre-tenant: the invite lookup by token is what discovers the tenant.
    const invite = await dbPlatform.selectFrom('hr_invitations').selectAll()
      .where('token', '=', token).executeTakeFirst();
    if (!invite) return reply.status(404).send({ error: 'Invitation not found' });
    if (invite.status !== 'PENDING') return reply.status(400).send({ error: 'Invitation is no longer valid' });
    if (new Date(invite.expires_at) < new Date()) {
      await withTenant(invite.tenant_id, trx => trx.updateTable('hr_invitations').set({ status: 'EXPIRED' })
        .where('id', '=', invite.id).where('tenant_id', '=', invite.tenant_id).execute());
      return reply.status(400).send({ error: 'Invitation has expired' });
    }

    // The invite's own tenant is now known — its password policy applies
    // from here on, same as any other password this tenant's staff sets.
    const policyCheck = await enforcePasswordPolicy(invite.tenant_id, password);
    if (!policyCheck.ok) return reply.status(400).send({ error: policyCheck.reason });

    // Everything past this point is that tenant's own data.
    const { newUser } = await withTenant(invite.tenant_id, async (trx) => {
      // Flip PENDING -> ACCEPTED first, gated on status still being
      // PENDING — same race this invite's OAuth sibling
      // (acceptHrInviteForFederatedIdentity) guards against: two
      // concurrent accepts of the same token (password form submitted
      // twice, or the OAuth path racing this one) both pass the plain
      // status check above; only one wins this conditional update, so
      // only one ever creates a user.
      const flipped = await trx.updateTable('hr_invitations').set({ status: 'ACCEPTED' })
        .where('id', '=', invite.id).where('tenant_id', '=', invite.tenant_id).where('status', '=', 'PENDING')
        .executeTakeFirst();
      if (Number(flipped.numUpdatedRows ?? 0) === 0) {
        // statusCode, not a custom field — index.ts's global error handler
        // reads exactly this to pick the response status for a plain
        // thrown Error.
        throw Object.assign(new Error('Invitation is no longer valid'), { statusCode: 400 });
      }

      const newUser = await trx.insertInto('users').values({
        tenant_id: invite.tenant_id,
        email: invite.email,
        password_hash: hashPassword(password),
        password_changed_at: new Date(),
        role: invite.role as any,
        name,
        active: true,
      }).returningAll().executeTakeFirstOrThrow();

      // No actor — this is the new user's own action, not something done to
      // them by someone else (see DomainEvent.actorId's own doc comment on
      // that distinction). Ondi's joiner automation (subscribers/
      // ondi.subscribers.ts) listens for this to grant a configured default
      // role, same as leaver automation already reacts to hr.staff_deactivated.
      await emitDomainEvent(trx, invite.tenant_id, {
        type: 'user.joined', sourceApp: 'auth', entityType: 'user', entityId: newUser.id, actorId: newUser.id,
        payload: { userId: newUser.id, name: newUser.name, email: loginEmail(newUser), role: newUser.role },
      });

      return { newUser };
    });

    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: newUser.id, tenant_id: newUser.tenant_id, role: newUser.role, email: loginEmail(newUser), name: newUser.name,
    };
    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = {
      id: newUser.id, tenant_id: newUser.tenant_id, email: loginEmail(newUser), role: newUser.role, name: newUser.name,
      phone: newUser.phone || undefined, location_id: newUser.location_id || undefined, active: newUser.active,
      created_at: newUser.created_at.toISOString(), updated_at: newUser.updated_at.toISOString(),
    };

    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/accept-customer-invite
   * Completes a customer portal invitation — creates the CUSTOMER user,
   * links it to the customer record, and issues a session.
   * Body: { token, name, password }
   */
  fastify.post('/accept-customer-invite', async (request, reply) => {
    const { token, name, password } = acceptInviteSchema.parse(request.body);

    // customer_invitations has no tenant_id session variable set yet — use dbPlatform.
    const invite = await dbPlatform.selectFrom('customer_invitations' as any)
      .selectAll()
      .where('token' as any, '=', token)
      .executeTakeFirst();
    if (!invite) return reply.status(404).send({ error: 'Invitation not found' });
    if ((invite as any).status !== 'PENDING') return reply.status(400).send({ error: 'Invitation is no longer valid' });
    if (new Date((invite as any).expires_at) < new Date()) {
      await dbPlatform.updateTable('customer_invitations' as any)
        .set({ status: 'EXPIRED' } as any)
        .where('id' as any, '=', (invite as any).id)
        .execute();
      return reply.status(400).send({ error: 'Invitation has expired' });
    }

    const policyCheck = await enforcePasswordPolicy((invite as any).tenant_id, password);
    if (!policyCheck.ok) return reply.status(400).send({ error: policyCheck.reason });

    const { newUser } = await withTenant((invite as any).tenant_id, async (trx) => {
      const newUser = await trx.insertInto('users').values({
        tenant_id: (invite as any).tenant_id,
        email: (invite as any).email,
        password_hash: hashPassword(password),
        password_changed_at: new Date(),
        role: 'CUSTOMER' as any,
        name,
        active: true,
        customer_id: (invite as any).customer_id,
      }).returningAll().executeTakeFirstOrThrow();

      await trx.updateTable('customer_invitations' as any)
        .set({ status: 'ACCEPTED', accepted_at: new Date() } as any)
        .where('id' as any, '=', (invite as any).id)
        .execute();

      return { newUser };
    });

    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: newUser.id, tenant_id: newUser.tenant_id, role: newUser.role,
      email: loginEmail(newUser), name: newUser.name,
    };
    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = {
      id: newUser.id, tenant_id: newUser.tenant_id, email: loginEmail(newUser), role: newUser.role, name: newUser.name,
      active: newUser.active, created_at: newUser.created_at.toISOString(), updated_at: newUser.updated_at.toISOString(),
    };

    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/forgot-password
   * Sends a reset link if the email matches an active account. Always
   * returns a generic success message so callers can't enumerate accounts.
   */
  fastify.post('/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { email } = forgotPasswordSchema.parse(request.body);

    // Pre-tenant: an unauthenticated email lookup, and password_reset_tokens
    // itself carries no tenant_id at all (its own security boundary is
    // possession of the emailed token, not tenant membership) — dbPlatform.
    const user = await dbPlatform.selectFrom('users').selectAll()
      .where('email', '=', email).where('active', '=', true).executeTakeFirst();

    if (user) {
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
      await dbPlatform.insertInto('password_reset_tokens').values({ user_id: user.id, token, expires_at: expiresAt }).execute();

      const resetUrl = `${env.OPS_BOARD_URL}/auth/reset-password?token=${token}`;
      await CommEventsService.dispatch({ tenantId: user.tenant_id, eventKey: 'security.password.reset', actorId: user.id, context: { resetUrl }, idempotencyKey: `password-reset:${user.id}:${token}` })
        .catch(() => { /* token still exists; user can retry */ });
    }

    return { ok: true, message: 'If that email is registered, a reset link has been sent.' };
  });

  /**
   * POST /auth/reset-password
   * Completes a password reset from a token issued by /forgot-password.
   */
  fastify.post('/reset-password', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { token, password } = resetPasswordSchema.parse(request.body);

    // Same reasoning as /forgot-password above — dbPlatform throughout.
    const row = await dbPlatform.selectFrom('password_reset_tokens').selectAll()
      .where('token', '=', token).executeTakeFirst();
    if (!row) return reply.status(404).send({ error: 'Invalid or expired reset link' });
    if (row.used_at) return reply.status(400).send({ error: 'This reset link has already been used' });
    if (new Date(row.expires_at) < new Date()) return reply.status(400).send({ error: 'This reset link has expired' });

    const resetUser = await dbPlatform.selectFrom('users').select('tenant_id').where('id', '=', row.user_id).executeTakeFirst();
    if (!resetUser) return reply.status(404).send({ error: 'Account not found' });
    const policyCheck = await enforcePasswordPolicy(resetUser.tenant_id, password);
    if (!policyCheck.ok) return reply.status(400).send({ error: policyCheck.reason });

    await dbPlatform.updateTable('users').set({ password_hash: hashPassword(password), password_changed_at: new Date(), updated_at: new Date() })
      .where('id', '=', row.user_id).execute();
    await dbPlatform.updateTable('password_reset_tokens').set({ used_at: new Date() }).where('id', '=', row.id).execute();

    return { ok: true };
  });

  /**
   * POST /auth/recovery/request — Ondi feature-gap pass (M4)
   * An alternative to /forgot-password for when email access is also lost:
   * ask each of the account's ACCEPTED recovery contacts to vouch for it.
   * Same enumeration-safety convention as /forgot-password — always a
   * generic success message, whether or not the email matched an account
   * or that account has any accepted contacts.
   */
  fastify.post('/recovery/request', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request) => {
    const { email } = recoveryRequestSchema.parse(request.body);

    const user = await dbPlatform.selectFrom('users').selectAll()
      .where('email', '=', email).where('active', '=', true).executeTakeFirst();

    if (user) {
      const contactLinks = await dbPlatform.selectFrom('ondi_recovery_contacts')
        .select(['id', 'contact_user_id'])
        .where('user_id', '=', user.id)
        .where('status', '=', 'accepted')
        .execute();

      let notified = 0;
      for (const link of contactLinks) {
        const contactUser = await dbPlatform.selectFrom('users').select(['email', 'name'])
          .where('id', '=', link.contact_user_id).executeTakeFirst();
        // A contact with no email (a worker who never signs in) can't receive the request.
        if (!contactUser?.email) continue;
        const token = crypto.randomBytes(32).toString('hex');
        await dbPlatform.insertInto('ondi_recovery_requests').values({
          tenant_id: user.tenant_id, user_id: user.id, contact_id: link.id, token,
        }).execute();
        await MailService.enqueueTemplated(user.tenant_id, 'auth.recovery_request', contactUser.email, {
          requesterName: user.name, requesterEmail: user.email ?? '',
        }, 'auth').catch(() => { /* request row still exists; contact can still find it in-app */ });
        notified++;
      }
      if (notified > 0) {
        await recordAuthEvent(user.tenant_id, user.id, 'recovery_requested', { metadata: { contactsNotified: notified } });
      }
    }

    return { ok: true, message: 'If that email is registered and has recovery contacts set up, they have been notified.' };
  });

  /**
   * GET /auth/recovery/status/:token — Ondi feature-gap pass (M4)
   * Lets the (still unauthenticated) requester's own recovery page poll
   * whether a contact has approved yet, and whether the cooldown has
   * elapsed — same pre-tenant token-lookup boundary as password reset.
   */
  fastify.get<{ Params: { token: string } }>('/recovery/status/:token', async (request, reply) => {
    const row = await dbPlatform.selectFrom('ondi_recovery_requests').selectAll()
      .where('token', '=', request.params.token).executeTakeFirst();
    if (!row) { reply.status(404); return { error: 'Not found' }; }
    return {
      status: row.status,
      cooldownEndsAt: row.cooldown_ends_at,
      readyToComplete: row.status === 'approved' && !!row.cooldown_ends_at && new Date(row.cooldown_ends_at) <= new Date(),
    };
  });

  /**
   * POST /auth/recovery/complete — Ondi feature-gap pass (M4)
   * Sets a new password once a contact has approved AND the cooldown has
   * elapsed — the whole point of the cooldown (real owner still has a
   * window to cancel it just by logging in normally, see
   * cancelPendingRecoveryRequests above) would be void without both checks.
   */
  fastify.post('/recovery/complete', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { token, password } = recoveryCompleteSchema.parse(request.body);
    const row = await dbPlatform.selectFrom('ondi_recovery_requests').selectAll()
      .where('token', '=', token).executeTakeFirst();
    if (!row) return reply.status(404).send({ error: 'Invalid or expired recovery link' });
    if (row.status !== 'approved') return reply.status(400).send({ error: 'This recovery request has not been approved yet, or is no longer valid.' });
    if (!row.cooldown_ends_at || new Date(row.cooldown_ends_at) > new Date()) return reply.status(400).send({ error: 'The cooldown period has not elapsed yet — check back later.' });

    const policyCheck = await enforcePasswordPolicy(row.tenant_id, password);
    if (!policyCheck.ok) return reply.status(400).send({ error: policyCheck.reason });

    await dbPlatform.updateTable('users').set({ password_hash: hashPassword(password), password_changed_at: new Date(), updated_at: new Date() })
      .where('id', '=', row.user_id).execute();
    await dbPlatform.updateTable('ondi_recovery_requests').set({ status: 'completed', completed_at: new Date() })
      .where('id', '=', row.id).execute();
    await dbPlatform.updateTable('ondi_recovery_requests').set({ status: 'cancelled', responded_at: new Date() })
      .where('user_id', '=', row.user_id).where('status', 'in', ['pending', 'approved']).where('id', '!=', row.id).execute();

    await recordAuthEvent(row.tenant_id, row.user_id, 'recovery_completed', { metadata: { request_id: row.id } });
    return { ok: true };
  });

  /**
   * POST /auth/customer-otp
   * Request OTP login for customers
   */
  fastify.post('/customer-otp', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { phone_wa } = customerOtpSchema.parse(request.body) as CustomerOTPInput;
    if (env.APP_ENV === 'production' && !WhatsAppIntegration.isConfigured()) {
      return reply.status(503).send({ error: 'Customer OTP delivery is not configured.' });
    }

    // Pre-tenant: phone-number lookup across all tenants, same reasoning as
    // /login's email lookup.
    const customer = await dbPlatform
      .selectFrom('customers')
      .selectAll()
      .where('phone_wa', '=', phone_wa)
      .where('active', '=', true)
      .executeTakeFirst();

    if (!customer) {
      return reply.status(404).send({ error: 'Customer phone number not registered' });
    }
    if (!(await customerPortalEnabled(customer.tenant_id))) {
      return reply.status(403).send({ error: 'The customer portal is currently disabled for this workspace.' });
    }

    if (env.APP_ENV !== 'production') {
      return {
        success: true,
        delivered: false,
        mode: 'development',
        message: 'No message was sent. Use the development-only verification code.',
      };
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    OTP_STORE.set(phone_wa, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });
    const delivery = await WhatsAppIntegration.sendMessage(phone_wa, `Your Hudumika sign-in code is ${otp}. It expires in 5 minutes.`);
    if (!delivery.success || delivery.simulated) {
      OTP_STORE.delete(phone_wa);
      return reply.status(503).send({ error: 'Customer OTP could not be delivered.' });
    }
    return reply.status(202).send({ success: true, delivered: true });
  });

  /**
   * POST /auth/customer/verify
   * Verify OTP code and login customer
   */
  fastify.post('/customer/verify', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { phone_wa, otp } = customerVerifySchema.parse(request.body);

    // Dev-only bypass: real OTP delivery via WhatsApp isn't wired up yet (see
    // the comment on /customer-otp above), so local/staging testing needs a
    // fixed code that always works. This was previously unconditional — in
    // any environment, POSTing {phone_wa, otp:"123456"} for any phone number
    // with an active `customers` row (no prior /customer-otp call needed)
    // returned a real, valid session JWT for that customer. A live,
    // unauthenticated authentication-bypass endpoint, gated on nothing.
    if (env.APP_ENV !== 'production' && otp === '123456' && !OTP_STORE.has(phone_wa)) {
      OTP_STORE.set(phone_wa, { otp: '123456', expiresAt: Date.now() + 5 * 60 * 1000 });
    }

    const record = OTP_STORE.get(phone_wa);
    const devBypassOk = env.APP_ENV !== 'production' && otp === '123456';
    if (!record || record.expiresAt < Date.now() || (record.otp !== otp && !devBypassOk)) {
      return reply.status(400).send({ error: 'Invalid or expired OTP' });
    }

    OTP_STORE.delete(phone_wa); // consume

    // Pre-tenant, same reasoning as above.
    const customer = await dbPlatform
      .selectFrom('customers')
      .selectAll()
      .where('phone_wa', '=', phone_wa)
      .where('active', '=', true)
      .executeTakeFirst();

    if (!customer) {
      return reply.status(404).send({ error: 'Customer record not found' });
    }
    if (!(await customerPortalEnabled(customer.tenant_id))) {
      return reply.status(403).send({ error: 'The customer portal is currently disabled for this workspace.' });
    }

    // Generate customer JWT payload
    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: customer.id,
      tenant_id: customer.tenant_id,
      role: 'CUSTOMER',
      email: customer.email || `${customer.id}@hudumika.tz`,
      name: customer.name,
    };

    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = {
      id: customer.id,
      tenant_id: customer.tenant_id,
      email: customer.email || '',
      role: 'CUSTOMER',
      name: customer.name,
      phone: customer.phone_wa || undefined,
      active: customer.active,
      created_at: customer.created_at.toISOString(),
      updated_at: customer.updated_at.toISOString(),
    };

    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/org-login
   * Login for an Organization — a platform-level identity spanning every
   * tenant that has linked one of its own customers to it (migration 230).
   * A separate table (organization_users) and endpoint, not folded into
   * /auth/login, matching this file's existing convention of one dedicated
   * mechanism per identity type (staff vs. legacy customer-OTP vs. this).
   * No tenant_id in the issued token at all — see OrgJWTPayload and the
   * ORG_ALLOWED_ROUTES gate in middleware/auth.ts.
   */
  fastify.post('/org-login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { email, password } = orgLoginSchema.parse(request.body) as OrgLoginInput;

    // organization_users carries no tenant_id at all (see the comment above) —
    // genuinely platform-level, not just pre-tenant.
    const orgUser = await dbPlatform
      .selectFrom('organization_users')
      .selectAll()
      .where('email', '=', email)
      .where('active', '=', true)
      .executeTakeFirst();

    if (!orgUser || !verifyPassword(password, orgUser.password_hash)) {
      return reply.status(401).send({ error: 'Invalid email or password' });
    }

    if (needsRehash(orgUser.password_hash)) {
      await dbPlatform.updateTable('organization_users').set({ password_hash: hashPassword(password) }).where('id', '=', orgUser.id).execute();
    }

    const payload = {
      sub: orgUser.id,
      org_id: orgUser.organization_id,
      role: 'ORG' as const,
      email: orgUser.email,
      name: orgUser.name,
    };
    const tokens = issueTokens(fastify, payload as any);
    const safeOrgUser: SafeOrgUser = {
      id: orgUser.id,
      org_id: orgUser.organization_id,
      email: orgUser.email,
      name: orgUser.name,
      active: orgUser.active,
      created_at: orgUser.created_at.toISOString(),
      updated_at: orgUser.updated_at.toISOString(),
    };

    setSessionCookies(reply, tokens, { org: true });
    return { ...tokens, user: safeOrgUser };
  });

  /**
   * POST /auth/impersonate
   * SUPER_ADMIN only — generate a token acting as a tenant's admin user
   */
  fastify.post('/impersonate', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;
    if (actor.role !== 'SUPER_ADMIN') {
      return reply.status(403).send({ error: 'Only SUPER_ADMIN can impersonate' });
    }

    const { tenant_id } = request.body as { tenant_id: string };
    if (!tenant_id) {
      return reply.status(400).send({ error: 'tenant_id is required' });
    }

    // SUPER_ADMIN picking an arbitrary tenant to impersonate into — a
    // genuine cross-tenant read, not this actor's own tenant.
    const target = await dbPlatform
      .selectFrom('users')
      .selectAll()
      .where('tenant_id', '=', tenant_id)
      // A Gulax workspace's top user is an OWNER; an admin is still preferred where there is one.
      .where('role', 'in', ['TENANT_ADMIN', 'OWNER'] as any)
      .where('active', '=', true)
      .orderBy(sql`role = 'TENANT_ADMIN'`, 'desc')
      .orderBy('created_at')
      .executeTakeFirst();

    if (!target) {
      return reply.status(404).send({ error: 'No active admin found for this tenant' });
    }

    const deviceId = await registerImpersonationDevice(
      target.tenant_id, target.id, actor.name || actor.email, String(request.headers['user-agent'] || ''),
    );

    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: target.id,
      tenant_id: target.tenant_id,
      role: target.role,
      email: loginEmail(target),
      name: target.name,
      ...(deviceId ? { device_id: deviceId } : {}),
      impersonated_by: actor.sub,
      impersonated_by_name: actor.name,
    };

    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = {
      id: target.id,
      tenant_id: target.tenant_id,
      email: loginEmail(target),
      role: target.role,
      name: target.name,
      phone: target.phone || undefined,
      location_id: target.location_id || undefined,
      active: target.active,
      created_at: target.created_at.toISOString(),
      updated_at: target.updated_at.toISOString(),
      impersonated_by: actor.sub,
      impersonated_by_name: actor.name,
    };

    await PlatformAdminService.recordActivity({
      actorUserId: actor.sub, actorName: actor.name || actor.email || 'Unknown superadmin',
      action: 'Logged in as company admin', category: 'user',
      targetType: 'tenant', targetId: target.tenant_id, targetName: target.name, tenantId: target.tenant_id,
      metadata: { impersonated_user_id: target.id },
    });

    // Stash the actor's own current session before overwriting the primary
    // cookies with the impersonated one — /stop-impersonating reads these
    // back to recover the real actor. Only present once the caller's own
    // session was itself cookie-issued (every session is, from here on).
    const actorAccess = request.cookies[COOKIE_NAMES.access];
    const actorRefresh = request.cookies[COOKIE_NAMES.refresh];
    if (actorAccess && actorRefresh) {
      setSuperCookies(reply, actorAccess, actorRefresh, durationSeconds(env.JWT_EXPIRES_IN));
    }
    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/impersonate-customer
   * SUPER_ADMIN only — generate a token acting as a specific customer, the
   * customer-side counterpart to /auth/impersonate above. Mints whichever of
   * the two CUSTOMER JWT shapes this codebase actually issues at real login:
   * the modern users.customer_id-linked shape (migration 207) when such a
   * user row exists, otherwise the legacy phone-OTP shape (sub = customers.id
   * directly, see POST /auth/customer/verify) — matching resolveCustomerId()'s
   * own precedence in customer-identity.service.ts.
   */
  fastify.post('/impersonate-customer', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;
    if (actor.role !== 'SUPER_ADMIN') {
      return reply.status(403).send({ error: 'Only SUPER_ADMIN can impersonate' });
    }

    const { customer_id } = request.body as { customer_id: string };
    if (!customer_id) {
      return reply.status(400).send({ error: 'customer_id is required' });
    }

    // SUPER_ADMIN picking an arbitrary customer by id — same reasoning as
    // /impersonate above.
    const customer = await dbPlatform.selectFrom('customers').selectAll()
      .where('id', '=', customer_id).where('active', '=', true).executeTakeFirst();
    if (!customer) {
      return reply.status(404).send({ error: 'Customer not found or inactive' });
    }

    const linkedUser = await dbPlatform.selectFrom('users').selectAll()
      .where('customer_id', '=', customer.id).where('tenant_id', '=', customer.tenant_id)
      .where('role', '=', 'CUSTOMER').where('active', '=', true)
      .orderBy('created_at', 'asc').executeTakeFirst();

    // Only the modern shape has a real users.id to hang a device on — the
    // legacy shape below stays device-less, same as a real legacy customer
    // login (see registerImpersonationDevice's own doc comment).
    const deviceId = linkedUser
      ? await registerImpersonationDevice(linkedUser.tenant_id, linkedUser.id, actor.name || actor.email, String(request.headers['user-agent'] || ''))
      : null;

    const payload: Omit<JWTPayload, 'iat' | 'exp'> = linkedUser
      ? {
          sub: linkedUser.id, tenant_id: linkedUser.tenant_id, role: 'CUSTOMER',
          email: loginEmail(linkedUser), name: linkedUser.name,
          ...(deviceId ? { device_id: deviceId } : {}),
          impersonated_by: actor.sub, impersonated_by_name: actor.name,
        }
      : {
          sub: customer.id, tenant_id: customer.tenant_id, role: 'CUSTOMER',
          email: customer.email || `${customer.id}@hudumika.tz`, name: customer.name,
          impersonated_by: actor.sub, impersonated_by_name: actor.name,
        };

    const tokens = issueTokens(fastify, payload as any);
    const safeUser: SafeUser = linkedUser
      ? {
          id: linkedUser.id, tenant_id: linkedUser.tenant_id, email: loginEmail(linkedUser), role: 'CUSTOMER',
          name: linkedUser.name, active: linkedUser.active,
          created_at: linkedUser.created_at.toISOString(), updated_at: linkedUser.updated_at.toISOString(),
          impersonated_by: actor.sub, impersonated_by_name: actor.name,
        }
      : {
          id: customer.id, tenant_id: customer.tenant_id, email: customer.email || '', role: 'CUSTOMER',
          name: customer.name, phone: customer.phone_wa || undefined, active: customer.active,
          created_at: customer.created_at.toISOString(), updated_at: customer.updated_at.toISOString(),
          impersonated_by: actor.sub, impersonated_by_name: actor.name,
        };

    await PlatformAdminService.recordActivity({
      actorUserId: actor.sub, actorName: actor.name || actor.email || 'Unknown superadmin',
      action: 'Logged in as customer', category: 'user',
      targetType: 'customer', targetId: customer.id, targetName: customer.name, tenantId: customer.tenant_id,
      metadata: { via: linkedUser ? 'linked_user' : 'legacy_customer_login' },
    });

    const actorAccess = request.cookies[COOKIE_NAMES.access];
    const actorRefresh = request.cookies[COOKIE_NAMES.refresh];
    if (actorAccess && actorRefresh) {
      setSuperCookies(reply, actorAccess, actorRefresh, durationSeconds(env.JWT_EXPIRES_IN));
    }
    setSessionCookies(reply, tokens);
    return { ...tokens, user: safeUser };
  });

  /**
   * POST /auth/refresh
   *
   * Exchanges a refresh token for a new access token. There was no such
   * endpoint: `refresh_token` was the access token itself, so "refreshing"
   * meant reusing a credential that never expired.
   *
   * Refuses an access token here, and the auth middleware refuses a refresh
   * token everywhere else. Both directions matter — without the second check a
   * stolen 30-day refresh token would just be a 30-day access token.
   *
   * The device is re-checked live, so signing a device out kills its refresh
   * token too rather than letting the session reappear an hour later.
   */
  fastify.post('/refresh', async (request, reply) => {
    const body = (request.body ?? {}) as { refresh_token?: string };
    // Cookie-first, body-fallback — mirrors the same dual-mode everywhere
    // else. A cookie-authenticated caller (the SPA, once migrated) sends no
    // body at all; a Bearer/JSON caller still passes it explicitly.
    const cookieRefresh = request.cookies[COOKIE_NAMES.refresh] || request.cookies[COOKIE_NAMES.orgRefresh];
    const refresh_token = cookieRefresh || body.refresh_token;
    if (!refresh_token) return reply.status(400).send({ error: 'refresh_token is required' });

    // CSRF: this route has no preHandler:[authenticate] of its own (it IS
    // the mechanism that re-authenticates), so the double-submit check is
    // applied explicitly here. Only relevant when the token was sourced
    // from the ambient cookie — a body-supplied token was never CSRF-able
    // in the first place (a forged cross-site request can't read/replay it).
    if (!verifyCsrf(request, reply, !!cookieRefresh)) return;

    let claims: any;
    try {
      claims = fastify.jwt.verify(refresh_token);
    } catch {
      return reply.status(401).send({ error: 'Refresh token is invalid or has expired. Sign in again.' });
    }
    if (claims?.typ !== 'refresh') {
      return reply.status(401).send({ error: 'That is not a refresh token.' });
    }

    // Org sessions (organization_users) have no tenant_id/device_id at all —
    // the hr_devices-based checks below don't apply to them, and never will.
    // See token.service.ts's issueTokens() for why the refresh token now
    // carries `role` at all (it didn't before; this branch was unreachable).
    if (claims.role === 'ORG') {
      const orgUser = await dbPlatform.selectFrom('organization_users').selectAll()
        .where('id', '=', claims.sub).where('active', '=', true).executeTakeFirst();
      if (!orgUser) return reply.status(401).send({ error: 'This account is no longer active.' });

      const tokens = issueTokens(fastify, {
        sub: orgUser.id, org_id: orgUser.organization_id, role: 'ORG', email: orgUser.email, name: orgUser.name,
      } as any);
      setSessionCookies(reply, tokens, { org: true });
      return tokens;
    }

    // Pre-tenant re-verification, deliberately independent of what the token
    // claims — dbPlatform throughout this handler.
    const device = claims.device_id
      ? await dbPlatform.selectFrom('hr_devices').select('revoked_at').where('id', '=', claims.device_id).executeTakeFirst()
      : null;
    if (!claims.device_id || device?.revoked_at) {
      return reply.status(401).send({ error: 'This session has been signed out.' });
    }

    // Re-read the user: a role change, a deactivation or a move between tenants
    // must take effect on refresh rather than riding the old claims for 30 days.
    const user = await dbPlatform.selectFrom('users').selectAll()
      .where('id', '=', claims.sub).where('active', '=', true).where('can_login', '=', true).executeTakeFirst();
    if (!user) return reply.status(401).send({ error: 'This account is no longer active.' });

    await dbPlatform.updateTable('hr_devices').set({ last_used_at: new Date() })
      .where('id', '=', claims.device_id).execute();

    const tokens = issueTokens(fastify, {
      sub: user.id, tenant_id: user.tenant_id, role: user.role,
      email: loginEmail(user), name: user.name, device_id: claims.device_id,
      // Impersonation is a property of the session (the verified refresh
      // token), not the re-fetched target user — carried through as-is.
      ...(claims.impersonated_by ? { impersonated_by: claims.impersonated_by, impersonated_by_name: claims.impersonated_by_name } : {}),
    });
    setSessionCookies(reply, tokens);
    return tokens;
  });

  /**
   * POST /auth/logout
   *
   * Signing out was a localStorage wipe and nothing else, which left two ways
   * back in. The access token stayed valid for its full hour wherever a copy
   * of it existed, and the refresh token — good for thirty days, and the one
   * the client did not even clear — would mint fresh access tokens on demand.
   * Neither the browser nor the server had any record that the session ended.
   *
   * Revoking the device row closes both: middleware/auth.ts rejects any access
   * token whose device_id is revoked, and /auth/refresh above refuses to mint
   * from one. Every tab in this browser shares one hr_devices row (they share a
   * User-Agent), so one sign-out ends the session for all of them server-side —
   * the storage-event listener in useAuth.tsx only makes the UI agree promptly.
   *
   * Signing back in clears revoked_at (see recordLogin), so this is a sign-out,
   * not a device ban.
   */
  fastify.post('/logout', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;

    // organization_users has no device/revocation concept at all — clearing
    // its cookies (plus any stashed super_* pair, in case an impersonation
    // was mid-flight) is the entire sign-out.
    if ((actor.role as string) === 'ORG') {
      clearSessionCookies(reply, { org: true });
      clearSuperCookies(reply);
      return { success: true, revoked: false };
    }

    clearSessionCookies(reply);
    clearSuperCookies(reply);

    // No device_id means a token minted before device tracking existed; there
    // is nothing to revoke, and the client clearing its own keys is all that
    // is left to do. Not an error — sign-out must always appear to succeed.
    if (!actor.device_id) return { success: true, revoked: false };

    return withTenant(actor.tenant_id, async (trx) => {
      const revoked = await trx.updateTable('hr_devices')
        .set({ revoked_at: new Date() })
        .where('id', '=', actor.device_id!)
        .where('user_id', '=', actor.sub)
        .where('tenant_id', '=', actor.tenant_id)
        .returning('id')
        .executeTakeFirst();
      return { success: true, revoked: !!revoked };
    });
  });

  /**
   * POST /auth/change-password
   * Authenticated user changes their own password.
   */
  fastify.post('/change-password', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;
    const { current_password, new_password } = request.body as { current_password: string; new_password: string };

    if (!current_password || !new_password) {
      return reply.status(400).send({ error: 'current_password and new_password are required' });
    }

    const policyCheck = await enforcePasswordPolicy(actor.tenant_id, new_password);
    if (!policyCheck.ok) return reply.status(400).send({ error: policyCheck.reason });

    return withTenant(actor.tenant_id, async (trx) => {
      const user = await trx.selectFrom('users').selectAll().where('id', '=', actor.sub).executeTakeFirst();
      if (!user) return reply.status(404).send({ error: 'User not found' });

      const isMatch = verifyPassword(current_password, user.password_hash);
      // 403, not 401: a wrong CURRENT password on an already-valid session is
      // "this action isn't allowed," not "your session is dead." api.ts's
      // handleUnauthorized() treats every 401 as the latter platform-wide —
      // clears the cached session and force-redirects to /login?expired=1 —
      // so a 401 here silently logged the user out instead of showing an
      // inline error. See the http-401-session-collision-bug lesson.
      if (!isMatch) return reply.status(403).send({ error: 'Current password is incorrect' });

      const new_hash = hashPassword(new_password);

      await trx.updateTable('users').set({ password_hash: new_hash, password_changed_at: new Date(), updated_at: new Date() }).where('id', '=', actor.sub).execute();

      await recordAuthEvent(actor.tenant_id, actor.sub, 'password_changed', {
        ip: request.ip, userAgent: String(request.headers['user-agent'] || ''),
      });

      return { success: true };
    });
  });

  /**
   * POST /auth/change-email
   * Authenticated user changes their own login email — gated behind the
   * current password, the same re-auth check /change-password uses, since
   * email is also the identifier /login resolves an account by.
   *
   * Checked for a *global* collision via dbPlatform, not just within the
   * caller's own tenant: the DB only enforces uniqueness per
   * (tenant_id, email) (users_email_tenant_unique), but /login looks email
   * up with no tenant filter at all (`.where('email','=',...)`, no
   * tenant_id, `executeTakeFirst()` with no ORDER BY) — a second tenant
   * reusing the same address would make login resolve to whichever row the
   * query planner happens to return first. dbPlatform runs outside the
   * withTenant() transaction below (a separate connection, not nested
   * inside it), so this doesn't hit the "never call withTenant from inside
   * another open one" trap — it's just a second, independent client.
   */
  fastify.post('/change-email', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const { current_password, new_email } = changeEmailSchema.parse(request.body);
    const actor = request.user;

    return withTenant(actor.tenant_id, async (trx) => {
      const user = await trx.selectFrom('users').selectAll().where('id', '=', actor.sub).executeTakeFirst();
      if (!user) return reply.status(404).send({ error: 'User not found' });

      const isMatch = verifyPassword(current_password, user.password_hash);
      // 403, not 401 — same reasoning as /change-password just above.
      if (!isMatch) return reply.status(403).send({ error: 'Current password is incorrect' });

      if (new_email === user.email) {
        return reply.status(400).send({ error: 'That is already your email address.' });
      }

      const clash = await dbPlatform.selectFrom('users').select('id')
        .where('email', '=', new_email).where('id', '!=', actor.sub).executeTakeFirst();
      if (clash) return reply.status(409).send({ error: 'That email address is already in use.' });

      await trx.updateTable('users').set({ email: new_email, updated_at: new Date() }).where('id', '=', actor.sub).execute();
      const updated = await trx.selectFrom('users').selectAll().where('id', '=', actor.sub).executeTakeFirst();
      if (!updated) return reply.status(404).send({ error: 'User not found' });

      await recordAuthEvent(actor.tenant_id, actor.sub, 'email_changed', {
        ip: request.ip, userAgent: String(request.headers['user-agent'] || ''),
        metadata: { previous_email: user.email, new_email },
      });

      const safeUser: SafeUser & { profile?: Record<string, any> } = {
        id: updated.id,
        tenant_id: updated.tenant_id,
        email: loginEmail(updated),
        role: updated.role,
        name: updated.name,
        phone: updated.phone || undefined,
        avatar_url: updated.avatar_url || undefined,
        location_id: updated.location_id || undefined,
        profile: typeof updated.profile === 'string' ? JSON.parse(updated.profile) : (updated.profile || {}),
        active: updated.active,
        last_login_at: updated.last_login_at ? updated.last_login_at.toISOString() : undefined,
        created_at: updated.created_at.toISOString(),
        updated_at: updated.updated_at.toISOString(),
      };
      return { user: safeUser };
    });
  });

  /**
   * PATCH /auth/me
   * Authenticated user updates their own profile. Self-service only — id is
   * always the caller's own (request.user.sub from the JWT), never a param,
   * so there's no cross-tenant/cross-user access surface to guard against.
   */
  fastify.patch('/me', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;
    const body = request.body as { name?: string; phone?: string; avatar_url?: string | null; profile?: Record<string, any> };

    const patch: Record<string, any> = { updated_at: new Date() };
    if (typeof body.name === 'string') {
      if (!body.name.trim()) return reply.status(400).send({ error: 'Name cannot be empty' });
      patch.name = body.name.trim();
    }
    if (typeof body.phone === 'string') patch.phone = body.phone.trim() || null;
    if (body.avatar_url !== undefined) patch.avatar_url = body.avatar_url ? body.avatar_url.trim() : null;

    const updated = await withTenant(actor.tenant_id, async (trx) => {
      if (body.profile && typeof body.profile === 'object') {
        const existing = await trx.selectFrom('users').select('profile').where('id', '=', actor.sub).executeTakeFirst();
        // Guarded: the driver hands JSONB back as a string in some paths, but a
        // malformed value would throw here and 500 the whole profile update
        // rather than just losing one field.
        let existingProfile: Record<string, any> = {};
        if (typeof existing?.profile === 'string') {
          try { existingProfile = JSON.parse(existing.profile) || {}; } catch { existingProfile = {}; }
        } else {
          existingProfile = (existing?.profile as Record<string, any>) || {};
        }
        patch.profile = JSON.stringify({ ...existingProfile, ...body.profile });
      }

      await trx.updateTable('users').set(patch).where('id', '=', actor.sub).execute();

      return trx.selectFrom('users').selectAll().where('id', '=', actor.sub).executeTakeFirst();
    });
    if (!updated) return reply.status(404).send({ error: 'User not found' });

    const safeUser: SafeUser & { profile?: Record<string, any> } = {
      id: updated.id,
      tenant_id: updated.tenant_id,
      email: loginEmail(updated),
      role: updated.role,
      name: updated.name,
      phone: updated.phone || undefined,
      avatar_url: updated.avatar_url || undefined,
      location_id: updated.location_id || undefined,
      profile: typeof updated.profile === 'string' ? JSON.parse(updated.profile) : (updated.profile || {}),
      active: updated.active,
      last_login_at: updated.last_login_at ? updated.last_login_at.toISOString() : undefined,
      created_at: updated.created_at.toISOString(),
      updated_at: updated.updated_at.toISOString(),
    };
    return { user: safeUser };
  });

  /**
   * GET /auth/lockscreen-context
   * Privacy-safe context for the locked workspace screen: public/company
   * holidays, birthday/work-anniversary celebrations (first name only for
   * colleagues), and company founding & project milestone counts.
   */
  fastify.get('/lockscreen-context', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const actor = request.user;
    if (!actor?.tenant_id) return reply.status(403).send({ error: 'Tenant session required' });

    const COUNTRY_CODES: Record<string, string> = {
      tanzania: 'TZ', kenya: 'KE', uganda: 'UG', rwanda: 'RW', burundi: 'BI',
      zambia: 'ZM', malawi: 'MW', mozambique: 'MZ', ethiopia: 'ET',
      'south africa': 'ZA', ghana: 'GH', nigeria: 'NG',
      'united states': 'US', 'united kingdom': 'GB', 'united arab emirates': 'AE',
    };
    const FIXED_STATUTORY: Record<string, { md: string; name: string }[]> = {
      TZ: [
        { md: '01-01', name: "New Year's Day" },
        { md: '01-12', name: 'Zanzibar Revolution Day' },
        { md: '04-07', name: 'Karume Day' },
        { md: '04-26', name: 'Union Day' },
        { md: '05-01', name: "Workers' Day" },
        { md: '07-07', name: 'Saba Saba Day' },
        { md: '08-08', name: "Nane Nane (Farmers' Day)" },
        { md: '10-14', name: 'Nyerere Day' },
        { md: '12-09', name: 'Independence Day' },
        { md: '12-25', name: 'Christmas Day' },
        { md: '12-26', name: 'Boxing Day' },
      ],
      KE: [
        { md: '01-01', name: "New Year's Day" },
        { md: '05-01', name: 'Labour Day' },
        { md: '06-01', name: 'Madaraka Day' },
        { md: '10-10', name: 'Mazingira Day' },
        { md: '10-20', name: 'Mashujaa Day' },
        { md: '12-12', name: 'Jamhuri Day' },
        { md: '12-25', name: 'Christmas Day' },
        { md: '12-26', name: 'Boxing Day' },
      ],
      UG: [
        { md: '01-01', name: "New Year's Day" },
        { md: '01-26', name: 'NRM Liberation Day' },
        { md: '03-08', name: "International Women's Day" },
        { md: '05-01', name: 'Labour Day' },
        { md: '06-03', name: 'Martyrs Day' },
        { md: '06-09', name: 'National Heroes Day' },
        { md: '10-09', name: 'Independence Day' },
        { md: '12-25', name: 'Christmas Day' },
        { md: '12-26', name: 'Boxing Day' },
      ],
      RW: [
        { md: '01-01', name: "New Year's Day" },
        { md: '02-01', name: 'National Heroes Day' },
        { md: '04-07', name: 'Genocide against the Tutsi Memorial Day' },
        { md: '05-01', name: 'Labour Day' },
        { md: '07-01', name: 'Independence Day' },
        { md: '07-04', name: 'Liberation Day' },
        { md: '12-25', name: 'Christmas Day' },
        { md: '12-26', name: 'Boxing Day' },
      ],
    };

    const pad = (n: number) => String(n).padStart(2, '0');
    const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const parseProfile = (raw: unknown): Record<string, any> => {
      if (!raw) return {};
      if (typeof raw === 'string') {
        try { return JSON.parse(raw) || {}; } catch { return {}; }
      }
      return typeof raw === 'object' ? (raw as Record<string, any>) : {};
    };

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayISO = toISO(todayStart);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const rangeEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 45);
    const fromISO = toISO(monthStart);
    const toRangeISO = toISO(rangeEnd);

    const daysUntilMD = (md: string): { days: number; nextISO: string } | null => {
      const m = /^(\d{2})-(\d{2})$/.exec(md);
      if (!m) return null;
      const month = Number(m[1]) - 1;
      const day = Number(m[2]);
      let candidate = new Date(todayStart.getFullYear(), month, day);
      if (candidate.getTime() < todayStart.getTime()) {
        candidate = new Date(todayStart.getFullYear() + 1, month, day);
      }
      const days = Math.round((candidate.getTime() - todayStart.getTime()) / 86_400_000);
      return { days, nextISO: toISO(candidate) };
    };

    return withTenant(actor.tenant_id, async (trx) => {
      const [tenant, usersRows, dbHolidays, projectMilestones] = await Promise.all([
        trx.selectFrom('tenants')
          .select(['name', 'country', 'created_at'])
          .where('id', '=', actor.tenant_id)
          .executeTakeFirst(),
        trx.selectFrom('users')
          .select(['id', 'name', 'profile', 'created_at'])
          .where('tenant_id', '=', actor.tenant_id)
          .where('active', '=', true)
          .execute(),
        trx.selectFrom('hr_holidays')
          .select(['date', 'name', 'local_name', 'category', 'is_working_day'])
          .where('tenant_id', '=', actor.tenant_id)
          .where('date', '>=', fromISO as any)
          .where('date', '<=', toRangeISO as any)
          .orderBy('date')
          .execute()
          .catch(() => []),
        trx.selectFrom('milestones')
          .select(['due_date', 'status'])
          .where('tenant_id', '=', actor.tenant_id)
          .where('due_date', '>=', todayISO as any)
          .where('due_date', '<=', toRangeISO as any)
          .execute()
          .catch(() => []),
      ]);

      const meRow = usersRows.find(u => u.id === actor.sub);
      const meProfile = parseProfile(meRow?.profile);
      const rawCountry = String(meProfile.country || tenant?.country || 'Tanzania').trim();
      const countryCode = /^[A-Za-z]{2}$/.test(rawCountry)
        ? rawCountry.toUpperCase()
        : (COUNTRY_CODES[rawCountry.toLowerCase()] ?? 'TZ');

      // Merge DB hr_holidays with statutory + computed holidays across touched years.
      const holidayMap = new Map<string, { date: string; name: string; category: string; isDayOff: boolean }>();
      for (const h of dbHolidays) {
        const rawDate: unknown = h.date;
        const d = rawDate instanceof Date ? toISO(rawDate) : String(rawDate).slice(0, 10);
        holidayMap.set(d, {
          date: d,
          name: h.name,
          category: String(h.category || 'PUBLIC'),
          isDayOff: !h.is_working_day,
        });
      }
      const years = Array.from(new Set([monthStart.getFullYear(), rangeEnd.getFullYear()]));
      for (const y of years) {
        for (const f of FIXED_STATUTORY[countryCode] ?? FIXED_STATUTORY.TZ) {
          const d = `${y}-${f.md}`;
          if (d >= fromISO && d <= toRangeISO && !holidayMap.has(d)) {
            holidayMap.set(d, { date: d, name: f.name, category: 'PUBLIC', isDayOff: true });
          }
        }
        for (const c of computedHolidays(countryCode, y, { includeInternational: true })) {
          if (c.date >= fromISO && c.date <= toRangeISO && !holidayMap.has(c.date)) {
            holidayMap.set(c.date, { date: c.date, name: c.name, category: c.category, isDayOff: !c.isWorkingDay });
          }
        }
      }
      const holidays = Array.from(holidayMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(h => {
          const dt = new Date(`${h.date}T00:00:00`);
          const daysUntil = Math.round((dt.getTime() - todayStart.getTime()) / 86_400_000);
          return { ...h, daysUntil, isToday: h.date === todayISO };
        });

      // Celebrations: birthdays (self + colleague first names within 14d) & own work anniversary.
      const celebrations: {
        kind: 'birthday' | 'work_anniversary';
        label: string;
        date: string;
        daysUntil: number;
        isToday: boolean;
        isSelf: boolean;
      }[] = [];

      for (const u of usersRows) {
        const prof = parseProfile(u.profile);
        const dob = typeof prof.date_of_birth === 'string' ? prof.date_of_birth.trim() : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
          const hit = daysUntilMD(dob.slice(5, 10));
          const isSelf = u.id === actor.sub;
          if (hit && hit.days <= (isSelf ? 30 : 14)) {
            const first = String(u.name || '').trim().split(/\s+/)[0] || 'Teammate';
            celebrations.push({
              kind: 'birthday',
              label: isSelf ? 'Your birthday' : `${first}'s birthday`,
              date: hit.nextISO,
              daysUntil: hit.days,
              isToday: hit.days === 0,
              isSelf,
            });
          }
        }
      }

      if (meRow?.created_at) {
        const joined = new Date(meRow.created_at);
        const md = `${pad(joined.getMonth() + 1)}-${pad(joined.getDate())}`;
        const hit = daysUntilMD(md);
        const nextYear = Number(hit?.nextISO.slice(0, 4) || todayStart.getFullYear());
        const yearsWithTeam = nextYear - joined.getFullYear();
        if (hit && yearsWithTeam >= 1 && hit.days <= 14) {
          celebrations.push({
            kind: 'work_anniversary',
            label: `${yearsWithTeam}-year work anniversary`,
            date: hit.nextISO,
            daysUntil: hit.days,
            isToday: hit.days === 0,
            isSelf: true,
          });
        }
      }
      celebrations.sort((a, b) => a.daysUntil - b.daysUntil || Number(b.isSelf) - Number(a.isSelf));

      // Company founding & project milestone summary (counts only, privacy-safe).
      const foundedDate = tenant?.created_at ? new Date(tenant.created_at) : null;
      const daysActive = foundedDate
        ? Math.max(1, Math.floor((todayStart.getTime() - new Date(foundedDate.getFullYear(), foundedDate.getMonth(), foundedDate.getDate()).getTime()) / 86_400_000) + 1)
        : 1;
      const foundedMD = foundedDate ? `${pad(foundedDate.getMonth() + 1)}-${pad(foundedDate.getDate())}` : null;
      const annivHit = foundedMD ? daysUntilMD(foundedMD) : null;
      const yearsActive = foundedDate ? Math.max(0, todayStart.getFullYear() - foundedDate.getFullYear() - (annivHit && annivHit.days > 0 ? 1 : 0)) : 0;

      const openMilestones = projectMilestones.filter(m => String(m.status || '') !== 'completed');
      const dueThisWeek = openMilestones.filter(m => {
        const rawDue: unknown = m.due_date;
        const d = rawDue instanceof Date ? toISO(rawDue) : String(rawDue ?? '').slice(0, 10);
        const dt = new Date(`${d}T00:00:00`);
        const diff = Math.round((dt.getTime() - todayStart.getTime()) / 86_400_000);
        return diff >= 0 && diff <= 7;
      }).length;

      return {
        today: todayISO,
        countryCode,
        company: {
          name: tenant?.name || 'Workspace',
          foundedAt: foundedDate ? toISO(foundedDate) : null,
          daysActive,
          yearsActive,
          anniversaryDaysUntil: annivHit?.days ?? null,
          isAnniversaryToday: annivHit?.days === 0,
        },
        holidays,
        celebrations: celebrations.slice(0, 5),
        projectMilestones: {
          upcomingCount: openMilestones.length,
          dueThisWeekCount: dueThisWeek,
        },
      };
    });
  });

  /**
   * POST /auth/stop-impersonating
   *
   * Used to work by having the client restore the SuperAdmin's own token to
   * localStorage before calling this, so it authenticated as the real actor
   * with no JWT trickery needed. That's impossible once the token is an
   * httpOnly cookie — JS can't read a cookie's value to stash it, and can't
   * swap one cookie's value in before a single fetch. The server does the
   * stacking instead now: /auth/impersonate copies the caller's own current
   * session into hudumika_super_access/_refresh before overwriting the
   * primary pair (see lib/cookies.ts's setSuperCookies), and this handler
   * reads that stash back — NOT request.user, which under cookie-priority
   * extraction (middleware/auth.ts) resolves to the *impersonated* identity,
   * since the primary cookie still holds it at this point.
   */
  fastify.post('/stop-impersonating', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const superAccess = request.cookies[COOKIE_NAMES.superAccess];
    const superRefresh = request.cookies[COOKIE_NAMES.superRefresh];
    if (!superAccess || !superRefresh) {
      return { success: false, reason: 'no_active_impersonation' };
    }

    let actor: { sub: string; name?: string; email?: string; role: string };
    try {
      actor = fastify.jwt.verify(superAccess);
    } catch {
      // Stale/expired stash — nothing safe to restore. Clear it so the
      // client doesn't keep retrying against a dead cookie; the primary
      // (impersonated) session is left exactly as it was, since there's no
      // verified real actor to hand control back to.
      clearSuperCookies(reply);
      return { success: false, reason: 'stale_session' };
    }

    const body = request.body as { target_id?: string; target_role?: string; tenant_id?: string; target_name?: string } | undefined;
    if (actor.role === 'SUPER_ADMIN' && body?.target_id) {
      await PlatformAdminService.recordActivity({
        actorUserId: actor.sub, actorName: actor.name || actor.email || 'Unknown superadmin',
        action: body.target_role === 'CUSTOMER' ? 'Stopped impersonating customer' : 'Stopped impersonating company admin',
        category: 'user',
        targetType: body.target_role === 'CUSTOMER' ? 'customer' : 'tenant',
        targetId: body.target_id, targetName: body.target_name ?? null, tenantId: body.tenant_id ?? null,
      });
    }

    setSessionCookies(reply, { access_token: superAccess, refresh_token: superRefresh, expires_in: durationSeconds(env.JWT_EXPIRES_IN) });
    clearSuperCookies(reply);
    return { success: true };
  });

  /**
   * POST /auth/verify-password — the idle-lock unlock check.
   *
   * Re-checks the *current* session's own password (request.user.sub is
   * never caller-supplied) without issuing anything: no new tokens, no
   * cookie writes, no hr_login_history/hr_devices row. Locking is a
   * client-side overlay sitting in front of an already-live session — this
   * only answers "does this password match," the same way /login already
   * does, so unlocking is never a weaker check than logging in was.
   */
  fastify.post('/verify-password', {
    preHandler: [fastify.authenticate],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { password, totp } = verifyPasswordSchema.parse(request.body);
    const actor = request.user;

    const user = await dbPlatform.selectFrom('users').selectAll()
      .where('id', '=', actor.sub).where('active', '=', true).executeTakeFirst();
    if (!user || !verifyPassword(password, user.password_hash)) {
      // 403, not 401: the session/JWT is perfectly valid — it's the
      // verification password that didn't match. A 401 here trips
      // handleUnauthorized() on the frontend and logs the user out.
      return reply.status(403).send({ error: 'Incorrect password' });
    }

    // Same second-factor gate /login enforces — unlocking must ask for
    // whatever logging in would have asked for.
    const totpRow = await withTenant(user.tenant_id, trx => trx.selectFrom('user_totp').select(['secret', 'enabled'])
      .where('user_id', '=', user.id).executeTakeFirst());
    if (totpRow?.enabled) {
      if (!totp) return reply.status(200).send({ requires_2fa: true });
      if (!verifyTotp(totpRow.secret, totp)) {
        return reply.status(403).send({ error: 'Invalid authentication code' });
      }
    }

    return { success: true };
  });
}
