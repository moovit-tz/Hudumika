import { loginEmail } from '../lib/login-email.js';
import { sql } from 'kysely';
import crypto from 'crypto';
import { dbPlatform, withTenant } from '../db/client.js';
import { hashPassword } from '../lib/password.js';
import { emitDomainEvent } from './domain-events.service.js';
import { PaymentsIntegration } from '../integrations/payments.js';
import { PaymentGateway } from '../integrations/payment-gateway.js';
import { GLService } from './gl.service.js';
import { addProductSubscription } from './subscription-billing.service.js';
import { DefaultWorkflowService } from './default-workflow.service.js';
import { computeAndRecordCommission } from './referral.service.js';
import { NotificationService } from './notification.service.js';
import { MailService } from './mail.service.js';
import { recordAuthEvent } from '../lib/audit-chain.js';
import { enforcePasswordPolicy } from '../lib/password-policy.js';
import { PrivacyPolicyService } from './privacy-policy.service.js';
import { IndustryRegistryService } from './industry-registry.service.js';
import { OrgModelService } from './org-model.service.js';
import { PERSONAL_EMAIL_DOMAINS, signupPackageAmount, type MatchedTenant, type JoinRequestInput, type JoinRequestSubmitResponse } from '@hudumika/types';
import type { OnboardingCompleteInput, OnboardingCompleteResponse, TenantPlan, JWTPayload } from '@hudumika/types';
import type { FastifyInstance } from 'fastify';

const PERSONAL_EMAIL_DOMAIN_SET = new Set(PERSONAL_EMAIL_DOMAINS);

function domainOf(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at === -1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return domain || null;
}

/**
 * Auto-join-by-domain: does an existing, active tenant already have real,
 * active staff on this same email domain? Personal-provider domains
 * (gmail.com etc.) never count as a match — they don't identify a company.
 * Matched against `users.email` directly (no schema for tenants to declare
 * their domain up front) so this reflects who's *actually* there, not a
 * self-reported claim.
 */
export async function findTenantByEmailDomain(email: string): Promise<MatchedTenant | null> {
  const domain = domainOf(email);
  if (!domain || PERSONAL_EMAIL_DOMAIN_SET.has(domain)) return null;

  const row = await dbPlatform.selectFrom('users as u')
    .innerJoin('tenants as t', 't.id', 'u.tenant_id')
    .select(['t.id', 't.name', 't.subdomain', 't.slug'])
    .where('u.active', '=', true)
    .where('t.active', '=', true)
    .where(sql<boolean>`lower(split_part(u.email, '@', 2)) = ${domain}`)
    .orderBy('t.created_at', 'asc')
    .executeTakeFirst();

  return row ? { id: row.id, name: row.name, subdomain: row.subdomain || row.slug } : null;
}

const RESERVED_SUBDOMAINS = new Set([
  'www', 'api', 'admin', 'app', 'mail', 'static', 'assets', 'cdn',
  'superadmin', 'support', 'help', 'blog', 'docs', 'status',
  // Workspaces live at {subdomain}.PLATFORM_BASE_DOMAIN, the same domain the
  // apps are served on ({app}.hudumika.com — apps/web/src/lib/appEntry.ts and
  // deploy/contabo/nginx). A workspace must never be able to claim one.
  'bliss', 'calendar', 'clearos', 'cloud', 'cms', 'complyos', 'contacts', 'crm',
  'developer', 'email', 'esign', 'finops', 'hudubi', 'hudufreight', 'lens',
  'nexushr', 'ondi', 'onsite', 'petti', 'pos', 'projects', 'safetracker', 'seal',
  'sms', 'studio', 'tasks', 'workspace', 'gereji', 'tuma', 'ngao', 'lexcore', 'zentra', 'pulse',
  'store', 'drive', 'notes', 'sign', 'travel', 'tracking', 'finance', 'hr',
  // The names the apps use on hudumika.com since the 2026-12-01 rename.
  'custodia', 'source',
  'ns1', 'ns2', 'smtp', 'imap', 'webmail', 'auth', 'login', 'sso', 'id',
]);

