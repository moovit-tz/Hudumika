"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import {
  Check, ChevronLeft, ChevronRight, Info, Layers, MapPin, Plus, Search, ShieldCheck, Star, Tag, X,
} from "lucide-react"
import { BranchIndustries } from "./_branch-industries"
import "./industries.css"

interface BuiltInIndustry {
  industry_key: string
  display_name: string
  asset_identifier_label: string
  meter_types: string[]
  qualification_required: string | null
}

type Terminology = Partial<Record<"asset_singular" | "asset_plural" | "technician_label" | "work_order_label", string>>

interface WorkspaceIndustry {
  id: string
  industry_key: string
  display_name: string
  is_custom: boolean
  is_default: boolean
  is_enabled: boolean
  business_modes: string[]
  asset_identifier_label: string
  meter_types: string[]
  terminology?: Terminology
}

const BUSINESS_MODE_OPTIONS = [
  { id: "solo_fundi", label: "Solo Fundi" },
  { id: "service_company", label: "Service Company" },
  { id: "parts_seller", label: "Spare-Parts Seller" },
  { id: "rental_operator", label: "Rental Operator" },
  { id: "hybrid", label: "Hybrid" },
] as const

interface PaymentDestination {
  id: string
  method: string
  provider_name: string
  account_name: string
  account_number: string
  branch_or_instructions?: string | null
  is_verified: boolean
}

const TERM_LABELS: Record<keyof Terminology, string> = {
  asset_singular: "Asset",
  asset_plural: "Assets",
  technician_label: "Technician",
  work_order_label: "Work order",
}

const meterLabel = (m: string) => m.replace(/_/g, " ")

/**
 * How many fixed-height items fit in an element without scrolling: the grid measures
 * itself, so the page shows exactly one screenful and pages the rest.
 */
function useFitGrid(minW: number, itemH: number, gap: number) {
  // A callback ref, so a grid that mounts later (another tab) is still measured.
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((node: HTMLDivElement | null) => setEl(node), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) { setBox({ w: 0, h: 0 }); return }
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const cols = Math.max(1, Math.floor((box.w + gap) / (minW + gap)))
  const rows = Math.max(1, Math.floor((box.h + gap) / (itemH + gap)))
  return { ref, cols, rows, capacity: cols * rows, measured: box.w > 0 }
}

