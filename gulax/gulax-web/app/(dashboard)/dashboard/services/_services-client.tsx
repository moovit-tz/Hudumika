"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import {
  Archive, ArchiveRestore, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, FileText, Layers, Pencil, Plus,
  Receipt, RefreshCw, Search, ShoppingCart, Sparkles, Tag, Trash2, X,
} from "lucide-react"
import { ImportButton } from "@/components/import/import-dialog"
import "./services.css"
import { NumberInput } from "@/components/ui/number-input"

export interface ServiceCatalogItem {
  id: string
  industry_key: string
  service_code: string
  category: string
  name: string
  description: string | null
  line_type: "labour" | "sublet" | "other"
  unit_label: string
  currency: string
  default_price: number
  cost_price: number
  estimated_hours: number | null
  is_taxable: boolean
  is_active: boolean
  is_default_preset: boolean
  sort_order: number
}

interface ServiceIndustryMeta {
  industry_key: string
  display_name: string
  is_custom: boolean
  is_enabled: boolean
  is_default: boolean
  service_count: number
  active_service_count: number
}

interface CatalogResponse {
  services: ServiceCatalogItem[]
  categories: string[]
  industries: ServiceIndustryMeta[]
  default_industry_key: string
  manager_can_edit: boolean
}

const LINE_TYPE_LABEL: Record<ServiceCatalogItem["line_type"], string> = {
  labour: "Labour",
  sublet: "Sublet",
  other: "Other",
}

function useFitGrid(minW: number, itemH: number, gap: number) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const attach = useCallback((node: HTMLDivElement | null) => setEl(node), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) =>
      setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }),
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const cols = Math.max(1, Math.floor((box.w + gap) / (minW + gap)))
  const rows = Math.max(1, Math.floor((box.h + gap) / (itemH + gap)))
  return [attach, { cols, rows, capacity: cols * rows, measured: box.w > 0 }] as const
}

function Modal({
  title,
  icon,
  onClose,
  children,
  footer,
  width = 640,
}: {
  title: string
  icon?: React.ReactNode
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  width?: number
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  return (
    <div className="g-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal spc-modal" role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: width }}>
        <div className="g-modal-header">
          <div className="g-modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>{icon}{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="g-modal-body">{children}</div>
        {footer && <div className="g-modal-footer">{footer}</div>}
      </div>
    </div>
  )
}

