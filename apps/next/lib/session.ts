import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import type { SafeUser } from '@hudumika/types';

/**
 * The signed-in visitor, as seen by the Next server (phase 2d, signed-in
 * pages). Server components call the API on the visitor's behalf with
 * apiAsVisitor(); the API authenticates, authorises and applies RLS exactly
 * as it does for the browser's own calls.
 *
 * Forwarded, and nothing else:
 * - the access cookies only. The refresh cookie never leaves this request:
 *   an expired access token makes the call fail (401) and the page falls
 *   back to loading in the browser, whose normal refresh flow renews it.
 *   The server never refreshes or sets cookies itself.
 * - User-Agent and Accept-Language, as the browser sent them.
 * - X-Request-ID, so the API's logs and queries carry the gateway's id.
 * - X-Forwarded-For as the gateway set it, so tenant IP allow-lists, rate
 *   limits and audit logs see the visitor's address and not this server's
 *   (the API trusts one proxy hop: TRUST_PROXY=1 in production, loopback in
 *   development).
 *
 * Responses that use it are per-visitor: their pages must be dynamic (they
 * are, by reading cookies) and never cached in a shared cache.
 */
const API = process.env.HUDUMIKA_API_ORIGIN || 'http://127.0.0.1:3001';
const ACCESS_COOKIES = ['hudumika_access', 'hudumika_org_access'];

const forwardHeaders = cache(async (): Promise<Record<string, string> | null> => {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const cookie = ACCESS_COOKIES
    .map(name => { const v = jar.get(name)?.value; return v ? `${name}=${encodeURIComponent(v)}` : null; })
    .filter(Boolean).join('; ');
  if (!cookie) return null;
  const out: Record<string, string> = { cookie };
  for (const name of ['user-agent', 'accept-language', 'x-forwarded-for', 'x-request-id']) {
    const v = h.get(name);
    if (v) out[name] = v;
  }
  return out;
});

/** GET an API path as the visitor. null when there is no session, or on any
 *  failure (including 401/403/404): the page then loads in the browser. */
export async function apiAsVisitor<T>(path: string): Promise<T | null> {
  const fwd = await forwardHeaders();
  if (!fwd) return null;
  try {
    const res = await fetch(`${API}${path}`, { headers: fwd, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return res.ok ? (await res.json()) as T : null;
  } catch {
    return null;
  }
}

/** The visitor's account (/v1/identity/me), once per request; null when not
 *  signed in or the access token has expired. */
export const sessionUser = cache(() => apiAsVisitor<SafeUser>('/v1/identity/me'));
