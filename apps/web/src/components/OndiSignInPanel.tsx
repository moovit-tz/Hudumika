import { useLocale } from '../hooks/useLocale.js';
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from '../lib/router.js';
import { startAuthentication } from '@simplewebauthn/browser';
import { useAuth } from '../hooks/useAuth.js';
import { Icon } from './Icon.js';
import { Button } from './ui/button.js';
import { apiFetch, BASE_URL } from '../lib/api.js';
import { GoogleSignInButton } from './GoogleSignInButton.js';
import { AppleSignInButton } from './AppleSignInButton.js';
import { Tip } from './ui/tooltip.js';
import type { FederatedSignupTicket } from '@hudumika/types';
import { noteSignInMethod, type KnownAccount } from '../lib/knownAccounts.js';
import { CompanyAvatar } from './PersonAvatar.js';
import type { WorkspaceChoice } from '../hooks/useAuth.js';

const METHOD_META: Record<'phone' | 'totp' | 'passkey' | 'magic-link' | 'company-sso', { icon: 'phone' | 'shield' | 'fingerprint' | 'mail' | 'building'; label: string }> = {
  'phone':       { icon: 'phone',       label: 'Sign in with a phone code' },
  'totp':        { icon: 'shield',      label: 'Sign in with an authenticator app' },
  'passkey':     { icon: 'fingerprint', label: 'Sign in with a passkey' },
  'magic-link':  { icon: 'mail',        label: 'Sign in with an email link' },
  'company-sso': { icon: 'building',    label: "Sign in with your company's SSO" },
};

// Off for now, by request — the plan is to bring passkey sign-in back once
// it can be offered platform-wide (every app's own login, not just Ondi's),
// rather than only here. The whole flow underneath (submitPasskey,
// requestPasskeyLoginOptions/verifyPasskeyLogin in useAuth.tsx, the real
// WebAuthn ceremony) is untouched — this only hides the entry point, so
// flipping it back to `true` is the entire re-enable.
const PASSKEY_LOGIN_ENABLED = false;
// Same story, same pattern — off until needed. sendMagicLink,
// requestMagicLink in useAuth.tsx, and the real /v1/ondi/auth/magic-link/*
// backend are all untouched; only this entry point is hidden.
const MAGIC_LINK_LOGIN_ENABLED = false;
// By direct request: the login picker was showing too many competing
// options (phone pill, "more ways" reveal with authenticator/Microsoft/
// Apple) and a user trying to sign in with Google ended up clicking the
// wrong secondary option by mistake. Login still offers exactly these two
// primary buttons — Google and (below) company SSO — same
// hide-the-entry-point-keep-the-flow pattern as PASSKEY_LOGIN_ENABLED/
// MAGIC_LINK_LOGIN_ENABLED above: requestOtpLogin/verifyOtpLogin and
// submitTotpCredentials/submitTotp are untouched, just unreachable from
// the UI until one of these flips back to true.
const PHONE_LOGIN_ENABLED = false;
const TOTP_LOGIN_ENABLED = false;
// Company SSO is a real, first-class sign-in option for registered
// workspaces: any tenant can configure its own SAML identity provider through
// the guided setup wizard at Ondi ▸ SSO (OndiSSO.tsx →
// POST/PATCH /v1/ondi/sso-providers), and /v1/ondi/auth/saml/lookup
// resolves an entered email against every tenant that actually has an
// enabled provider before redirecting anywhere. If no provider is configured,
// the form explains how to enable it instead of pretending a redirect exists.
const COMPANY_SSO_LOGIN_ENABLED = true;
// Keep this list in sync with the buttons rendered in the sign-in chooser.
const VISIBLE_METHODS = (Object.keys(METHOD_META) as Array<keyof typeof METHOD_META>)
  .filter(key => key !== 'passkey' || PASSKEY_LOGIN_ENABLED)
  .filter(key => key !== 'magic-link' || MAGIC_LINK_LOGIN_ENABLED)
  .filter(key => key !== 'totp' || TOTP_LOGIN_ENABLED)
  .filter(key => key !== 'company-sso' || COMPANY_SSO_LOGIN_ENABLED);
