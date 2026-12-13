"use client"

/**
 * One edit form for every Gulax record type. A page lists the fields, the
 * current values and the API route; this saves only the fields that changed
 * (PATCH by default) and goes back to the record. Routed page, never a popup.
 */
import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Save } from "lucide-react"

export type FieldDef = {
  name: string
  label: string
  type?: "text" | "number" | "date" | "datetime" | "email" | "tel" | "textarea" | "select" | "checkbox"
  options?: { value: string; label: string }[]
  required?: boolean
  placeholder?: string
  hint?: string
  min?: number
  step?: number
  /** Full-width row (textareas default to full width). */
  wide?: boolean
}

type Values = Record<string, unknown>

function toInput(v: unknown, type: FieldDef["type"]): string | boolean {
  if (type === "checkbox") return Boolean(v)
  if (v === null || v === undefined) return ""
  if (v instanceof Date) v = Number.isNaN(v.getTime()) ? "" : v.toISOString()
  if (type === "date") return String(v).slice(0, 10)
  if (type === "datetime") {
    const d = new Date(String(v))
    return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  return String(v)
}

function fromInput(v: string | boolean, type: FieldDef["type"], blankAs: "null" | "empty" = "null"): unknown {
  if (type === "checkbox") return Boolean(v)
  if (v === "") return blankAs === "empty" && (type === undefined || ["text", "textarea", "email", "tel", "select"].includes(type)) ? "" : null
  if (type === "number") return Number(v)
  if (type === "datetime") return new Date(String(v)).toISOString()
  return v
}

export function RecordForm({
  fields, initial, endpoint, method = "PATCH", backHref, backLabel = "Back", submitLabel = "Save changes", redirectTo, transform, blankAs = "null",
}: {
  fields: FieldDef[]
  initial: Values
  endpoint: string
  method?: "PATCH" | "PUT" | "POST"
  backHref: string
  backLabel?: string
  submitLabel?: string
  /** Where to go after saving; defaults to backHref. */
  redirectTo?: string
  /** Reshape the changed values before sending (e.g. nest them for the API). */
  transform?: (changed: Values, all: Values) => Values
  /** How a cleared text field is sent: null (default) or "" for APIs whose text fields aren't nullable. Cleared numbers and dates are left out when "empty". */
  blankAs?: "null" | "empty"
}) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string | boolean>>(
    () => Object.fromEntries(fields.map(f => [f.name, toInput(initial[f.name], f.type)])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    const all: Values = {}
    const changed: Values = {}
    for (const f of fields) {
      const v = fromInput(values[f.name], f.type, blankAs)
      all[f.name] = v
      if (blankAs === "empty" && v === null) continue
      if (method !== "PATCH" || toInput(initial[f.name], f.type) !== values[f.name]) changed[f.name] = v
    }
    for (const f of fields) if (f.required && (all[f.name] === null || all[f.name] === "")) { setError(`${f.label} is required.`); return }
    if (Object.keys(changed).length === 0) { router.push(redirectTo ?? backHref); return }
    setSaving(true)
    const res = await fetch(endpoint, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(transform ? transform(changed, all) : changed),
    })
    const d = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setError(d.error ?? d.message ?? `Could not save (${res.status})`); return }
    router.push(redirectTo ?? backHref)
    router.refresh()
  }

  return (
    <form onSubmit={submit} className="g-card" style={{ maxWidth: 820, display: "grid", gap: 16 }}>
      <Link href={backHref} className="g-btn g-btn-ghost g-btn-sm" style={{ justifySelf: "start" }}><ArrowLeft size={14} /> {backLabel}</Link>
      {error && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{error}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 14 }}>
        {fields.map(f => {
          const id = `rf-${f.name}`
          const v = values[f.name]
          const set = (nv: string | boolean) => setValues(s => ({ ...s, [f.name]: nv }))
          const wide = f.wide ?? f.type === "textarea"
          return (
            <div key={f.name} className="g-form-group" style={wide ? { gridColumn: "1 / -1" } : undefined}>
              {f.type === "checkbox" ? (
                <label htmlFor={id} style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                  <input id={id} type="checkbox" checked={Boolean(v)} onChange={e => set(e.target.checked)} /> {f.label}
                </label>
              ) : (
                <>
                  <label htmlFor={id} className="g-label">{f.label}{f.required ? " *" : ""}</label>
                  {f.type === "textarea" ? (
                    <textarea id={id} className="g-textarea" rows={4} value={String(v)} placeholder={f.placeholder} onChange={e => set(e.target.value)} />
                  ) : f.type === "select" ? (
                    <select id={id} className="g-select" value={String(v)} onChange={e => set(e.target.value)}>
                      {!f.required && <option value="">—</option>}
                      {(f.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <input
                      id={id} className="g-input" value={String(v)} placeholder={f.placeholder} min={f.min} step={f.step}
                      type={f.type === "datetime" ? "datetime-local" : f.type ?? "text"}
                      onChange={e => set(e.target.value)}
                    />
                  )}
                </>
              )}
              {f.hint && <div className="st-hint" style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{f.hint}</div>}
            </div>
          )
        })}
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Link href={backHref} className="g-btn g-btn-ghost">Cancel</Link>
        <button type="submit" className="g-btn g-btn-primary" disabled={saving}><Save size={14} /> {saving ? "Saving…" : submitLabel}</button>
      </div>
    </form>
  )
}
