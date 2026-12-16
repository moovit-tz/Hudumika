import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { readSessionToken } from "@/lib/hudumika/session-token"
import { businessCanOpen, businessHome } from "@/lib/business"
import { isPortalRole, PORTAL_HOME, portalCanOpen } from "@/lib/workspaces"

/**
 * The single place the Ondi token is refreshed (lib/auth.ts's jwt callback
 * runs here and the wrapper writes the new cookie onto our response).
 *
 * - Not signed in, or the refresh failed → /auth/ondi, which starts Ondi
 *   sign-in server-side (a user arriving from Hudumika's Gulax tile is
 *   already signed in to Ondi and lands with no click). Auth.js v5 refuses a
 *   plain GET to /api/auth/signin/ondi.
 * - Refreshed on this request → 307 back to the same URL. The page and
 *   lib/hudumika/client.ts read this request's cookie, which still holds the
 *   old token; after the bounce they read the new one. 307 keeps the method
 *   and body of an API POST.
 */
export default auth(async (req) => {
  if (!req.auth || req.auth.error === "RefreshFailed") {
    if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in" }, { status: 401 })
    const entry = new URL("/auth/ondi", req.nextUrl.origin)
    entry.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search)
    return NextResponse.redirect(entry)
  }
  const before = await readSessionToken(req.headers)
  if (before?.expiresAt && req.auth.expiresAt && before.expiresAt !== req.auth.expiresAt) {
    return NextResponse.redirect(req.nextUrl, 307)
  }
  // A shop can't open a lender's or insurer's desk, and the other way round. Platform support may look at either.
  const { business, role } = req.auth.user
  if (isPortalRole(role) && req.nextUrl.pathname.startsWith("/dashboard") && !portalCanOpen(req.nextUrl.pathname)) return NextResponse.redirect(new URL(PORTAL_HOME, req.nextUrl.origin))
  if (business && role !== "super_admin" && req.nextUrl.pathname.startsWith("/dashboard") && !businessCanOpen(business, req.nextUrl.pathname)) {
    return NextResponse.redirect(new URL(businessHome(business), req.nextUrl.origin))
  }
})

export const config = {
  // Every page and data route except Auth.js itself, the Ondi entry and
  // public pages (login, access-denied, register, the supplier portal's own
  // sign-in).
  matcher: ["/dashboard/:path*", "/api/((?!auth/|health(?:$|/)|public-booking/|supplier-portal/).*)"],
}
