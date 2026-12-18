import React, { useEffect, useState } from 'react';
import { useSearchParams } from '../lib/router.js';
import { apiFetch, csrfToken } from '../lib/api.js';
import { TRUSTED_ONDI_ISSUERS } from '../lib/appEntry.js';
import { describeScopes, type ScopePermission } from '../lib/ondiScopes.js';
import { useAuth } from '../hooks/useAuth.js';
import { Icon } from '../components/Icon.js';
import { OndiLogo } from '../components/OndiLogo.js';
import { ConnectedAppLogo } from '../components/ConnectedAppLogo.js';
import { CompanyAvatar, PersonAvatar } from '../components/PersonAvatar.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { Button } from '../components/ui/button.js';
import { FeaturedIcon } from '../components/ui/featured-icon.js';
import { Spinner } from '../components/ui/spinner.js';
import './OndiAuthorize.css';

interface AuthorizeInfo {
  client: { client_id: string; name: string; logo_url: string | null; first_party: boolean };
  account: { id: string; name: string; email: string } | null;
  workspace: string | null;
  scopes: string[];
  scope_descriptions: Record<string, string>;
  auto_approve: boolean;
}

/** The site the browser goes back to; the server has already checked it belongs to the app. */
function hostOf(url: string): string {
  try { return new URL(url).host || new URL(url).protocol; } catch { return ''; }
}

/** One permission: what it allows, its details on request, and a box to grant it (sign-in has none). */
const PermissionRow: React.FC<{
  permission: ScopePermission; checked: boolean; disabled: boolean; onChange: (on: boolean) => void;
}> = ({ permission: p, checked, disabled, onChange }) => {
  const [open, setOpen] = useState(false);
  const id = `ondi-perm-${p.key.replace(/[^a-z0-9]/gi, '-')}`;
  return (
    <li className="ondi-consent-perm">
      <Icon name={p.icon} size={20} />
      <div className="ondi-consent-perm-text">
        <label htmlFor={p.required ? undefined : id}>{p.title}.</label>{' '}
        {p.details.length > 0 && (
          <button type="button" className="ondi-consent-more" aria-expanded={open} aria-controls={`${id}-details`} onClick={() => setOpen(o => !o)}>
            {open ? 'Hide access details' : 'See access details'}
          </button>
        )}
        {open && <div id={`${id}-details`} className="ondi-consent-details">{p.details.map(d => <p key={d}>{d}</p>)}</div>}
        {p.required && <span className="ondi-consent-required">Needed to sign in</span>}
      </div>
      {p.required
        ? <Icon name="lock" size={16} className="ondi-consent-lock" label="Always shared" />
        : <Checkbox id={id} className="ondi-consent-box" checked={checked} disabled={disabled} onCheckedChange={v => onChange(v === true)} />}
    </li>
  );
};

/**
 * Ondi's OAuth/OIDC consent screen (M6) — reachable at /ondi/authorize,
 * the `authorization_endpoint` the discovery document advertises. Requires
 * an existing Hudumika session (a full page, outside every app shell
 * and the customer portal) — a client redirecting a signed-out browser
 * here lands on the ordinary login screen first, same as any other
 * protected route in this app.
 *
 * Reused as-is for the standalone Ondi issuer (apps/api/src/
 * ondi-standalone-server.ts, port 3010 in dev): that process has no React
 * app of its own to render a consent screen with, so it 302s the browser
 * here with an extra `api_base` query param instead of rebuilding this
 * page. When present AND listed in lib/appEntry.ts's TRUSTED_ONDI_ISSUERS,
 * authorize/info and authorize/approve are called against that origin
 * directly (plain fetch, credentials:'include') rather than through
 * apiFetch's relative path + vite-proxy-to-3001 path — the session cookie
 * is host-scoped (port doesn't factor into cookie matching) and that
 * issuer's own CORS allowlist already permits this web origin with
 * credentials (lib/oidc.ts / ondi-standalone-server.ts), so the same
 * signed-in session authenticates there with no extra login step.
 *
 * api_base is validated against that fixed allowlist, never trusted as
 * given: this call attaches the CSRF token and the approve response's
 * redirect_url goes straight to window.location.href, so an unvalidated
 * value would let any crafted link turn this real, trusted consent page
 * into an open-redirect/phishing proxy pointed at an attacker's server. An
 * untrusted value is treated exactly like no api_base at all (falls back
 * to the normal relative apiFetch path, which only ever talks to the
 * embedded server through the vite proxy), not an error — the common
 * case (no one has tampered with the link) still works.
 */
