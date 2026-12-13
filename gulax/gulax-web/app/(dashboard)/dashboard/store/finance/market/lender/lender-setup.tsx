"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Save, Plus, UserPlus } from "lucide-react"
import { fm } from "../_call"
import { NumberInput } from "@/components/ui/number-input"

const label = (s: string) => s.replace(/_/g, " ").replace(/^./, c => c.toUpperCase())
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim()
const opt = (f: FormData, k: string) => str(f, k) || undefined
const num = (f: FormData, k: string) => (str(f, k) === "" ? undefined : Number(str(f, k)))

function useSubmit(run: (f: FormData) => Promise<unknown>, after?: () => void) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("")
    const form = e.currentTarget
    try { await run(new FormData(form)); after?.(); router.refresh() } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, onSubmit }
}
const Err = ({ error }: { error: string }) => (error ? <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span> : null)
const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>{p.type === "number" ? <NumberInput className="g-input" {...(({ type: _t, value, defaultValue, ...r }) => ({ ...r, value: value as string | number | undefined, defaultValue: defaultValue as string | number | undefined }))(p)} /> : <input className="g-input" {...p} />}</label>
)
const grid = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" } as const

type P = { display_name: string; kind: string; licence_ref: string | null; contact_email: string | null; contact_phone: string | null } | null

export function ProviderForm({ provider }: { provider: P }) {
  const { busy, error, onSubmit } = useSubmit(f => fm("PUT", "provider", {
    display_name: str(f, "display_name"), kind: str(f, "kind"), licence_ref: opt(f, "licence_ref"), contact_email: opt(f, "contact_email"), contact_phone: opt(f, "contact_phone"),
  }))
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 12 }}>
      <div style={grid}>
        <Field label="Name dealers see" name="display_name" required minLength={2} maxLength={200} defaultValue={provider?.display_name ?? ""} />
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Kind of lender</span>
          <select name="kind" className="g-input" defaultValue={provider?.kind ?? "bank"}>{["bank", "microfinance", "sacco", "leasing", "dealer_finance", "other"].map(k => <option key={k} value={k}>{label(k)}</option>)}</select></label>
        <Field label="Licence number" name="licence_ref" maxLength={120} defaultValue={provider?.licence_ref ?? ""} />
        <Field label="Contact email" name="contact_email" type="email" defaultValue={provider?.contact_email ?? ""} />
        <Field label="Contact phone" name="contact_phone" maxLength={40} defaultValue={provider?.contact_phone ?? ""} />
      </div>
      <p className="g-td-sm" style={{ margin: 0 }}>Changing the licence number sends the profile back to the platform for verification and takes you out of the marketplace until then.</p>
      <Err error={error} />
      <div><button className="g-btn g-btn-primary" disabled={busy}><Save size={15} /> {provider ? "Save profile" : "Create profile"}</button></div>
    </form>
  )
}