export class OnboardingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function slugifyBase(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'company';
}

/** Generates a slug unique against tenants.slug, appending -2, -3, ... on collision. */
async function uniqueSlug(name: string): Promise<string> {
  const base = slugifyBase(name);
  let candidate = base;
  let n = 2;
  while (await dbPlatform.selectFrom('tenants').select('id').where('slug', '=', candidate).executeTakeFirst()) {
    candidate = `${base}-${n}`;
    n++;
  }
  return candidate;
}

export function validateSubdomain(value: string): { ok: boolean; reason?: string } {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value)) {
    return { ok: false, reason: 'Must be 3-63 characters: lowercase letters, numbers, and hyphens only' };
  }
  if (RESERVED_SUBDOMAINS.has(value)) {
    return { ok: false, reason: 'This subdomain is reserved' };
  }
  return { ok: true };
}

export async function isSubdomainAvailable(value: string): Promise<boolean> {
  const existing = await dbPlatform.selectFrom('tenants').select('id').where('subdomain', '=', value).executeTakeFirst();
  return !existing;
}

export async function isEmailAvailable(email: string): Promise<boolean> {
  const existing = await dbPlatform.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
  return !existing;
}

/**
 * Auto-join-by-domain, request side. Deliberately NOT a silent auto-join —
 * this only ever queues a request a tenant admin has to actually approve
 * (see 380_tenant_join_requests.sql's header). Runs entirely on `dbPlatform`
 * like the rest of this file: there is no tenant session to open yet, the
 * requester isn't a member of anything until an admin says so.
 */
export async function createJoinRequest(input: JoinRequestInput): Promise<JoinRequestSubmitResponse> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();

  if (!name) throw new OnboardingError(400, 'Full name is required');
  if (!input.password || input.password.length < 8) {
    throw new OnboardingError(400, 'Password must be at least 8 characters');
  }
  if (!(await isEmailAvailable(email))) {
    throw new OnboardingError(409, 'An account with this email already exists');
  }

  // Re-derive the match from the email's own domain — the client-supplied
  // tenant_id is just the hint the UI already showed the requester, never
  // trusted on its own to decide whose queue this lands in.
  const matched = await findTenantByEmailDomain(email);
  if (!matched || matched.id !== input.tenant_id) {
    throw new OnboardingError(400, 'No matching workspace found for this email domain.');
  }

  // The target tenant's own password policy (Ondi ▸ Policies), not just the
  // 8-char floor above — a request that lands in a tenant with a stricter
  // policy configured must be held to it, same as every other password-set
  // path in auth.routes.ts.
  const policyCheck = await enforcePasswordPolicy(matched.id, input.password);
  if (!policyCheck.ok) {
    throw new OnboardingError(400, policyCheck.reason);
  }

  return submitJoinRequest(matched, name, email, hashPassword(input.password));
}

/**
 * Google/Microsoft sign-in on Ondi's own login (OndiLogin.tsx), for an email
 * with no active user yet. Deliberately narrower than the full onboarding
 * wizard: it can only ever land someone in an *existing* tenant whose real
 * staff already share this email's domain (findTenantByEmailDomain) — there
 * is no company name/subdomain/plan/payment to hand it a brand-new tenant
 * to create, and a federated identity is exactly as unverified as a typed
 * one for deciding that. `null` means no match, so the caller can send the
 * visitor to full signup instead — never a silent tenant creation.
 *
 * No password policy check: there is no user-supplied password to check —
 * the account is created sign-in-by-Google-only, secured by a random hash
 * nobody, including the eventual admin who approves it, ever sees or needs.
 * `enforcePasswordPolicy`'s complexity rules exist to keep a *typed*
 * password strong; they have nothing to check here.
 */
export async function createJoinRequestForFederatedIdentity(
  name: string, email: string,
): Promise<JoinRequestSubmitResponse | null> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim() || cleanEmail.split('@')[0];
  if (!(await isEmailAvailable(cleanEmail))) return null;

  const matched = await findTenantByEmailDomain(cleanEmail);
  if (!matched) return null;

  const randomPasswordHash = hashPassword(crypto.randomUUID() + crypto.randomUUID());
  return submitJoinRequest(matched, cleanName, cleanEmail, randomPasswordHash);
}