function Pager({ page, pages, total, first, last, onPage, noun }: {
  page: number; pages: number; total: number; first: number; last: number; onPage: (p: number) => void; noun: string
}) {
  return (
    <nav className="ind-pager" aria-label={`${noun} pages`}>
      <span className="ind-pager-info">{total === 0 ? `No ${noun}` : `${first}–${last} of ${total} ${noun}`}</span>
      {pages > 1 && (
        <div className="ind-pager-ctrls">
          <button type="button" className="ind-pager-btn" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page">
            <ChevronLeft size={16} />
          </button>
          <span className="ind-pager-pos">{page + 1} / {pages}</span>
          <button type="button" className="ind-pager-btn" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page">
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </nav>
  )
}

function Modal({ title, icon, onClose, children, footer, wide }: {
  title: string; icon?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  return (
    <div className="g-modal-backdrop ind-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal ind-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header ind-modal-head">
          <div className="g-modal-title ind-modal-title">{icon}{title}</div>
          <button type="button" className="ind-icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="g-modal-body ind-modal-body">{children}</div>
        {footer && <div className="g-modal-footer ind-modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export default function IndustriesOnboardingPage() {
  const [builtIn, setBuiltIn] = useState<BuiltInIndustry[]>([])
  const [workspaceIndustries, setWorkspaceIndustries] = useState<WorkspaceIndustry[]>([])
  const [defaultKey, setDefaultKey] = useState<string | null>(null)
  const [destinations, setDestinations] = useState<PaymentDestination[]>([])
  const [selectedModes, setSelectedModes] = useState<string[]>(["parts_seller", "service_company"])
  const [customKey, setCustomKey] = useState("")
  const [customName, setCustomName] = useState("")
  const [customLabel, setCustomLabel] = useState("Serial / Asset Tag")
  const [destForm, setDestForm] = useState({ method: "mpesa", provider_name: "Vodacom M-Pesa", account_name: "", account_number: "", branch_or_instructions: "", is_verified: true })
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading")
  const [tab, setTab] = useState<"industries" | "payments" | "branches">("industries")
  const [filter, setFilter] = useState<"all" | "enabled" | "available">("all")
  const [query, setQuery] = useState("")
  const [indPage, setIndPage] = useState(0)
  const [destPage, setDestPage] = useState(0)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [draftModes, setDraftModes] = useState<string[] | null>(null)
  const [openDestId, setOpenDestId] = useState<string | null>(null)
  const [showCustom, setShowCustom] = useState(false)
  const [showDest, setShowDest] = useState(false)
  const indGrid = useFitGrid(250, 152, 12)
  const destGrid = useFitGrid(340, 76, 10)

  // Status messages float over the card and clear themselves, so they never push the grid.
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(""), 4000)
    return () => clearTimeout(t)
  }, [msg])

  function applyLoadedData(d: any) {
    const builtInList: BuiltInIndustry[] = Array.isArray(d.available_built_in) ? d.available_built_in : []
    const wsList: WorkspaceIndustry[] = Array.isArray(d.workspace_industries) ? d.workspace_industries : []
    const resolvedDefault: string | null = typeof d.default_industry === "string" && d.default_industry.trim()
      ? d.default_industry
      : null
    setBuiltIn(builtInList)
    setWorkspaceIndustries(wsList)
    setDefaultKey(resolvedDefault)
    setDestinations(Array.isArray(d.payment_destinations) ? d.payment_destinations : [])

    const defaultRow = wsList.find((r) => r.industry_key === resolvedDefault && r.is_enabled)
      ?? wsList.find((r) => r.is_enabled)
    if (defaultRow && Array.isArray(defaultRow.business_modes) && defaultRow.business_modes.length > 0) {
      setSelectedModes(defaultRow.business_modes)
    }
  }

  async function load() {
    setErr("")
    setLoadState("loading")
    try {
      const res = await fetch("/api/gulax-v2/industries")
      if (!res.ok) {
        const detail = await res.json().catch(() => null)
        throw new Error(res.status === 401 ? "Your session has expired. Sign in again to load workspace industries."
          : detail?.error || "Workspace industries could not be loaded.")
      }
      const d = await res.json()
      applyLoadedData(d)
      setLoadState("ready")
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Workspace industries could not be loaded.")
      setLoadState("failed")
    }
  }

  useEffect(() => { load() }, [])

  const wsByKey = new Map(workspaceIndustries.map((e) => [e.industry_key, e]))
  const builtInKeySet = new Set(builtIn.map((b) => b.industry_key))
  const combinedIndustries = [
    ...builtIn.map((b) => {
      const configured = wsByKey.get(b.industry_key)
      return {
        industry_key: b.industry_key,
        display_name: configured?.display_name ?? b.display_name,
        asset_identifier_label: configured?.asset_identifier_label ?? b.asset_identifier_label,
        meter_types: configured?.meter_types ?? b.meter_types,
        is_custom: false,
        is_enabled: Boolean(configured?.is_enabled),
        is_default: Boolean(configured?.is_enabled) && defaultKey === b.industry_key,
        business_modes: configured?.business_modes?.length ? configured.business_modes : selectedModes,
        terminology: configured?.terminology ?? {},
        qualification_required: b.qualification_required,
      }
    }),
    ...workspaceIndustries
      .filter((w) => !builtInKeySet.has(w.industry_key))
      .map((w) => ({
        industry_key: w.industry_key,
        display_name: w.display_name,
        asset_identifier_label: w.asset_identifier_label,
        meter_types: w.meter_types,
        is_custom: true,
        is_enabled: Boolean(w.is_enabled),
        is_default: Boolean(w.is_enabled) && defaultKey === w.industry_key,
        business_modes: w.business_modes?.length ? w.business_modes : selectedModes,
        terminology: w.terminology ?? {},
        qualification_required: null as string | null,
      })),
  ]
  type Industry = (typeof combinedIndustries)[number]

  async function toggleIndustry(ind: (typeof combinedIndustries)[number], modes?: string[]) {
    setSaving(true); setMsg(""); setErr("")
    const isNowEnabled = !ind.is_enabled
    const res = await fetch("/api/gulax-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        industries: [{
          industry_key: ind.industry_key,
          display_name: ind.display_name,
          is_custom: ind.is_custom,
          is_enabled: isNowEnabled,
          is_default: isNowEnabled ? ind.is_default : false,
          business_modes: modes?.length ? modes : ind.business_modes,
          asset_identifier_label: ind.asset_identifier_label,
          meter_types: ind.meter_types,
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`${ind.display_name} ${isNowEnabled ? "enabled" : "disabled"} for this workspace.`)
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to update industry")
    }
  }

  async function toggleIndustryMode(ind: (typeof combinedIndustries)[number], modeId: string) {
    const current = ind.business_modes
    const has = current.includes(modeId)
    if (has && current.length <= 1) return
    const nextModes = has ? current.filter((m) => m !== modeId) : [...current, modeId]
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gulax-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        industries: [{
          industry_key: ind.industry_key,
          display_name: ind.display_name,
          is_custom: ind.is_custom,
          is_enabled: ind.is_enabled,
          is_default: ind.is_default,
          business_modes: nextModes,
          asset_identifier_label: ind.asset_identifier_label,
          meter_types: ind.meter_types,
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`Updated business modes for ${ind.display_name}.`)
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to update industry modes")
    }
  }

  async function setAsDefault(ind: (typeof combinedIndustries)[number]) {
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gulax-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        default_industry_key: ind.industry_key,
        industries: [{
          industry_key: ind.industry_key,
          display_name: ind.display_name,
          is_custom: ind.is_custom,
          is_enabled: true,
          is_default: true,
          business_modes: ind.business_modes,
          asset_identifier_label: ind.asset_identifier_label,
          meter_types: ind.meter_types,
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`${ind.display_name} set as default workspace industry.`)
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to set default industry")
    }
  }

  async function addCustomIndustry(e: React.FormEvent) {
    e.preventDefault()
    if (!customKey.trim() || !customName.trim()) return
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gulax-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        industries: [{
          industry_key: customKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_"),
          display_name: customName.trim(),
          is_custom: true,
          is_enabled: true,
          business_modes: selectedModes,
          asset_identifier_label: customLabel.trim() || "Serial / Asset Tag",
          meter_types: ["engine_hours", "cycles"],
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setCustomKey(""); setCustomName(""); setShowCustom(false)
      setMsg("Custom industry added without code changes.")
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to create custom industry")
    }
  }

  async function addDestination(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gulax-v2/industries/payment-destinations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(destForm),
    })
    setSaving(false)
    if (res.ok) {
      setDestForm({ method: "mpesa", provider_name: "Vodacom M-Pesa", account_name: "", account_number: "", branch_or_instructions: "", is_verified: true })
      setShowDest(false)
      setMsg(destForm.is_verified ? "Verified payment destination saved." : "Unverified payment destination added (pending Finance/Owner verification).")
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to save payment destination")
    }
  }

  async function toggleDestinationVerify(d: PaymentDestination) {
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch(`/api/gulax-v2/industries/payment-destinations/${encodeURIComponent(d.id)}/verify`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_verified: !d.is_verified }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`${d.provider_name} marked ${!d.is_verified ? "verified" : "unverified"}.`)
      await load()
    } else {
      const data = await res.json().catch(() => ({}))
      setErr(data.error ?? "Failed to update verification status")
    }
  }

  // ── Industries: filter → page → tiles ─────────────────────────────────────
  const q = query.trim().toLowerCase()
  const filtered = combinedIndustries.filter(ind =>
    (filter === "all" || (filter === "enabled" ? ind.is_enabled : !ind.is_enabled)) &&
    (!q || ind.display_name.toLowerCase().includes(q) || ind.asset_identifier_label.toLowerCase().includes(q) || ind.industry_key.includes(q)))
  const indCap = indGrid.capacity
  const indPages = Math.max(1, Math.ceil(filtered.length / indCap))
  const indP = Math.min(indPage, indPages - 1)
  const indSlice = filtered.slice(indP * indCap, indP * indCap + indCap)
  const enabledCount = combinedIndustries.filter(i => i.is_enabled).length
  const defaultName = combinedIndustries.find(i => i.industry_key === defaultKey)?.display_name ?? defaultKey

  // ── Payment destinations: page → rows ─────────────────────────────────────
  const destCap = destGrid.capacity
  const destPages = Math.max(1, Math.ceil(destinations.length / destCap))
  const destP = Math.min(destPage, destPages - 1)
  const destSlice = destinations.slice(destP * destCap, destP * destCap + destCap)

  const openInd = openKey ? combinedIndustries.find(i => i.industry_key === openKey) ?? null : null
  const openDest = openDestId ? destinations.find(d => d.id === openDestId) ?? null : null
  const closeInd = useCallback(() => { setOpenKey(null); setDraftModes(null) }, [])
  const closeDest = useCallback(() => setOpenDestId(null), [])
  const closeCustom = useCallback(() => setShowCustom(false), [])
  const closeDestForm = useCallback(() => setShowDest(false), [])

  function openIndustry(ind: Industry) {
    setOpenKey(ind.industry_key)
    setDraftModes(ind.is_enabled ? null : [...ind.business_modes])
  }

  function changeFilter(f: typeof filter) { setFilter(f); setIndPage(0) }

  return (
    <>
      <Header title="Industries & Workspace Setup" />
      <main className="g-main ind-main">
        <section className="g-card ind-shell" aria-busy={loadState === "loading"}>
          {/* ── Tabs + primary action ─────────────────────────────── */}
          <div className="ind-head">
            <div className="ind-tabs" role="tablist" aria-label="Workspace setup">
              <button type="button" role="tab" aria-selected={tab === "industries"} className={tab === "industries" ? "is-on" : ""} onClick={() => setTab("industries")}>
                <Layers size={15} /> Industries <span className="ind-count">{enabledCount}/{combinedIndustries.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === "payments"} className={tab === "payments" ? "is-on" : ""} onClick={() => setTab("payments")}>
                <ShieldCheck size={15} /> Payment destinations <span className="ind-count">{destinations.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === "branches"} className={tab === "branches" ? "is-on" : ""} onClick={() => setTab("branches")}>
                <MapPin size={15} /> By branch
              </button>
            </div>
            <div className="ind-head-acts">
              {tab === "industries" ? (
                <>
                  <span className="ind-default" title="Default workspace industry">
                    <Star size={13} /> <span className="ind-default-lbl">Default:</span> <strong>{defaultName ?? "None"}</strong>
                  </span>
                  <Link href="/dashboard/services" className="g-btn g-btn-outline g-btn-sm">
                    <Tag size={14} /> <span className="ind-btn-txt">Services &amp; Pricing</span>
                  </Link>
                  <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setShowCustom(true)} disabled={loadState !== "ready"}>
                    <Plus size={14} /> <span className="ind-btn-txt">Custom industry</span>
                  </button>
                </>
              ) : tab === "payments" && (
                <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setShowDest(true)} disabled={loadState !== "ready"}>
                  <Plus size={14} /> <span className="ind-btn-txt">Add destination</span>
                </button>
              )}
            </div>
          </div>

          {tab === "branches" ? <BranchIndustries industries={combinedIndustries.filter(i => i.is_enabled)} /> : tab === "industries" ? (
            <>
              <div className="ind-toolbar">
                <div className="ind-seg" role="radiogroup" aria-label="Show industries">
                  {(["all", "enabled", "available"] as const).map(f => (
                    <button key={f} type="button" role="radio" aria-checked={filter === f} className={filter === f ? "is-on" : ""} onClick={() => changeFilter(f)}>
                      {f === "all" ? "All" : f === "enabled" ? "Enabled" : "Available"}
                    </button>
                  ))}
                </div>
                <label className="ind-search">
                  <Search size={14} aria-hidden="true" />
                  <input type="search" value={query} onChange={e => { setQuery(e.target.value); setIndPage(0) }} placeholder="Search industries" aria-label="Search industries" />
                </label>
              </div>

              <div ref={indGrid.ref} className="ind-grid" style={{ gridTemplateColumns: `repeat(${indGrid.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${indGrid.rows}, 152px)` }}>
                {loadState === "loading" ? (
                  <div className="ind-empty" role="status">Loading workspace industries…</div>
                ) : loadState === "failed" ? (
                  <div className="ind-empty">
                    <span>{err || "Workspace industries could not be loaded."}</span>
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => void load()}>Retry</button>
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="ind-empty">No industries match{q ? ` “${query.trim()}”` : ""}.</div>
                ) : indGrid.measured && indSlice.map(ind => (
                  <article key={ind.industry_key} className={`ind-tile${ind.is_enabled ? " is-on" : ""}`}>
                    <button type="button" className="ind-tile-main" onClick={() => openIndustry(ind)} aria-label={`${ind.display_name} details`}>
                      <span className="ind-tile-top">
                        <strong className="ind-tile-name">{ind.display_name}</strong>
                        {ind.is_default && <span className="ind-chip is-default"><Star size={10} /> Default</span>}
                        {ind.is_custom && <span className="ind-chip">Custom</span>}
                      </span>
                      <span className="ind-tile-sub">{ind.asset_identifier_label}</span>
                      <span className="ind-tile-meta">
                        {ind.meter_types.length} {ind.meter_types.length === 1 ? "meter" : "meters"} · {ind.business_modes.length} {ind.business_modes.length === 1 ? "mode" : "modes"}
                      </span>
                    </button>
                    <div className="ind-tile-foot">
                      <button type="button" className="ind-switch" role="switch" aria-checked={ind.is_enabled} disabled={saving}
                        onClick={() => void toggleIndustry(ind)} aria-label={`${ind.is_enabled ? "Disable" : "Enable"} ${ind.display_name}`}>
                        <span className="ind-switch-knob" />
                      </button>
                      <span className="ind-tile-state">{ind.is_enabled ? "Enabled" : "Off"}</span>
                      <button type="button" className="ind-more" onClick={() => openIndustry(ind)}>
                        <Info size={13} /> Details
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              <Pager page={indP} pages={indPages} total={filtered.length} noun="industries"
                first={filtered.length ? indP * indCap + 1 : 0} last={Math.min(filtered.length, indP * indCap + indCap)} onPage={setIndPage} />
            </>
          ) : (
            <>
              <p className="ind-note">
                Only verified destinations are shown at marketplace checkout. Customer payment references stay unverified until they are reconciled in FinOps.
              </p>
              <div ref={destGrid.ref} className="ind-grid is-rows" style={{ gridTemplateColumns: `repeat(${destGrid.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${destGrid.rows}, 76px)` }}>
                {destinations.length === 0 ? (
                  <div className="ind-empty">
                    <span>No payment destinations configured yet.</span>
                    <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setShowDest(true)}><Plus size={14} /> Add destination</button>
                  </div>
                ) : destGrid.measured && destSlice.map(d => (
                  <article key={d.id} className="ind-dest">
                    <button type="button" className="ind-dest-main" onClick={() => setOpenDestId(d.id)} aria-label={`${d.provider_name} details`}>
                      <span className="ind-dest-top">
                        <strong>{d.provider_name}</strong>
                        <span className="ind-chip">{d.method.toUpperCase()}</span>
                      </span>
                      <span className="ind-tile-sub">{d.account_name} · <code>{d.account_number}</code></span>
                    </button>
                    <span className={`ind-chip ${d.is_verified ? "is-ok" : "is-warn"}`}>{d.is_verified ? "Verified" : "Pending"}</span>
                    <button type="button" disabled={saving} className="g-btn g-btn-sm g-btn-outline" onClick={() => void toggleDestinationVerify(d)}>
                      {d.is_verified ? "Unverify" : "Verify"}
                    </button>
                  </article>
                ))}
              </div>
              <Pager page={destP} pages={destPages} total={destinations.length} noun="destinations"
                first={destinations.length ? destP * destCap + 1 : 0} last={Math.min(destinations.length, destP * destCap + destCap)} onPage={setDestPage} />
            </>
          )}

          {(msg || (err && loadState === "ready")) && (
            <div className={`ind-toast${err ? " is-err" : ""}`} role={err ? "alert" : "status"}>
              {err || msg}
              <button type="button" onClick={() => { setMsg(""); setErr("") }} aria-label="Dismiss"><X size={13} /></button>
            </div>
          )}
        </section>

        {/* ── Industry details ─────────────────────────────────────────── */}
        {openInd && (() => {
          const modes = openInd.is_enabled ? openInd.business_modes : (draftModes ?? openInd.business_modes)
          const terms = (Object.keys(TERM_LABELS) as (keyof Terminology)[]).flatMap(k => openInd.terminology?.[k] ? [[k, openInd.terminology[k]!] as const] : [])
          return (
            <Modal title={openInd.display_name} icon={<Layers size={17} />} onClose={closeInd}
              footer={<>
                {openInd.is_enabled && !openInd.is_default && (
                  <button type="button" disabled={saving} className="g-btn g-btn-outline g-btn-sm" onClick={() => void setAsDefault(openInd)}>
                    <Star size={13} /> Set as default
                  </button>
                )}
                <button type="button" disabled={saving}
                  className={`g-btn g-btn-sm ${openInd.is_enabled ? "g-btn-outline" : "g-btn-primary"}`}
                  onClick={() => void toggleIndustry(openInd, openInd.is_enabled ? undefined : modes)}>
                  {openInd.is_enabled ? "Disable industry" : <><Check size={13} /> Enable industry</>}
                </button>
              </>}>
              <div className="ind-detail-badges">
                <span className={`ind-chip ${openInd.is_enabled ? "is-ok" : ""}`}>{openInd.is_enabled ? "Enabled" : "Not enabled"}</span>
                {openInd.is_default && <span className="ind-chip is-default"><Star size={10} /> Default</span>}
                {openInd.is_custom && <span className="ind-chip">Custom</span>}
                <code className="ind-key">{openInd.industry_key}</code>
              </div>
              <dl className="ind-dl">
                <div><dt>Asset identifier</dt><dd>{openInd.asset_identifier_label}</dd></div>
                <div><dt>Meters</dt><dd>{openInd.meter_types.length ? openInd.meter_types.map(meterLabel).join(", ") : "None"}</dd></div>
                {openInd.qualification_required && <div><dt>Qualification</dt><dd>{openInd.qualification_required}</dd></div>}
                {terms.map(([k, v]) => <div key={k}><dt>{TERM_LABELS[k] ?? k}</dt><dd>{v}</dd></div>)}
              </dl>
              <div className="ind-sub-lbl">Business modes</div>
              <p className="ind-help">
                {openInd.is_enabled ? "Changes save straight away. At least one mode stays on." : "Choose the modes to start with, then enable the industry."}
              </p>
              <div className="ind-mode-chips">
                {BUSINESS_MODE_OPTIONS.map(m => {
                  const on = modes.includes(m.id)
                  return (
                    <button key={m.id} type="button" disabled={saving} aria-pressed={on} className={`ind-mode${on ? " is-on" : ""}`}
                      onClick={() => {
                        if (openInd.is_enabled) { void toggleIndustryMode(openInd, m.id); return }
                        setDraftModes(prev => {
                          const cur = prev ?? openInd.business_modes
                          return cur.includes(m.id) ? (cur.length > 1 ? cur.filter(x => x !== m.id) : cur) : [...cur, m.id]
                        })
                      }}>
                      {on && <Check size={12} />} {m.label}
                    </button>
                  )
                })}
              </div>
            </Modal>
          )
        })()}

        {/* ── Payment destination details ──────────────────────────────── */}
        {openDest && (
          <Modal title={openDest.provider_name} icon={<ShieldCheck size={17} />} onClose={closeDest}
            footer={<button type="button" disabled={saving} className="g-btn g-btn-sm g-btn-primary" onClick={() => void toggleDestinationVerify(openDest)}>
              {openDest.is_verified ? "Mark unverified" : <><Check size={13} /> Mark verified</>}
            </button>}>
            <div className="ind-detail-badges">
              <span className={`ind-chip ${openDest.is_verified ? "is-ok" : "is-warn"}`}>{openDest.is_verified ? "Verified" : "Pending verification"}</span>
              <span className="ind-chip">{openDest.method.toUpperCase()}</span>
            </div>
            <dl className="ind-dl">
              <div><dt>Account name</dt><dd>{openDest.account_name}</dd></div>
              <div><dt>Account / paybill</dt><dd><code>{openDest.account_number}</code></dd></div>
              {openDest.branch_or_instructions && <div><dt>Instructions</dt><dd>{openDest.branch_or_instructions}</dd></div>}
            </dl>
          </Modal>
        )}

        {/* ── Add custom industry ──────────────────────────────────────── */}
        {showCustom && (
          <Modal title="Add custom industry" icon={<Plus size={17} />} onClose={closeCustom}
            footer={<>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={closeCustom}>Cancel</button>
              <button type="submit" form="ind-custom-form" disabled={saving} className="g-btn g-btn-primary g-btn-sm">
                {saving ? "Creating…" : "Create industry"}
              </button>
            </>}>
            <form id="ind-custom-form" onSubmit={addCustomIndustry} className="ind-form">
              <div className="g-form-group">
                <label className="g-label" htmlFor="ci-name">Display name</label>
                <input id="ci-name" className="g-input" value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Solar & Inverters" required autoFocus />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="ci-key">Industry key</label>
                <input id="ci-key" className="g-input" value={customKey} onChange={(e) => setCustomKey(e.target.value)} placeholder="e.g. solar_inverters" required />
              </div>
              <div className="g-form-group ind-form-full">
                <label className="g-label" htmlFor="ci-label">Asset identifier label</label>
                <input id="ci-label" className="g-input" value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Inverter Serial / Site ID" />
              </div>
              <div className="ind-form-full">
                <div className="ind-sub-lbl">Business modes</div>
                <div className="ind-mode-chips">
                  {BUSINESS_MODE_OPTIONS.map((m) => {
                    const on = selectedModes.includes(m.id)
                    return (
                      <button key={m.id} type="button" aria-pressed={on} className={`ind-mode${on ? " is-on" : ""}`}
                        onClick={() => setSelectedModes((prev) => on ? (prev.length > 1 ? prev.filter((x) => x !== m.id) : prev) : [...prev, m.id])}>
                        {on && <Check size={12} />} {m.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </form>
          </Modal>
        )}

        {/* ── Add payment destination ──────────────────────────────────── */}
        {showDest && (
          <Modal title="Add payment destination" icon={<ShieldCheck size={17} />} onClose={closeDestForm}
            footer={<>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={closeDestForm}>Cancel</button>
              <button type="submit" form="ind-dest-form" disabled={saving} className="g-btn g-btn-primary g-btn-sm">
                {saving ? "Saving…" : "Add destination"}
              </button>
            </>}>
            <form id="ind-dest-form" onSubmit={addDestination} className="ind-form">
              <div className="g-form-group">
                <label className="g-label" htmlFor="pd-method">Method</label>
                <select id="pd-method" className="g-select" value={destForm.method} onChange={(e) => setDestForm((f) => ({ ...f, method: e.target.value }))}>
                  <option value="mpesa">M-Pesa</option>
                  <option value="tigopesa">Tigo Pesa</option>
                  <option value="airtel">Airtel Money</option>
                  <option value="bank">Bank Transfer</option>
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="pd-prov">Provider</label>
                <input id="pd-prov" className="g-input" value={destForm.provider_name} onChange={(e) => setDestForm((f) => ({ ...f, provider_name: e.target.value }))} required />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="pd-name">Account name</label>
                <input id="pd-name" className="g-input" value={destForm.account_name} onChange={(e) => setDestForm((f) => ({ ...f, account_name: e.target.value }))} required />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="pd-num">Account / paybill number</label>
                <input id="pd-num" className="g-input" value={destForm.account_number} onChange={(e) => setDestForm((f) => ({ ...f, account_number: e.target.value }))} required />
              </div>
              <div className="g-form-group ind-form-full">
                <label className="g-label" htmlFor="pd-ins">Branch or instructions <span className="ind-opt">(optional)</span></label>
                <input id="pd-ins" className="g-input" value={destForm.branch_or_instructions} onChange={(e) => setDestForm((f) => ({ ...f, branch_or_instructions: e.target.value }))} />
              </div>
              <label className="ind-check ind-form-full">
                <input type="checkbox" checked={destForm.is_verified} onChange={(e) => setDestForm((f) => ({ ...f, is_verified: e.target.checked }))} />
                Mark verified immediately
              </label>
            </form>
          </Modal>
        )}
      </main>
    </>
  )
}
