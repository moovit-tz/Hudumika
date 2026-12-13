"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"

export default function NewCustomerPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError("")
    const fd = new FormData(e.currentTarget)
    const body = Object.fromEntries(fd)
    const res = await fetch("/api/customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    if (res.ok) {
      router.push("/dashboard/customers")
      router.refresh()
    } else {
      setError("Failed to create customer. Please try again.")
      setLoading(false)
    }
  }

  return (
    <>
      <Header title="New Customer" />
      <main className="g-main">
        <div style={{ maxWidth: 600 }}>
          <Link href="/dashboard/customers" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
            <ArrowLeft size={14} /> Back to Customers
          </Link>
          <div className="g-card">
            <div className="g-card-header"><span className="g-card-title">Add New Customer</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Full Name *</label>
                  <input className="g-input" name="name" required placeholder="John Kamau" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Email Address</label>
                  <input className="g-input" name="email" type="email" placeholder="john@email.com" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Phone Number</label>
                  <input className="g-input" name="phone" placeholder="+254 700 000 000" />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Address</label>
                  <input className="g-input" name="address" placeholder="123 Kenyatta Ave, Nairobi" />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Notes</label>
                  <textarea className="g-textarea" name="notes" placeholder="Any additional information..." />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={loading}>
                  {loading ? "Saving…" : "Save Customer"}
                </button>
                <Link href="/dashboard/customers" className="g-btn g-btn-outline">Cancel</Link>
              </div>
            </form>
          </div>
        </div>
      </main>
    </>
  )
}
