import React, { useState } from 'react';
import { BASE_URL, csrfToken } from '../lib/api.js';
import { useAuth } from '../hooks/useAuth.js';
import { clearIdleLockState } from '../lib/idleLockKeys.js';
import { Icon } from '../components/Icon.js';
import { noteSignInMethod } from '../lib/knownAccounts.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { AuthCard, AuthAlert, AuthField } from './Login.js';
import './OndiTestLogin.css';

/* The disposable Gulax demo businesses (gulax/gulax-api/src/scripts/
   seed-multi-industry-demo.ts and seed-multi-business-ecosystem.ts). The
   password matches DEMO_PASSWORD in the first script. No platform admin here:
   one click must never open every workspace. */
const DEMO_PASSWORD = 'password123!';
const DEMO_GROUPS: { key: string; label: string; business: string; accounts: [role: string, name: string, email: string][] }[] = [
  { key: 'garage', label: 'Garage', business: 'Kariakoo Multi-Trade', accounts: [
    ['Owner', 'Juma Mwinyi', 'owner@kariakoo-demo.test'],
    ['Team admin', 'Zainab HR', 'axis-admin@kariakoo-demo.test'],
    ['Seller', 'Neema Kassim', 'seller@kariakoo-demo.test'],
    ['Cashier', 'Baraka Ally', 'cashier@kariakoo-demo.test'],
    ['Finance', 'Rehema Salim', 'finance@kariakoo-demo.test'],
    ['Lead technician', 'Musa Bakari', 'tech@kariakoo-demo.test'],
    ['Employee', 'Peter Staff', 'staff@kariakoo-demo.test'],
    ['Solo fundi', 'Juma HVAC', 'fundi@kariakoo-demo.test'],
    ['Fleet rep', 'Hassan Mbwana', 'fleet@kariakoo-demo.test'],
    ['Aviation quality', 'Asha Nyerere', 'qa@kariakoo-demo.test'],
    ['Customer', 'Amina Juma', 'amina.demo@example.test'],
    ['Buyer', 'Farida Individual', 'buyer@kariakoo-demo.test'],
  ] },
  { key: 'shop', label: 'Shop', business: 'Dar Spares & Rentals', accounts: [
    ['Owner', 'Salim Rashid', 'owner@darspares-demo.test'],
    ['Team admin', 'Fatma HR', 'axis-admin@darspares-demo.test'],
    ['Sales clerk', 'Grace Mushi', 'clerk@darspares-demo.test'],
    ['Branch B sales', 'Esther Branch', 'branch-b@darspares-demo.test'],
    ['Rental manager', 'Joseph Kileo', 'rentals@darspares-demo.test'],
    ['Dispatcher', 'Hamisi Said', 'dispatch@darspares-demo.test'],
    ['Tuma courier', 'Bakari Courier', 'courier@tuma-demo.test'],
    ['Finance', 'Kelvin Nyerere', 'finance@darspares-demo.test'],
  ] },
  { key: 'lenders', label: 'Lenders', business: 'Mwalimu Capital · Kilimanjaro', accounts: [
    ['Owner', 'Emanuel Capital', 'owner@crdb-demo.test'],
    ['Team admin', 'Mussa HR', 'axis-admin@crdb-demo.test'],
    ['Loan products', 'Sarah Products', 'products@crdb-demo.test'],
    ['Credit officer', 'David Lwoga', 'credit@crdb-demo.test'],
    ['Credit approver', 'Beatrice Approver', 'approver@crdb-demo.test'],
    ['Collections', 'David Collections', 'collections@crdb-demo.test'],
    ['Owner, lender 2', 'Victor Competing', 'owner@nmb-demo.test'],
    ['Credit officer 2', 'Rose Competing', 'credit@nmb-demo.test'],
  ] },
  { key: 'insurers', label: 'Insurers', business: 'Kazi Jubilee · Serengeti', accounts: [
    ['Owner', 'Ibrahim Insurer', 'owner@jubilee-demo.test'],
    ['Team admin', 'Aisha HR', 'axis-admin@jubilee-demo.test'],
    ['Cover products', 'Nadia Products', 'products@jubilee-demo.test'],
    ['Underwriter', 'Grace Mushi', 'underwriter@jubilee-demo.test'],
    ['Claims officer', 'Sophia Claims', 'claims@jubilee-demo.test'],
    ['Settlement', 'George Settlement', 'settlement@jubilee-demo.test'],
    ['Broker', 'John Broker', 'broker@broker-demo.test'],
    ['Owner, insurer 2', 'Frank Competing', 'owner@uap-demo.test'],
    ['Underwriter 2', 'Clara Competing', 'underwriter@uap-demo.test'],
  ] },
  { key: 'others', label: 'Others', business: 'Tanganyika Trucks · Pwani', accounts: [
    ['Dealer owner', 'Kassim Dealer', 'owner@scaniadealer-demo.test'],
    ['Dealer team admin', 'Mwajuma HR', 'axis-admin@scaniadealer-demo.test'],
    ['Dealer sales', 'Lilian Sales', 'sales@scaniadealer-demo.test'],
    ['Other garage', 'Salma Rashid', 'owner@pwani-demo.test'],
  ] },
];

