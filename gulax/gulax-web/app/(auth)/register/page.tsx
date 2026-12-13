import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import Link from "next/link"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Create Account",
  description: "Register for a Gulax workspace account powered by Ondi identity.",
  index: false,
})

/**
 * Gulax has no accounts of its own. A business creates its workspace in
 * Hudumika (Gulax is included in its plan); people join by an invitation
 * from that workspace and sign in with Ondi.
 */
export default function RegisterPage() {
  const web = (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <GulaxWordmark height={30} style={{ display: "flex", width: "fit-content", margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Start with Hudumika</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0, lineHeight: 1.55 }}>
            Gulax is part of a Hudumika workspace. Create your business there, then sign in here with the same Ondi account.
          </p>
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          <a href={`${web}/signup`} className="g-btn g-btn-primary" style={{ width: "100%" }}>Create a Hudumika workspace</a>
          <Link href="/login" className="g-btn g-btn-outline" style={{ width: "100%" }}>I already have an account</Link>
        </div>
        <p style={{ marginTop: 18, fontSize: 13, color: "var(--g-text-muted)", textAlign: "center", lineHeight: 1.5 }}>
          Joining a garage that already uses Gulax? Ask its admin to invite you from Hudumika ▸ Workspace ▸ Team.
        </p>
      </div>
    </div>
  )
}
