"use client"

/**
 * Customer portal: one card that fills the screen, three tabs.
 *  - Service record: the vehicle's service history (paged to fit) on the left,
 *    the chosen Digital Service Card on the right, laid out like the garage tag.
 *  - Bookings: their bookings, with estimate approval.
 *  - Reminders: what is due, with one-tap booking.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { createPortal } from "react-dom"
import { Header } from "@/components/layout/header"
import { NumberInput } from "@/components/ui/number-input"
import { Bell, CalendarCheck, ChevronLeft, ChevronRight, ClipboardList, FileCheck2, Gauge, Plus, X } from "lucide-react"
import { ServiceCardSheet, cardNextDue, type ServiceCardData } from "@/components/service-card/service-card"
import "./customer-portal.css"

function twoDaysFromNowIso(): string {
  return new Date(Date.now() + 2 * 86_400_000).toISOString()
}

interface Asset {
  id: string; permanent_code: string; owner_customer_id?: string | null; name: string; industry_key: string
  registration_or_hull?: string | null; current_meter: number | string | null; meter_type: string
}
interface DueItem {
  id: string; asset_id: string; title: string; status: string; next_due_at?: string | null; next_due_meter?: number | null
}
interface Reminder {
  id: string; asset_id: string; customer_id: string; reminder_kind: string
  trigger_reason: string; sent_by_name?: string; delivery_state: string
}
interface BookingRow {
  id: string; booking_number: string; asset_id: string; status: string
  preferred_date?: string | null; booking_channel?: string
  acting_staff_name?: string | null
  service_contact_name?: string | null; service_contact_phone?: string | null
  customer_instructions?: string | null; approval_state?: string
  customer_estimate_total: number | string; currency: string; estimate_status: string
  requested_tasks?: Array<{ title: string }>
}
interface PortalData {
  assets: Asset[]
  service_cards: ServiceCardData[]
  due_items: DueItem[]
  reminders: Reminder[]
  bookings: BookingRow[]
}

type Tab = "cards" | "bookings" | "reminders"
const ROW_H = 64
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
const fmtDay = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")
const fmtWhen = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "No date")

/** How many rows of ROW_H fit in a box. */
function useFit(rowH: number) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor(h / rowH)) }
}

