"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, Link2, Copy, Ban, Eye, EyeOff } from "lucide-react"

async function call(path: string, method: string, body?: unknown) {
  const r = await fetch(`/api/supplier-portal/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "Something went wrong")
  return d
}

export function AddSupplier() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    try {
      await call("suppliers", "POST", { name: f.get("name"), contact_name: f.get("contact_name"), email: f.get("email"), phone: f.get("phone"), currency: f.get("currency") || undefined })
      setOpen(false); router.refresh()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className="g-btn g-btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> Add supplier</button>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 16, minWidth: "min(100%, 360px)" }}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Supplier name</span><input name="name" required minLength={2} className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Contact person</span><input name="contact_name" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Email</span><input name="email" type="email" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Phone</span><input name="phone" className="g-input" /></label>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Price currency</span><input name="currency" maxLength={3} placeholder="Workspace default" className="g-input" style={{ textTransform: "uppercase" }} /></label>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}>
        <button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Saving…" : "Add supplier"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}

type Link = { expires_at: string; last_used_at: string | null } | null

export function SupplierLinkActions({ supplierId, supplierName, link }: { supplierId: string; supplierName: string; link: Link }) {
  const router = useRouter()
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<"" | "issue" | "revoke">("")
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)

  async function issue() {
    setBusy(true); setError("")
    try { const d = await call(`suppliers/${supplierId}/link`, "POST", { days: 30 }); setUrl(window.location.origin + d.path); router.refresh() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false); setConfirm("") }
  }
  async function revoke() {
    setBusy(true); setError("")
    try { await call(`suppliers/${supplierId}/link/revoke`, "POST"); setUrl(""); router.refresh() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false); setConfirm("") }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* the field stays selectable */ }
  }

  return (
    <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
      {link && !url && <span className="g-td-sm">Active until {new Date(link.expires_at).toLocaleDateString()}{link.last_used_at ? ` · last opened ${new Date(link.last_used_at).toLocaleDateString()}` : " · not opened yet"}</span>}
      {url && (
        <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <input readOnly value={url} aria-label={`Link for ${supplierName}`} className="g-input g-mono" style={{ fontSize: 12, minWidth: 0, flex: "1 1 220px" }} onFocus={e => e.currentTarget.select()} />
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={copy}><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
          <span className="g-td-sm" style={{ flexBasis: "100%" }}>Send this to {supplierName}. It is shown only once; valid 30 days.</span>
        </span>
      )}
      {confirm ? (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className="g-td-sm">{confirm === "issue" ? (link ? "The current link will stop working." : "Create a 30-day link?") : "The supplier will no longer be able to edit their list."}</span>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={confirm === "issue" ? issue : revoke}>{busy ? "Working…" : "Confirm"}</button>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirm("")}>Cancel</button>
        </span>
      ) : (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setConfirm("issue")}><Link2 size={13} /> {link ? "New link" : "Create link"}</button>
          {link && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirm("revoke")}><Ban size={13} /> Withdraw</button>}
        </span>
      )}
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
    </div>
  )
}

export function ListingToggle({ id, active }: { id: string; active: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function toggle() {
    setBusy(true); setError("")
    try { await call(`listings/${id}`, "PATCH", { is_active: !active }); router.refresh() }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <span style={{ display: "grid", gap: 4 }}>
      <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={toggle}>
        {active ? <><EyeOff size={13} /> Hide</> : <><Eye size={13} /> Show</>}
      </button>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
    </span>
  )
}
