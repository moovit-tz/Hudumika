"use client"

/**
 * Customer portal: one card that fills the screen, three tabs.
 *  - Service record: server-paged, searchable service history on the left
 *    (handles 500–3,000+ cards cleanly with km range filters & ownership-era
 *    markers), lifetime continuity strip + selected Digital Service Card on
 *    the right, plus a printable Service Booklet / Passport Summary popup.
 *  - Bookings: current owner's bookings only (isolated across transfers).
 *  - Reminders: current owner's due items & reminders, with one-tap booking.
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

/* Inline SVGs for newly introduced icons (avoids Turbopack lucide HMR chunk mismatch) */
function IconSearch({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
    </svg>
  )
}
function IconSliders({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" x2="4" y1="21" y2="14" /><line x1="4" x2="4" y1="10" y2="3" />
      <line x1="12" x2="12" y1="21" y2="12" /><line x1="12" x2="12" y1="8" y2="3" />
      <line x1="20" x2="20" y1="21" y2="16" /><line x1="20" x2="20" y1="12" y2="3" />
      <line x1="2" x2="6" y1="14" y2="14" /><line x1="10" x2="14" y1="8" y2="8" /><line x1="18" x2="22" y1="16" y2="16" />
    </svg>
  )
}
function IconBook({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </svg>
  )
}
function IconShieldCheck({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}
function IconTransfer({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m16 3 4 4-4 4" /><path d="M20 7H4" /><path d="m8 21-4-4 4-4" /><path d="M4 17h16" />
    </svg>
  )
}
function IconChevronsLeft({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" />
    </svg>
  )
}
function IconChevronsRight({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 17 5-5-5-5" /><path d="m13 17 5-5-5-5" />
    </svg>
  )
}
function IconChevronDown({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

interface Asset {
  id: string; permanent_code: string; owner_customer_id?: string | null; owner_name?: string | null; owner_phone?: string | null
  name: string; industry_key: string; serial_or_vin?: string | null
  registration_or_hull?: string | null; current_meter: number | string | null; meter_type: string
  ownership_status?: "current_owner" | "prior_owner"
  transferred_at?: string | null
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
interface OwnershipTransfer {
  id: string
  asset_id: string
  completed_at: string
}
interface ContinuityMilestone {
  id: string
  seq: number
  card_number: string
  service_date: string
  meter_reading: number | null
  meter_unit: string
  delta: number | null
  on_time: boolean
  is_rollback: boolean
  era: number
  provider_name: string
}
interface AssetContinuity {
  asset_id: string
  total_cards: number
  first_service_date: string | null
  latest_service_date: string | null
  first_meter: number | null
  latest_meter: number | null
  meter_unit: string
  distance_covered: number | null
  expected_interval: number | null
  interval_source: "service_plan" | "observed_median" | null
  avg_interval: number | null
  min_interval: number | null
  max_interval: number | null
  total_intervals: number
  on_time_intervals: number
  late_intervals: number
  rollback_count: number
  compliance_pct: number | null
  ownership_count: number
  ownership_transfers: Array<{
    id: string
    completed_at: string
    era_after: number
    cards_before: number
    meter_at_transfer: number | null
  }>
  milestones: ContinuityMilestone[]
}
interface PortalCard extends ServiceCardData {
  prior_owner_record?: boolean
}
interface PortalData {
  assets: Asset[]
  prior_owned_count?: number
  total_assets?: number
  service_cards: PortalCard[]
  cards_pagination?: { page: number; page_size: number; total: number; total_pages: number }
  continuity?: AssetContinuity | null
  ownership_transfers?: OwnershipTransfer[]
  due_items: DueItem[]
  reminders: Reminder[]
  bookings: BookingRow[]
}

type Tab = "cards" | "bookings" | "reminders"
const ROW_H = 64
const UNIT_SHORT: Record<string, string> = { km: "km", miles: "mi", engine_hours: "h", hydraulic_hours: "h", flight_hours: "FH", cycles: "cyc" }
const uShort = (u?: string | null) => UNIT_SHORT[u ?? "km"] ?? (u ?? "km")
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)
const fmtNum = (n?: number | string | null) => (n !== null && n !== undefined && n !== "" && Number.isFinite(Number(n)) ? Math.round(Number(n)).toLocaleString("en-GB") : "—")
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
  return { ref, rows: Math.max(4, Math.floor(h / rowH)) }
}

function Pager({
  page,
  pages,
  set,
  label,
  showEnds = false,
}: {
  page: number
  pages: number
  set: (n: number) => void
  label: string
  showEnds?: boolean
}) {
  if (pages <= 1) return null
  return (
    <div className="cpx-pager" aria-label={label}>
      {showEnds && pages > 3 && (
        <button type="button" onClick={() => set(0)} disabled={page <= 0} aria-label="First page" title="Newest / First page">
          <IconChevronsLeft size={14} />
        </button>
      )}
      <button type="button" onClick={() => set(page - 1)} disabled={page <= 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" onClick={() => set(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
      {showEnds && pages > 3 && (
        <button type="button" onClick={() => set(pages - 1)} disabled={page >= pages - 1} aria-label="Last page" title="Oldest / Last page">
          <IconChevronsRight size={14} />
        </button>
      )}
    </div>
  )
}

export default function CustomerPortalPage() {
  const searchParams = useSearchParams()
  const qAsset = searchParams.get("asset")
  const qAction = searchParams.get("action")
  const qItem = searchParams.get("item")

  const [data, setData] = useState<PortalData | null>(null)
  const [loadingCards, setLoadingCards] = useState(false)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [tab, setTab] = useState<Tab>("cards")
  const [assetId, setAssetId] = useState(() => qAsset || "all")
  const [cardId, setCardId] = useState<string | null>(null)
  const [page, setPage] = useState(0) // 0-indexed UI page (maps to 1-indexed server page on cards tab)
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [showKmFilter, setShowKmFilter] = useState(false)
  const [minKm, setMinKm] = useState("")
  const [maxKm, setMaxKm] = useState("")
  const [includePriorOwned, setIncludePriorOwned] = useState(false)
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)
  const [assetSearch, setAssetSearch] = useState("")
  const [readingAssetId, setReadingAssetId] = useState<string | null>(null)
  const [bookingCtx, setBookingCtx] = useState<{ assetId: string; taskTitle?: string; serviceItemId?: string; reminderId?: string } | null>(null)
  const [bookletOpen, setBookletOpen] = useState(false)
  const [fetchedContinuity, setFetchedContinuity] = useState<AssetContinuity | null>(null)

  const deepActionAppliedRef = useRef(false)
  const pickerRef = useRef<HTMLDivElement | null>(null)
  const fit = useFit(ROW_H)

  // Debounce search query so typing doesn't hammer the API
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setPage(0)
    }, 280)
    return () => clearTimeout(t)
  }, [searchInput])

  // Close vehicle picker popover on outside click or Escape
  useEffect(() => {
    if (!assetPickerOpen) return
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setAssetPickerOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAssetPickerOpen(false) }
    window.addEventListener("mousedown", onDown)
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey) }
  }, [assetPickerOpen])

  const buildPortalUrl = useCallback(() => {
    const params = new URLSearchParams()
    params.set("page", String(tab === "cards" ? page + 1 : 1))
    params.set("page_size", String(Math.max(4, Math.min(50, fit.rows))))
    if (assetId !== "all") params.set("asset_id", assetId)
    if (searchQuery) params.set("search", searchQuery)
    if (minKm.trim() && Number.isFinite(Number(minKm))) params.set("min_km", String(Math.max(0, Number(minKm))))
    if (maxKm.trim() && Number.isFinite(Number(maxKm))) params.set("max_km", String(Math.max(0, Number(maxKm))))
    if (includePriorOwned) params.set("include_prior_owned", "true")
    return `/api/gulax-v2/customer-portal?${params.toString()}`
  }, [tab, page, fit.rows, assetId, searchQuery, minKm, maxKm, includePriorOwned])

  const load = useCallback(async () => {
    setLoadingCards(true)
    try {
      const res = await fetch(buildPortalUrl())
      if (res.ok) {
        const json: PortalData = await res.json()
        setData(json)
        setErr("")
      } else {
        setErr("Unable to load your digital service cards.")
      }
    } catch {
      setErr("Unable to load your digital service cards.")
    } finally {
      setLoadingCards(false)
    }
  }, [buildPortalUrl])

  useEffect(() => {
    let active = true
    setLoadingCards(true)
    fetch(buildPortalUrl())
      .then(async (res) => {
        if (!active) return
        if (res.ok) {
          setData(await res.json())
          setErr("")
        } else {
          setErr("Unable to load your digital service cards.")
        }
      })
      .catch(() => { if (active) setErr("Unable to load your digital service cards.") })
      .finally(() => { if (active) setLoadingCards(false) })
    return () => { active = false }
  }, [buildPortalUrl])

  const assets = useMemo(() => data?.assets ?? [], [data])
  const currentOwnedAssets = useMemo(() => assets.filter(a => a.ownership_status !== "prior_owner"), [assets])
  const assetOf = useCallback((id: string) => assets.find(a => a.id === id), [assets])

  // Apply deep link actions (?action=book or ?action=reading) once assets have loaded
  useEffect(() => {
    if (!data || deepActionAppliedRef.current) return
    deepActionAppliedRef.current = true
    const targetAsset = (qAsset && currentOwnedAssets.find(a => a.id === qAsset)) ?? currentOwnedAssets[0]
    if (!targetAsset) return
    if (qAction === "reading") {
      setReadingAssetId(targetAsset.id)
    } else if (qAction === "book") {
      const due = qItem ? (data.due_items ?? []).find(d => d.id === qItem) : undefined
      setBookingCtx({ assetId: targetAsset.id, taskTitle: due?.title, serviceItemId: due?.id })
    }
  }, [data, currentOwnedAssets, qAsset, qAction, qItem])

  // Server already returns the exact paged cards slice for the active filters
  const cards = useMemo(() => data?.service_cards ?? [], [data])
  const totalCards = data?.cards_pagination?.total ?? cards.length
  const totalCardPages = Math.max(1, data?.cards_pagination?.total_pages ?? 1)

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

  const selected = cards.find(c => c.id === cardId) ?? cards[0] ?? null
  const focusedAssetId = assetId !== "all" ? assetId : (selected?.asset_id ?? null)
  const focusedAsset = focusedAssetId ? assetOf(focusedAssetId) : undefined
  const isPriorOwnedFocus = focusedAsset?.ownership_status === "prior_owner"

  // Fetch lifetime continuity on demand when viewing "All vehicles" and clicking a card
  useEffect(() => {
    if (!focusedAssetId) { setFetchedContinuity(null); return }
    if (data?.continuity && data.continuity.asset_id === focusedAssetId) {
      setFetchedContinuity(data.continuity)
      return
    }
    let active = true
    fetch(`/api/gulax-v2/customer-portal/continuity/${focusedAssetId}`)
      .then(async (r) => {
        if (!active || !r.ok) return
        const j = await r.json().catch(() => null)
        if (active && j?.continuity) setFetchedContinuity(j.continuity)
      })
      .catch(() => {})
    return () => { active = false }
  }, [focusedAssetId, data?.continuity])

  const continuity = (data?.continuity && data.continuity.asset_id === focusedAssetId)
    ? data.continuity
    : (fetchedContinuity?.asset_id === focusedAssetId ? fetchedContinuity : null)

  // Ownership transfer dates keyed by asset_id for timeline era dividers
  const transfersByAsset = useMemo(() => {
    const map = new Map<string, OwnershipTransfer[]>()
    for (const tr of data?.ownership_transfers ?? []) {
      const list = map.get(tr.asset_id) ?? []
      list.push(tr)
      map.set(tr.asset_id, list)
    }
    return map
  }, [data?.ownership_transfers])

  // Client paging for bookings / reminders tabs (capped at 50 each)
  const otherList: unknown[] = tab === "bookings" ? bookings : reminderEntries
  const otherPages = Math.max(1, Math.ceil(otherList.length / fit.rows))
  const pg = tab === "cards" ? Math.min(page, totalCardPages - 1) : Math.min(page, otherPages - 1)
  const sliceOther = <T,>(xs: T[]) => xs.slice(pg * fit.rows, pg * fit.rows + fit.rows)

  const defaultActionAssetId = useMemo(() => {
    if (assetId !== "all") {
      const a = assetOf(assetId)
      return a && a.ownership_status !== "prior_owner" ? a.id : ""
    }
    const selAsset = selected ? assetOf(selected.asset_id) : undefined
    if (selAsset && selAsset.ownership_status !== "prior_owner") return selAsset.id
    return currentOwnedAssets[0]?.id ?? ""
  }, [assetId, selected, assetOf, currentOwnedAssets])

  // Always prefer current asset.owner_customer_id so post-transfer bookings never inherit a prior owner's customer_id
  const customerForAsset = useCallback((aId: string): string | null => {
    const owner = assetOf(aId)?.owner_customer_id
    if (owner) return owner
    const fromRem = (data?.reminders ?? []).find(r => r.asset_id === aId && r.customer_id)?.customer_id
    if (fromRem) return fromRem
    const fromCard = (data?.service_cards ?? []).find(c => c.asset_id === aId && !c.prior_owner_record && c.customer_id)?.customer_id
    return fromCard ?? null
  }, [data, assetOf])

  const filteredPickerAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase()
    if (!q) return assets
    return assets.filter(a =>
      a.name.toLowerCase().includes(q)
      || (a.registration_or_hull ?? "").toLowerCase().includes(q)
      || (a.owner_name ?? "").toLowerCase().includes(q)
      || a.permanent_code.toLowerCase().includes(q),
    )
  }, [assets, assetSearch])

  const hasActiveFilter = Boolean(searchQuery || minKm.trim() || maxKm.trim())

  function go(t: Tab) { setTab(t); setPage(0) }
  function clearFilters() { setSearchInput(""); setSearchQuery(""); setMinKm(""); setMaxKm(""); setPage(0) }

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
    ["cards", "Service record", totalCards, <FileCheck2 key="c" size={14} />],
    ["bookings", "Bookings", bookings.length, <CalendarCheck key="b" size={14} />],
    ["reminders", "Reminders", reminderEntries.length, <Bell key="r" size={14} />],
  ]

  const pickerLabel = assetId === "all"
    ? `All vehicles (${data?.total_assets && data.total_assets > assets.length ? `${assets.length}/${data.total_assets}` : assets.length})`
    : `${focusedAsset?.name ?? "Vehicle"}${focusedAsset?.registration_or_hull ? ` · ${focusedAsset.registration_or_hull}` : ""}`

  return (
    <>
      <Header title="Customer Digital Service Cards" />
      <main className="g-main cpx-main">
        <section className="g-card cpx">
          <div className="cpx-bar">
            <div className="cpx-tabs" role="tablist" aria-label="Customer portal">
              {TABS.map(([t, l, n, ic]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => go(t)}>
                  {ic} {l} <span className="cpx-count">{n.toLocaleString("en-GB")}</span>
                </button>
              ))}
            </div>
            <div className="cpx-bar-right">
              {(assets.length > 1 || (data?.prior_owned_count ?? 0) > 0) && (
                <div className="cpx-picker" ref={pickerRef}>
                  <button
                    type="button"
                    className="g-input cpx-picker-btn"
                    aria-expanded={assetPickerOpen}
                    aria-haspopup="listbox"
                    onClick={() => setAssetPickerOpen(v => !v)}
                  >
                    <span className="cpx-picker-lbl">{pickerLabel}</span>
                    <IconChevronDown size={14} />
                  </button>
                  {assetPickerOpen && (
                    <div className="cpx-picker-menu" role="listbox" aria-label="Select vehicle">
                      <div className="cpx-picker-search">
                        <IconSearch size={13} />
                        <input
                          type="search"
                          value={assetSearch}
                          onChange={e => setAssetSearch(e.target.value)}
                          placeholder="Filter by plate, name, or code…"
                          autoFocus
                        />
                      </div>
                      <div className="cpx-picker-list">
                        <button
                          type="button"
                          role="option"
                          aria-selected={assetId === "all"}
                          className={`cpx-picker-opt${assetId === "all" ? " is-on" : ""}`}
                          onClick={() => { setAssetId("all"); setCardId(null); setPage(0); setAssetPickerOpen(false) }}
                        >
                          <strong>All vehicles ({assets.length})</strong>
                          <small>{totalCards.toLocaleString("en-GB")} service cards</small>
                        </button>
                        {filteredPickerAssets.slice(0, 60).map(a => (
                          <button
                            key={a.id}
                            type="button"
                            role="option"
                            aria-selected={assetId === a.id}
                            className={`cpx-picker-opt${assetId === a.id ? " is-on" : ""}`}
                            onClick={() => { setAssetId(a.id); setCardId(null); setPage(0); setAssetPickerOpen(false) }}
                          >
                            <strong>
                              {a.name}{a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""}
                              {a.ownership_status === "prior_owner" && <span className="cpx-era-pill">Sold</span>}
                            </strong>
                            <small>
                              {a.owner_name ? `${a.owner_name} · ` : ""}
                              {a.permanent_code}{a.current_meter != null ? ` · ${fmtNum(a.current_meter)} ${uShort(a.meter_type)}` : ""}
                            </small>
                          </button>
                        ))}
                        {filteredPickerAssets.length === 0 && (
                          <div className="cpx-picker-empty">No matching vehicles.</div>
                        )}
                      </div>
                      {(data?.prior_owned_count ?? 0) > 0 && (
                        <div className="cpx-picker-foot">
                          <label className="cpx-prior-toggle">
                            <input
                              type="checkbox"
                              checked={includePriorOwned}
                              onChange={e => { setIncludePriorOwned(e.target.checked); setPage(0) }}
                            />
                            <span>Show previously owned ({data?.prior_owned_count})</span>
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {isPriorOwnedFocus ? (
                <span className="cpx-readonly-pill" title="Read-only archive of services completed before ownership transfer">
                  <IconTransfer size={13} /> Sold · Read-only archive
                </span>
              ) : defaultActionAssetId ? (
                <>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setReadingAssetId(defaultActionAssetId)}>
                    <Gauge size={14} /> Log reading
                  </button>
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setBookingCtx({ assetId: defaultActionAssetId })}>
                    <Plus size={14} /> Book service
                  </button>
                </>
              ) : null}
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
                <div className="cpx-hist-head">
                  <span>Service history</span>
                  {loadingCards && <span className="cpx-loading-dot" aria-label="Loading" />}
                </div>
                <div className="cpx-hist-tools">
                  <div className="cpx-search-box">
                    <IconSearch size={13} />
                    <input
                      type="search"
                      aria-label="Search service cards"
                      placeholder="Card #, plate, garage…"
                      value={searchInput}
                      onChange={e => setSearchInput(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className={`cpx-filter-btn${showKmFilter || minKm || maxKm ? " is-on" : ""}`}
                    onClick={() => setShowKmFilter(v => !v)}
                    aria-label="Filter by odometer range"
                    title="Filter by odometer (km) range"
                  >
                    <IconSliders size={13} />
                  </button>
                </div>
                {showKmFilter && (
                  <div className="cpx-km-filter">
                    <input
                      type="number"
                      min={0}
                      placeholder="Min km"
                      aria-label="Minimum odometer"
                      value={minKm}
                      onChange={e => { setMinKm(e.target.value); setPage(0) }}
                    />
                    <span>–</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="Max km"
                      aria-label="Maximum odometer"
                      value={maxKm}
                      onChange={e => { setMaxKm(e.target.value); setPage(0) }}
                    />
                    {hasActiveFilter && (
                      <button type="button" className="cpx-km-clear" onClick={clearFilters} title="Clear filters">
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
                <div className="cpx-list" ref={fit.ref}>
                  {cards.map((c, idx) => {
                    const a = assetOf(c.asset_id)
                    const next = cardNextDue(c)
                    const on = selected?.id === c.id
                    // Detect ownership transfer boundary between this card and the next (older) card in the list
                    const nextOlder = cards[idx + 1]
                    const assetTransfers = assetId !== "all" ? (transfersByAsset.get(c.asset_id) ?? []) : []
                    const crossedTransfer = nextOlder && nextOlder.asset_id === c.asset_id
                      ? assetTransfers.find(t => {
                          const tMs = new Date(t.completed_at).getTime()
                          return new Date(c.service_date).getTime() >= tMs && new Date(nextOlder.service_date).getTime() < tMs
                        })
                      : undefined

                    return (
                      <div key={c.id} className="cpx-hrow-wrap">
                        <button type="button" className={`cpx-hrow${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => setCardId(c.id)}>
                          <span className="cpx-hrow-ic"><ClipboardList size={15} /></span>
                          <span className="cpx-two">
                            <strong>
                              {fmtDay(c.service_date)} · {fmtNum(c.meter_reading)} {uShort(c.meter_unit)}
                            </strong>
                            <small>
                              {assetId === "all" && a ? `${a.registration_or_hull ?? a.name} · ` : ""}
                              {c.prior_owner_record ? "Prior owner · " : ""}
                              {next?.meter != null ? `Next ${next.meter.toLocaleString("en-GB")} ${uShort(next.unit)}` : c.provider_name}
                            </small>
                          </span>
                        </button>
                        {crossedTransfer && (
                          <div className="cpx-era-div" title="Vehicle ownership transferred; prior owner PII redacted">
                            <IconTransfer size={11} />
                            <span>Transferred · {fmtDay(crossedTransfer.completed_at)}</span>
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {data && cards.length === 0 && (
                    <div className="cpx-empty">
                      <ClipboardList size={22} />
                      <span>{hasActiveFilter ? "No cards match your filter." : "No service cards yet."}</span>
                    </div>
                  )}
                </div>
                <div className="cpx-foot">
                  <span>{totalCards.toLocaleString("en-GB")} card{totalCards === 1 ? "" : "s"}</span>
                  <Pager page={pg} pages={totalCardPages} set={setPage} label="Service history pages" showEnds />
                </div>
              </aside>

              <div className="cpx-view">
                {continuity && continuity.total_cards > 0 && (
                  <div className="cpx-continuity" aria-label="Lifetime service continuity">
                    <div className="cpx-cont-metrics">
                      <span className="cpx-cont-pill is-primary">
                        <IconShieldCheck size={13} />
                        <strong>{continuity.total_cards.toLocaleString("en-GB")}</strong> service{continuity.total_cards === 1 ? "" : "s"}
                      </span>
                      {continuity.first_meter !== null && continuity.latest_meter !== null && (
                        <span className="cpx-cont-pill">
                          {fmtNum(continuity.first_meter)} → <strong>{fmtNum(continuity.latest_meter)} {uShort(continuity.meter_unit)}</strong>
                        </span>
                      )}
                      {continuity.expected_interval !== null && continuity.total_intervals > 0 && (
                        <span className={`cpx-cont-pill ${continuity.rollback_count > 0 ? "is-err" : (continuity.compliance_pct ?? 100) >= 90 ? "is-ok" : "is-warn"}`}>
                          <strong>{continuity.compliance_pct}%</strong> on-time · every ~{fmtNum(continuity.expected_interval)} {uShort(continuity.meter_unit)}
                          {continuity.rollback_count > 0 ? ` · ${continuity.rollback_count} rollback${continuity.rollback_count === 1 ? "" : "s"}` : ""}
                        </span>
                      )}
                      {continuity.ownership_count > 1 && (
                        <span className="cpx-cont-pill" title="Full maintenance history preserved across ownership transfers; prior owner PII redacted">
                          <IconTransfer size={12} /> {continuity.ownership_count} owners
                        </span>
                      )}
                    </div>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm cpx-booklet-btn" onClick={() => setBookletOpen(true)}>
                      <IconBook size={13} /> Service booklet
                    </button>
                  </div>
                )}

                {selected ? (
                  <ServiceCardSheet
                    card={selected}
                    asset={assetOf(selected.asset_id)}
                    onBookNext={isPriorOwnedFocus ? undefined : () => {
                      const next = cardNextDue(selected)
                      setBookingCtx({
                        assetId: selected.asset_id,
                        taskTitle: next?.meter != null ? `Next scheduled service (${next.meter.toLocaleString("en-GB")} ${uShort(next.unit)})` : "Scheduled maintenance service",
                      })
                    }}
                  />
                ) : (
                  <div className="cpx-empty is-big">
                    <span className="cpx-empty-art" aria-hidden="true"><Gauge size={40} /></span>
                    <strong>{data ? (hasActiveFilter ? "No matching service cards" : "No service card yet") : "Loading…"}</strong>
                    {data && (
                      <>
                        <span>
                          {hasActiveFilter
                            ? "Try widening your odometer range or clearing the search filter."
                            : "When the workshop finishes a service, its card appears here: what was checked or changed, and when the next service is due."}
                        </span>
                        {hasActiveFilter ? (
                          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={clearFilters}>Clear filters</button>
                        ) : defaultActionAssetId ? (
                          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setReadingAssetId(defaultActionAssetId)}>
                              <Gauge size={13} /> Log reading
                            </button>
                            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setBookingCtx({ assetId: defaultActionAssetId })}>
                              <CalendarCheck size={13} /> Book service
                            </button>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="cpx-rows">
              <div className="cpx-list" ref={fit.ref}>
                {tab === "bookings" && sliceOther(bookings).map(b => {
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
                {tab === "reminders" && sliceOther(reminderEntries).map(entry => {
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
                {data && otherList.length === 0 && (
                  <div className="cpx-empty is-big">
                    <span className="cpx-empty-art" aria-hidden="true">{tab === "bookings" ? <CalendarCheck size={40} /> : <Bell size={40} />}</span>
                    <strong>{tab === "bookings" ? "No bookings yet" : "Nothing due right now"}</strong>
                    <span>{tab === "bookings" ? "Bookings you or the workshop make for your vehicles show here." : "When a service is coming due, a reminder shows here and you can book it in one tap."}</span>
                  </div>
                )}
              </div>
              <div className="cpx-foot">
                <span>{otherList.length} {tab === "bookings" ? "booking" : "item"}{otherList.length === 1 ? "" : "s"}</span>
                <Pager page={pg} pages={otherPages} set={setPage} label="Pages" />
              </div>
            </div>
          )}
        </section>
      </main>

      {bookletOpen && continuity && (
        <ServiceBookletPopup
          continuity={continuity}
          asset={focusedAsset}
          onClose={() => setBookletOpen(false)}
          onJumpToCard={(m) => {
            setBookletOpen(false)
            setAssetId(continuity.asset_id)
            setSearchInput(m.card_number)
            setSearchQuery(m.card_number)
            setCardId(m.id)
            setPage(0)
          }}
        />
      )}

      {readingAssetId && (
        <LogReadingPopup
          assets={currentOwnedAssets}
          initialAssetId={readingAssetId}
          onClose={() => setReadingAssetId(null)}
          onSaved={async text => { setReadingAssetId(null); setMsg(text); await load() }}
        />
      )}
      {bookingCtx && (
        <BookServicePopup
          assets={currentOwnedAssets}
          initial={bookingCtx}
          customerForAsset={customerForAsset}
          onClose={() => setBookingCtx(null)}
          onBooked={async text => { setBookingCtx(null); setMsg(text); setTab("bookings"); await load() }}
        />
      )}
    </>
  )
}

function ServiceBookletPopup({
  continuity,
  asset,
  onClose,
  onJumpToCard,
}: {
  continuity: AssetContinuity
  asset?: Asset
  onClose: () => void
  onJumpToCard: (m: ContinuityMilestone) => void
}) {
  const PAGE_SIZE = 8
  const [mPage, setMPage] = useState(0)
  const items = useMemo(() => [...continuity.milestones].reverse(), [continuity.milestones]) // newest first
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const curPage = Math.min(mPage, totalPages - 1)
  const visible = items.slice(curPage * PAGE_SIZE, curPage * PAGE_SIZE + PAGE_SIZE)
  const u = uShort(continuity.meter_unit)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal cpx-booklet-modal" role="dialog" aria-modal="true" aria-label="Lifetime Service Booklet">
        <div className="g-modal-header">
          <div className="g-modal-title">
            <IconBook size={16} />
            <span>Lifetime Service Booklet · {asset?.name ?? "Vehicle"}{asset?.registration_or_hull ? ` (${asset.registration_or_hull})` : ""}</span>
          </div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="g-modal-body cpx-booklet-body">
          <div className="cpx-bk-kpis">
            <div className="cpx-bk-kpi">
              <small>Odometer Span</small>
              <strong>{fmtNum(continuity.first_meter)} → {fmtNum(continuity.latest_meter)} {u}</strong>
              <span>{continuity.distance_covered !== null ? `${fmtNum(continuity.distance_covered)} ${u} tracked` : "—"}</span>
            </div>
            <div className="cpx-bk-kpi">
              <small>Verified Service Cards</small>
              <strong>{continuity.total_cards.toLocaleString("en-GB")}</strong>
              <span>{fmtDay(continuity.first_service_date)} – {fmtDay(continuity.latest_service_date)}</span>
            </div>
            <div className="cpx-bk-kpi">
              <small>Interval Compliance</small>
              <strong>{continuity.compliance_pct !== null ? `${continuity.compliance_pct}%` : "—"}</strong>
              <span>
                {continuity.expected_interval
                  ? `Target ${fmtNum(continuity.expected_interval)} ${u} · Avg ${fmtNum(continuity.avg_interval)} ${u}`
                  : "Single record so far"}
              </span>
            </div>
            <div className="cpx-bk-kpi">
              <small>Integrity &amp; Ownership</small>
              <strong>{continuity.rollback_count === 0 ? "Clean odometer" : `${continuity.rollback_count} rollback(s)`}</strong>
              <span>{continuity.ownership_count} owner{continuity.ownership_count === 1 ? "" : "s"} · {continuity.late_intervals} late interval{continuity.late_intervals === 1 ? "" : "s"}</span>
            </div>
          </div>

          {continuity.ownership_transfers.length > 0 && (
            <div className="cpx-bk-transfers">
              <IconTransfer size={13} />
              <span>
                Ownership history ({continuity.ownership_transfers.length} transfer{continuity.ownership_transfers.length === 1 ? "" : "s"} · prior-owner PII redacted):{" "}
                {continuity.ownership_transfers.map((t, i) => (
                  <strong key={t.id}>
                    {i > 0 ? " · " : ""}
                    {fmtDay(t.completed_at)}
                    {t.meter_at_transfer !== null ? ` at ${fmtNum(t.meter_at_transfer)} ${u}` : ""}
                  </strong>
                ))}
              </span>
            </div>
          )}

          <div className="cpx-bk-table-wrap">
            <table className="cpx-bk-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Date</th>
                  <th>Card No.</th>
                  <th>Odometer</th>
                  <th>Interval</th>
                  <th>Owner Era</th>
                  <th>Status</th>
                  <th>Workshop</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(m => (
                  <tr key={m.id} onClick={() => onJumpToCard(m)} className="cpx-bk-row" title="Click to open this service card">
                    <td>{m.seq}</td>
                    <td>{fmtDay(m.service_date)}</td>
                    <td><code>{m.card_number}</code></td>
                    <td><strong>{fmtNum(m.meter_reading)} {uShort(m.meter_unit)}</strong></td>
                    <td>{m.delta !== null ? `${m.delta >= 0 ? "+" : ""}${fmtNum(m.delta)} ${u}` : "Initial"}</td>
                    <td>Owner {m.era}</td>
                    <td>
                      <span className={`cpx-bk-badge ${m.is_rollback ? "is-err" : m.on_time ? "is-ok" : "is-warn"}`}>
                        {m.is_rollback ? "Rollback" : m.on_time ? "On time" : "Late"}
                      </span>
                    </td>
                    <td className="cpx-bk-prov">{m.provider_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="g-modal-footer cpx-bk-foot">
          <span className="cpx-bk-note">
            {continuity.total_cards > items.length
              ? `Showing ${items.length} key milestones (first, latest, transfers & anomalies) out of ${continuity.total_cards.toLocaleString("en-GB")} signed cards.`
              : `All ${items.length} signed service stamps shown. Click any row to open its card.`}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Pager page={curPage} pages={totalPages} set={setMPage} label="Booklet milestone pages" showEnds />
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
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