/** Full-SSO registration: an OAuth identity (Google/Microsoft/Apple) with
 *  no matching active account AND no existing tenant to join — genuinely a
 *  brand-new company. Rather than the plain 404 NO_MATCHING_WORKSPACE every
 *  other caller still gets, issues a short-lived signed ticket proving this
 *  identity was really verified, for the onboarding wizard to attach to
 *  POST /v1/onboarding/complete instead of a password. Phone/email OTP
 *  can't do this job — both require an existing tenant's own SMS gateway/
 *  mail sender to send through, which doesn't exist yet for someone who
 *  isn't registered. OAuth doesn't have that problem: Google/Microsoft/
 *  Apple already did the verifying, Hudumika never sends anything. */
export async function createSignupTicketForFederatedIdentity(
  fastify: FastifyInstance, name: string, email: string,
): Promise<{ signup_ticket: string; email: string; name: string } | null> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim() || cleanEmail.split('@')[0];
  if (!(await isEmailAvailable(cleanEmail))) return null;
  if (await findTenantByEmailDomain(cleanEmail)) return null; // handled by the join-request path instead

  const signup_ticket = fastify.jwt.sign(
    { typ: 'onboarding_signup', email: cleanEmail, name: cleanName } as any,
    { expiresIn: '15m' },
  );
  return { signup_ticket, email: cleanEmail, name: cleanName };
}

/**
 * Accepting a real HR staff invitation (hr_invitations — created by an
 * existing admin, a genuinely different case from the two functions above:
 * membership here comes from a specific, already-approved invite, not a
 * domain guess) via a verified Google/Microsoft/Apple identity instead of
 * a typed password. Unlike createSignupTicketForFederatedIdentity, this
 * never mints an intermediate ticket — the invite token itself already
 * proves authorization, so the moment the OAuth identity is confirmed to
 * be the exact email that was invited, the account is created and signed
 * in immediately, same as /auth/accept-invite's password path.
 *
 * The verified email MUST equal the invite's own email exactly — someone
 * invited as alice@acme.com can't accept using a verified bob@acme.com
 * identity just because they're both real Google accounts on the same
 * domain. That's a different, explicitly-reviewed case (join requests),
 * not this one.
 */
