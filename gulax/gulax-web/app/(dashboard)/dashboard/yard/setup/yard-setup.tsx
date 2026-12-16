"use client"

/**
 * Yard setup (/dashboard/yard/setup): one card that fills the screen, no page scroll.
 * Tabs: Spaces (table, rows page to fit, with a summary panel) · Parking tariff (rate card + history)
 * · Wash services (cards, page to fit). Every form opens in a popup. Theme tokens only (ysu- prefix).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, Plus, Ban, CheckCircle2, Pencil, Search, ChevronLeft, ChevronRight, ParkingSquare, Receipt, Droplets,
  Clock, Moon, Ticket, Timer, CalendarDays,
} from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Action, Field, Select, str, numOf, todayIso } from "@/components/market/action-form"
import { useCurrency } from "@/lib/currency-context"
import { useModules } from "@/lib/module-context"
import type { Space } from "@/lib/data/yard"
import "./yard-setup.css"

type Tariff = { id: string; name: string; currency: string; grace_minutes: number; hourly_rate: string; daily_cap: string | null; overnight_fee: string; overnight_cutoff: string; lost_ticket_fee: string; effective_from: string; effective_to: string | null }
type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }
type Tab = "spaces" | "tariff" | "wash"
type Status = "all" | "open" | "occupied" | "blocked"

const TYPES: [string, string][] = [["parking", "Parking bay"], ["wash_lane", "Wash lane"], ["reception", "Reception"], ["inspection", "Inspection"], ["workshop_bay", "Workshop bay"], ["secure_storage", "Secure storage"], ["collection", "Collection point"]]
const SIZES: [string, string][] = [["small", "Small"], ["medium", "Medium"], ["large", "Large / SUV"], ["heavy", "Heavy"]]
const typeLabel = (v: string) => TYPES.find(t => t[0] === v)?.[1] ?? v
const sizeLabel = (v: string) => SIZES.find(s => s[0] === v)?.[1] ?? v
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
const isBlocked = (s: Space) => !!s.blocked_reason || !s.active

async function api(path: string, body: unknown, method = "POST") {
  const r = await fetch(`/api/yard/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({})) as { error?: string; details?: { message?: string }[] }
  if (!r.ok) throw new Error(d.error ?? d.details?.[0]?.message ?? "Couldn't save")
  return d
}

/** Measures a box so lists show exactly what fits, then page. */
function useBox() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [size, setSize] = useState({ w: 0, h: 0, rows: 8 })
  useEffect(() => {
    if (!el) return
    const fit = () => {
      const cs = getComputedStyle(el), px = (v: string) => parseFloat(v) || 0
      const w = Math.floor(el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)), h = Math.floor(el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom))
      // Row height and spacing differ between the two skins, so read them off the drawn rows.
      const row = el.querySelector("tbody tr"), next = row?.nextElementSibling
      const top = el.getBoundingClientRect().top, r = row?.getBoundingClientRect()
      const pitch = !r ? 0 : next ? next.getBoundingClientRect().top - r.top : r.height + 8
      setSize(old => {
        const rows = r && pitch > 0 ? Math.max(1, Math.floor((top + h - r.top + (pitch - r.height)) / pitch)) : old.rows
        return old.w === w && old.h === h && old.rows === rows ? old : { w, h, rows }
      })
    }
    const ro = new ResizeObserver(fit), mo = new MutationObserver(fit)
    ro.observe(el); mo.observe(el, { childList: true, subtree: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [el])
  return { ref, ...size }
}

function Pager({ page, pages, total, from, to, onPage, noun }: { page: number; pages: number; total: number; from: number; to: number; onPage: (p: number) => void; noun: string }) {
  return (
    <div className="ysu-pager">
      <span>{total ? `${from}–${to} of ${total} ${noun}` : `No ${noun}`}</span>
      <span className="ysu-pager-btns">
        <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft size={15} /></button>
        <span className="ysu-pager-no">{page + 1} / {pages}</span>
        <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronRight size={15} /></button>
      </span>
    </div>
  )
}