function Pager({ page, pages, set, label }: { page: number; pages: number; set: (n: number) => void; label: string }) {
  if (pages <= 1) return null
  return (
    <div className="cpx-pager" aria-label={label}>
      <button type="button" onClick={() => set(page - 1)} disabled={page <= 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" onClick={() => set(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
    </div>
  )
}

export default function CustomerPortalPage() {
  const searchParams = useSearchParams()
  const qAsset = searchParams.get("asset")
  const qAction = searchParams.get("action")
  const qItem = searchParams.get("item")

  const [data, setData] = useState<PortalData | null>(null)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [tab, setTab] = useState<Tab>("cards")
  const [assetId, setAssetId] = useState(() => qAsset || "all")
  const [cardId, setCardId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [readingAssetId, setReadingAssetId] = useState<string | null>(null)
  const [bookingCtx, setBookingCtx] = useState<{ assetId: string; taskTitle?: string; serviceItemId?: string; reminderId?: string } | null>(null)
  const deepActionAppliedRef = useRef(false)
  const fit = useFit(ROW_H)

  const load = useCallback(async () => {
    const res = await fetch("/api/gulax-v2/customer-portal")
    if (res.ok) { setData(await res.json()); setErr("") }
    else setErr("Unable to load your digital service cards.")
  }, [])

  useEffect(() => {
    let active = true
    fetch("/api/gulax-v2/customer-portal")
      .then(async (res) => {
        if (!active) return
        if (res.ok) setData(await res.json())
        else setErr("Unable to load your digital service cards.")
      })
      .catch(() => { if (active) setErr("Unable to load your digital service cards.") })
    return () => { active = false }
  }, [])

  const assets = useMemo(() => data?.assets ?? [], [data])
  const assetOf = useCallback((id: string) => assets.find(a => a.id === id), [assets])

  // Apply deep link actions (?action=book or ?action=reading) once assets have loaded
  useEffect(() => {
    if (!data || deepActionAppliedRef.current) return
    deepActionAppliedRef.current = true
    const targetAsset = (qAsset && assets.find(a => a.id === qAsset)) ?? assets[0]
    if (!targetAsset) return
    if (qAction === "reading") {
      setReadingAssetId(targetAsset.id)
    } else if (qAction === "book") {
      const due = qItem ? (data.due_items ?? []).find(d => d.id === qItem) : undefined
      setBookingCtx({ assetId: targetAsset.id, taskTitle: due?.title, serviceItemId: due?.id })
    }
  }, [data, assets, qAsset, qAction, qItem])

  const cards = useMemo(
    () => (data?.service_cards ?? []).filter(c => assetId === "all" || c.asset_id === assetId),
    [data, assetId],
  )
  const bookings = useMemo(() => (data?.bookings ?? []).filter(b => assetId === "all" || b.asset_id === assetId), [data, assetId])
  const reminders = useMemo(() => (data?.reminders ?? []).filter(r => assetId === "all" || r.asset_id === assetId), [data, assetId])
  const dueItems = useMemo(
    () => (data?.due_items ?? []).filter(d => (assetId === "all" || d.asset_id === assetId) && ["overdue", "due", "due_soon"].includes(d.status)),
    [data, assetId],
  )
  const reminderEntries = useMemo(() => ([
    ...reminders.map(r => ({ kind: "reminder" as const, id: `r-${r.id}`, reminder: r })),
    ...dueItems.map(d => ({ kind: "due" as const, id: `d-${d.id}`, due: d })),
  ]), [reminders, dueItems])

  const list: unknown[] = tab === "cards" ? cards : tab === "bookings" ? bookings : reminderEntries
  const pages = Math.max(1, Math.ceil(list.length / fit.rows))
  const pg = Math.min(page, pages - 1)
  const slice = <T,>(xs: T[]) => xs.slice(pg * fit.rows, pg * fit.rows + fit.rows)
  const selected = cards.find(c => c.id === cardId) ?? cards[0] ?? null

  const defaultActionAssetId = useMemo(
    () => (assetId !== "all" ? assetId : selected?.asset_id ?? assets[0]?.id ?? ""),
    [assetId, selected, assets],
  )

  const customerForAsset = useCallback((aId: string): string | null => {
    const fromCard = (data?.service_cards ?? []).find(c => c.asset_id === aId && c.customer_id)?.customer_id
    if (fromCard) return fromCard
    const fromRem = (data?.reminders ?? []).find(r => r.asset_id === aId && r.customer_id)?.customer_id
    if (fromRem) return fromRem
    return assetOf(aId)?.owner_customer_id ?? null
  }, [data, assetOf])

  function go(t: Tab) { setTab(t); setPage(0) }

  async function bookFromReminder(r: Reminder) {
    setMsg(""); setErr("")
    const res = await fetch("/api/gulax-v2/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: r.customer_id, asset_id: r.asset_id, source_reminder_id: r.id,
        requested_tasks: [{ title: r.trigger_reason }], preferred_date: twoDaysFromNowIso(),
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) { setMsg(`Booking ${d.booking?.booking_number ?? ""} created from your reminder.`); await load() }
    else setErr(d.error ?? "Could not create booking")
  }

  async function decideBookingEstimate(bookingId: string, action: "approve_estimate" | "decline_estimate") {
    setMsg(""); setErr("")
    const res = await fetch(`/api/gulax-v2/bookings/${bookingId}/transition`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) { setMsg(`Estimate ${action === "approve_estimate" ? "approved" : "declined"}.`); await load() }
    else setErr(d.error ?? "Could not update approval")
  }

  const TABS: Array<[Tab, string, number, React.ReactNode]> = [
    ["cards", "Service record", cards.length, <FileCheck2 key="c" size={14} />],
    ["bookings", "Bookings", bookings.length, <CalendarCheck key="b" size={14} />],
    ["reminders", "Reminders", reminderEntries.length, <Bell key="r" size={14} />],
  ]

  return (
    <>
      <Header title="Customer Digital Service Cards" />
      <main className="g-main cpx-main">
        <section className="g-card cpx">
          <div className="cpx-bar">
            <div className="cpx-tabs" role="tablist" aria-label="Customer portal">
              {TABS.map(([t, l, n, ic]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => go(t)}>
                  {ic} {l} <span className="cpx-count">{n}</span>
                </button>
              ))}
            </div>
            <div className="cpx-bar-right">
              {assets.length > 1 && (
                <select className="g-input cpx-asset" aria-label="Vehicle" value={assetId} onChange={e => { setAssetId(e.target.value); setCardId(null); setPage(0) }}>
                  <option value="all">All vehicles ({assets.length})</option>
                  {assets.map(a => <option key={a.id} value={a.id}>{a.name}{a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}</option>)}
                </select>
              )}
              {defaultActionAssetId && (
                <>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setReadingAssetId(defaultActionAssetId)}>
                    <Gauge size={14} /> Log reading
                  </button>
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setBookingCtx({ assetId: defaultActionAssetId })}>
                    <Plus size={14} /> Book service
                  </button>
                </>
              )}
            </div>
          </div>
          {(msg || err) && (
            <div className={`cpx-note${err ? " is-err" : ""}`} role={err ? "alert" : "status"}>
              <span>{err || msg}</span>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setMsg(""); setErr("") }}>Dismiss</button>
            </div>
          )}

          {tab === "cards" ? (
            <div className="cpx-record">
              <aside className="cpx-hist">
                <div className="cpx-hist-head">Service history</div>
                <div className="cpx-list" ref={fit.ref}>
                  {slice(cards).map(c => {
                    const a = assetOf(c.asset_id)
                    const next = cardNextDue(c)
                    const on = selected?.id === c.id
                    return (
                      <button key={c.id} type="button" className={`cpx-hrow${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => setCardId(c.id)}>
                        <span className="cpx-hrow-ic"><ClipboardList size={15} /></span>
                        <span className="cpx-two">
                          <strong>{fmtDay(c.service_date)} · {Number(c.meter_reading ?? 0).toLocaleString("en-GB")} {c.meter_unit ?? ""}</strong>
                          <small>{assetId === "all" && a ? `${a.registration_or_hull ?? a.name} · ` : ""}{next?.meter != null ? `Next ${next.meter.toLocaleString("en-GB")} ${next.unit ?? ""}` : c.provider_name}</small>
                        </span>
                      </button>
                    )
                  })}
                  {data && cards.length === 0 && <div className="cpx-empty"><ClipboardList size={26} /> No service cards yet.</div>}
                </div>
                <div className="cpx-foot">
                  <span>{cards.length} card{cards.length === 1 ? "" : "s"}</span>
                  <Pager page={pg} pages={pages} set={setPage} label="Service history pages" />
                </div>
              </aside>
              <div className="cpx-view">
                {selected ? (
                  <ServiceCardSheet
                    card={selected}
                    asset={assetOf(selected.asset_id)}
                    onBookNext={() => {
                      const next = cardNextDue(selected)
                      setBookingCtx({
                        assetId: selected.asset_id,
                        taskTitle: next?.meter != null ? `Next scheduled service (${next.meter.toLocaleString("en-GB")} ${next.unit ?? "km"})` : "Scheduled maintenance service",
                      })
                    }}
                    onPrint={() => window.print()}
                  />
                ) : (
                  <div className="cpx-empty is-big">
                    <span className="cpx-empty-art" aria-hidden="true"><Gauge size={40} /></span>
                    <strong>{data ? "No service card yet" : "Loading…"}</strong>
                    {data && (
                      <>
                        <span>When the workshop finishes a service, its card appears here: what was checked or changed, and when the next service is due.</span>
                        {defaultActionAssetId && (
                          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setReadingAssetId(defaultActionAssetId)}>
                              <Gauge size={13} /> Log reading
                            </button>
                            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setBookingCtx({ assetId: defaultActionAssetId })}>
                              <CalendarCheck size={13} /> Book service
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="cpx-rows">
              <div className="cpx-list" ref={fit.ref}>
                {tab === "bookings" && slice(bookings).map(b => {
                  const a = assetOf(b.asset_id)
                  return (
                    <div key={b.id} className="cpx-row">
                      <span className="cpx-hrow-ic"><CalendarCheck size={15} /></span>
                      <span className="cpx-two">
                        <strong><code>{b.booking_number}</code> · <Link href={`/dashboard/assets/${b.asset_id}`}>{a?.name ?? "Vehicle"}</Link>{a?.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}</strong>
                        <small>{fmtWhen(b.preferred_date)} · {(b.requested_tasks ?? []).map(t => t.title).join(", ") || "General service"}</small>
                      </span>
                      <span className="g-badge">{cap(b.status)}</span>
                      {b.estimate_status === "sent" ? (
                        <span className="cpx-acts">
                          <span className="cpx-amt">{b.currency} {Number(b.customer_estimate_total).toLocaleString("en-GB")}</span>
                          <button type="button" className="g-btn g-btn-sm g-btn-outline" onClick={() => decideBookingEstimate(b.id, "decline_estimate")}>Decline</button>
                          <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => decideBookingEstimate(b.id, "approve_estimate")}>Approve</button>
                        </span>
                      ) : Number(b.customer_estimate_total) > 0 ? (
                        <span className="cpx-amt">{b.currency} {Number(b.customer_estimate_total).toLocaleString("en-GB")}</span>
                      ) : null}
                    </div>
                  )
                })}
                {tab === "reminders" && slice(reminderEntries).map(entry => {
                  if (entry.kind === "reminder") {
                    const r = entry.reminder
                    const a = assetOf(r.asset_id)
                    return (
                      <div key={entry.id} className="cpx-row">
                        <span className="cpx-hrow-ic"><Bell size={15} /></span>
                        <span className="cpx-two">
                          <strong>{r.trigger_reason}</strong>
                          <small>{a?.name ?? "Vehicle"}{a?.registration_or_hull ? ` · ${a.registration_or_hull}` : ""} · {cap(r.reminder_kind)}{r.sent_by_name ? ` · from ${r.sent_by_name}` : ""}</small>
                        </span>
                        <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => bookFromReminder(r)}><CalendarCheck size={13} /> Book service</button>
                      </div>
                    )
                  }
                  const d = entry.due
                  const a = assetOf(d.asset_id)
                  return (
                    <div key={entry.id} className="cpx-row">
                      <span className="cpx-hrow-ic"><Gauge size={15} /></span>
                      <span className="cpx-two">
                        <strong>{d.title}</strong>
                        <small>
                          {a?.name ?? "Vehicle"}{a?.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}
                          {d.next_due_meter != null ? ` · Due at ${Number(d.next_due_meter).toLocaleString("en-GB")} ${a?.meter_type ?? ""}` : ""}
                          {d.next_due_at ? ` · Due ${fmtDay(d.next_due_at)}` : ""}
                        </small>
                      </span>
                      <span className={`g-badge ${d.status === "overdue" ? "g-badge-red" : "g-badge-yellow"}`}>{cap(d.status)}</span>
                      <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => setBookingCtx({ assetId: d.asset_id, taskTitle: d.title, serviceItemId: d.id })}>
                        <CalendarCheck size={13} /> Book service
                      </button>
                    </div>
                  )
                })}
                {data && list.length === 0 && (
                  <div className="cpx-empty is-big">
                    <span className="cpx-empty-art" aria-hidden="true">{tab === "bookings" ? <CalendarCheck size={40} /> : <Bell size={40} />}</span>
                    <strong>{tab === "bookings" ? "No bookings yet" : "Nothing due right now"}</strong>
                    <span>{tab === "bookings" ? "Bookings you or the workshop make for your vehicles show here." : "When a service is coming due, a reminder shows here and you can book it in one tap."}</span>
                  </div>
                )}
              </div>
              <div className="cpx-foot">
                <span>{list.length} {tab === "bookings" ? "booking" : "item"}{list.length === 1 ? "" : "s"}</span>
                <Pager page={pg} pages={pages} set={setPage} label="Pages" />
              </div>
            </div>
          )}
        </section>
      </main>

      {readingAssetId && (
        <LogReadingPopup
          assets={assets}
          initialAssetId={readingAssetId}
          onClose={() => setReadingAssetId(null)}
          onSaved={async text => { setReadingAssetId(null); setMsg(text); await load() }}
        />
      )}
      {bookingCtx && (
        <BookServicePopup
          assets={assets}
          initial={bookingCtx}
          customerForAsset={customerForAsset}
          onClose={() => setBookingCtx(null)}
          onBooked={async text => { setBookingCtx(null); setMsg(text); setTab("bookings"); await load() }}
        />
      )}
    </>
  )
}

function LogReadingPopup({
  assets,
  initialAssetId,
  onClose,
  onSaved,
}: {
  assets: Asset[]
  initialAssetId: string
  onClose: () => void
  onSaved: (text: string) => Promise<void>
}) {
  const [selectedId, setSelectedId] = useState(initialAssetId)
  const asset = assets.find(a => a.id === selectedId) ?? assets[0]
  const [val, setVal] = useState(() => (asset?.current_meter != null ? String(Math.round(Number(asset.current_meter))) : ""))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  useEffect(() => {
    const a = assets.find(x => x.id === selectedId)
    if (a?.current_meter != null) setVal(String(Math.round(Number(a.current_meter))))
  }, [selectedId, assets])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, busy])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!asset) return
    const n = Number(val)
    if (!Number.isFinite(n) || n <= 0) { setErr("Enter a valid positive reading."); return }
    setBusy(true); setErr("")
    const res = await fetch(`/api/gulax-v2/service-plans/assets/${asset.id}/readings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reading_value: n,
        unit: asset.meter_type || "km",
        source: "customer_portal",
        request_key: `portal-${asset.id}-${Date.now()}`,
      }),
    }).catch(() => null)
    const d = res ? await res.json().catch(() => ({})) : {}
    setBusy(false)
    if (!res?.ok) { setErr(d.error ?? "Could not record meter reading."); return }
    await onSaved(`Updated ${asset.registration_or_hull ?? asset.name} meter to ${n.toLocaleString("en-GB")} ${asset.meter_type}.`)
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal" role="dialog" aria-modal="true" aria-label="Log vehicle meter reading" onSubmit={submit} style={{ maxWidth: 440 }}>
        <div className="g-modal-header">
          <div className="g-modal-title"><Gauge size={16} /> Log Odometer / Meter Reading</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close" disabled={busy}><X size={15} /></button>
        </div>
        <div className="g-modal-body" style={{ display: "grid", gap: 12 }}>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-r-asset">Vehicle / Asset</label>
            <select id="cpx-r-asset" className="g-select" value={selectedId} onChange={e => setSelectedId(e.target.value)}>
              {assets.map(a => <option key={a.id} value={a.id}>{a.name}{a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}</option>)}
            </select>
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-r-val">Current Reading ({asset?.meter_type ?? "km"})</label>
            <NumberInput id="cpx-r-val" className="g-input" min={0} step="1" value={val} onChange={e => setVal(e.target.value)} autoFocus />
          </div>
          {err && <div className="svc-alert" role="alert">{err}</div>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Saving…" : "Save reading"}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

function BookServicePopup({
  assets,
  initial,
  customerForAsset,
  onClose,
  onBooked,
}: {
  assets: Asset[]
  initial: { assetId: string; taskTitle?: string; serviceItemId?: string; reminderId?: string }
  customerForAsset: (assetId: string) => string | null
  onClose: () => void
  onBooked: (text: string) => Promise<void>
}) {
  const [selectedId, setSelectedId] = useState(initial.assetId)
  const [taskTitle, setTaskTitle] = useState(initial.taskTitle ?? "Scheduled maintenance service")
  const [preferredDate, setPreferredDate] = useState(() => twoDaysFromNowIso().slice(0, 10))
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, busy])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const custId = customerForAsset(selectedId)
    if (!custId) {
      setErr("This asset has no linked customer record yet; link an owner on the asset record first.")
      return
    }
    if (!taskTitle.trim()) { setErr("Describe the service requested."); return }
    setBusy(true); setErr("")
    const res = await fetch("/api/gulax-v2/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: custId,
        asset_id: selectedId,
        primary_service_item_id: initial.serviceItemId ?? undefined,
        source_reminder_id: initial.reminderId ?? undefined,
        requested_tasks: [{ title: taskTitle.trim(), ...(initial.serviceItemId ? { service_item_id: initial.serviceItemId } : {}) }],
        preferred_date: preferredDate ? new Date(`${preferredDate}T09:00:00`).toISOString() : twoDaysFromNowIso(),
        customer_instructions: notes.trim() || undefined,
        booking_channel: "customer_self_service",
      }),
    }).catch(() => null)
    const d = res ? await res.json().catch(() => ({})) : {}
    setBusy(false)
    if (!res?.ok) { setErr(d.error ?? "Could not create service booking."); return }
    await onBooked(`Booking ${d.booking?.booking_number ?? ""} confirmed.`)
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal" role="dialog" aria-modal="true" aria-label="Book vehicle service" onSubmit={submit} style={{ maxWidth: 480 }}>
        <div className="g-modal-header">
          <div className="g-modal-title"><CalendarCheck size={16} /> Book Service</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close" disabled={busy}><X size={15} /></button>
        </div>
        <div className="g-modal-body" style={{ display: "grid", gap: 12 }}>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-b-asset">Vehicle / Asset</label>
            <select id="cpx-b-asset" className="g-select" value={selectedId} onChange={e => setSelectedId(e.target.value)}>
              {assets.map(a => <option key={a.id} value={a.id}>{a.name}{a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}</option>)}
            </select>
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-b-task">Service Requested</label>
            <input id="cpx-b-task" className="g-input" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} required maxLength={160} />
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-b-date">Preferred Date</label>
            <input id="cpx-b-date" type="date" className="g-input" value={preferredDate} min={new Date().toISOString().slice(0, 10)} onChange={e => setPreferredDate(e.target.value)} />
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="cpx-b-notes">Notes for the workshop (optional)</label>
            <textarea id="cpx-b-notes" className="g-textarea" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Symptoms, drop-off timing, or contact preference…" />
          </div>
          {err && <div className="svc-alert" role="alert">{err}</div>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Booking…" : "Confirm booking"}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
