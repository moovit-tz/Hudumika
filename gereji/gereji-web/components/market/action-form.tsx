"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

/**
 * Small inline forms for the marketplaces' step-by-step actions: one button opens a form, the form
 * runs one API call, and the page refreshes on success. Errors show the API's own message.
 */
export function Action({ label, icon, variant = "outline", children, run, submitLabel, hint }: {
  label: string; icon?: React.ReactNode; variant?: "primary" | "outline" | "ghost" | "danger"; submitLabel?: string; hint?: string
  children?: React.ReactNode; run: (f: FormData) => Promise<unknown>
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    try { await run(new FormData(e.currentTarget)); setOpen(false); router.refresh() } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className={`g-btn g-btn-${variant}`} onClick={() => setOpen(true)}>{icon} {label}</button>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 14, maxWidth: 560 }}>
      <strong>{label}</strong>
      {hint && <p className="g-td-sm" style={{ margin: 0 }}>{hint}</p>}
      {children}
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}>
        <button className={`g-btn g-btn-${variant === "danger" ? "danger" : "primary"}`} disabled={busy}>{busy ? "Working…" : submitLabel ?? "Confirm"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}

export const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>{p.type === "number" ? <NumberInput className="g-input" {...(({ type: _t, value, defaultValue, ...r }) => ({ ...r, value: value as string | number | undefined, defaultValue: defaultValue as string | number | undefined }))(p)} /> : <input className="g-input" {...p} />}</label>
)
export const Text = ({ label, ...p }: { label: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span><textarea className="g-input" rows={3} {...p} /></label>
)
export const Select = ({ label, options, ...p }: { label: string; options: [string, string][] } & React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>
    <select className="g-input" {...p}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
)
export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim()
export const numOf = (f: FormData, k: string) => Number(str(f, k))
export const optional = (f: FormData, k: string) => str(f, k) || undefined
export const todayIso = () => new Date().toISOString().slice(0, 10)