/** Top-down yard: bays, one lane, a few parked cars. Neutral strokes; the accent marks the open bay. */
function YardArt() {
  return (
    <svg viewBox="0 0 220 150" className="ysu-art" aria-hidden="true">
      <rect x="6" y="6" width="208" height="138" rx="14" fill="currentColor" opacity="0.05" />
      <rect x="6" y="66" width="208" height="18" fill="currentColor" opacity="0.06" />
      {[0, 1, 2, 3, 4].map(i => <line key={`t${i}`} x1={26 + i * 40} y1="66" x2={26 + i * 40} y2="84" stroke="currentColor" strokeOpacity="0.18" strokeDasharray="3 4" />)}
      {[0, 1, 2, 3, 4, 5].map(i => <line key={`a${i}`} x1={14 + i * 38.4} y1="14" x2={14 + i * 38.4} y2="60" stroke="currentColor" strokeOpacity="0.28" strokeWidth="2" />)}
      {[0, 1, 2, 3, 4, 5].map(i => <line key={`b${i}`} x1={14 + i * 38.4} y1="90" x2={14 + i * 38.4} y2="136" stroke="currentColor" strokeOpacity="0.28" strokeWidth="2" />)}
      {[[0, 1], [2, 1], [3, 1], [1, 2], [4, 2]].map(([i, r]) => (
        <g key={`c${i}${r}`} transform={`translate(${21 + i * 38.4} ${r === 1 ? 20 : 96})`}>
          <rect width="24" height="36" rx="7" fill="currentColor" opacity="0.32" />
          <rect x="4" y={r === 1 ? 6 : 22} width="16" height="8" rx="3" fill="currentColor" opacity="0.22" />
        </g>
      ))}
      <rect x={14 + 1 * 38.4 + 3} y="17" width="32.4" height="40" rx="6" fill="none" stroke="var(--g-brand)" strokeWidth="2" strokeDasharray="4 3" />
      <text x={14 + 1 * 38.4 + 19.2} y="42" textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--g-brand)">P</text>
    </svg>
  )
}