export default function ServicesPageClient() {
  const [services, setServices] = useState<ServiceCatalogItem[]>([])
  const [industries, setIndustries] = useState<ServiceIndustryMeta[]>([])
  const [activeIndustry, setActiveIndustry] = useState<string>("all")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(0)
  const [canManage, setCanManage] = useState(true)
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading")
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)

  const [editing, setEditing] = useState<ServiceCatalogItem | null>(null)
  const [creating, setCreating] = useState(false)
  const [seedOpen, setSeedOpen] = useState(false)
  const [viewing, setViewing] = useState<ServiceCatalogItem | null>(null)
  const [pickIndustry, setPickIndustry] = useState(false)
  const [seedScope, setSeedScope] = useState<"single" | "enabled" | "all">("single")
  const [seedTarget, setSeedTarget] = useState<string>("cars")
  const [seedOverwrite, setSeedOverwrite] = useState(false)

  // Form state for create / edit
  const [fIndustry, setFIndustry] = useState("cars")
  const [fCode, setFCode] = useState("")
  const [fCategory, setFCategory] = useState("Servicing & Maintenance")
  const [fName, setFName] = useState("")
  const [fDesc, setFDesc] = useState("")
  const [fType, setFType] = useState<ServiceCatalogItem["line_type"]>("labour")
  const [fUnit, setFUnit] = useState("service")
  const [fCurrency, setFCurrency] = useState("TZS")
  const [fPrice, setFPrice] = useState("")
  const [fCost, setFCost] = useState("0")
  const [fHours, setFHours] = useState("")
  const [fTaxable, setFTaxable] = useState(true)
  const [fActive, setFActive] = useState(true)

  const [attachGrid, grid] = useFitGrid(320, 158, 12)

  const notify = useCallback((text: string, err = false) => {
    setToast({ text, err })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const load = useCallback(async (industryKey = activeIndustry) => {
    try {
      const qs = industryKey && industryKey !== "all" ? `?industry_key=${encodeURIComponent(industryKey)}` : ""
      const res = await fetch(`/api/gulax-v2/services${qs}`)
      const data = (await res.json().catch(() => ({}))) as Partial<CatalogResponse> & { error?: string }
      if (!res.ok) throw new Error(data.error || `Failed to load service catalog (${res.status})`)
      setServices(data.services ?? [])
      setIndustries(data.industries ?? [])
      setCanManage(Boolean(data.manager_can_edit ?? true))
      setLoadState("ready")
    } catch (e) {
      setLoadState("failed")
      notify((e as Error).message, true)
    }
  }, [activeIndustry, notify])

  useEffect(() => {
    let cancelled = false
    const qs = activeIndustry && activeIndustry !== "all" ? `?industry_key=${encodeURIComponent(activeIndustry)}` : ""
    fetch(`/api/gulax-v2/services${qs}`)
      .then(async res => {
        const data = (await res.json().catch(() => ({}))) as Partial<CatalogResponse> & { error?: string }
        if (!res.ok) throw new Error(data.error || `Failed to load service catalog (${res.status})`)
        return data
      })
      .then(data => {
        if (cancelled) return
        setServices(data.services ?? [])
        setIndustries(data.industries ?? [])
        setCanManage(Boolean(data.manager_can_edit ?? true))
        setLoadState("ready")
      })
      .catch((e: Error) => {
        if (cancelled) return
        setLoadState("failed")
        notify(e.message, true)
      })
    return () => { cancelled = true }
  }, [activeIndustry, notify])

  const categoriesForView = useMemo(() => {
    const list = services
      .filter(s => activeIndustry === "all" || s.industry_key === activeIndustry)
      .map(s => s.category)
    return [...new Set(list)].sort()
  }, [services, activeIndustry])

  const filtered = useMemo(() => {
    const s = query.trim().toLowerCase()
    return services.filter(item => {
      if (activeIndustry !== "all" && item.industry_key !== activeIndustry) return false
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false
      if (statusFilter === "active" && !item.is_active) return false
      if (statusFilter === "inactive" && item.is_active) return false
      if (!s) return true
      return (
        item.name.toLowerCase().includes(s) ||
        item.service_code.toLowerCase().includes(s) ||
        item.category.toLowerCase().includes(s) ||
        (item.description ?? "").toLowerCase().includes(s)
      )
    })
  }, [services, activeIndustry, categoryFilter, statusFilter, query])

  const cap = Math.max(1, grid.capacity)
  const totalPages = Math.max(1, Math.ceil(filtered.length / cap))
  const curPage = Math.min(page, totalPages - 1)
  const slice = filtered.slice(curPage * cap, curPage * cap + cap)

  function openCreateModal() {
    const ind = activeIndustry !== "all" ? activeIndustry : industries.find(i => i.is_enabled)?.industry_key ?? "cars"
    setEditing(null)
    setCreating(true)
    setFIndustry(ind)
    setFCode("")
    setFCategory(categoriesForView[0] ?? "Servicing & Maintenance")
    setFName("")
    setFDesc("")
    setFType("labour")
    setFUnit("service")
    setFCurrency("TZS")
    setFPrice("")
    setFCost("0")
    setFHours("1.5")
    setFTaxable(true)
    setFActive(true)
  }

  function openEditModal(item: ServiceCatalogItem) {
    setCreating(false)
    setEditing(item)
    setFIndustry(item.industry_key)
    setFCode(item.service_code)
    setFCategory(item.category)
    setFName(item.name)
    setFDesc(item.description ?? "")
    setFType(item.line_type)
    setFUnit(item.unit_label)
    setFCurrency(item.currency || "TZS")
    setFPrice(String(item.default_price))
    setFCost(String(item.cost_price))
    setFHours(item.estimated_hours == null ? "" : String(item.estimated_hours))
    setFTaxable(item.is_taxable)
    setFActive(item.is_active)
  }

  async function saveService(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const payload = {
        industry_key: fIndustry,
        service_code: fCode.trim() || undefined,
        category: fCategory.trim(),
        name: fName.trim(),
        description: fDesc.trim() || null,
        line_type: fType,
        unit_label: fUnit.trim() || "service",
        currency: fCurrency.trim().toUpperCase() || "TZS",
        default_price: Number(fPrice),
        cost_price: Number(fCost) || 0,
        estimated_hours: fHours.trim() ? Number(fHours) : null,
        is_taxable: fTaxable,
        is_active: fActive,
      }
      const res = editing
        ? await fetch(`/api/gulax-v2/services/${editing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/gulax-v2/services", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Failed to save service (${res.status})`)
      notify(editing ? `Updated "${payload.name}" pricing.` : `Created billable service "${payload.name}".`)
      setCreating(false)
      setEditing(null)
      await load(activeIndustry)
    } catch (err) {
      notify((err as Error).message, true)
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive(item: ServiceCatalogItem) {
    setBusy(true)
    try {
      const res = await fetch(`/api/gulax-v2/services/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !item.is_active }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Could not update status")
      notify(`${item.name} is now ${!item.is_active ? "active for billing" : "archived"}.`)
      await load(activeIndustry)
    } catch (err) {
      notify((err as Error).message, true)
    } finally {
      setBusy(false)
    }
  }

  async function deleteService(item: ServiceCatalogItem): Promise<boolean> {
    if (!confirm(`Delete "${item.name}" from the catalog?`)) return false
    setBusy(true)
    try {
      const res = await fetch(`/api/gulax-v2/services/${item.id}`, { method: "DELETE" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Could not remove service")
      notify(`Removed "${item.name}".`)
      setEditing(null)
      await load(activeIndustry)
      return true
    } catch (err) {
      notify((err as Error).message, true)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function seedPacks() {
    setBusy(true)
    try {
      const res = await fetch("/api/gulax-v2/services/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: seedScope,
          industry_key: seedScope === "single" ? seedTarget : undefined,
          overwrite_existing: seedOverwrite,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Could not seed service pack")
      notify(`Loaded starter catalog (${data.count ?? 0} updates across ${(data.industries_seeded ?? []).length} industries).`)
      setSeedOpen(false)
      await load(activeIndustry)
    } catch (err) {
      notify((err as Error).message, true)
    } finally {
      setBusy(false)
    }
  }

  const indLabel = (key: string) => industries.find(i => i.industry_key === key)?.display_name ?? key

  return (
    <>
      <Header
        title="Services & Pricing"
        badge={`${filtered.length} billable`}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Link href="/dashboard/industries" className="g-btn g-btn-outline g-btn-sm">
              <Layers size={14} /> Industries
            </Link>
            {canManage && (
              <>
                <button
                  type="button"
                  className="g-btn g-btn-outline g-btn-sm"
                  onClick={() => {
                    setSeedTarget(activeIndustry !== "all" ? activeIndustry : "cars")
                    setSeedOpen(true)
                  }}
                >
                  <Sparkles size={14} /> Industry packs
                </button>
                <ImportButton kind="services" className="g-btn g-btn-outline g-btn-sm" context={{ industry: activeIndustry }} onImported={() => void load(activeIndustry)} />
                <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={openCreateModal}>
                  <Plus size={14} /> New service
                </button>
              </>
            )}
          </div>
        }
      />

      <main className="g-main spc-main" style={{ maxWidth: "none" }}>
        <section className="g-card spc-shell" aria-label="Priced Service Catalog">
          {/* Filters & Search */}
          <div className="spc-toolbar">
            {/* Industries open in a popup: no sideways-sliding strip, however many are enabled. */}
            <button type="button" className="spc-ind-btn" onClick={() => setPickIndustry(true)} aria-haspopup="dialog">
              <Layers size={14} />
              <span className="spc-ind-btn-label">{activeIndustry === "all" ? "All industries" : indLabel(activeIndustry)}</span>
              <span className="spc-count">{activeIndustry === "all" ? services.length : industries.find(i => i.industry_key === activeIndustry)?.service_count ?? 0}</span>
              <ChevronDown size={14} />
            </button>
            <div className="spc-seg" role="group" aria-label="Status">
              {(["all", "active", "inactive"] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  className={statusFilter === st ? "is-on" : ""}
                  onClick={() => { setStatusFilter(st); setPage(0) }}
                >
                  {st === "all" ? "All" : st === "active" ? "Billable" : "Archived"}
                </button>
              ))}
            </div>

            <select
              className="g-select spc-cat-select"
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={e => { setCategoryFilter(e.target.value); setPage(0) }}
            >
              <option value="all">All categories</option>
              {categoriesForView.map(c => <option key={c} value={c}>{c}</option>)}
            </select>

            <label className="spc-search">
              <Search size={15} aria-hidden="true" />
              <input
                value={query}
                onChange={e => { setQuery(e.target.value); setPage(0) }}
                placeholder="Search service, code or category…"
                aria-label="Search services"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search" style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer" }}>
                  <X size={13} />
                </button>
              )}
            </label>
          </div>

          {/* Zero-scroll paginated catalog grid */}
          {loadState === "failed" ? (
            <div className="spc-empty">
              <span>Could not reach the Gulax service catalog.</span>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void load(activeIndustry)}>
                <RefreshCw size={14} /> Retry
              </button>
            </div>
          ) : (
            <div
              ref={attachGrid}
              className="spc-grid"
              style={{
                gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${grid.rows}, 158px)`,
              }}
            >
              {loadState === "loading" ? (
                <div className="spc-empty">Loading priced service catalog…</div>
              ) : filtered.length === 0 ? (
                <div className="spc-empty">
                  <span>No services match this industry filter yet.</span>
                  {canManage && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={openCreateModal}>
                        <Plus size={14} /> Create priced service
                      </button>
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        onClick={() => {
                          setSeedTarget(activeIndustry !== "all" ? activeIndustry : "cars")
                          setSeedOpen(true)
                        }}
                      >
                        <Sparkles size={14} /> Load starter pack
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                grid.measured &&
                slice.map(svc => (
                  <article key={svc.id} className={`spc-card${svc.is_active ? "" : " is-inactive"}`}>
                    <button
                      type="button"
                      className="spc-card-body"
                      onClick={() => setViewing(svc)}
                      aria-label={`${svc.name} details`}
                    >
                      <div className="spc-card-top">
                        <span className="spc-chip-row">
                          <span className="spc-chip is-cat">{svc.category}</span>
                          {activeIndustry === "all" && <span className="spc-chip">{indLabel(svc.industry_key)}</span>}
                        </span>
                        <span className="spc-code">{svc.service_code}</span>
                      </div>
                      <h2 className="spc-name">{svc.name}</h2>
                      <p className="spc-desc">
                        {svc.description || `${LINE_TYPE_LABEL[svc.line_type]} · billed per ${svc.unit_label}`}
                      </p>
                    </button>

                    <div className="spc-card-foot">
                      <div className="spc-price-block">
                        <span className="spc-price">{formatCurrency(svc.default_price, svc.currency)}</span>
                        <span className="spc-unit">/ {svc.unit_label}{svc.estimated_hours ? ` · ${svc.estimated_hours}h` : ""}</span>
                      </div>
                      <div className="spc-card-acts">
                        <Link
                          href={`/dashboard/estimates/new?serviceId=${svc.id}`}
                          className="g-btn g-btn-ghost g-btn-sm"
                          title="Use in new estimate"
                          aria-label={`Quote ${svc.name}`}
                          style={{ padding: "0 6px", minHeight: 28 }}
                        >
                          <FileText size={13} />
                        </Link>
                        <Link
                          href={`/dashboard/store/pos?serviceId=${svc.id}`}
                          className="g-btn g-btn-ghost g-btn-sm"
                          title="Bill at POS"
                          aria-label={`Bill ${svc.name} at POS`}
                          style={{ padding: "0 6px", minHeight: 28 }}
                        >
                          <ShoppingCart size={13} />
                        </Link>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="g-btn g-btn-ghost g-btn-sm"
                              onClick={() => openEditModal(svc)}
                              aria-label={`Edit ${svc.name}`}
                              style={{ padding: "0 6px", minHeight: 28 }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="spc-switch"
                              role="switch"
                              aria-checked={svc.is_active}
                              disabled={busy}
                              onClick={() => void toggleActive(svc)}
                              aria-label={`${svc.is_active ? "Archive" : "Activate"} ${svc.name}`}
                            >
                              <span className="spc-switch-knob" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {/* Pager */}
          <footer className="spc-pager" aria-label="Service catalog pagination">
            <span>
              {filtered.length === 0
                ? "0 services"
                : `${curPage * cap + 1}–${Math.min(filtered.length, curPage * cap + cap)} of ${filtered.length} services`}
            </span>
            {totalPages > 1 && (
              <div className="spc-pager-ctrls">
                <button
                  type="button"
                  className="spc-pager-btn"
                  onClick={() => setPage(p => Math.max(0, p - 1))}
                  disabled={curPage === 0}
                  aria-label="Previous page"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="spc-pager-pos">{curPage + 1} / {totalPages}</span>
                <button
                  type="button"
                  className="spc-pager-btn"
                  onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
                  disabled={curPage >= totalPages - 1}
                  aria-label="Next page"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </footer>

          {toast && (
            <div className={`spc-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
              {toast.text}
              <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
            </div>
          )}
        </section>
      </main>

      {viewing && (() => {
        const v = services.find(x => x.id === viewing.id) ?? viewing
        const margin = v.default_price > 0 ? Math.round(((v.default_price - v.cost_price) / v.default_price) * 100) : null
        return (
          <Modal
            title={v.name}
            icon={<Tag size={16} />}
            width={560}
            onClose={() => setViewing(null)}
            footer={
              <div className="spc-detail-foot">
                <div className="spc-detail-foot-l">
                  {canManage && (
                    <>
                      <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy}
                        onClick={async () => { await toggleActive(v) }}>
                        {v.is_active ? <><Archive size={14} /> Archive</> : <><ArchiveRestore size={14} /> Make billable</>}
                      </button>
                      <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} style={{ color: "var(--st-red)" }}
                        onClick={async () => { if (await deleteService(v)) setViewing(null) }}>
                        <Trash2 size={14} /> Delete
                      </button>
                    </>
                  )}
                </div>
                <div className="spc-detail-foot-r">
                  <Link href={`/dashboard/estimates/new?serviceId=${v.id}`} className="g-btn g-btn-outline g-btn-sm"><FileText size={14} /> Use in estimate</Link>
                  <Link href={`/dashboard/store/pos?serviceId=${v.id}`} className="g-btn g-btn-outline g-btn-sm"><ShoppingCart size={14} /> Bill at POS</Link>
                  {canManage && (
                    <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => { setViewing(null); openEditModal(v) }}>
                      <Pencil size={14} /> Edit
                    </button>
                  )}
                </div>
              </div>
            }
          >
            <div className="spc-detail">
              <div className="spc-detail-chips">
                <span className="spc-chip is-cat">{v.category}</span>
                <span className="spc-chip">{indLabel(v.industry_key)}</span>
                <span className="spc-code">{v.service_code}</span>
                <span className={`spc-chip ${v.is_active ? "is-ok" : ""}`}>{v.is_active ? <><Check size={11} /> Billable</> : "Archived"}</span>
              </div>
              <div className="spc-detail-price">
                <strong>{formatCurrency(v.default_price, v.currency)}</strong>
                <span>per {v.unit_label}</span>
              </div>
              <dl className="spc-detail-dl">
                <div><dt>Billing type</dt><dd>{LINE_TYPE_LABEL[v.line_type]}</dd></div>
                <div><dt><Clock size={12} /> Est. duration</dt><dd>{v.estimated_hours != null ? `${v.estimated_hours} h` : "—"}</dd></div>
                {canManage && <div><dt>Internal cost</dt><dd>{formatCurrency(v.cost_price, v.currency)}</dd></div>}
                {canManage && <div><dt>Margin</dt><dd>{margin != null ? `${margin}%` : "—"}</dd></div>}
                <div><dt><Receipt size={12} /> VAT</dt><dd>{v.is_taxable ? "Workspace sales tax applies" : "Not taxed"}</dd></div>
                <div><dt>Preset</dt><dd>{v.is_default_preset ? "Starter pack rate" : "Your own service"}</dd></div>
              </dl>
              <div>
                <div className="spc-detail-k">Scope &amp; notes (shown on quotes and invoices)</div>
                <p className="spc-detail-desc">{v.description || "No description yet."}</p>
              </div>
            </div>
          </Modal>
        )
      })()}

      {pickIndustry && (
        <Modal title="Choose an industry" icon={<Layers size={16} />} width={720} onClose={() => setPickIndustry(false)}>
          <div className="spc-ind-grid" role="listbox" aria-label="Industries">
            {[{ industry_key: "all", display_name: "All industries", service_count: services.length, active_service_count: services.filter(x => x.is_active).length } as Pick<ServiceIndustryMeta, "industry_key" | "display_name" | "service_count" | "active_service_count">, ...industries].map(ind => {
              const on = activeIndustry === ind.industry_key
              return (
                <button key={ind.industry_key} type="button" role="option" aria-selected={on} className={`spc-ind-opt${on ? " is-on" : ""}`}
                  onClick={() => { setActiveIndustry(ind.industry_key); setCategoryFilter("all"); setPage(0); setPickIndustry(false) }}>
                  <span className="spc-ind-opt-name">{on && <Check size={13} />} {ind.display_name}</span>
                  <span className="spc-ind-opt-meta">{ind.active_service_count} billable · {ind.service_count} total</span>
                </button>
              )
            })}
          </div>
        </Modal>
      )}

      {(creating || editing) && (
        <Modal
          title={editing ? `Edit service · ${editing.service_code}` : "Create billable service"}
          icon={<Tag size={16} />}
          onClose={() => { setCreating(false); setEditing(null) }}
          footer={
            <div style={{ display: "flex", width: "100%", justifyContent: "space-between", gap: 8 }}>
              <div>
                {editing && canManage && (
                  <button
                    type="button"
                    className="g-btn g-btn-ghost g-btn-sm"
                    disabled={busy}
                    onClick={() => void deleteService(editing)}
                    style={{ color: "var(--st-red)" }}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setCreating(false); setEditing(null) }}>
                  Cancel
                </button>
                <button type="submit" form="spc-edit-form" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>
                  {busy ? "Saving…" : editing ? "Save changes" : "Create service"}
                </button>
              </div>
            </div>
          }
        >
          <form id="spc-edit-form" onSubmit={saveService} className="spc-form-grid">
            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-ind">Industry</label>
              <select id="spc-f-ind" className="g-select" value={fIndustry} onChange={e => setFIndustry(e.target.value)}>
                {industries.map(ind => (
                  <option key={ind.industry_key} value={ind.industry_key}>{ind.display_name}</option>
                ))}
              </select>
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-code">Service code</label>
              <input
                id="spc-f-code"
                className="g-input"
                value={fCode}
                onChange={e => setFCode(e.target.value)}
                placeholder="Auto-generated if blank"
              />
            </div>

            <div className="g-form-group spc-form-full">
              <label className="g-label" htmlFor="spc-f-name">Service name</label>
              <input
                id="spc-f-name"
                className="g-input"
                required
                autoFocus
                value={fName}
                onChange={e => setFName(e.target.value)}
                placeholder="e.g. Multi-stage Paint Correction & Ceramic Coating"
              />
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-cat">Category</label>
              <input
                id="spc-f-cat"
                className="g-input"
                list="spc-cat-suggestions"
                required
                value={fCategory}
                onChange={e => setFCategory(e.target.value)}
                placeholder="e.g. Detailing, Tint & Wash"
              />
              <datalist id="spc-cat-suggestions">
                {categoriesForView.map(c => <option key={c} value={c} />)}
              </datalist>
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-type">Billing type</label>
              <select
                id="spc-f-type"
                className="g-select"
                value={fType}
                onChange={e => setFType(e.target.value as ServiceCatalogItem["line_type"])}
              >
                <option value="labour">Labour (workshop / technician)</option>
                <option value="sublet">Sublet (specialist / partner)</option>
                <option value="other">Other billable fee</option>
              </select>
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-price">Selling price ({fCurrency})</label>
              <NumberInput
                id="spc-f-price"
                className="g-input"
                min="0"
                step="100"
                required
                value={fPrice}
                onChange={e => setFPrice(e.target.value)}
              />
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-cost">Internal cost ({fCurrency})</label>
              <NumberInput
                id="spc-f-cost"
                className="g-input"
                min="0"
                step="100"
                value={fCost}
                onChange={e => setFCost(e.target.value)}
              />
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-unit">Unit</label>
              <input
                id="spc-f-unit"
                className="g-input"
                required
                value={fUnit}
                onChange={e => setFUnit(e.target.value)}
                placeholder="service, job, panel, axle, wash, hour"
              />
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="spc-f-hrs">Est. duration (hours)</label>
              <NumberInput
                id="spc-f-hrs"
                className="g-input"
                min="0"
                step="0.5"
                value={fHours}
                onChange={e => setFHours(e.target.value)}
              />
            </div>

            <div className="g-form-group spc-form-full">
              <label className="g-label" htmlFor="spc-f-desc">Scope &amp; notes (appears on quotes / invoices)</label>
              <textarea
                id="spc-f-desc"
                className="g-textarea"
                rows={2}
                value={fDesc}
                onChange={e => setFDesc(e.target.value)}
                placeholder="Work performed, consumables included, or inspection checklist."
              />
            </div>

            <div className="spc-form-full spc-toggle-row">
              <label className="spc-check-label">
                <input type="checkbox" checked={fTaxable} onChange={e => setFTaxable(e.target.checked)} />
                Subject to workspace sales tax (VAT)
              </label>
              <label className="spc-check-label">
                <input type="checkbox" checked={fActive} onChange={e => setFActive(e.target.checked)} />
                Active for Job Cards, Estimates &amp; POS
              </label>
            </div>
          </form>
        </Modal>
      )}

      {seedOpen && (
        <Modal
          title="Load starter service & price packs"
          icon={<Sparkles size={16} />}
          onClose={() => setSeedOpen(false)}
          footer={
            <>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setSeedOpen(false)}>Cancel</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => void seedPacks()}>
                {busy ? "Loading…" : "Load packs"}
              </button>
            </>
          }
        >
          <div style={{ display: "grid", gap: 12 }}>
            <p className="g-td-muted" style={{ margin: 0, fontSize: 13 }}>
              Populate editable starter services and illustrative TZS workspace starting rates (including full Love Your Car TZ automotive categories: servicing, diagnostics, body work, spray painting, detailing, ceramic tint, audio &amp; upgrades) across your selected industries.
            </p>
            <div className="g-form-group">
              <label className="g-label" htmlFor="seed-scope">Which industries to populate</label>
              <select id="seed-scope" className="g-select" value={seedScope} onChange={e => setSeedScope(e.target.value as "single" | "enabled" | "all")}>
                <option value="single">Single industry</option>
                <option value="enabled">All enabled workspace industries</option>
                <option value="all">All 13 built-in + custom industries</option>
              </select>
            </div>
            {seedScope === "single" && (
              <div className="g-form-group">
                <label className="g-label" htmlFor="seed-ind">Industry</label>
                <select id="seed-ind" className="g-select" value={seedTarget} onChange={e => setSeedTarget(e.target.value)}>
                  {industries.map(ind => (
                    <option key={ind.industry_key} value={ind.industry_key}>{ind.display_name}</option>
                  ))}
                </select>
              </div>
            )}
            <label className="spc-check-label">
              <input type="checkbox" checked={seedOverwrite} onChange={e => setSeedOverwrite(e.target.checked)} />
              Reset edited preset rates back to workspace defaults (keeps custom services untouched)
            </label>
          </div>
        </Modal>
      )}
    </>
  )
}
