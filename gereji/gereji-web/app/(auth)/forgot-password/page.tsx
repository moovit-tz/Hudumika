import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import Link from "next/link"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Reset Password",
  description: "Recover and reset access to your Ondi identity account for Gulax.",
  index: false,
})

/** Passwords belong to the Ondi account. */
export default function ForgotPasswordPage() {
  const web = (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <GulaxWordmark height={30} style={{ display: "flex", width: "fit-content", margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Reset your password</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0, lineHeight: 1.55 }}>
            You sign in to Gulax with Ondi, so your password is reset there.
          </p>
        </div>
        <div style={{ display: "grid", gap: 10 }}>
          <a href={`${web}/auth/forgot-password`} className="g-btn g-btn-primary" style={{ width: "100%" }}>Reset my Ondi password</a>
          <Link href="/login" className="g-btn g-btn-outline" style={{ width: "100%" }}>Back to sign in</Link>
        </div>
      </div>
    </div>
  )
}