export const OndiAuthorize: React.FC = () => {
  const [params] = useSearchParams();
  const { user, logout } = useAuth();
  const [state, setState] = useState<'loading' | 'consent' | 'redirecting' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<AuthorizeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  /** Permission lines the person ticked. Nothing beyond sign-in is shared until they do. */
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const requestedApiBase = params.get('api_base') || '';
  const apiBase = TRUSTED_ONDI_ISSUERS.has(requestedApiBase) ? requestedApiBase : '';
  const query = Object.fromEntries(params.entries());
  delete (query as Record<string, string>).api_base;
  const authorizeParams = new URLSearchParams(query).toString();

  async function callApi<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
    if (!apiBase) return apiFetch<T>(path, opts);
    // apiFetch (lib/api.ts) attaches this same X-CSRF-Token header on every
    // cookie-authenticated write, read from the non-httpOnly hudumika_csrf
    // cookie (double-submit pattern, middleware/csrf.ts) — the standalone
    // issuer's authenticate() preHandler is the exact same shared code, so
    // it enforces the same check; a plain fetch without this header would
    // 403 on authorize/approve.
    const csrf = csrfToken();
    const res = await fetch(`${apiBase}${path}`, {
      ...opts, credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...(opts.headers ?? {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error || `Request failed (HTTP ${res.status})`);
    return body;
  }

  useEffect(() => {
    if (!query.client_id || !query.redirect_uri) {
      setState('error'); setError('This sign-in link is missing required parameters.');
      return;
    }
    callApi(`/v1/ondi/oauth/authorize/info?${authorizeParams}`)
      .then(async res => {
        setInfo(res);
        if (res.auto_approve) {
          const approveRes = await callApi('/v1/ondi/oauth/authorize/approve', { method: 'POST', body: JSON.stringify(query) });
          setState('redirecting');
          window.location.href = approveRes.redirect_url;
        } else {
          setState('consent');
        }
      })
      .catch(err => { setState('error'); setError(err.message === 'invalid_scope' ? 'This app asked for access it is not allowed to have. Contact the app’s support team.' : err.message || 'Could not start sign-in.'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function allow() {
    setBusy(true);
    try {
      const granted_scopes = permissions.filter(p => p.required || picked.has(p.key)).flatMap(p => p.scopes);
      const res = await callApi('/v1/ondi/oauth/authorize/approve', { method: 'POST', body: JSON.stringify({ ...query, granted_scopes }) });
      setState('redirecting');
      window.location.href = res.redirect_url;
    } catch (err: any) {
      setState('error'); setError(err.message || 'Could not complete sign-in.');
    } finally { setBusy(false); }
  }

  function deny() {
    if (!query.redirect_uri) return;
    const url = new URL(query.redirect_uri);
    url.searchParams.set('error', 'access_denied');
    if (query.state) url.searchParams.set('state', query.state);
    window.location.href = url.toString();
  }

  const permissions = info ? describeScopes(info.scopes, info.scope_descriptions) : [];
  const optional = permissions.filter(p => !p.required);
  const allPicked = optional.length > 0 && optional.every(p => picked.has(p.key));
  const somePicked = optional.some(p => picked.has(p.key));
  const pick = (key: string, on: boolean) => setPicked(prev => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next; });
  const returnHost = hostOf(query.redirect_uri ?? '');

  return (
    <div className="ondi-consent">
      <section className="ondi-consent-card" data-state={state} aria-busy={state === 'loading' || state === 'redirecting'}>
        <div className="ondi-consent-bar">
          <OndiLogo size={20} />
          <span>Sign in with Ondi</span>
        </div>

        {(state === 'loading' || state === 'redirecting') && (
          <div className="ondi-consent-status" role="status">
            <Spinner />
            <p>{state === 'redirecting' ? `Taking you back to ${info?.client.name ?? 'the app'}…` : 'Checking the request…'}</p>
          </div>
        )}

        {state === 'error' && (
          <div className="ondi-consent-status" role="alert">
            <FeaturedIcon variant="error" size="lg"><Icon name="alertCircle" size={22} /></FeaturedIcon>
            <h1>Can’t continue</h1>
            <p>{error}</p>
          </div>
        )}

        {state === 'consent' && info && (
          <div className="ondi-consent-body">
            <div className="ondi-consent-who">
              {info.client.first_party
                ? <ConnectedAppLogo isFirstParty clientId={info.client.client_id} logoUrl={info.client.logo_url} size={56} />
                : <CompanyAvatar name={info.client.name} logoUrl={info.client.logo_url} size={56} shape="square" />}
              <h1><span>{info.client.name}</span> wants access to your Hudumika account</h1>
              {info.account && (
                <div className="ondi-consent-account">
                  <PersonAvatar userId={info.account.id} name={info.account.name} size={36} hideStatus />
                  <div>
                    <strong>{info.account.email}</strong>
                    {info.workspace && <span>{info.workspace}</span>}
                  </div>
                </div>
              )}
              {/* Signing out returns to this same request after the next sign-in. */}
              <Button type="button" variant="link" size="sm" className="ondi-consent-switch" onClick={logout} disabled={busy}>
                Use another account
              </Button>
            </div>

            <div className="ondi-consent-ask">
              <h2>{optional.length > 0 ? <>Select what <span>{info.client.name}</span> can access</> : <>This will allow <span>{info.client.name}</span> to:</>}</h2>
              {optional.length > 1 && (
                <div className="ondi-consent-all">
                  <Checkbox id="ondi-perm-all" className="ondi-consent-box" checked={allPicked ? true : somePicked ? 'indeterminate' : false} disabled={busy}
                    onCheckedChange={() => setPicked(allPicked ? new Set() : new Set(optional.map(p => p.key)))} />
                  <label htmlFor="ondi-perm-all">Select all</label>
                </div>
              )}
              <ul className="ondi-consent-list">
                {permissions.map(p => (
                  <PermissionRow key={p.key} permission={p} checked={picked.has(p.key)} disabled={busy} onChange={on => pick(p.key, on)} />
                ))}
              </ul>

              <h2>Make sure you trust {info.client.name}</h2>
              <p className="ondi-consent-note">
                {info.client.first_party ? `${info.client.name} is a Hudumika app. ` : `${info.client.name} is not made by Hudumika. `}
                It can only do what your own role allows.
                {user?.role !== 'CUSTOMER' && <> You can remove access at any time in <a href="/ondi/personal/apps" target="_blank" rel="noreferrer">Authorized apps</a>.</>}
                {returnHost && <> Next, you’ll go to <strong>{returnHost}</strong>.</>}
              </p>

              <div className="ondi-consent-actions">
                <Button type="button" variant="outline" onClick={deny} disabled={busy}>Cancel</Button>
                <Button type="button" onClick={allow} loading={busy} loadingText="Continuing…">Continue</Button>
              </div>
            </div>
          </div>
        )}
      </section>
      <footer className="ondi-consent-footer">
        <a href="/help" target="_blank" rel="noreferrer">Help</a>
        <a href="/privacy" target="_blank" rel="noreferrer">Privacy</a>
        <a href="/terms" target="_blank" rel="noreferrer">Terms</a>
      </footer>
    </div>
  );
};

export default OndiAuthorize;
