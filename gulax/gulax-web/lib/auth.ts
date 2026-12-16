import NextAuth from "next-auth"
import type { JWT } from "next-auth/jwt"
import type { UserRole } from "@/lib/permissions"
import { isBusinessType, type BusinessType } from "@/lib/business"

/**
 * Gulax signs in with Ondi only, and keeps no user or company records of its
 * own: Hudumika is the one database. The session carries the Ondi identity
 * (user = Ondi sub, company = Hudumika tenant) plus the Ondi access and
 * refresh tokens, which lib/hudumika/client.ts sends as the user's Bearer
 * token to /v1/gulax/... Tokens live only in the encrypted session cookie;
 * session() never copies them to what the browser can read.
 */

type OndiProfile = { sub: string; tenant_id: string; role: string; name?: string; email?: string }

/** The API scopes Gulax's backend needs (Hudumika migrations 940, 942). */
export const ONDI_SCOPES = "openid profile email gulax.read gulax.write gulax.delete gulax.export customers.read customers.write customers.delete suppliers.read suppliers.write suppliers.delete invoices.write"

/**
 * Hudumika role → Gulax role (lib/permissions.ts).
 * Platform SUPER_ADMIN stays distinct from tenant owner so platform support and
 * tenant ownership are separate authorities. ORG and GUEST have no Gulax
 * workspace role and are refused at sign-in; CUSTOMER is mapped to "customer".
 */
export function gulaxRoleFor(hudumikaRole: string | undefined): UserRole | null {
  switch ((hudumikaRole ?? "").toUpperCase()) {
    case "SUPER_ADMIN":
      return "super_admin"
    case "TENANT_ADMIN":
    case "ADMIN":
    case "OWNER":
      return "owner"
    case "MANAGER":
    case "FINANCE":
      return "admin"
    case "SALES":
    case "OFFICER":
      return "receptionist"
    case "SENIOR":
    case "JUNIOR":
    case "TECHNICIAN":
      return "mechanic"
    case "INDEPENDENT_FUNDI":
    case "CONTRACTOR":
      return "independent_fundi"
    case "FLEET_REP":
      return "fleet_rep"
    case "CUSTOMER":
      return "customer"
    case "SELLER":
      return "seller"
    case "INSURER":
      return "insurer"
    case "LENDER":
      return "lender"
    case "AVIATION_QUALITY":
      return "aviation_quality"
    default:
      return null
  }
}

const apiBase = () => (process.env.HUDUMIKA_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "")

/** The workspace (tenant) shown in the shell, read once at sign-in. */
async function fetchWorkspace(accessToken: string): Promise<{ ok: true; name: string; slug: string; logoUrl: string | null; business?: BusinessType } | { ok: false; status: number }> {
  const res = await fetch(`${apiBase()}/v1/gulax/me`, { headers: { authorization: `Bearer ${accessToken}` }, cache: "no-store" })
  if (!res.ok) return { ok: false, status: res.status }
  const body = (await res.json()) as { tenant: { name: string; slug: string; logo_url: string | null } | null; business?: { type: string } }
  return { ok: true, name: body.tenant?.name ?? "", slug: body.tenant?.slug ?? "", logoUrl: body.tenant?.logo_url ?? null, business: isBusinessType(body.business?.type) ? body.business.type : undefined }
}

let tokenEndpoint: Promise<string> | null = null
function ondiTokenEndpoint(): Promise<string> {
  tokenEndpoint ??= fetch(`${process.env.ONDI_ISSUER}/.well-known/openid-configuration`)
    .then(r => r.json() as Promise<{ token_endpoint: string }>)
    .then(d => d.token_endpoint)
    .catch(e => { tokenEndpoint = null; throw e })
  return tokenEndpoint
}