// Phone is its own primary pill (the idle view's second CTA, alongside
// Google) and company-sso is its own primary button right next to Google
// (below) — neither belongs a second time as one more icon in the
// secondary "more ways to sign in" row.
const SECONDARY_METHODS = VISIBLE_METHODS.filter(key => key !== 'phone' && key !== 'company-sso');
interface OndiSignInPanelProps {
  /** 'login' (default): the platform's own phone-OTP/authenticator/passkey/
   *  company-SSO methods — no Google, by explicit product decision (a
   *  separate federated option read as competing with "sign in with Ondi"
   *  rather than being part of it). 'signup': brand-new workspace creation
   *  — Google verifies a new administrator; company SSO is reserved for
   *  people joining an already-registered workspace.
   *  Phone-OTP/
   *  magic-link/authenticator all require an existing tenant's own SMS
   *  gateway/mail sender to verify through, which doesn't exist yet for
   *  someone who isn't registered. Google OAuth verifies the initial
   *  administrator without requiring an existing workspace. */
  intent?: 'login' | 'signup';
  /** Optional second signup choice, displayed beside Google in the provider row. */
  signupEmailAction?: React.ReactNode;
  /** signup intent only: fires when Google verified a real
   *  identity with no existing Hudumika account and no company to join —
   *  genuinely new. The host (StepAccount) carries this into company-
   *  details collection instead of a password field. */
  onSignupTicket?: (ticket: FederatedSignupTicket) => void;
  /** login intent only: an account picked on "Choose an account". Opens the way it last signed in. */
  account?: KnownAccount | null;
}

/**
 * Ondi's actual method picker and sign-in forms — Google/phone pills, the
 * "more ways to sign in" reveal (authenticator/company SSO/Microsoft), and
 * every mode's form (phone+OTP, email+authenticator-code, passkey, magic
 * link, company SSO). Pulled out of OndiLogin.tsx (the dedicated /ondi/login
 * page) so the *identical* picker can also render inline — as the "Ondi" tab
 * on the plain Login page, and (intent="signup") on the onboarding wizard's
 * own Account step — without three copies of this state machine drifting
 * apart. Only the page-level chrome (theme toggle, the centered icon/
 * headline, the closing "sign in with password instead" links) stays with
 * each host; this component is just the picker + its own error/info
 * feedback.
 *
 * Every LOGIN mode lands on the same session /auth/login issues and always
 * finishes by navigating to '/', regardless of which page is currently
 * hosting it. SIGNUP intent never creates a session itself — see
 * onSignupTicket above.
 */
