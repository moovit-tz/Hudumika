import Image from "next/image"
import Link from "next/link"

const REASONS: Record<string, string> = {
  unmapped:
    "Your Ondi account isn't linked to a Gereji account yet. Ask a Gereji admin to connect your Ondi identity, or sign in with your email and password instead.",
}

export default async function AccessDeniedPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>
}) {
  const { reason } = await searchParams
  const message = REASONS[reason ?? ""] ?? "This Ondi account doesn't have access to Gereji."

  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <Image src="/gereji-logo.svg" alt="Gereji" width={120} height={34} style={{ margin: "0 auto 16px" }} />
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