/**
 * Email and password sign-in for testing, on development servers only (App.tsx
 * mounts it in development builds only). Each demo account signs in with one click. Shown when an app such as Gulax sends the browser
 * to /ondi/authorize with prompt=login, so a tester can pick the account
 * instead of continuing as whoever is signed in to Hudumika.
 *
 * It posts to the same /auth/login as everything else, so lockout, rate limit
 * and suspension still apply. It does not use apiFetch: apiFetch treats a 401
 * as a dead session and signs the browser out, so a mistyped password here
 * would end the session the tester already had.
 */
export const OndiTestLogin: React.FC = () => {
  const { user, resumeSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  // Phones show one business at a time; wider screens show them all.
  const [group, setGroup] = useState(() => (DEMO_GROUPS.find(g => g.accounts.some(a => a[2] === user?.email)) ?? DEMO_GROUPS[0]).key);

  async function signIn(withEmail: string, withPassword: string) {
    if (loading) return;
    setError(null); setLoading(withEmail);
    noteSignInMethod('password');
    try {
      const csrf = csrfToken();
      const res = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
        body: JSON.stringify({ email: withEmail, password: withPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || body.message || `Sign-in failed (${res.status}).`);
      if (body.requires_workspace) throw new Error('This account is in several workspaces. Use the normal Ondi sign-in to choose one.');
      if (body.requires_2fa || body.requires_2fa_setup) throw new Error('This account uses two-step sign-in. Use the normal Ondi sign-in for it.');
      clearIdleLockState();
      if (!await resumeSession()) throw new Error('Signed in, but the account could not be loaded. Try again.');
      // Carry on with the same request, minus the prompt that brought us here.
      const url = new URL(window.location.href);
      url.searchParams.delete('prompt');
      window.location.replace(url.toString());
    } catch (err: any) {
      setError(err.message || 'Sign-in failed. Try again.');
      setLoading(null);
    }
  }

  return (
    <AuthCard>
      <div className={manual ? 'auth-form-hdr' : 'auth-form-hdr test-login-wide'}>
        <h2 className="auth-form-title">Test sign-in</h2>
        <p className="auth-form-sub">
          {user ? `Signed in as ${user.email}. Choosing an account replaces it in this browser.` : manual ? 'Use any account on this development server.' : 'Choose an account to sign in.'}
        </p>
      </div>
      {error && <AuthAlert message={error} />}

      {manual ? (
        <form onSubmit={ev => { ev.preventDefault(); signIn(email.trim(), password); }} noValidate className="auth-form">
          <AuthField label="Email">
            <input data-ui-field="input" type="email" className="auth-input" aria-label="Email" value={email}
              onChange={e => { setEmail(e.target.value); setError(null); }} autoComplete="off" autoFocus />
          </AuthField>
          <AuthField label="Password">
            <input data-ui-field="input" type="password" className="auth-input" aria-label="Password" value={password}
              onChange={e => { setPassword(e.target.value); setError(null); }} autoComplete="off" />
          </AuthField>
          <button type="submit" disabled={!!loading || !email.trim() || !password} className="auth-btn-primary" data-ui-native-button="">
            {loading ? <><span className="auth-spinner" /> Signing in…</> : 'Sign in'}
          </button>
        </form>
      ) : (
        <>
          <div className="test-login-picker" role="group" aria-label="Business">
            {DEMO_GROUPS.map(g => (
              <button key={g.key} type="button" aria-pressed={group === g.key} onClick={() => setGroup(g.key)} data-ui-native-button="">{g.label}</button>
            ))}
          </div>
          <div className="test-login-groups">
            {DEMO_GROUPS.map(g => (
              <section key={g.key} className="test-login-group" data-active={group === g.key} aria-label={g.label}>
                <h3>{g.label}<small>{g.business}</small></h3>
                {g.accounts.map(([role, name, address]) => {
                  const current = user?.email === address;
                  return (
                    <button key={address} type="button" className="test-login-account" title={address} data-current={current}
                      disabled={!!loading} onClick={() => signIn(address, DEMO_PASSWORD)} data-ui-native-button="">
                      <PersonAvatar name={name} size={24} />
                      <span><strong>{role}</strong><small>{name}</small></span>
                      {loading === address ? <span className="auth-spinner" /> : current && <Icon name="check" size={14} />}
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
        </>
      )}

      <button type="button" className="test-login-toggle" disabled={!!loading} onClick={() => { setManual(m => !m); setError(null); }} data-ui-native-button="">
        {manual ? 'Choose a demo account' : 'Use another email and password'}
      </button>
    </AuthCard>
  );
};

export default OndiTestLogin;
