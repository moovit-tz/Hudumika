"use client"

import { Suspense } from "react"
import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import Link from "next/link"
import { signIn } from "next-auth/react"
import { useSearchParams } from "next/navigation"

/** Password sign-in removed 2026-11-03 — Ondi is now the only way into a
 *  protected Gulax session (lib/auth.ts no longer registers a Credentials
 *  provider at all, so this page could not fall back to one even if it
 *  tried). */
function LoginErrorBanner() {
  const params = useSearchParams()
  const error = params.get("error")
  if (!error) return null

  return (
    <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>
      {error === "AccessDenied" ? "This Ondi account isn't linked to a Gulax account yet. Ask an admin to connect it." : "Sign-in failed. Try again."}
    </div>
  )
}

export default function LoginPage() {
  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <GulaxWordmark height={30} style={{ display: "flex", width: "fit-content", margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Welcome back</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0 }}>
            Sign in to your garage account
          </p>
        </div>

        <Suspense fallback={null}>
          <LoginErrorBanner />
        </Suspense>

        <button
          type="button"
          onClick={() => signIn("ondi", { callbackUrl: "/dashboard" })}
          className="g-btn g-btn-primary g-btn-lg"
          style={{ width: "100%", justifyContent: "center" }}
        >
          Sign in with Ondi
        </button>

        {/* Development only: Ondi normally continues as whoever is signed in
            to Hudumika. prompt=login makes it ask for an email and password
            instead, or pick a demo account (apps/web OndiTestLogin.tsx). */}
        {process.env.NODE_ENV !== "production" && (
          <button
            type="button"
            onClick={() => signIn("ondi", { callbackUrl: "/dashboard" }, { prompt: "login" })}
            className="g-btn g-btn-outline g-btn-lg"
            style={{ width: "100%", justifyContent: "center", marginTop: 10 }}
          >
            Test accounts
          </button>
        )}

        <p style={{ textAlign: "center", marginTop: 24, fontSize: 14, color: "var(--g-text-muted)" }}>
          New to Gulax?{" "}
          <Link href="/register" style={{ color: "var(--g-brand-text)", fontWeight: 600 }}>Create account</Link>
          {" "}— you&apos;ll still need an admin to connect your Ondi identity before you can sign in.
        </p>
        <hr className="g-divider" />
        <p style={{ textAlign: "center", fontSize: 13, color: "var(--g-text-muted)", margin: 0 }}>
          Supplier? Use the private link the garage sent you; no account is needed.
        </p>
      </div>
    </div>
  )
}
