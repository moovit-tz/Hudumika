"use client"

import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"

export default function SupplierRegisterPage() {
  const router = useRouter()
  const [form, setForm] = useState({ name: "", email: "", phone: "", city: "", country: "Kenya", password: "", confirmPassword: "" })
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  function set(k: string) {
    return (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (form.password !== form.confirmPassword) { setError("Passwords do not match"); return }
    setLoading(true); setError("")
    const res = await fetch("/api/supplier/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) { setError(data.error ?? "Registration failed"); return }
    router.push("/supplier/login?applied=1")
  }

  return (
    <div className="g-auth-page">
      <div className="g-auth-card" style={{ maxWidth: 500 }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <Image src="/gereji-logo.svg" alt="Gereji" width={120} height={34} style={{ margin: "0 auto 16px" }} />
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px" }}>Become a Supplier</h1>
          <p style={{ color: "var(--g-text-muted)", fontSize: 14, margin: 0 }}>
            List your parts on the Gereji marketplace
          </p>
        </div>

        {error && (
          <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="g-form-group">
            <label className="g-label">Business Name</label>
            <input className="g-input" placeholder="FastParts Ltd" value={form.name} onChange={set("name")} required />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label">Email</label>
              <input type="email" className="g-input" value={form.email} onChange={set("email")} required />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label">Phone</label>
              <input className="g-input" value={form.phone} onChange={set("phone")} />
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label">City</label>
              <input className="g-input" value={form.city} onChange={set("city")} />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label">Country</label>
              <input className="g-input" value={form.country} onChange={set("country")} />
            </div>
          </div>
          <div className="g-form-group" style={{ marginTop: 12 }}>
            <label className="g-label">Password</label>
            <input type="password" className="g-input" value={form.password} onChange={set("password")} required minLength={8} />
          </div>
          <div className="g-form-group">
            <label className="g-label">Confirm Password</label>
            <input type="password" className="g-input" value={form.confirmPassword} onChange={set("confirmPassword")} required />
          </div>
          <button type="submit" className="g-btn g-btn-primary g-btn-lg" style={{ width: "100%", justifyContent: "center" }} disabled={loading}>
            {loading ? "Submitting…" : "Submit Application"}
          </button>
        </form>

        <p style={{ textAlign: "center", marginTop: 16, fontSize: 12, color: "var(--g-text-muted)" }}>
          Your account will be reviewed before activation.
        </p>
        <p style={{ textAlign: "center", fontSize: 13, color: "var(--g-text-muted)" }}>
          Already registered? <Link href="/supplier/login" style={{ color: "var(--g-brand-text)" }}>Sign in</Link>
        </p>
      </div>
    </div>
  )
}