export function PublishToggle({ published, verified }: { published: boolean; verified: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const flip = async () => { setBusy(true); setError(""); try { await fm("POST", "provider/publish", { publish: !published }); router.refresh() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className={`g-btn ${published ? "g-btn-outline" : "g-btn-primary"}`} disabled={busy || (!published && !verified)} onClick={flip}>
        {published ? "Hide from the marketplace" : "Show in the marketplace"}</button>
      {!verified && !published && <span className="g-td-sm">Available once the platform has verified your licence.</span>}
      <Err error={error} />
    </div>
  )
}

export function ProductAction({ id, action }: { id: string; action: "publish" | "withdraw" }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <span style={{ display: "grid", gap: 4 }}>
      <button type="button" className={`g-btn g-btn-sm ${action === "publish" ? "g-btn-primary" : "g-btn-ghost"}`} disabled={busy}
        onClick={async () => { setBusy(true); setError(""); try { await fm("POST", `products/${id}/${action}`, {}); router.refresh() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }}>
        {action === "publish" ? "Publish" : "Withdraw"}</button>
      <Err error={error} />
    </span>
  )
}

export function NewProduct({ assetClasses, docKinds }: { assetClasses: string[]; docKinds: string[] }) {
  const [open, setOpen] = useState(false)
  const { busy, error, onSubmit } = useSubmit(f => fm("POST", "products", {
    product_key: str(f, "product_key"), name: str(f, "name"), currency: str(f, "currency"), min_amount: num(f, "min_amount"), max_amount: num(f, "max_amount"),
    min_term_months: num(f, "min_term"), max_term_months: num(f, "max_term"), rate_pct: num(f, "rate_pct"), rate_method: str(f, "rate_method"),
    arrangement_fee_pct: num(f, "fee_pct") ?? 0, arrangement_fee_fixed: num(f, "fee_fixed") ?? 0, frequency: str(f, "frequency"), min_deposit_pct: num(f, "min_deposit_pct") ?? 0,
    max_balloon_pct: num(f, "max_balloon_pct") ?? 0, asset_classes: f.getAll("asset_classes").map(String), insurance_required: f.get("insurance_required") === "on",
    guarantor_over: num(f, "guarantor_over"), required_documents: f.getAll("required_documents").map(String),
  }), () => setOpen(false))
  if (!open) return <button type="button" className="g-btn g-btn-outline" onClick={() => setOpen(true)}><Plus size={15} /> New product or version</button>
  return (
    <form onSubmit={onSubmit} className="g-card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <strong>New product (saved as a draft; publish it to offer it)</strong>
      <div style={grid}>
        <Field label="Key (same key = new version)" name="product_key" required pattern="[a-z0-9-]{3,60}" placeholder="used-cars" />
        <Field label="Name" name="name" required minLength={3} maxLength={200} placeholder="Used car loan" />
        <Field label="Currency" name="currency" required defaultValue="TZS" pattern="[A-Za-z]{3}" maxLength={3} />
        <Field label="Smallest loan" name="min_amount" type="number" required min="1" step="any" />
        <Field label="Largest loan" name="max_amount" type="number" required min="1" step="any" />
        <Field label="Shortest term (months)" name="min_term" type="number" required min="1" max="360" step="1" defaultValue={6} />
        <Field label="Longest term (months)" name="max_term" type="number" required min="1" max="360" step="1" defaultValue={60} />
        <Field label="Rate % a year" name="rate_pct" type="number" required min="0" max="200" step="any" />
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Rate method</span>
          <select name="rate_method" className="g-input" defaultValue="reducing_balance"><option value="reducing_balance">Reducing balance</option><option value="flat">Flat</option></select></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Repayments</span>
          <select name="frequency" className="g-input" defaultValue="monthly"><option value="monthly">Monthly</option><option value="weekly">Weekly</option></select></label>
        <Field label="Arrangement fee %" name="fee_pct" type="number" min="0" max="20" step="any" defaultValue={0} />
        <Field label="Arrangement fee (fixed)" name="fee_fixed" type="number" min="0" step="any" defaultValue={0} />
        <Field label="Minimum deposit %" name="min_deposit_pct" type="number" min="0" max="90" step="any" defaultValue={10} />
        <Field label="Largest balloon %" name="max_balloon_pct" type="number" min="0" max="80" step="any" defaultValue={0} />
        <Field label="Guarantor needed above" name="guarantor_over" type="number" min="1" step="any" />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="g-label">Finances</legend>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{assetClasses.map(a => <label key={a} style={{ display: "flex", gap: 6 }}><input type="checkbox" name="asset_classes" value={a} defaultChecked={a === "car"} />{label(a)}</label>)}</div></fieldset>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="g-label">Documents you need</legend>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{docKinds.map(k => <label key={k} style={{ display: "flex", gap: 6 }}><input type="checkbox" name="required_documents" value={k} defaultChecked={k === "national_id"} />{label(k)}</label>)}</div></fieldset>
      <label style={{ display: "flex", gap: 8 }}><input type="checkbox" name="insurance_required" defaultChecked /> Comprehensive insurance naming you is required before payout</label>
      <Err error={error} />
      <span style={{ display: "flex", gap: 8 }}>
        <button className="g-btn g-btn-primary" disabled={busy}><Save size={15} /> Save draft</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}

export function AuthoriseDealer() {
  const { busy, error, onSubmit } = useSubmit(f => fm("POST", "dealers", { dealer_workspace: str(f, "dealer_workspace"), currency: str(f, "currency"), max_amount: num(f, "max_amount"), status: str(f, "status") }))
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 12 }}>
      <div style={grid}>
        <Field label="Dealer's workspace address" name="dealer_workspace" required minLength={2} maxLength={100} placeholder="the dealer gives you this" />
        <Field label="Currency" name="currency" required defaultValue="TZS" pattern="[A-Za-z]{3}" maxLength={3} />
        <Field label="Largest application (blank: no limit)" name="max_amount" type="number" min="1" step="any" />
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Status</span>
          <select name="status" className="g-input" defaultValue="active"><option value="active">Active</option><option value="suspended">Suspended</option><option value="revoked">Revoked</option></select></label>
      </div>
      <Err error={error} />
      <div><button className="g-btn g-btn-outline" disabled={busy}><UserPlus size={15} /> Save authorisation</button></div>
    </form>
  )
}