export async function acceptHrInviteForFederatedIdentity(
  inviteToken: string, verifiedEmail: string, verifiedName: string,
): Promise<{ ok: true; user: any } | { ok: false; status: number; error: string }> {
  const invite = await dbPlatform.selectFrom('hr_invitations').selectAll()
    .where('token', '=', inviteToken).executeTakeFirst();
  if (!invite) return { ok: false, status: 404, error: 'Invitation not found' };
  if (invite.status !== 'PENDING') return { ok: false, status: 400, error: 'Invitation is no longer valid' };
  if (new Date(invite.expires_at) < new Date()) {
    await withTenant(invite.tenant_id, trx => trx.updateTable('hr_invitations').set({ status: 'EXPIRED' })
      .where('id', '=', invite.id).where('tenant_id', '=', invite.tenant_id).execute());
    return { ok: false, status: 400, error: 'Invitation has expired' };
  }
  if (invite.email.trim().toLowerCase() !== verifiedEmail.trim().toLowerCase()) {
    return { ok: false, status: 403, error: `This invitation was sent to ${invite.email} — sign in with that exact account.` };
  }

  const cleanName = verifiedName.trim() || invite.email.split('@')[0];
  try {
    const { newUser } = await withTenant(invite.tenant_id, async (trx) => {
      // Flip PENDING -> ACCEPTED first, gated on status still being PENDING,
      // and check it actually touched a row. Two concurrent accepts of the
      // same invite (e.g. a double-click, or the provider popup firing
      // twice, or racing the password path in another tab) both pass the
      // plain status check above; only one of them can win this conditional
      // update, so only one ever creates a user.
      const flipped = await trx.updateTable('hr_invitations').set({ status: 'ACCEPTED' })
        .where('id', '=', invite.id).where('tenant_id', '=', invite.tenant_id).where('status', '=', 'PENDING')
        .executeTakeFirst();
      if (Number(flipped.numUpdatedRows ?? 0) === 0) {
        // statusCode, not a custom field — index.ts's global error handler
        // reads exactly this to pick the response status for a plain thrown
        // Error (see its own comment on that path).
        throw Object.assign(new Error('Invitation is no longer valid'), { statusCode: 400 });
      }

      // A genuine unique_violation here (users_email_tenant_unique, migration
      // 002 — this same invite already accepted via the password path in the
      // sliver between the update above and this insert) is a raw driver
      // error, not an application Error, so it's deliberately left
      // unhandled: index.ts's global handler already maps 23505 to a clean
      // 409 "That already exists." — duplicating that here would just be a
      // second, worse copy of the same mapping.
      const newUser = await trx.insertInto('users').values({
        tenant_id: invite.tenant_id,
        email: invite.email,
        // Random, never-shown — same reasoning as every other Ondi-verified
        // account this session: sign-in is Ondi-only going forward, so there
        // is no password for anyone to type, let alone one worth hashing a
        // real secret into.
        password_hash: hashPassword(crypto.randomBytes(32).toString('hex')),
        password_changed_at: new Date(),
        role: invite.role as any,
        name: cleanName,
        active: true,
      }).returningAll().executeTakeFirstOrThrow();

      await emitDomainEvent(trx, invite.tenant_id, {
        type: 'user.joined', sourceApp: 'auth', entityType: 'user', entityId: newUser.id, actorId: newUser.id,
        payload: { userId: newUser.id, name: newUser.name, email: newUser.email, role: newUser.role },
      });

      return { newUser };
    });

    return { ok: true, user: newUser };
  } catch (err: any) {
    if (typeof err?.statusCode === 'number') return { ok: false, status: err.statusCode, error: err.message };
    throw err;
  }
}

/** Shared by createJoinRequest and createJoinRequestForFederatedIdentity —
 *  the actual queue insert plus the admin notification (in-app + email).
 *  See createJoinRequest's own header for why this is a reviewed request,
 *  never a silent auto-join, regardless of which caller reached it. */
