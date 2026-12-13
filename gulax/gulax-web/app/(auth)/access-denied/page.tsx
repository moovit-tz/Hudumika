import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import Link from "next/link"
import { buildPageMetadata } from "@/lib/seo"

const REASONS: Record<string, string> = {
  unmapped:
    "Your Ondi account isn't linked to a Gulax account yet. Ask a Gulax admin to connect your Ondi identity, or sign in with your email and password instead.",
}

export const metadata = buildPageMetadata({
  title: "Access Denied",
  description: "You do not have permission or an active Gulax entitlement to access this workspace route.",
  index: false,
})

export default async function AccessDeniedPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>
}) {
  const { reason } = await searchParams
  const message = REASONS[reason ?? ""] ?? "This Ondi account doesn't have access to Gulax."

  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <GulaxWordmark height={30} style={{ display: "flex", width: "fit-content", margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Access denied</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0 }}>{message}</p>
        </div>
        <Link
          href="/login"
          className="g-btn g-btn-primary g-btn-lg"
          style={{ width: "100%", justifyContent: "center", display: "flex", textDecoration: "none" }}
        >
          Back to sign in
        </Link>
      </div>
    </div>
  )
}