export function OndiSignInPanel({ intent = 'login', onSignupTicket, signupEmailAction, account = null }: OndiSignInPanelProps) {
  const { t } = useLocale();
  const { login, requestOtpLogin, verifyOtpLogin, requestMagicLink, requestPasskeyLoginOptions, verifyPasskeyLogin, loginWithGoogle, loginWithMicrosoft, loginWithApple } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnTo = searchParams.get('returnTo') || '/';
  const isSignup = intent === 'signup';

  // null = the idle "choose how to sign in" view (the two pills); set once
  // a method is actually picked.
  const [mode, setMode] = useState<'phone' | 'totp' | 'passkey' | 'magic-link' | 'company-sso' | null>(null);
  const [showMoreMethods, setShowMoreMethods] = useState(false);

  // Phone + OTP
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [resendIn, setResendIn] = useState(0);

  // Email + authenticator (real password+authenticator-code 2FA — the same
  // /auth/login mechanism the plain password Login page uses, not a
  // separate passwordless check. See submitTotpCredentials below.)
  const [email, setEmail] = useState('');
  const [totpPassword, setTotpPassword] = useState('');
  const [showTotpPassword, setShowTotpPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');

  // Passkey
  const [passkeyEmail, setPasskeyEmail] = useState('');

  // Email magic link
  const [magicEmail, setMagicEmail] = useState('');
  const [magicLinkSent, setMagicLinkSent] = useState(false);

  // Company SSO (SAML)
  const [ssoEmail, setSsoEmail] = useState('');
  const [ssoChecking, setSsoChecking] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // Set only for the login-intent NO_MATCHING_WORKSPACE case — renders a
  // real "create a workspace instead" link rather than leaving it as a
  // dead-end text hint (the gap this session's own audit flagged: the
  // provider sign-in actually works, there's just nowhere to go from here).
  const [noWorkspaceFound, setNoWorkspaceFound] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn(s => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // ondi-saml.routes.ts's /acs redirects failures here as ?samlError=1 (it
  // has no JS context of its own to show an error from) — only ever present
  // when this panel is hosted on /ondi/login, but harmless to check
  // regardless of host. Same "drop the marker once consumed" pattern as
  // Login.tsx's own ?expired=.
  useEffect(() => {
    if (searchParams.get('samlError')) {
      if (!isSignup && COMPANY_SSO_LOGIN_ENABLED) {
        setMode('company-sso');
        setError("Your company sign-on didn't complete. Try again, or check with your IT administrator.");
      }
      setSearchParams(params => { params.delete('samlError'); return params; }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vite Fast Refresh preserves component state across edits. If an admin
  // disables Company SSO while this form is open, the stale mode must not
  // leave users on a dead-end lookup screen that no longer has a provider.
  useEffect(() => {
    if (!COMPANY_SSO_LOGIN_ENABLED && mode === 'company-sso') {
      setMode(null);
      setError(null);
      setInfo(null);
      setSsoEmail('');
    }
  }, [mode]);

  const sendCode = async () => {
    if (!phone.trim()) { setError('Enter your phone number.'); return; }
    setError(null); setInfo(null); setLoading(true);
    try {
      const res = await requestOtpLogin(phone.trim());
      setOtpSent(true);
      setInfo(res.message || 'A sign-in code was sent by SMS.');
      setResendIn(30);
    } catch (err: any) {
      setError(err.message || 'Could not send the code. Try again.');
    } finally { setLoading(false); }
  };

  const submitOtp = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (otpCode.trim().length !== 6) { setError('Enter the 6-digit code.'); return; }
    setError(null); setLoading(true);
    try {
      await verifyOtpLogin(phone.trim(), otpCode.trim());
      navigate(returnTo);
    } catch (err: any) {
      setError(err.message || 'Invalid or expired code.');
    } finally { setLoading(false); }
  };

  // Real password+authenticator-code 2FA — the exact same /auth/login
  // mechanism (useAuth's login()) the plain password Login page uses, not
  // a separate passwordless TOTP check. Step 1 is credentials; the code
  // step only appears once the server actually confirms this account has
  // 2FA enabled (requires_2fa) — asking for a code upfront on every
  // account would leak who has 2FA turned on before a password is even
  // checked. An account with no 2FA enabled at all just signs straight in
  // after step 1, same as the plain password form.
  const [totpStep, setTotpStep] = useState<'credentials' | 'code'>('credentials');
  const chosenEmail = !!account && account.method === 'password' && email === account.email;

  /** "Which workspace?": the sign-in proved who it is, and the email opens several workspaces. */
  const [workspacePick, setWorkspacePick] = useState<{ workspaces: WorkspaceChoice[]; go: (tenantId: string) => void } | null>(null);
  const chosenTenant = React.useRef<string | undefined>(undefined);

  const passwordSignIn = async () => {
    setError(null); setLoading(true);
    try {
      noteSignInMethod('password');
      const res = await login(email.trim(), totpPassword, undefined, chosenTenant.current);
      if ('requires_workspace' in res) {
        setWorkspacePick({ workspaces: res.workspaces, go: tenantId => { chosenTenant.current = tenantId; setWorkspacePick(null); void passwordSignIn(); } });
        return;
      }
      if ('requires_2fa_setup' in res) { navigate('/2fa-setup-required', { state: { setupToken: res.setup_token } }); return; }
      if ('requires_2fa' in res) { setTotpStep('code'); return; }
      navigate(returnTo);
    } catch (err: any) {
      setError(err.message || 'Invalid email or password.');
    } finally { setLoading(false); }
  };

  const submitTotpCredentials = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!email.trim() || !totpPassword) { setError('Enter your email and password.'); return; }
    chosenTenant.current = undefined;
    await passwordSignIn();
  };

  const submitTotp = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (totpCode.trim().length !== 6) { setError('Enter the 6-digit code.'); return; }
    setError(null); setLoading(true);
    try {
      const res = await login(email.trim(), totpPassword, totpCode.trim(), chosenTenant.current);
      if ('requires_2fa' in res || 'requires_workspace' in res) { setError('Invalid code. Try again.'); return; }
      navigate(returnTo);
    } catch (err: any) {
      setError(err.message || 'Invalid or expired code.');
    } finally { setLoading(false); }
  };

  const switchMode = (next: 'phone' | 'totp' | 'passkey' | 'magic-link' | 'company-sso' | null) => {
    setMode(next); setError(null); setInfo(null); setNoWorkspaceFound(false); setTotpStep('credentials'); setTotpPassword('');
  };

  // A chosen account opens straight at the way it signed in last time, with its email filled in.
  useEffect(() => {
    if (!account || isSignup) return;
    if (account.method === 'password') { switchMode('totp'); setEmail(account.email); }
    else if (account.method === 'sso') { switchMode('company-sso'); setSsoEmail(account.email); }
    else switchMode(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  const checkCompanySso = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!ssoEmail.trim()) { setError('Enter your work email.'); return; }
    setError(null); setInfo(null); setSsoChecking(true);
    try {
      const res = await apiFetch('/v1/ondi/auth/saml/lookup', {
        method: 'POST',
        body: JSON.stringify({ email: ssoEmail.trim() }),
      });
      if (res.found) {
        // A real cross-origin navigation to the IdP, not a fetch — SAML
        // can't be driven through the SPA's own request layer.
        noteSignInMethod('sso');
        window.location.href = `${BASE_URL}/v1/ondi/auth/saml/${res.providerId}/login`;
      } else {
        // Do not leave users at a dead-end or silently start a disabled auth
        // method. Return to supported sign-in choices and explain the missing
        // corporate federation setup.
        setInfo(t('onboarding.companySsoEmailFallback'));
        setMode(null);
        setSsoChecking(false);
      }
    } catch (err: any) {
      setError(err.message || 'Could not look up your company sign-on. Try again.');
      setSsoChecking(false);
    }
  };

  const sendMagicLink = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!magicEmail.trim()) { setError('Enter your email.'); return; }
    setError(null); setInfo(null); setLoading(true);
    try {
      const res = await requestMagicLink(magicEmail.trim());
      setMagicLinkSent(true);
      setInfo(res.message || 'If that email is registered, a sign-in link has been sent.');
    } catch (err: any) {
      setError(err.message || 'Could not send the link. Try again.');
    } finally { setLoading(false); }
  };

  const submitPasskey = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!passkeyEmail.trim()) { setError('Enter your email.'); return; }
    setError(null); setLoading(true);
    try {
      const options = await requestPasskeyLoginOptions(passkeyEmail.trim());
      const response = await startAuthentication({ optionsJSON: options });
      await verifyPasskeyLogin(passkeyEmail.trim(), response);
      navigate(returnTo);
    } catch (err: any) {
      setError(err.message || 'Could not sign in with that passkey.');
    } finally { setLoading(false); }
  };

  // allowJoinRequest=true here (and only here — Login.tsx's own Google tab
  // used to call this login-only) — an email with no matching user but a
  // real domain match gets queued as a join request instead of a bare "no
  // account" error. See createJoinRequestForFederatedIdentity's own header
  // for why that's the only registration case a federated identity can
  // support (never a brand-new tenant with no company/plan/payment behind
  // it).
  const handleFederatedResult = (res: Awaited<ReturnType<typeof loginWithMicrosoft>>, retry: (tenantId: string) => void) => {
    if ('requires_workspace' in res) {
      setWorkspacePick({ workspaces: res.workspaces, go: tenantId => { setWorkspacePick(null); retry(tenantId); } });
      return;
    }
    if ('join_request' in res) {
      setInfo(`A request to join ${res.join_request.tenant_name} was sent for review. You'll get an email once an admin approves it.`);
      return;
    }
    if ('signup_ticket' in res) {
      onSignupTicket?.(res);
      return;
    }
    navigate(returnTo);
  };

  const handleFederatedError = (err: any, provider: 'Google' | 'Microsoft' | 'Apple') => {
    if (err?.status === 404 && err?.body?.code === 'NO_MATCHING_WORKSPACE') {
      if (isSignup) {
        setError(`Could not verify your ${provider} account. Try again.`);
      } else {
        setError(`No Hudumika workspace found for that ${provider} account.`);
        setNoWorkspaceFound(true);
      }
      return;
    }
    setError(err.message || `Could not sign in with ${provider}.`);
  };

  const handleGoogleCredential = async (credential: string, tenantId?: string) => {
    setError(null); setInfo(null); setNoWorkspaceFound(false); setLoading(true);
    try {
      noteSignInMethod('google');
      handleFederatedResult(await loginWithGoogle(credential, true, isSignup, undefined, tenantId), t => void handleGoogleCredential(credential, t));
    } catch (err: any) {
      handleFederatedError(err, 'Google');
    } finally { setLoading(false); }
  };

  const handleMicrosoftCredential = async (credential: string, tenantId?: string) => {
    setError(null); setInfo(null); setNoWorkspaceFound(false); setLoading(true);
    try {
      noteSignInMethod('microsoft');
      handleFederatedResult(await loginWithMicrosoft(credential, true, isSignup, undefined, tenantId), t => void handleMicrosoftCredential(credential, t));
    } catch (err: any) {
      handleFederatedError(err, 'Microsoft');
    } finally { setLoading(false); }
  };

  const handleAppleCredential = async (credential: string, name?: string, tenantId?: string) => {
    setError(null); setInfo(null); setNoWorkspaceFound(false); setLoading(true);
    try {
      noteSignInMethod('apple');
      handleFederatedResult(await loginWithApple(credential, name, true, isSignup, undefined, tenantId), t => void handleAppleCredential(credential, name, t));
    } catch (err: any) {
      handleFederatedError(err, 'Apple');
    } finally { setLoading(false); }
  };

  if (workspacePick) {
    return (
      <div className="ondi-panel">
        <div className="ondi-ws-pick" role="group" aria-labelledby="ondi-ws-pick-title">
          <h2 id="ondi-ws-pick-title" className="ondi-ws-title">Which workspace?</h2>
          <p className="ondi-ws-sub">This account is in {workspacePick.workspaces.length} workspaces. Choose the one to open.</p>
          <ul className="ondi-ws-list">
            {workspacePick.workspaces.map(w => (
              <li key={w.tenant_id}>
                <button type="button" className="ondi-ws-row" onClick={() => workspacePick.go(w.tenant_id)} disabled={loading} data-ui-native-button="">
                  <CompanyAvatar name={w.name} size={32} shape="square" />
                  <span>{w.name}</span>
                  <Icon name="chevronRight" size={16} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="login-back-btn ondi-form-back" onClick={() => { setWorkspacePick(null); chosenTenant.current = undefined; }} disabled={loading} data-ui-native-button="">
            <Icon name="chevronLeft" size={14} /> Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ondi-panel">
      {mode === null ? (
        <>
          <div className="ondi-signin-choice" role="group" aria-label={isSignup ? 'Sign-up method' : 'Sign-in method'}>
            <GoogleSignInButton onCredential={handleGoogleCredential} onError={setError} variant="choice" loginHint={account?.email} />
            {isSignup && signupEmailAction && (
              <>
                <span className="ondi-signin-choice-or" aria-hidden="true">{t('onboarding.or')}</span>
                {signupEmailAction}
              </>
            )}
            {!isSignup && COMPANY_SSO_LOGIN_ENABLED && (
              <>
                <span className="ondi-signin-choice-or" aria-hidden="true">{t('onboarding.or')}</span>
                <Button type="button" variant="ghost" size="sm" className="ondi-signin-choice-sso" aria-label="Sign in with company SSO" onClick={() => switchMode('company-sso')}>
                  <Icon name="building" size={18} /><span>{t('onboarding.companySso')}</span>
                </Button>
              </>
            )}
          </div>
          {!isSignup && PHONE_LOGIN_ENABLED && (
            <button type="button" onClick={() => switchMode('phone')} className="ondi-pill ondi-pill--phone" data-ui-native-button="">
              <Icon name="phone" size={16} /> Continue with phone number
            </button>
          )}
          {!isSignup && SECONDARY_METHODS.length > 0 && (
            <>
              <button type="button" onClick={() => setShowMoreMethods(s => !s)} className="ondi-more-toggle" data-ui-native-button="">
                {showMoreMethods ? 'Fewer options' : 'More ways to sign in'}
                <Icon name={showMoreMethods ? 'chevronUp' : 'chevronDown'} size={13} />
              </button>
              {showMoreMethods && (
                <div>
                  <div className="ondi-method-row">
                    {SECONDARY_METHODS.map(key => (
                      <Tip key={key} label={METHOD_META[key].label}>
                        <button
                          type="button"
                          onClick={() => switchMode(key)}
                          className="ondi-method-btn"
                          aria-label={METHOD_META[key].label}
                         data-ui-native-button="">
                          <Icon name={METHOD_META[key].icon} size={17} />
                        </button>
                      </Tip>
                    ))}
                  </div>
                  <div className="ondi-method-caption">Pick a method above</div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <button type="button" onClick={() => switchMode(null)} className="login-back-btn ondi-form-back" data-ui-native-button="">
          <Icon name="chevronLeft" size={14} /> All sign-in options
        </button>
      )}

      {error && (
        <div className="login-error">
          <Icon name="alertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}
      {noWorkspaceFound && (
        <button
          type="button"
          onClick={() => navigate(`/signup?returnTo=${encodeURIComponent(returnTo)}`)}
          className="login-submit-btn login-submit-btn--full"
          style={{ marginTop: 4 }}
          data-ui-native-button=""
        >
          Create a workspace instead
        </button>
      )}
      {info && !error && (
        <div className="login-error" style={{ background: 'var(--green-l, #ecfdf5)', borderColor: 'var(--green, #059669)', color: 'var(--green, #059669)' }}>
          <Icon name="checkCircle" size={16} />
          <span>{info}</span>
        </div>
      )}

      {mode === 'phone' && (
        <form onSubmit={otpSent ? submitOtp : (e) => { e.preventDefault(); sendCode(); }} noValidate className="login-form">
          <div className="login-field">
            <input data-ui-field="input"
              type="tel"
              placeholder="Phone number"
              value={phone}
              onChange={e => { setPhone(e.target.value); setOtpSent(false); setOtpCode(''); }}
              className="login-input"
              autoComplete="tel"
              disabled={loading}
            />
          </div>

          {otpSent && (
            <div className="login-field">
              <input data-ui-field="input"
                type="text"
                inputMode="numeric"
                placeholder="6-digit code"
                value={otpCode}
                onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="login-input"
                autoComplete="one-time-code"
                disabled={loading}
              />
            </div>
          )}

          {otpSent ? (
            <div className="login-form-actions">
              <button
                type="button"
                onClick={sendCode}
                disabled={loading || resendIn > 0}
                className="login-back-btn"
               data-ui-native-button="">
                {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
              </button>
              <button type="submit" disabled={loading} className="login-submit-btn" data-ui-native-button="">
                {loading ? 'Please wait…' : 'Verify & sign in'}
              </button>
            </div>
          ) : (
            <button type="submit" disabled={loading} className="login-submit-btn login-submit-btn--full" data-ui-native-button="">
              {loading ? 'Please wait…' : 'Send code'}
            </button>
          )}
        </form>
      )}

      {mode === 'totp' && (
        totpStep === 'credentials' ? (
          <form onSubmit={submitTotpCredentials} noValidate className="login-form">
            {/* A chosen account already shows its email above: kept for password managers only. */}
            {chosenEmail ? (
              <input type="email" value={email} autoComplete="username" readOnly hidden />
            ) : (
            <div className="login-field">
              <input data-ui-field="input"
                type="email"
                placeholder="Email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="login-input"
                autoComplete="username"
                disabled={loading}
                autoFocus
              />
            </div>
            )}
            <div className="login-field">
              <div className="login-field-pw">
                <input data-ui-field="input"
                  type={showTotpPassword ? 'text' : 'password'}
                  placeholder="Password"
                  autoFocus={chosenEmail}
                  value={totpPassword}
                  onChange={e => setTotpPassword(e.target.value)}
                  className="login-input"
                  autoComplete="current-password"
                  disabled={loading}
                />
                <Tip label={showTotpPassword ? 'Hide password' : 'Show password'}>
                  <button type="button" onClick={() => setShowTotpPassword(p => !p)} className="login-pw-toggle" data-ui-native-button="">
                    <Icon name={showTotpPassword ? 'eyeOff' : 'eye'} size={16} />
                  </button>
                </Tip>
              </div>
            </div>
            <button type="submit" disabled={loading || !email.trim() || !totpPassword} className="login-submit-btn login-submit-btn--full" data-ui-native-button="">
              {loading ? 'Please wait…' : 'Continue'}
            </button>
          </form>
        ) : (
          <form onSubmit={submitTotp} noValidate className="login-form">
            <div className="login-field">
              <input data-ui-field="input"
                type="text"
                inputMode="numeric"
                placeholder="6-digit authenticator code"
                value={totpCode}
                onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="login-input"
                autoComplete="one-time-code"
                disabled={loading}
                autoFocus
              />
            </div>
            <div className="login-form-actions">
              <button
                type="button"
                onClick={() => { setTotpStep('credentials'); setTotpCode(''); setTotpPassword(''); setError(null); }}
                disabled={loading}
                className="login-back-btn"
               data-ui-native-button="">
                Back
              </button>
              <button type="submit" disabled={loading} className="login-submit-btn" data-ui-native-button="">
                {loading ? 'Please wait…' : 'Verify & sign in'}
              </button>
            </div>
          </form>
        )
      )}

      {mode === 'passkey' && (
        <form onSubmit={submitPasskey} noValidate className="login-form">
          <div className="login-field">
            <input data-ui-field="input"
              type="email"
              placeholder="Email"
              value={passkeyEmail}
              onChange={e => setPasskeyEmail(e.target.value)}
              className="login-input"
              autoComplete="username webauthn"
              disabled={loading}
            />
          </div>
          <button type="submit" disabled={loading} className="login-submit-btn login-submit-btn--full" data-ui-native-button="">
            {loading ? 'Please wait…' : 'Continue with passkey'}
          </button>
        </form>
      )}

      {mode === 'magic-link' && (
        magicLinkSent ? (
          <div className="login-form">
            <p className="login-subtext" style={{ textAlign: 'center' }}>
              Check <strong>{magicEmail}</strong> for a one-click sign-in link. It expires in 15 minutes and works once.
            </p>
            <button
              type="button"
              onClick={() => { setMagicLinkSent(false); setInfo(null); }}
              className="login-back-btn"
              style={{ margin: '0 auto' }}
             data-ui-native-button="">
              Use a different email
            </button>
          </div>
        ) : (
          <form onSubmit={sendMagicLink} noValidate className="login-form">
            <div className="login-field">
              <input data-ui-field="input"
                type="email"
                placeholder="Email"
                value={magicEmail}
                onChange={e => setMagicEmail(e.target.value)}
                className="login-input"
                autoComplete="username"
                disabled={loading}
              />
            </div>
            <button type="submit" disabled={loading} className="login-submit-btn login-submit-btn--full" data-ui-native-button="">
              {loading ? 'Please wait…' : 'Send sign-in link'}
            </button>
          </form>
        )
      )}

      {mode === 'company-sso' && COMPANY_SSO_LOGIN_ENABLED && (
        <form onSubmit={checkCompanySso} noValidate className="login-form">
          <div className="login-field">
            <label className="reg-label" style={{ marginBottom: 4, display: 'block' }}>
              Work or organization email
            </label>
            <input data-ui-field="input"
              type="email"
              placeholder="you@yourcompany.com"
              value={ssoEmail}
              onChange={e => setSsoEmail(e.target.value)}
              className="login-input"
              autoComplete="username"
              disabled={ssoChecking}
              autoFocus
            />
            <p className="login-subtext" style={{ fontSize: 11.5, marginTop: 4 }}>
              Enter your work email to connect to your organization's Single Sign-On (SSO).
            </p>
          </div>
          <button type="submit" disabled={ssoChecking} className="login-submit-btn login-submit-btn--full" data-ui-native-button="">
            {ssoChecking ? 'Connecting to SSO…' : 'Continue with SSO'}
          </button>
        </form>
      )}
    </div>
  );
}

export default OndiSignInPanel;
