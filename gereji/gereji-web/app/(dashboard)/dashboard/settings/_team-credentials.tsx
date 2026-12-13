"use client"

/**
 * Settings ▸ Team & Staff ▸ Credentials for sign-off.
 *
 * Regulated work (aviation, and any asset flagged "requires qualified sign-off") can only be
 * signed off by someone whose Gulax profile holds a verified, current licence for that industry
 * (gereji-api bookings.routes.ts → profileQualifiesFor). Roles stay in Hudumika; credentials are
 * Gulax data, so they are edited here through /v1/gulax/profiles.
 */
import { useCallback, useEffect, useState } from "react"
import { BadgeCheck, Check, IdCard, Pencil, ShieldAlert, X } from "lucide-react"

type Profile = {
  id: string
  display_name: string
  email?: string | null
  user_email?: string | null
  profile_type: string
  status: string
  trade_specialties: string[] | null
  qualifications: string[] | null
  license_number: string | null
  license_expires_at: string | null
  verified_at: string | null
}

type IndustryOption = { key: string; name: string }

/** People who do or sign off work. Customers, fleet reps and sellers never sign off. */
const WORK_TYPES = ["owner", "staff", "company_technician", "independent_fundi", "aviation_quality", "rental_operator"]
const TYPE_LABEL: Record<string, string> = {
  owner: "Owner", staff: "Staff", company_technician: "Technician", independent_fundi: "Independent fundi",
  aviation_quality: "Aviation quality", rental_operator: "Rental operator",
}

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "")

/** Same rule the API applies, shown here so an owner can see why someone can't sign off. */
function signOff(p: Profile, names: Map<string, string>): { ok: boolean; text: string } {
  if (p.status !== "active") return { ok: false, text: `Profile ${p.status}` }
  if (!p.license_number) return { ok: false, text: "No licence number" }
  if (!p.license_expires_at) return { ok: false, text: "No licence expiry date" }
  if (new Date(p.license_expires_at) <= new Date()) return { ok: false, text: "Licence expired" }
  if (!p.verified_at) return { ok: false, text: "Not verified yet" }
  const inds = new Set(list(p.trade_specialties).map(s => s.toLowerCase()))
  if (p.profile_type === "aviation_quality") inds.add("aviation")
  const covered = [...inds].filter(k => names.has(k)).map(k => names.get(k)!)
  if (covered.length === 0) return { ok: false, text: "No industry selected" }
  return { ok: true, text: covered.join(", ") }
}