export function YardSetup({ branchId, branchName, spaces, tariffs, services }: { branchId: string; branchName: string; spaces: Space[]; tariffs: Tariff[]; services: Service[] }) {
  const router = useRouter()
  const { format } = useCurrency()
  // Each add-on sets up its own part: bays and the tariff for Yard & Parking, lanes and services for Wash Bays.
  const on = useModules()
  const washOnly = on.wash && !on.yard
  const types = TYPES.filter(([v]) => v === "wash_lane" ? on.wash : on.yard)
  const thing = washOnly ? "lane" : "space"
  const [tab, setTab] = useState<Tab>("spaces")
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const done = (text: string) => setNote({ ok: true, text })
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 4000); return () => clearTimeout(t) }, [note])

  // ── Spaces ──
  const [q, setQ] = useState("")
  const [zone, setZone] = useState("")
  const [status, setStatus] = useState<Status>("all")
  const [spPage, setSpPage] = useState(0)
  const spBox = useBox()
  const zones = useMemo(() => [...new Set(spaces.map(s => s.zone))].sort(), [spaces])
  const counts = useMemo(() => ({
    all: spaces.length,
    open: spaces.filter(s => !isBlocked(s) && !s.occupant).length,
    occupied: spaces.filter(s => !isBlocked(s) && !!s.occupant).length,
    blocked: spaces.filter(isBlocked).length,
  }), [spaces])
  const byType = useMemo(() => TYPES.map(([v, l]) => {
    const of = spaces.filter(s => s.space_type === v)
    return { v, l, total: of.length, used: of.filter(s => !isBlocked(s) && !!s.occupant).length, blocked: of.filter(isBlocked).length }
  }).filter(t => t.total > 0), [spaces])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return spaces.filter(s =>
      (!zone || s.zone === zone)
      && (status === "all" || (status === "blocked" ? isBlocked(s) : status === "occupied" ? !isBlocked(s) && !!s.occupant : !isBlocked(s) && !s.occupant))
      && (!t || [s.code, s.zone, s.occupant ?? "", typeLabel(s.space_type)].some(x => x.toLowerCase().includes(t))))
  }, [spaces, q, zone, status])
  const spRows = spBox.rows
  const spPages = Math.max(1, Math.ceil(shown.length / spRows))
  const spP = Math.min(spPage, spPages - 1)
  const spSlice = shown.slice(spP * spRows, spP * spRows + spRows)
  useEffect(() => setSpPage(0), [q, zone, status])

  // ── Tariff ──
  const today = todayIso()
  const current = useMemo(() => tariffs
    .filter(t => t.effective_from.slice(0, 10) <= today && (!t.effective_to || t.effective_to.slice(0, 10) > today))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null, [tariffs, today])
  const tfBox = useBox()
  const [tfPage, setTfPage] = useState(0)
  const history = useMemo(() => [...tariffs].sort((a, b) => b.effective_from.localeCompare(a.effective_from)), [tariffs])
  const tfRows = tfBox.h ? Math.max(1, Math.floor(tfBox.h / 64)) : 5
  const tfPages = Math.max(1, Math.ceil(history.length / tfRows))
  const tfP = Math.min(tfPage, tfPages - 1)

  // ── Wash ──
  const wsBox = useBox()
  const [wsPage, setWsPage] = useState(0)
  const wsCols = wsBox.w ? Math.max(1, Math.floor((wsBox.w + 12) / 232)) : 3
  const wsRowsN = wsBox.h ? Math.max(1, Math.floor((wsBox.h + 12) / 150)) : 2
  const wsPer = wsCols * wsRowsN
  const wsPages = Math.max(1, Math.ceil(services.length / wsPer))
  const wsP = Math.min(wsPage, wsPages - 1)

  const addSpaces = async (f: FormData) => {
    const z = str(f, "zone"), first = str(f, "code").toUpperCase()
    const n = Math.min(50, Math.max(1, numOf(f, "count") || 1))
    const m = first.match(/^(.*?)(\d+)$/)
    for (let i = 0; i < n; i++) {
      const code = n === 1 ? first : m ? `${m[1]}${String(Number(m[2]) + i).padStart(m[2].length, "0")}` : `${first}-${i + 1}`
      try { await api("spaces", { branch_id: branchId, zone: z, code, space_type: str(f, "space_type"), size_class: str(f, "size_class") }) }
      catch (e) { if (i > 0) router.refresh(); throw new Error(`${i ? `Added ${i}; stopped at ${code}: ` : ""}${(e as Error).message}`) }
    }
    done(`Added ${n} ${thing}${n > 1 ? "s" : ""}`)
  }

  const tariffForm = (
    <Action modal wide variant="primary" size="sm" icon={<Plus size={14} />} label={current ? "New tariff" : "Set the tariff"} submitLabel="Save tariff"
      hint="A new tariff applies from its start date; visits already on site keep the tariff they arrived under."
      onDone={() => done("Tariff saved")}
      steps={[
        { label: "Rates", content: (
          <div className="afm-grid">
            <Field label="Name" name="name" defaultValue={current?.name ?? "Standard"} required />
            <Field label="Applies from" name="effective_from" type="date" defaultValue={today} required />
            <Field label="Free minutes" name="grace_minutes" type="number" step="1" min="0" defaultValue={current?.grace_minutes ?? 15} required />
            <Field label="Per started hour" name="hourly_rate" type="number" min="0" defaultValue={current ? Number(current.hourly_rate) : ""} required />
            <Field label="Daily cap (optional)" name="daily_cap" type="number" min="0" defaultValue={current?.daily_cap ? Number(current.daily_cap) : ""} />
          </div>) },
        { label: "Overnight & extras", content: (
          <div className="afm-grid">
            <Field label="Overnight fee" name="overnight_fee" type="number" min="0" defaultValue={current ? Number(current.overnight_fee) : 0} />
            <Field label="Overnight after" name="overnight_cutoff" type="time" defaultValue={current?.overnight_cutoff.slice(0, 5) ?? "22:00"} />
            <Field label="Lost ticket fee" name="lost_ticket_fee" type="number" min="0" defaultValue={current ? Number(current.lost_ticket_fee) : 0} />
            <label className="ysu-check"><input type="checkbox" name="charge_during_service" /> Also charge while in workshop{on.wash ? ", inspection or wash" : " or inspection"}</label>
          </div>) },
      ]}
      run={f => api("tariffs", {
        branch_id: branchId, name: str(f, "name"), grace_minutes: numOf(f, "grace_minutes"), hourly_rate: numOf(f, "hourly_rate"),
        daily_cap: str(f, "daily_cap") ? numOf(f, "daily_cap") : null, overnight_fee: numOf(f, "overnight_fee") || 0,
        overnight_cutoff: str(f, "overnight_cutoff") || "22:00", lost_ticket_fee: numOf(f, "lost_ticket_fee") || 0,
        charge_during_service: f.get("charge_during_service") === "on", effective_from: str(f, "effective_from"),
      })} />
  )

  const washForm = (svc?: Service) => (
    <Action modal size="sm" variant={svc ? "ghost" : "primary"} icon={svc ? <Pencil size={13} /> : <Plus size={14} />}
      label={svc ? "Edit" : "Add wash service"} submitLabel={svc ? "Save changes" : "Add service"}
      onDone={() => done(svc ? `${svc.name} updated` : "Wash service added")}
      run={f => svc
        ? api(`wash/services/${svc.id}`, { name: str(f, "name"), duration_minutes: numOf(f, "duration_minutes"), price: numOf(f, "price") }, "PATCH")
        : api("wash/services", { branch_id: branchId, name: str(f, "name"), size_class: str(f, "size_class"), duration_minutes: numOf(f, "duration_minutes"), price: numOf(f, "price") })}>
      <Field label="Name" name="name" defaultValue={svc?.name} placeholder="e.g. Exterior wash" required />
      <div className="afm-grid">
        {svc
          ? <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Vehicle size</span><input className="g-input" value={sizeLabel(svc.size_class)} disabled /></label>
          : <Select label="Vehicle size" name="size_class" options={SIZES} defaultValue="medium" />}
        <Field label="Minutes" name="duration_minutes" type="number" step="1" min="1" defaultValue={svc?.duration_minutes ?? 30} required />
        <Field label="Price" name="price" type="number" min="0" defaultValue={svc ? Number(svc.price) : ""} required />
      </div>
    </Action>
  )

  const TABS: { id: Tab; label: string; icon: React.ReactNode; n?: number }[] = [
    { id: "spaces", label: washOnly ? "Wash lanes" : "Spaces", icon: <ParkingSquare size={15} />, n: spaces.length },
    ...(on.yard ? [{ id: "tariff" as const, label: "Parking tariff", icon: <Receipt size={15} /> }] : []),
    ...(on.wash ? [{ id: "wash" as const, label: "Wash services", icon: <Droplets size={15} />, n: services.length }] : []),
  ]

  return (
    <section className="g-card ysu" aria-label={`${washOnly ? "Wash" : "Yard"} setup for ${branchName}`}>
      <header className="ysu-head">
        <Link href={`/dashboard/yard${washOnly ? "/wash" : ""}?branch=${branchId}`} className="g-btn g-btn-ghost g-btn-sm ysu-back"><ArrowLeft size={15} /> {washOnly ? "Wash Bays" : "Yard"}</Link>
        <div className="ysu-title">
          <h2>{washOnly ? "Wash setup" : "Yard setup"}</h2>
          <span>{branchName}</span>
        </div>
        <div className="ysu-tabs" role="tablist" aria-label="Setup sections">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-label={t.label} aria-selected={tab === t.id} className={tab === t.id ? "is-on" : ""} onClick={() => setTab(t.id)}>
              {t.icon}<span className="ysu-tab-l">{t.label}</span>{t.n !== undefined && <span className="ysu-tab-n">{t.n}</span>}
            </button>
          ))}
        </div>
        <div className="ysu-head-act">
          {note && <span className={`ysu-note${note.ok ? "" : " is-bad"}`} role="status">{note.text}</span>}
          {tab === "spaces" && (
            <Action modal size="sm" variant="primary" icon={<Plus size={14} />} label={`Add ${thing}s`} submitLabel={`Add ${thing}s`}
              hint={washOnly ? "Codes count up from the first one: W1 with 3 makes W1–W3." : "Codes count up from the first one: P01 with 5 makes P01–P05."} run={addSpaces}>
              <div className="afm-grid">
                <Field label="Zone" name="zone" placeholder={washOnly ? "e.g. Wash area" : "e.g. Front yard"} list="ysu-zones" required />
                <Field label="First code" name="code" placeholder={washOnly ? "e.g. W1" : "e.g. P01"} required style={{ textTransform: "uppercase" }} />
                <Select label="Type" name="space_type" options={types} defaultValue={types[0]?.[0]} />
                <Select label="Takes up to" name="size_class" options={SIZES} defaultValue="large" />
                <Field label="How many" name="count" type="number" step="1" min="1" max="50" defaultValue={1} required />
              </div>
              <datalist id="ysu-zones">{zones.map(z => <option key={z} value={z} />)}</datalist>
            </Action>
          )}
          {tab === "tariff" && tariffForm}
          {tab === "wash" && washForm()}
        </div>
      </header>

      {tab === "spaces" && (
        <div className="ysu-body ysu-split">
          <div className="ysu-main">
            <div className="ysu-tools">
              <div className="ysu-seg" role="group" aria-label="Status">
                {(["all", "open", "occupied", "blocked"] as Status[]).map(s => (
                  <button key={s} type="button" className={status === s ? "is-on" : ""} aria-pressed={status === s} onClick={() => setStatus(s)}>
                    {s[0].toUpperCase() + s.slice(1)} <span>{counts[s]}</span>
                  </button>
                ))}
              </div>
              <select className="g-select ysu-zone" aria-label="Zone" value={zone} onChange={e => setZone(e.target.value)}>
                <option value="">All zones</option>
                {zones.map(z => <option key={z} value={z}>{z}</option>)}
              </select>
              <label className="ysu-search"><Search size={15} aria-hidden="true" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Code, zone, vehicle…" aria-label="Search spaces" /></label>
            </div>
            <div className="ysu-table-box" ref={spBox.ref}>
              {spaces.length === 0 ? (
                <div className="ysu-empty"><YardArt /><strong>No {thing}s yet</strong><span>{washOnly ? "Add the lanes you wash vehicles on to start taking bookings." : "Add the bays and holding areas of this branch to start parking vehicles."}</span></div>
              ) : shown.length === 0 ? (
                <div className="ysu-empty"><strong>Nothing matches</strong><span>Try another zone, status or search.</span></div>
              ) : (
                <table className="g-table ysu-table">
                  <thead><tr><th>Code</th><th>Zone</th><th className="ysu-c-type">Type</th><th className="ysu-c-size">Takes up to</th><th>Status</th><th aria-label="Actions" /></tr></thead>
                  <tbody>{spSlice.map(s => (
                    <tr key={s.id}>
                      <td className="g-mono ysu-code">{s.code}</td>
                      <td className="ysu-trunc">{s.zone}</td>
                      <td className="ysu-c-type">{typeLabel(s.space_type)}</td>
                      <td className="ysu-c-size">{sizeLabel(s.size_class)}</td>
                      <td>{isBlocked(s)
                        ? <span className="ysu-pill is-blocked" title={s.blocked_reason ?? undefined}><Ban size={12} /> {s.blocked_reason ? `Blocked · ${s.blocked_reason}` : "Blocked"}</span>
                        : s.occupant ? <span className="ysu-pill is-used">{s.occupant}</span>
                        : <span className="ysu-pill is-open">Open</span>}</td>
                      <td><div className="ysu-acts">
                        <Action modal size="sm" variant="ghost" icon={<Pencil size={13} />} label="Edit" submitLabel="Save" onDone={() => done(`${s.code} updated`)}
                          run={f => api(`spaces/${s.id}`, { zone: str(f, "zone"), size_class: str(f, "size_class") }, "PATCH")}>
                          <p className="afm-hint">Space <strong>{s.code}</strong> · {typeLabel(s.space_type)}</p>
                          <div className="afm-grid">
                            <Field label="Zone" name="zone" defaultValue={s.zone} list="ysu-zones-e" required />
                            <Select label="Takes up to" name="size_class" options={SIZES} defaultValue={s.size_class} />
                          </div>
                          <datalist id="ysu-zones-e">{zones.map(z => <option key={z} value={z} />)}</datalist>
                        </Action>
                        {isBlocked(s)
                          ? <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={async () => { try { await api(`spaces/${s.id}`, { blocked_reason: null, active: true }, "PATCH"); done(`${s.code} reopened`); router.refresh() } catch (e) { setNote({ ok: false, text: (e as Error).message }) } }}><CheckCircle2 size={13} /> Open</button>
                          : <Action modal size="sm" variant="ghost" icon={<Ban size={13} />} label="Block" submitLabel={`Block ${s.code}`} onDone={() => done(`${s.code} blocked`)}
                              hint="A blocked space can't take vehicles until it's opened again."
                              run={f => api(`spaces/${s.id}`, { blocked_reason: str(f, "reason") }, "PATCH")}>
                              <Field label={`Why is ${s.code} closed?`} name="reason" placeholder="e.g. Drain repair" required />
                            </Action>}
                      </div></td>
                    </tr>))}</tbody>
                </table>
              )}
            </div>
            <Pager page={spP} pages={spPages} total={shown.length} from={shown.length ? spP * spRows + 1 : 0} to={Math.min(shown.length, spP * spRows + spRows)} onPage={setSpPage} noun={`${thing}s`} />
          </div>
          <aside className="ysu-side" aria-label="Space summary">
            <div className="ysu-figs">
              <div><strong>{counts.open}</strong><span>Open</span></div>
              <div><strong>{counts.occupied}</strong><span>In use</span></div>
              <div><strong>{counts.blocked}</strong><span>Blocked</span></div>
            </div>
            <div className="ysu-types">
              {byType.length === 0 && <span className="ysu-muted">What you add shows here by type.</span>}
              {byType.map(t => (
                <div key={t.v} className="ysu-type">
                  <span className="ysu-type-l">{t.l}<em>{t.used}/{t.total}</em></span>
                  <span className="ysu-bar" aria-hidden="true">
                    <i style={{ width: `${(t.used / t.total) * 100}%` }} />
                    <b style={{ width: `${(t.blocked / t.total) * 100}%` }} />
                  </span>
                </div>
              ))}
            </div>
            {spaces.length > 0 && <div className="ysu-side-art"><YardArt /><span>{zones.length} zone{zones.length === 1 ? "" : "s"} · {spaces.length} {thing}{spaces.length === 1 ? "" : "s"}</span></div>}
          </aside>
        </div>
      )}

      {tab === "tariff" && (
        <div className="ysu-body ysu-split">
          <div className="ysu-main ysu-rate">
            {current ? (
              <>
                <div className="ysu-rate-head">
                  <div><h3>{current.name}</h3><span><CalendarDays size={13} /> In force since {day(current.effective_from)}{current.effective_to ? ` · ends ${day(current.effective_to)}` : ""}</span></div>
                  <DeleteRecordButton endpoint={`/api/yard/tariffs/${current.id}/end`} method="POST" label="End tariff"
                    confirmText={`End the ${current.name} tariff today? Visits it already priced keep it.`} />
                </div>
                <div className="ysu-rate-grid">
                  <div className="ysu-rate-tile is-key"><Clock size={18} /><span>Per started hour</span><strong>{format(Number(current.hourly_rate))}</strong></div>
                  <div className="ysu-rate-tile"><Timer size={18} /><span>Free minutes</span><strong>{current.grace_minutes} min</strong></div>
                  <div className="ysu-rate-tile"><Receipt size={18} /><span>Daily cap</span><strong>{current.daily_cap ? format(Number(current.daily_cap)) : "None"}</strong></div>
                  <div className="ysu-rate-tile"><Moon size={18} /><span>Overnight after {current.overnight_cutoff.slice(0, 5)}</span><strong>{Number(current.overnight_fee) ? format(Number(current.overnight_fee)) : "Free"}</strong></div>
                  <div className="ysu-rate-tile"><Ticket size={18} /><span>Lost ticket</span><strong>{Number(current.lost_ticket_fee) ? format(Number(current.lost_ticket_fee)) : "None"}</strong></div>
                </div>
                <p className="ysu-muted ysu-rate-eg">
                  Example: a car parked 3 h 10 min pays {format(Math.min(Math.max(0, Math.ceil((190 - current.grace_minutes) / 60)) * Number(current.hourly_rate), current.daily_cap ? Number(current.daily_cap) : Infinity))}.
                </p>
              </>
            ) : (
              <div className="ysu-empty"><YardArt /><strong>No parking tariff in force</strong><span>Set the hourly rate, free minutes and overnight fee so visits are priced when they leave.</span>{tariffForm}</div>
            )}
          </div>
          <aside className="ysu-side ysu-hist" aria-label="Tariff history">
            <h3>History</h3>
            <div className="ysu-hist-box" ref={tfBox.ref}>
              {history.length === 0 && <span className="ysu-muted">Tariffs you set show here.</span>}
              {history.slice(tfP * tfRows, tfP * tfRows + tfRows).map(t => {
                const upcoming = t.effective_from.slice(0, 10) > today
                const ended = !!t.effective_to && t.effective_to.slice(0, 10) <= today
                return (
                  <div key={t.id} className={`ysu-hist-row${t.id === current?.id ? " is-on" : ""}`}>
                    <span><strong>{t.name}</strong><small>{day(t.effective_from)}{t.effective_to ? ` → ${day(t.effective_to)}` : ""} · {format(Number(t.hourly_rate))}/h</small></span>
                    {t.id === current?.id ? <em>Current</em> : upcoming ? <DeleteRecordButton endpoint={`/api/yard/tariffs/${t.id}/end`} method="POST" label="Remove" confirmText={`Remove the ${t.name} tariff that starts ${day(t.effective_from)}?`} /> : ended ? <em className="is-dim">Ended</em> : null}
                  </div>
                )
              })}
            </div>
            {tfPages > 1 && <Pager page={tfP} pages={tfPages} total={history.length} from={tfP * tfRows + 1} to={Math.min(history.length, tfP * tfRows + tfRows)} onPage={setTfPage} noun="tariffs" />}
          </aside>
        </div>
      )}

      {tab === "wash" && (
        <div className="ysu-body ysu-col">
          <div className="ysu-wash-box" ref={wsBox.ref}>
            {services.length === 0 ? (
              <div className="ysu-empty"><YardArt /><strong>No wash services yet</strong><span>Add each wash you sell, by vehicle size, with its time on the lane and price.</span></div>
            ) : (
              <div className="ysu-wash-grid" style={{ gridTemplateColumns: `repeat(${wsCols}, minmax(0, 1fr))` }}>
                {services.slice(wsP * wsPer, wsP * wsPer + wsPer).map(s => (
                  <article key={s.id} className="ysu-wash">
                    <span className="ysu-wash-ic"><Droplets size={18} /></span>
                    <div className="ysu-wash-t"><strong>{s.name}</strong><small>{sizeLabel(s.size_class)} · {s.duration_minutes} min</small></div>
                    <div className="ysu-wash-p">{format(Number(s.price))}</div>
                    <div className="ysu-wash-a">
                      {washForm(s)}
                      <DeleteRecordButton endpoint={`/api/yard/wash/services/${s.id}`} method="PATCH" body={{ active: false }} label="Retire" confirmText={`Retire ${s.name}? Past bookings keep it; it can't be booked again.`} />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
          <Pager page={wsP} pages={wsPages} total={services.length} from={services.length ? wsP * wsPer + 1 : 0} to={Math.min(services.length, wsP * wsPer + wsPer)} onPage={setWsPage} noun="services" />
        </div>
      )}
    </section>
  )
}
