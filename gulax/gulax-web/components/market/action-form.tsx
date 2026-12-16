"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"
import "./action-form.css"

/**
 * Small inline forms for the marketplaces' step-by-step actions: one button opens a form, the form
 * runs one API call, and the page refreshes on success. Errors show the API's own message.
 */
export function Action({ label, icon, variant = "outline", children, run, submitLabel, hint, modal, wide, steps, size, onDone }: {
  label: string; icon?: React.ReactNode; variant?: "primary" | "outline" | "ghost" | "danger"; submitLabel?: string; hint?: string
  children?: React.ReactNode; run: (f: FormData) => Promise<unknown>
  /** False keeps the form inline. */
  modal?: boolean
  wide?: boolean
  /** A popup form in steps; every step's fields stay in the one form, so it submits once. */
  steps?: { label: string; content: React.ReactNode }[]
  size?: "sm"
  onDone?: (message: string) => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [step, setStep] = useState(0)
  const formRef = useRef<HTMLFormElement | null>(null)
  const stepRefs = useRef<(HTMLDivElement | null)[]>([])
  // Popups by default, so a form never makes its page longer.
  const asModal = modal !== false || !!steps

  useEffect(() => {
    if (!open || !asModal) return
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) setOpen(false) }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [open, asModal, busy])

  /** The first step with an invalid field, checked by the browser's own rules. */
  function firstInvalid(upTo: number) {
    for (let i = 0; i <= upTo; i++) {
      const el = stepRefs.current[i]
      if (el && el.querySelector(":invalid")) return i
    }
    return -1
  }
  function report(i: number) {
    setStep(i)
    requestAnimationFrame(() => (stepRefs.current[i]?.querySelector(":invalid") as HTMLInputElement | null)?.reportValidity())
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (steps) {
      const bad = firstInvalid(steps.length - 1)
      if (bad >= 0) { report(bad); return }
    } else if (!e.currentTarget.checkValidity()) { e.currentTarget.reportValidity(); return }
    setBusy(true); setError("")
    try { await run(new FormData(e.currentTarget)); setOpen(false); setStep(0); onDone?.(`${label}: done.`); router.refresh() } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  const btnCls = `g-btn g-btn-${variant}${size === "sm" ? " g-btn-sm" : ""}`
  if (asModal) {
    const last = steps ? step === steps.length - 1 : true
    return (
      <>
        <button type="button" className={btnCls} onClick={() => { setOpen(true); setStep(0); setError("") }}>{icon} {label}</button>
        {open && typeof document !== "undefined" && createPortal(
          <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) setOpen(false) }}>
            <div className={`g-modal afm-modal${wide || steps ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={label}>
              <div className="g-modal-header">
                <div className="g-modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>{icon}{label}</div>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)} aria-label="Close" disabled={busy}><X size={15} /></button>
              </div>
              {steps && (
                <ol className="afm-steps">
                  {steps.map((s, i) => (
                    <li key={s.label} className={i === step ? "is-on" : i < step ? "is-done" : ""} aria-current={i === step ? "step" : undefined}>
                      <button type="button" onClick={() => { if (i <= step) setStep(i); else { const bad = firstInvalid(i - 1); if (bad >= 0) report(bad); else setStep(i) } }}>
                        <span className="afm-step-no">{i < step ? <Check size={12} /> : i + 1}</span><span>{s.label}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <form ref={formRef} onSubmit={submit} noValidate className="afm-form">
                <div className={`afm-body${steps ? " is-fixed" : ""}`}>
                  {hint && <p className="afm-hint">{hint}</p>}
                  {steps
                    ? steps.map((s, i) => <div key={s.label} ref={el => { stepRefs.current[i] = el }} className="afm-step" hidden={i !== step}>{s.content}</div>)
                    : children}
                  {error && <span role="alert" className="afm-err">{error}</span>}
                </div>
                <div className="g-modal-footer afm-foot">
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)} disabled={busy} style={{ marginRight: "auto" }}>Cancel</button>
                  {steps && step > 0 && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setStep(step - 1)} disabled={busy}><ChevronLeft size={14} /> Back</button>}
                  {!last
                    ? <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => { const bad = firstInvalid(step); if (bad >= 0) report(bad); else setStep(step + 1) }}>Next <ChevronRight size={14} /></button>
                    : <button type="submit" className={`g-btn g-btn-sm g-btn-${variant === "danger" ? "danger" : "primary"}`} disabled={busy}>{busy ? "Working…" : submitLabel ?? "Confirm"}</button>}
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
      </>
    )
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