/** Refresh the Ondi access token. On failure the session is marked so the next request signs in again. */
async function refresh(token: JWT): Promise<JWT> {
  try {
    const res = await fetch(await ondiTokenEndpoint(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: token.refreshToken ?? "",
        client_id: process.env.ONDI_CLIENT_ID ?? "",
        client_secret: process.env.ONDI_CLIENT_SECRET ?? "",
      }),
      cache: "no-store",
    })
    const body = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number }
    if (!res.ok || !body.access_token) throw new Error(`refresh failed: ${res.status}`)
    return {
      ...token,
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? token.refreshToken,
      expiresAt: Math.floor(Date.now() / 1000) + (body.expires_in ?? 3600),
      error: undefined,
    }
  } catch {
    return { ...token, error: "RefreshFailed" }
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  pages: { signIn: "/login", error: "/login" },
  providers: [
    {
      id: "ondi",
      name: "Ondi",
      type: "oidc",
      issuer: process.env.ONDI_ISSUER,
      clientId: process.env.ONDI_CLIENT_ID,
      clientSecret: process.env.ONDI_CLIENT_SECRET,
      // Ondi's token endpoint reads client_secret from the POST body, not HTTP Basic.
      client: { token_endpoint_auth_method: "client_secret_post" },
      checks: ["pkce", "state"],
      authorization: { params: { scope: ONDI_SCOPES } },
      profile(profile: OndiProfile) {
        return { id: profile.sub, name: profile.name ?? profile.sub, email: profile.email ?? null }
      },
    },
  ],
  callbacks: {
    /**
     * Anyone with a workshop role in a Hudumika workspace that has Gulax may
     * sign in. Whether the workspace has Gulax is Hudumika's answer
     * (requireEntitlement('gulax') on /v1/gulax/me), not a list kept here.
     */
    async signIn({ account, profile }) {
      if (account?.provider !== "ondi") return false
      if (!gulaxRoleFor((profile as OndiProfile | undefined)?.role)) return "/access-denied?reason=role"
      if (!account.access_token) return "/access-denied?reason=unavailable"
      const ws = await fetchWorkspace(account.access_token).catch(() => ({ ok: false as const, status: 503 }))
      if (!ws.ok) return `/access-denied?reason=${ws.status === 403 ? "not-enabled" : "unavailable"}`
      return true
    },
    async jwt({ token, account, profile, trigger }) {
      if (account && profile) {
        const p = profile as OndiProfile
        token.sub = p.sub
        token.role = gulaxRoleFor(p.role) ?? "mechanic"
        token.hudumikaRole = p.role
        token.companyId = p.tenant_id
        token.accessToken = account.access_token
        token.refreshToken = account.refresh_token
        token.expiresAt = account.expires_at ?? Math.floor(Date.now() / 1000) + 3600
        const ws = await fetchWorkspace(account.access_token!).catch(() => null)
        token.companyName = ws?.ok ? ws.name : ""
        token.companySlug = ws?.ok ? ws.slug : ""
        token.companyLogo = ws?.ok ? ws.logoUrl : null
        token.business = ws?.ok ? ws.business : undefined
        return token
      }
      // Refresh five minutes early: proxy.ts then bounces the request once, and
      // the page's API calls go out with a token that has time left.
      const fresh = token.expiresAt && Date.now() / 1000 < token.expiresAt - 300 ? token : await refresh(token)
      // Sessions from before business types, setup just finished, or a renewed token: ask Hudumika again.
      if (!fresh.error && fresh.accessToken && (!fresh.business || trigger === "update" || fresh !== token)) {
        const ws = await fetchWorkspace(fresh.accessToken).catch(() => null)
        if (ws?.ok && ws.business) fresh.business = ws.business
      }
      return fresh
    },
    session({ session, token }) {
      session.user.id = token.sub!
      session.user.role = token.role as string
      session.user.companyId = token.companyId as string
      session.user.companyName = (token.companyName as string) ?? ""
      session.user.companySlug = (token.companySlug as string) ?? ""
      session.user.companyLogo = (token.companyLogo as string | null) ?? null
      session.user.business = token.business
      session.error = token.error
      // Not secret: lets proxy.ts notice that this request refreshed the token.
      session.expiresAt = token.expiresAt
      return session
    },
  },
})
