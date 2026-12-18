/**
 * Accounts that have signed in on this browser, for the "Choose an account" screen (Google's
 * pattern for people who use several workspaces). Holds only what the chooser shows and how the
 * account last signed in: never a password, token or session. People can remove any of them.
 */
export type SignInMethod = 'google' | 'microsoft' | 'apple' | 'sso' | 'password' | 'other';

export interface KnownAccount {
  id: string;
  name: string;
  email: string;
  workspace: string | null;
  method: SignInMethod;
  lastUsed: number;
}

const KEY = 'hudumika_known_accounts';
const METHOD_KEY = 'hudumika_signin_method';
const MAX = 12;
export const KNOWN_ACCOUNTS_EVENT = 'hudumika:known-accounts';

export function knownAccounts(): KnownAccount[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(a => a && typeof a.email === 'string' && typeof a.id === 'string') : [];
  } catch { return []; }
}

function save(list: KnownAccount[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* storage full or blocked */ }
  window.dispatchEvent(new Event(KNOWN_ACCOUNTS_EVENT));
}

/** Called by each sign-in form just before it signs in, so the account remembers how. */
export function noteSignInMethod(method: SignInMethod) {
  try { sessionStorage.setItem(METHOD_KEY, method); } catch { /* ignore */ }
}

/** Called once the signed-in account is known. The latest one goes to the top. */
export function rememberAccount(a: { id: string; name?: string | null; email?: string | null; workspace?: string | null }) {
  if (!a.id || !a.email) return;
  let method: SignInMethod | null = null;
  try { method = sessionStorage.getItem(METHOD_KEY) as SignInMethod | null; sessionStorage.removeItem(METHOD_KEY); } catch { /* ignore */ }
  const list = knownAccounts();
  const before = list.find(k => k.id === a.id);
  const entry: KnownAccount = {
    id: a.id,
    name: a.name || a.email,
    email: a.email,
    workspace: a.workspace ?? before?.workspace ?? null,
    method: method ?? before?.method ?? 'other',
    lastUsed: Date.now(),
  };
  save([entry, ...list.filter(k => k.id !== a.id)]);
}

export function forgetAccount(id: string) {
  save(knownAccounts().filter(k => k.id !== id));
}