async function submitJoinRequest(
  matched: MatchedTenant, name: string, email: string, passwordHash: string,
): Promise<JoinRequestSubmitResponse> {
  let created;
  try {
    created = await dbPlatform.insertInto('tenant_join_requests').values({
      tenant_id: matched.id,
      name,
      email,
      password_hash: passwordHash,
    }).returningAll().executeTakeFirstOrThrow();
  } catch (err: any) {
    if (String(err.message || '').includes('idx_tenant_join_requests_pending_email')) {
      throw new OnboardingError(409, 'A join request for this email is already pending review.');
    }
    throw err;
  }

  // Same MGMT-role convention as comply-renewal.job.ts's notifyComplyManagers
  // — every admin-capable user in the target tenant hears about it, in-app
  // and by email. ondi_org_access_requests (the closest existing precedent
  // for a request/approve queue) ships with no notification at all;
  // deliberately not repeating that gap here.
  const admins = await dbPlatform.selectFrom('users')
    .select(['id', 'email'])
    .where('tenant_id', '=', matched.id)
    .where('role', 'in', ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER'])
    .where('active', '=', true)
    .execute();

  await recordAuthEvent(matched.id, null, 'join_request_submitted', {
    metadata: { request_id: created.id, email, requester_name: name },
  });

  const link = '/ondi/users?tab=join-requests';
  await Promise.all(admins.map(async (a) => {
    await NotificationService.createNotification({
      tenantId: matched.id, userId: a.id, app: 'ondi', type: 'join_request',
      title: 'New workspace join request',
      message: `${name} (${email}) wants to join ${matched.name}.`,
      link, entityType: 'tenant_join_request', entityId: created.id, entityLabel: email,
    });
    if (a.email) await MailService.enqueueTemplated(matched.id, 'onboarding.join_request', a.email, {
      requesterName: name, requesterEmail: email, tenantName: matched.name, link,
    }, 'onboarding').catch(() => { });
  }));

  return { success: true, tenant_name: matched.name };
}

// Signup is a platform-level duplicate check, before a tenant exists. Only a
// boolean leaves this boundary; private CRM records are never returned.
export async function isCompanyEntityAvailable(name: string, country: string): Promise<boolean> {
  const normalized = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const [customer, tenant] = await Promise.all([
    dbPlatform.selectFrom('customers').select('id')
      .where(sql<string>`lower(regexp_replace(trim(name), '\\s+', ' ', 'g'))`, '=', normalized)
      .where('deleted_at', 'is', null)
      .where(eb => eb.or([eb('country', 'is', null), eb('country', '=', ''), eb('country', '=', country)]))
      .executeTakeFirst(),
    dbPlatform.selectFrom('tenants').select('id')
      .where(sql<string>`lower(regexp_replace(trim(name), '\\s+', ' ', 'g'))`, '=', normalized)
      .executeTakeFirst(),
  ]);
  return !customer && !tenant;
}

export class OnboardingService {
  static async completeOnboarding(
    fastify: FastifyInstance,
    input: OnboardingCompleteInput,
    // Hosted-checkout onboarding (billing-webhooks.routes.ts's pending_signups
    // finalization): by the time this runs, payment has already been
    // verified directly with the gateway, and the password was already
    // hashed when the pending_signups row was written (never store a
    // plaintext password, even transiently) — skipPaymentGate bypasses the
    // 501/simulateCharge block entirely rather than re-deciding anything.
    opts: { skipPaymentGate?: boolean; passwordAlreadyHashed?: boolean; realTxRef?: string; verifiedPayment?: { amount: number; currency: string } } = {},
  ): Promise<OnboardingCompleteResponse> {
    const email = input.account.email.trim().toLowerCase();
    if (!(await isCompanyEntityAvailable(input.company.name, input.company.country || ''))) {
      throw new OnboardingError(409, 'This entity already exists in Hudumika. Contact your workspace administrator for access.');
    }

    if (!(await isEmailAvailable(email))) {
      throw new OnboardingError(409, 'An account with this email already exists');
    }

    const subCheck = validateSubdomain(input.subdomain);
    if (!subCheck.ok) {
      throw new OnboardingError(400, subCheck.reason || 'Invalid subdomain');
    }
    if (!(await isSubdomainAvailable(input.subdomain))) {
      throw new OnboardingError(409, 'This subdomain is already taken');
    }

    const currentPrivacyPolicy = await PrivacyPolicyService.currentVersion();
    if (!input.privacy_acknowledgement.acknowledged || input.privacy_acknowledgement.policy_version_id !== currentPrivacyPolicy.id) {
      throw new OnboardingError(409, 'Please review and acknowledge the current Privacy Policy before creating your workspace');
    }

    const pkg = await dbPlatform.selectFrom('packages').selectAll()
      .where('code', '=', input.package_code)
      .where('is_active', '=', true)
      .executeTakeFirst();
    if (!pkg) {
      throw new OnboardingError(400, 'Selected package is not available');
    }

    const amount = opts.verifiedPayment?.amount ?? signupPackageAmount(pkg, input.billing_cycle);
    const currency = opts.verifiedPayment?.currency ?? pkg.currency ?? 'USD';

    // opts.realTxRef: the actual Flutterwave transaction reference, already
    // verified directly with the gateway before this function was ever
    // called (billing-webhooks.routes.ts's pending_signups finalization) —
    // stands in for the simulator's tx_ref below on that path.
    let charge: { success: boolean; tx_ref: string; error?: string } = { success: true, tx_ref: opts.realTxRef ?? '' };
    if (!opts.skipPaymentGate) {
      // When a real Flutterwave gateway is configured and there's actually
      // something to charge, the signup must go through hosted checkout
      // (onboarding.routes.ts's POST /checkout) instead of this direct path.
      // amount === 0 (e.g. workspace-free) always skips this — there's
      // nothing to pay regardless of whether a gateway is configured.
      if (amount > 0 && PaymentGateway.isConfigured()) {
        throw new OnboardingError(501, 'This signup requires hosted checkout. Use POST /v1/onboarding/checkout instead.');
      }
      charge = PaymentsIntegration.simulateCharge(amount, input.payment);
      if (!charge.success) {
        throw new OnboardingError(402, charge.error || 'Payment was declined');
      }
    }

    // A stale or mistyped ?ref= link is never a signup error — it's just
    // silently not a referral. Resolved against a real, active tenant's
    // slug only; matched here rather than trusted from the client.
    let referredByTenantId: string | null = null;
    if (input.referral_code) {
      const referrer = await dbPlatform.selectFrom('tenants').select('id')
        .where('slug', '=', input.referral_code.trim().toLowerCase())
        .where('active', '=', true)
        .executeTakeFirst();
      referredByTenantId = referrer?.id ?? null;
    }

    const now = new Date();
    const slug = await uniqueSlug(input.company.name);

    const { tenant, admin } = await dbPlatform.transaction().execute(async (trx) => {
      const entityKey = input.company.name.trim().replace(/\s+/g, ' ').toLowerCase();
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${entityKey}, 0))`.execute(trx);
      if (!(await isCompanyEntityAvailable(input.company.name, input.company.country || ''))) {
        throw new OnboardingError(409, 'This entity already exists in Hudumika. Contact your workspace administrator for access.');
      }
      const founderDomain = domainOf(email);
      const tenant = await trx.insertInto('tenants').values({
        name: input.company.name,
        slug,
        subdomain: input.subdomain,
        plan: pkg.code as TenantPlan,
        active: true,
        referred_by_tenant_id: referredByTenantId,
        founder_personal_email_domain: founderDomain && PERSONAL_EMAIL_DOMAIN_SET.has(founderDomain) ? founderDomain : null,
        onboarding_journey: input.onboarding_journey ?? null,
        // Was never set here at all — every signup silently got the column's
        // 'monthly' default regardless of what was picked on the Package
        // step, so an "annual" signup was actually billed monthly forever
        // (computePlanAmount reads tenants.billing_cycle, not the one-time
        // platform_transactions row from the signup payment).
        billing_cycle: input.billing_cycle,
        billing_anniversary_day: Math.min(now.getUTCDate(), 28),
        created_at: now,
        updated_at: now,
      }).returningAll().executeTakeFirstOrThrow();

      await sql`SELECT set_config('app.tenant_id', ${tenant.id}, true)`.execute(trx);

      // Give the new tenant the same tenant_product_subscriptions row that
      // migration 683 backfilled for every pre-existing tenant, so a tenant
      // created today is never missing the record a tenant created
      // yesterday has. hudumika_business is always seeded (migration 682);
      // if it's ever missing, skip rather than fail signup over it.
      const businessProduct = await trx.selectFrom('commercial_products')
        .select('id').where('product_key', '=', 'hudumika_business').executeTakeFirst();
      if (businessProduct) {
        await trx.insertInto('tenant_product_subscriptions').values({
          tenant_id: tenant.id,
          commercial_product_id: businessProduct.id,
          package_code: pkg.code,
          status: 'active',
          started_at: now,
          created_at: now,
          updated_at: now,
        }).execute();
      }

      // Standalone-product signup ("just SEAL, no Hudumika Business"):
      // package_code is 'workspace-free' (migration 692) and these are the
      // products to subscribe to immediately. Reuses addProductSubscription
      // as-is — same server-resolved pricing, same standalone_purchasable/
      // readiness_state enforcement as any other product purchase. A bad
      // product key fails the whole signup (same all-or-nothing guarantee
      // as every other step in this transaction), not a partial signup.
      for (const productKey of input.initial_products ?? []) {
        await addProductSubscription(trx, tenant.id, productKey, undefined, now);
      }

      await GLService.seedChartOfAccounts(trx, tenant.id);

      const admin = await trx.insertInto('users').values({
        tenant_id: tenant.id,
        email,
        password_hash: opts.passwordAlreadyHashed ? input.account.password! : hashPassword(input.account.password!),
        role: 'TENANT_ADMIN',
        name: input.account.name,
        active: true,
        created_at: now,
        updated_at: now,
      }).returningAll().executeTakeFirstOrThrow();

      await PrivacyPolicyService.acknowledge(
        tenant.id,
        admin.id,
        currentPrivacyPolicy.id,
        'registration',
        input.privacy_acknowledgement.locale,
        trx,
      );

      // Every new tenant starts with the platform default workflows (Sea/Air/
      // Road/Sea-transit) — same footing as the seeded chart of accounts above.
      await DefaultWorkflowService.seedForTenant(trx, tenant.id, admin.id);

      if (input.configuration.hq_city) {
        await trx.insertInto('locations').values({
          tenant_id: tenant.id,
          name: 'Head Office',
          code: 'HQ',
          type: 'OFFICE',
          city: input.configuration.hq_city,
          country: input.configuration.hq_country ?? '',
          created_at: now,
        }).execute();
      }

      await trx.insertInto('tenant_settings').values({
        tenant_id: tenant.id,
        settings: JSON.stringify({
          timezone: input.configuration.timezone,
          currency: input.configuration.currency,
        }),
        created_at: now,
        updated_at: now,
      }).execute();

      await trx.insertInto('platform_transactions').values({
        tenant_id: tenant.id,
        package_code: pkg.code,
        billing_cycle: input.billing_cycle,
        amount,
        currency,
        method: input.payment.method,
        status: 'completed',
        tx_ref: charge.tx_ref,
        payer_name: input.payment.card_holder ?? input.account.name,
        card_last4: input.payment.card_number ? input.payment.card_number.replace(/\s/g, '').slice(-4) : null,
        mobile_number: input.payment.mobile_number ?? null,
        created_at: now,
      }).execute();

      return { tenant, admin };
    });

    if (referredByTenantId) {
      // Referral tracking must never block a real signup that already
      // succeeded — a commission that fails to record is a bug to fix, not
      // a reason to fail the account creation that already happened.
      computeAndRecordCommission(tenant.id, amount, currency, charge.tx_ref, input.payment.mobile_number ?? null)
        .catch(err => fastify.log.error(err, 'Failed to record referral commission'));
    }

    const requestedIndustries = Array.isArray(input.company.industries) && input.company.industries.length
      ? input.company.industries
      : input.company.industry ? [input.company.industry] : [];

    if (requestedIndustries.length > 0) {
      // Auto-activate all chosen industries for the new tenant.
      // The first / primary industry gets is_primary = true. Non-blocking.
      Promise.all(requestedIndustries.map(async (rawKey, idx) => {
        const resolved = await IndustryRegistryService.resolveKey(rawKey);
        if (resolved) {
          const isPrimary = (input.company.industry ? resolved === input.company.industry : idx === 0);
          await OrgModelService.activateTenantIndustry(tenant.id, admin.id, resolved, isPrimary);
        }
      })).catch(err => fastify.log.error(err, 'Failed to activate industries for new tenant'));
    }

    const payload: Omit<JWTPayload, 'iat' | 'exp'> = {
      sub: admin.id,
      tenant_id: tenant.id,
      role: admin.role as JWTPayload['role'],
      email: loginEmail(admin),
      name: admin.name,
    };
    const accessToken = fastify.jwt.sign(payload as any);

    return {
      access_token: accessToken,
      refresh_token: accessToken,
      expires_in: 7 * 24 * 60 * 60,
      user: {
        id: admin.id,
        tenant_id: admin.tenant_id,
        email: loginEmail(admin),
        role: admin.role as JWTPayload['role'],
        name: admin.name,
        phone: admin.phone || undefined,
        location_id: admin.location_id || undefined,
        active: admin.active,
        created_at: admin.created_at.toISOString(),
        updated_at: admin.updated_at.toISOString(),
      },
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        subdomain: tenant.subdomain || tenant.slug,
        plan: tenant.plan as TenantPlan,
      },
    };
  }
}
