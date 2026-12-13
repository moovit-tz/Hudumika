import { getToken, type JWT } from "next-auth/jwt"

/**
 * The decoded Auth.js session cookie of this request, including the Ondi
 * tokens that session() keeps away from the browser. Read-only: refreshing
 * happens in exactly one place, proxy.ts (Ondi rotates refresh tokens, so a
 * second refresher would use up the first one's token).
 */
export async function readSessionToken(headers: Headers): Promise<JWT | null> {
  const secure = (process.env.AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "").startsWith("https:")
  return getToken({ req: { headers }, secret: process.env.AUTH_SECRET, secureCookie: secure })
}
