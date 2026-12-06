"use client"

import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"

export default function SupplierLoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError("")
    const res = await fetch("/api/supplier/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) { setError(data.error ?? "Invalid credentials"); return }
    router.push("/supplier/dashboard")
  }

  return (
    <div className="g-auth-page">
      <div className="g-auth-card">
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <Image src="/gereji-logo.svg" alt="Gereji" width={120} height={34} style={{ margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Supplier Sign In</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0 }}>
            Manage your listings and orders
          </p>
        </div>

        {error && (
          <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="g-form-group">
            <label className="g-label">Email Address</label>
            <input type="email" className="g-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="g-form-group">
            <label className="g-label">Password</label>
            <input type="password" className="g-input" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <button type="submit" className="g-btn g-btn-primary g-btn-lg" style={{ width: "100%", justifyContent: "center" }} disabled={loading}>
            {loading ? "Signing in…" : "Sign In"}
          </button>
        </form>

        <p style={{ textAlign: "center", marginTop: 20, fontSize: 14, color: "var(--g-text-muted)" }}>
          Not a supplier yet?{" "}
          <Link href="/supplier/register" style={{ color: "var(--g-brand-text)", fontWeight: 600 }}>Apply here</Link>
        </p>
        <hr className="g-divider" />
        <p style={{ textAlign: "center", fontSize: 13, color: "var(--g-text-muted)", margin: 0 }}>
          <Link href="/login" style={{ color: "var(--g-brand-text)" }}>← Garage login</Link>
        </p>
      </div>
    </div>
  )
}