export function TeamCredentials({ canEdit }: { canEdit: boolean }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null)
  const [industries, setIndustries] = useState<IndustryOption[]>([])
  const [err, setErr] = useState("")
  const [msg, setMsg] = useState("")
  const [editing, setEditing] = useState<Profile | null>(null)
  const [form, setForm] = useState({ license_number: "", license_expires_at: "", industries: [] as string[], qualifications: "", verified: false })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setErr("")
    const [pr, ir] = await Promise.all([
      fetch("/api/gereji-v2/profiles?status=active").then(r => r.json().then(d => ({ ok: r.ok, d }))).catch(() => ({ ok: false, d: {} as any })),
      fetch("/api/gereji-v2/industries").then(r => (r.ok ? r.json() : null)).catch(() => null),
    ])
    if (!pr.ok) { setProfiles([]); setErr(pr.d?.error ?? "Team credentials could not be loaded."); return }
    setProfiles((pr.d.profiles ?? []).filter((p: Profile) => WORK_TYPES.includes(p.profile_type)))
    if (ir) {
      const ws: any[] = Array.isArray(ir.workspace_industries) ? ir.workspace_industries : []
      const enabled = ws.filter(w => w.is_enabled).map(w => ({ key: String(w.industry_key), name: String(w.display_name) }))
      setIndustries(enabled)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const names = new Map(industries.map(i => [i.key.toLowerCase(), i.name]))

  function openEdit(p: Profile) {
    setMsg(""); setErr("")
    setEditing(p)
    setForm({
      license_number: p.license_number ?? "",
      license_expires_at: day(p.license_expires_at),
      industries: list(p.trade_specialties).filter(k => names.has(k.toLowerCase())),
      qualifications: list(p.qualifications).join(", "),
      verified: Boolean(p.verified_at),
    })
  }

  const close = useCallback(() => setEditing(null), [])
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [editing, close])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    if (form.verified && (!form.license_number.trim() || !form.license_expires_at)) {
      setErr("A licence number and expiry date are needed before you can mark the licence verified."); return
    }
    setSaving(true); setErr("")
    // Keep any specialties that aren't workspace industries (e.g. "airframe"); replace the industry ones.
    const otherSpecialties = list(editing.trade_specialties).filter(k => !names.has(k.toLowerCase()))
    const res = await fetch(`/api/gereji-v2/profiles/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_number: form.license_number.trim() || null,
        license_expires_at: form.license_expires_at ? new Date(`${form.license_expires_at}T23:59:59Z`).toISOString() : null,
        trade_specialties: [...otherSpecialties, ...form.industries],
        qualifications: form.qualifications.split(",").map(s => s.trim()).filter(Boolean),
        // Only when it changed: re-saving shouldn't re-stamp who verified the licence and when.
        ...(form.verified !== Boolean(editing.verified_at) ? { verified: form.verified } : {}),
      }),
    }).catch(() => null)
    setSaving(false)
    const d = await res?.json().catch(() => ({}))
    if (!res?.ok) { setErr(d?.error ?? "Could not save credentials."); return }
    setEditing(null)
    setMsg(`Credentials saved for ${editing.display_name}.`)
    await load()
  }

  return (
    <div className="st-mb28">
      <div className="st-subsec st-mb12" style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <IdCard size={15} aria-hidden="true" /> Credentials for sign-off
      </div>
      <p className="st-sub st-mb12" style={{ margin: 0 }}>
        Aviation work, and any asset marked as needing qualified sign-off, can only be signed off by someone with a
        verified, unexpired licence for that industry. Workspace owners and managers need their own licence too.
      </p>

      {msg && <div className="st-info-blue st-mb12" role="status">{msg}</div>}
      {err && !editing && <div className="g-alert st-mb12" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

      {profiles === null ? (
        <p className="st-sub">Loading team…</p>
      ) : profiles.length === 0 ? (
        <p className="st-sub">No technicians, fundis or quality staff have a Gulax profile yet.</p>
      ) : (
        <div className="g-table-wrap">
          <table className="g-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Licence</th>
                <th>Expires</th>
                <th>Can sign off</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {profiles.map(p => {
                const s = signOff(p, names)
                return (
                  <tr key={p.id}>
                    <td>
                      <div>{p.display_name}</div>
                      <div className="g-td-sm">{TYPE_LABEL[p.profile_type] ?? p.profile_type}{p.user_email || p.email ? ` · ${p.user_email ?? p.email}` : ""}</div>
                    </td>
                    <td className="g-td-muted">{p.license_number ?? "—"}</td>
                    <td className="g-td-muted">{day(p.license_expires_at) || "—"}</td>
                    <td>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 600, color: s.ok ? "#3f434b" : "#b45309" }}>
                        {s.ok ? <BadgeCheck size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
                        {s.text}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {canEdit && (
                        <button type="button" className="g-btn g-btn-sm g-btn-outline" onClick={() => openEdit(p)} aria-label={`Edit credentials for ${p.display_name}`}>
                          <Pencil size={13} /> Edit
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
          <form className="g-modal" role="dialog" aria-modal="true" aria-label={`Credentials for ${editing.display_name}`} onSubmit={save}
            style={{ display: "flex", flexDirection: "column", maxHeight: "calc(100dvh - 48px)" }}>
            <div className="g-modal-header" style={{ padding: "16px 18px" }}>
              <div className="g-modal-title">Credentials · {editing.display_name}</div>
              <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={close} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body" style={{ padding: 18, overflowY: "auto", display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
                <div className="g-form-group" style={{ marginBottom: 0 }}>
                  <label className="g-label" htmlFor="cred-lic">Licence number</label>
                  <input id="cred-lic" className="g-input" value={form.license_number} autoFocus
                    onChange={e => setForm(f => ({ ...f, license_number: e.target.value, verified: false }))} placeholder="e.g. TCAA-AML-0921" />
                </div>
                <div className="g-form-group" style={{ marginBottom: 0 }}>
                  <label className="g-label" htmlFor="cred-exp">Expires on</label>
                  <input id="cred-exp" className="g-input" type="date" value={form.license_expires_at}
                    onChange={e => setForm(f => ({ ...f, license_expires_at: e.target.value, verified: false }))} />
                </div>
              </div>

              <div>
                <div className="g-label">Industries this licence covers</div>
                {industries.length === 0 ? (
                  <p className="st-sub" style={{ margin: 0 }}>Enable industries first in Industries &amp; Workspace Setup.</p>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {industries.map(i => {
                      const on = form.industries.some(k => k.toLowerCase() === i.key.toLowerCase())
                      return (
                        <button key={i.key} type="button" aria-pressed={on}
                          className={`g-btn g-btn-sm ${on ? "g-btn-primary" : "g-btn-outline"}`}
                          onClick={() => setForm(f => ({
                            ...f, verified: false,
                            industries: on ? f.industries.filter(k => k.toLowerCase() !== i.key.toLowerCase()) : [...f.industries, i.key],
                          }))}>
                          {on && <Check size={12} />} {i.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="g-form-group" style={{ marginBottom: 0 }}>
                <label className="g-label" htmlFor="cred-quals">Licence classes / qualification codes <span style={{ fontWeight: 500, color: "var(--g-text-muted)" }}>(optional, comma separated)</span></label>
                <input id="cred-quals" className="g-input" value={form.qualifications}
                  onChange={e => setForm(f => ({ ...f, qualifications: e.target.value }))} placeholder="e.g. TCAA-AME-B1, B2" />
              </div>

              <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={form.verified} style={{ marginTop: 2 }}
                  onChange={e => setForm(f => ({ ...f, verified: e.target.checked }))} />
                <span>
                  <strong>I have checked this licence</strong> against the original document or the regulator&apos;s register.
                  Changing the licence, expiry or industries clears this tick.
                </span>
              </label>

              {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}
            </div>
            <div className="g-modal-footer" style={{ padding: "14px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={close}>Cancel</button>
              <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>{saving ? "Saving…" : "Save credentials"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
