"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  History,
  Layers,
  Package,
  RotateCcw,
  Save,
  Trash2,
  Wallet,
  X,
} from "lucide-react"
import { Header } from "@/components/layout/header"
import { NumberInput } from "@/components/ui/number-input"
import { useCurrency } from "@/lib/currency-context"
import "./part-detail.css"

type Movement = {
  id: string
  at: string
  type: string
  qty: number
  reference: string | null
}

type Part = {
  id: string
  name: string
  sku: string | null
  brand: string | null
  category: string | null
  description: string | null
  quantity: number
  minStock: number
  buyPrice: number
  sellPrice: number
  unit: string
  status?: string
  trackInventory?: boolean
  inStore?: boolean
  imageUrls?: string[]
  updatedAt?: string
  movements?: Movement[]
}

type Tab = "details" | "pricing" | "movements"
const UNITS = ["piece", "set", "pair", "bottle", "litre", "kit", "kg", "metre", "box", "roll"]
const MOVEMENTS_PER_PAGE = 6

function formatDateShort(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
}

export default function PartDetailPage() {
  const { format } = useCurrency()
  const { id } = useParams<{ id: string }>()
  const router = useRouter()

  const [part, setPart] = useState<Part | null>(null)
  const [movements, setMovements] = useState<Movement[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [error, setError] = useState("")

  // Editable form state
  const [name, setName] = useState("")
  const [sku, setSku] = useState("")
  const [brand, setBrand] = useState("")
  const [category, setCategory] = useState("")
  const [description, setDescription] = useState("")
  const [minStock, setMinStock] = useState("5")
  const [buyPrice, setBuyPrice] = useState("0")
  const [sellPrice, setSellPrice] = useState("0")
  const [unit, setUnit] = useState("piece")
  const [inStore, setInStore] = useState(false)
  const [baseline, setBaseline] = useState("")

  // Tabs & movement pagination
  const [tab, setTab] = useState<Tab>("details")
  const [movePage, setMovePage] = useState(1)

  // Popups
  const [stockOpen, setStockOpen] = useState(false)
  const [stockKind, setStockKind] = useState<"receipt" | "adjust">("receipt")
  const [stockAdjust, setStockAdjust] = useState("")
  const [stockCost, setStockCost] = useState("")
  const [adjustNote, setAdjustNote] = useState("")
  const [stockSaving, setStockSaving] = useState(false)
  const [stockError, setStockError] = useState("")

  const [archiveOpen, setArchiveOpen] = useState(false)

  const hydrateFromPart = useCallback((p: Part) => {
    setPart(p)
    setMovements(Array.isArray(p.movements) ? p.movements : [])
    const nextName = p.name ?? ""
    const nextSku = p.sku ?? ""
    const nextBrand = p.brand ?? ""
    const nextCategory = p.category ?? ""
    const nextDesc = p.description ?? ""
    const nextMin = String(p.minStock ?? 0)
    const nextBuy = String(p.buyPrice ?? 0)
    const nextSell = String(p.sellPrice ?? 0)
    const nextUnit = p.unit || "piece"
    const nextInStore = Boolean(p.inStore)

    setName(nextName)
    setSku(nextSku)
    setBrand(nextBrand)
    setCategory(nextCategory)
    setDescription(nextDesc)
    setMinStock(nextMin)
    setBuyPrice(nextBuy)
    setSellPrice(nextSell)
    setUnit(nextUnit)
    setInStore(nextInStore)
    setBaseline(
      JSON.stringify({
        name: nextName,
        sku: nextSku,
        brand: nextBrand,
        category: nextCategory,
        description: nextDesc,
        minStock: nextMin,
        buyPrice: nextBuy,
        sellPrice: nextSell,
        unit: nextUnit,
        inStore: nextInStore,
      }),
    )
  }, [])

  const loadPart = useCallback(async () => {
    try {
      const r = await fetch(`/api/parts/${encodeURIComponent(id)}`)
      if (!r.ok) throw new Error(r.status === 404 ? "Part not found" : "Couldn't load this part")
      const data = (await r.json()) as Part
      hydrateFromPart(data)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't load this part")
    } finally {
      setLoading(false)
    }
  }, [id, hydrateFromPart])

  useEffect(() => {
    let cancelled = false
    fetch(`/api/parts/${encodeURIComponent(id)}`)
      .then(r => {
        if (!r.ok) throw new Error(r.status === 404 ? "Part not found" : "Couldn't load this part")
        return r.json() as Promise<Part>
      })
      .then(data => {
        if (!cancelled) hydrateFromPart(data)
      })
      .catch(e => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Couldn't load this part")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, hydrateFromPart])

  useEffect(() => {
    if (!stockOpen && !archiveOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setStockOpen(false)
        setArchiveOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [stockOpen, archiveOpen])

  const currentSnapshot = JSON.stringify({
    name,
    sku,
    brand,
    category,
    description,
    minStock,
    buyPrice,
    sellPrice,
    unit,
    inStore,
  })
  const dirty = !loading && baseline !== "" && baseline !== currentSnapshot

  function resetDraft() {
    if (!part) return
    hydrateFromPart({ ...part, movements })
    setError("")
  }

  async function handleSave() {
    if (!name.trim()) {
      setTab("details")
      setError("Part name is required.")
      return
    }
    setSaving(true)
    setSavedNotice(false)
    setError("")
    const res = await fetch(`/api/parts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        sku: sku.trim() || null,
        brand: brand.trim() || null,
        category: category.trim() || null,
        description: description.trim() || null,
        minStock: Number(minStock) || 0,
        buyPrice: Number(buyPrice) || 0,
        sellPrice: Number(sellPrice) || 0,
        unit,
        inStore,
      }),
    }).catch(() => null)
    setSaving(false)
    if (!res?.ok) {
      const msg = res ? ((await res.json().catch(() => ({}))) as { error?: string }).error : undefined
      setError(msg ?? "Failed to save changes.")
      return
    }
    const updated = (await res.json()) as Part
    hydrateFromPart({ ...updated, movements })
    setSavedNotice(true)
    setTimeout(() => setSavedNotice(false), 3000)
  }

  async function submitStockMovement(e: React.FormEvent) {
    e.preventDefault()
    const delta = Number(stockAdjust)
    if (!stockAdjust || !Number.isFinite(delta) || delta === 0) {
      setStockError("Enter how many units to add or remove.")
      return
    }
    if (stockKind === "receipt" && delta < 0) {
      setStockError("Goods received adds stock; use counted correction to remove.")
      return
    }
    if (stockKind === "adjust" && !adjustNote.trim()) {
      setStockError("Explain why the stock count changed (e.g. cycle count, damaged).")
      return
    }
    setStockSaving(true)
    setStockError("")
    const res = await fetch(`/api/parts/${encodeURIComponent(id)}/stock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: stockKind,
        quantity: delta,
        unitCost: stockKind === "receipt" && stockCost !== "" ? Number(stockCost) : undefined,
        reason: adjustNote.trim() || undefined,
      }),
    }).catch(() => null)
    setStockSaving(false)
    if (!res?.ok) {
      const msg = res ? ((await res.json().catch(() => ({}))) as { error?: string }).error : undefined
      setStockError(msg ?? "Couldn't record the stock change.")
      return
    }
    setStockAdjust("")
    setStockCost("")
    setAdjustNote("")
    setStockOpen(false)
    setMovePage(1)
    await loadPart()
    router.refresh()
  }

  async function confirmArchive() {
    setDeleting(true)
    const res = await fetch(`/api/parts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null)
    setDeleting(false)
    if (!res?.ok) {
      setArchiveOpen(false)
      setError("Couldn't archive this part.")
      return
    }
    router.push("/dashboard/parts")
    router.refresh()
  }

  const onHand = part?.quantity ?? 0
  const minLvl = Number(minStock) || 0
  const buyNum = Number(buyPrice) || 0
  const sellNum = Number(sellPrice) || 0
  const isLow = onHand <= minLvl
  const unitProfit = sellNum - buyNum
  const marginPct = sellNum > 0 ? Math.round((unitProfit / sellNum) * 100) : buyNum > 0 ? 0 : null
  const stockValue = onHand * buyNum
  const primaryImg = part?.imageUrls?.[0] ?? null

  const moveTotalPages = Math.max(1, Math.ceil(movements.length / MOVEMENTS_PER_PAGE))
  const safeMovePage = Math.min(movePage, moveTotalPages)
  const pageMovements = useMemo(
    () => movements.slice((safeMovePage - 1) * MOVEMENTS_PER_PAGE, safeMovePage * MOVEMENTS_PER_PAGE),
    [movements, safeMovePage],
  )

  if (loading) {
    return (
      <>
        <Header title="Spare Part" />
        <main className="g-main pd-main">
          <section className="g-card pd-card">
            <div className="pd-state">Loading spare part…</div>
          </section>
        </main>
      </>
    )
  }

  if (loadError || !part) {
    return (
      <>
        <Header title="Part Not Found" />
        <main className="g-main pd-main">
          <section className="g-card pd-card">
            <div className="pd-state">
              <Package size={36} style={{ opacity: 0.35 }} />
              <strong>{loadError || "Part not found"}</strong>
              <Link href="/dashboard/parts" className="g-btn g-btn-primary g-btn-sm">
                <ArrowLeft size={14} /> Back to Parts Inventory
              </Link>
            </div>
          </section>
        </main>
      </>
    )
  }

  const unitOptions = UNITS.includes(unit) ? UNITS : [unit, ...UNITS]

  return (
    <>
      <Header
        title={name.trim() || part.name}
        badge={isLow ? "Low stock" : "In stock"}
        actions={
          <>
            <Link href="/dashboard/parts" className="g-btn g-btn-outline g-btn-sm">
              <ArrowLeft size={14} aria-hidden="true" /> All parts
            </Link>
            <button
              type="button"
              className="g-btn g-btn-outline g-btn-sm"
              onClick={() => {
                setStockError("")
                setStockOpen(true)
              }}
            >
              <ArrowUpDown size={14} aria-hidden="true" /> Adjust stock
            </button>
            <button
              type="button"
              className="g-btn g-btn-ghost g-btn-sm pd-del-btn"
              onClick={() => setArchiveOpen(true)}
              disabled={deleting}
            >
              <Trash2 size={14} aria-hidden="true" /> Archive
            </button>
          </>
        }
      />

      <main className="g-main pd-main">
        <section className="g-card pd-card" aria-label={name.trim() || part.name}>
          {/* ── Single Summary Strip (Thumbnail + Key Metrics Shown Once) ─── */}
          <div className="pd-top">
            <div className={`pd-thumb${primaryImg ? " has-img" : ""}`}>
              {primaryImg ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={primaryImg} alt={name || part.name} />
              ) : (
                <Package size={26} aria-hidden="true" />
              )}
            </div>

            <dl className="pd-facts">
              <div className="pd-fact">
                <dt>On hand</dt>
                <dd className={isLow ? "is-warn" : "is-good"}>
                  {onHand} {unit}
                </dd>
                <span className="pd-fact-sub">Min alert at {minLvl} {unit}</span>
              </div>
              <div className="pd-fact">
                <dt>Buy cost</dt>
                <dd>{format(buyNum)}</dd>
                <span className="pd-fact-sub">Per {unit}</span>
              </div>
              <div className="pd-fact">
                <dt>Sell price</dt>
                <dd>{format(sellNum)}</dd>
                <span className="pd-fact-sub">Workshop / store rate</span>
              </div>
              <div className="pd-fact">
                <dt>Margin</dt>
                <dd className={unitProfit > 0 ? "is-good" : "is-warn"}>
                  {marginPct !== null ? `${marginPct}%` : "—"}
                </dd>
                <span className="pd-fact-sub">Profit {format(unitProfit)}</span>
              </div>
              <div className="pd-fact">
                <dt>Stock value</dt>
                <dd>{format(stockValue)}</dd>
                <span className="pd-fact-sub">{inStore ? "Listed in store" : "Workshop only"}</span>
              </div>
            </dl>
          </div>

          {/* ── Tabs & Channel Status ─────────────────────────────────────── */}
          <div className="pd-tabs-row">
            <div className="pd-tabs" role="tablist" aria-label="Spare part sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "details"}
                aria-controls="pd-panel-details"
                className={`pd-tab${tab === "details" ? " is-active" : ""}`}
                onClick={() => setTab("details")}
              >
                <Layers size={14} aria-hidden="true" /> Details
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "pricing"}
                aria-controls="pd-panel-pricing"
                className={`pd-tab${tab === "pricing" ? " is-active" : ""}`}
                onClick={() => setTab("pricing")}
              >
                <Wallet size={14} aria-hidden="true" /> Pricing &amp; Store
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "movements"}
                aria-controls="pd-panel-movements"
                className={`pd-tab${tab === "movements" ? " is-active" : ""}`}
                onClick={() => setTab("movements")}
              >
                <History size={14} aria-hidden="true" /> Movements ({movements.length})
              </button>
            </div>

            {inStore ? (
              <Link href={`/dashboard/marketplace/${encodeURIComponent(part.id)}`} className="pd-store-chip">
                <ExternalLink size={12} aria-hidden="true" /> View in Marketplace
              </Link>
            ) : (
              <span className="pd-store-chip is-muted">Internal workshop part</span>
            )}
          </div>

          {/* ── Active Tab Body ───────────────────────────────────────────── */}
          <div className="pd-body">
            {tab === "details" && (
              <div id="pd-panel-details" role="tabpanel" className="pd-details-grid">
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-name">Part name</label>
                  <input id="pd-name" className="g-input" value={name} onChange={e => setName(e.target.value)} />
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-sku">SKU / part number</label>
                  <input id="pd-sku" className="g-input" value={sku} onChange={e => setSku(e.target.value)} placeholder="e.g. SAC-3400700402" />
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-brand">Brand / manufacturer</label>
                  <input id="pd-brand" className="g-input" value={brand} onChange={e => setBrand(e.target.value)} placeholder="e.g. ZF Sachs" />
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-category">Category</label>
                  <input id="pd-category" className="g-input" value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g. Heavy Commercial & Fleet" />
                </div>
                <div className="g-form-group pd-grow">
                  <label className="g-label" htmlFor="pd-desc">Specification &amp; fitment notes</label>
                  <textarea
                    id="pd-desc"
                    className="g-textarea pd-ta"
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Compatible models, OEM references, warranty, kit contents…"
                  />
                </div>
              </div>
            )}

            {tab === "pricing" && (
              <div id="pd-panel-pricing" role="tabpanel" className="pd-pricing-cols">
                <fieldset className="pd-fieldset">
                  <legend>Pricing &amp; thresholds</legend>
                  <div className="pd-fields-2">
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="pd-buy">Buy cost</label>
                      <NumberInput id="pd-buy" className="g-input" step="0.01" min="0" value={buyPrice} onChange={e => setBuyPrice(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="pd-sell">Sell price</label>
                      <NumberInput id="pd-sell" className="g-input" step="0.01" min="0" value={sellPrice} onChange={e => setSellPrice(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="pd-unit">Counting unit</label>
                      <select id="pd-unit" className="g-select" value={unit} onChange={e => setUnit(e.target.value)}>
                        {unitOptions.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </div>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="pd-min">Low stock threshold</label>
                      <NumberInput id="pd-min" className="g-input" min="0" value={minStock} onChange={e => setMinStock(e.target.value)} />
                    </div>
                  </div>
                </fieldset>

                <fieldset className="pd-fieldset">
                  <legend>Channel &amp; stock control</legend>
                  <label className="pd-switch-row" htmlFor="pd-instore">
                    <div className="pd-switch-copy">
                      <strong>Sell in Marketplace store</strong>
                      <span>Make this part visible to walk-in &amp; portal buyers alongside workshop job cards.</span>
                    </div>
                    <input
                      id="pd-instore"
                      type="checkbox"
                      checked={inStore}
                      onChange={e => setInStore(e.target.checked)}
                    />
                  </label>

                  <div className="pd-stock-callout">
                    <p>Stock quantities only change through recorded goods receipts or audited count corrections.</p>
                    <button
                      type="button"
                      className="g-btn g-btn-outline g-btn-sm"
                      onClick={() => {
                        setStockError("")
                        setStockOpen(true)
                      }}
                    >
                      <ArrowUpDown size={14} aria-hidden="true" /> Record movement
                    </button>
                  </div>
                </fieldset>
              </div>
            )}

            {tab === "movements" && (
              <div id="pd-panel-movements" role="tabpanel" className="pd-moves-wrap">
                <div className="pd-moves-bar">
                  <p className="pd-moves-note">
                    {movements.length === 0
                      ? "No receipts or adjustments recorded yet."
                      : `Audited ledger of receipts, issues, and count corrections (${movements.length} total).`}
                  </p>
                  <button
                    type="button"
                    className="g-btn g-btn-primary g-btn-sm"
                    onClick={() => {
                      setStockError("")
                      setStockOpen(true)
                    }}
                  >
                    <ArrowUpDown size={14} aria-hidden="true" /> Record movement
                  </button>
                </div>

                <div className="pd-moves-table-box">
                  {movements.length === 0 ? (
                    <div className="pd-moves-empty">
                      <History size={28} style={{ opacity: 0.35 }} />
                      <strong>No stock movements recorded</strong>
                      <span>Use &ldquo;Record movement&rdquo; to receive stock or log a count adjustment.</span>
                    </div>
                  ) : (
                    <table className="pd-moves-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Type</th>
                          <th>Change</th>
                          <th>Reference / reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageMovements.map(m => (
                          <tr key={m.id}>
                            <td>{formatDateShort(m.at)}</td>
                            <td style={{ textTransform: "capitalize" }}>{m.type.replace(/_/g, " ")}</td>
                            <td className={m.qty >= 0 ? "pd-delta-pos" : "pd-delta-neg"}>
                              {m.qty > 0 ? `+${m.qty}` : m.qty} {unit}
                            </td>
                            <td title={m.reference ?? ""}>{m.reference || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {movements.length > MOVEMENTS_PER_PAGE && (
                  <div className="pd-pager">
                    <span>
                      Page {safeMovePage} of {moveTotalPages}
                    </span>
                    <div className="pd-pager-btns">
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        disabled={safeMovePage <= 1}
                        onClick={() => setMovePage(p => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={14} aria-hidden="true" /> Prev
                      </button>
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        disabled={safeMovePage >= moveTotalPages}
                        onClick={() => setMovePage(p => Math.min(moveTotalPages, p + 1))}
                      >
                        Next <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Single Card Footer ────────────────────────────────────────── */}
          <footer className="pd-foot">
            <div className="pd-foot-status">
              {error ? (
                <span role="alert" className="is-err">{error}</span>
              ) : dirty ? (
                <span className="is-dirty">Unsaved changes</span>
              ) : savedNotice ? (
                <span className="is-ok">Saved</span>
              ) : (
                <span>{part.updatedAt ? `Last updated ${formatDateShort(part.updatedAt)}` : "All changes saved"}</span>
              )}
            </div>
            <div className="pd-foot-actions">
              {dirty && (
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={resetDraft} disabled={saving}>
                  <RotateCcw size={13} aria-hidden="true" /> Reset
                </button>
              )}
              <button
                type="button"
                className="g-btn g-btn-primary g-btn-sm"
                onClick={() => void handleSave()}
                disabled={saving || !dirty}
              >
                <Save size={14} aria-hidden="true" /> {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </footer>
        </section>
      </main>

      {/* ── Popup 1: Record Stock Receipt / Adjustment ──────────────────── */}
      {stockOpen && typeof document !== "undefined" && createPortal(
        <div
          className="pd-modal-backdrop"
          onMouseDown={e => { if (e.target === e.currentTarget) setStockOpen(false) }}
        >
          <div className="pd-modal" role="dialog" aria-modal="true" aria-label="Record stock movement">
            <div className="pd-modal-head">
              <h2 className="pd-modal-title">
                <ArrowUpDown size={16} aria-hidden="true" /> Record stock movement
              </h2>
              <button type="button" className="pd-modal-close" aria-label="Close modal" onClick={() => setStockOpen(false)}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={e => void submitStockMovement(e)}>
              <div className="pd-modal-body">
                {isLow && (
                  <div className="pd-modal-warn">
                    <AlertTriangle size={15} aria-hidden="true" />
                    Currently below minimum threshold ({onHand} / {minLvl} {unit}).
                  </div>
                )}
                {stockError && (
                  <div role="alert" style={{ padding: "8px 12px", borderRadius: 10, background: "var(--st-red-bg)", color: "var(--st-red)", fontSize: 12.5, fontWeight: 600 }}>
                    {stockError}
                  </div>
                )}
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-m-kind">Movement type</label>
                  <select
                    id="pd-m-kind"
                    className="g-select"
                    value={stockKind}
                    onChange={e => setStockKind(e.target.value as "receipt" | "adjust")}
                  >
                    <option value="receipt">Goods received (+)</option>
                    <option value="adjust">Counted correction (+/−)</option>
                  </select>
                </div>
                <div className="pd-fields-2">
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="pd-m-qty">Quantity ({unit})</label>
                    <NumberInput
                      id="pd-m-qty"
                      className="g-input"
                      placeholder={stockKind === "receipt" ? "e.g. 10" : "+3 or -2"}
                      value={stockAdjust}
                      onChange={e => setStockAdjust(e.target.value)}
                    />
                  </div>
                  {stockKind === "receipt" && (
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="pd-m-cost">Unit cost (optional)</label>
                      <NumberInput
                        id="pd-m-cost"
                        className="g-input"
                        step="0.01"
                        min="0"
                        placeholder={String(buyNum)}
                        value={stockCost}
                        onChange={e => setStockCost(e.target.value)}
                      />
                    </div>
                  )}
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="pd-m-note">Reason / reference</label>
                  <input
                    id="pd-m-note"
                    className="g-input"
                    placeholder={stockKind === "receipt" ? "Supplier invoice / GRN note (optional)" : "Reason for count change (required)"}
                    value={adjustNote}
                    onChange={e => setAdjustNote(e.target.value)}
                  />
                </div>
              </div>
              <div className="pd-modal-foot">
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setStockOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={stockSaving || !stockAdjust}>
                  {stockSaving ? "Recording…" : "Record movement"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}

      {/* ── Popup 2: Archive Part Confirmation ──────────────────────────── */}
      {archiveOpen && typeof document !== "undefined" && createPortal(
        <div
          className="pd-modal-backdrop"
          onMouseDown={e => { if (e.target === e.currentTarget) setArchiveOpen(false) }}
        >
          <div className="pd-modal" role="dialog" aria-modal="true" aria-label="Archive spare part">
            <div className="pd-modal-head">
              <h2 className="pd-modal-title">
                <Trash2 size={16} aria-hidden="true" /> Archive spare part
              </h2>
              <button type="button" className="pd-modal-close" aria-label="Close modal" onClick={() => setArchiveOpen(false)}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="pd-modal-body">
              <p style={{ margin: 0, color: "var(--g-text)" }}>
                Archive <strong>{name.trim() || part.name}</strong>?
              </p>
              <p style={{ margin: 0, fontSize: 13, color: "var(--g-text-muted)", lineHeight: 1.45 }}>
                It is removed from the active parts inventory and storefront, while preserving its stock ledger and past job card links.
              </p>
            </div>
            <div className="pd-modal-foot">
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setArchiveOpen(false)}>
                Cancel
              </button>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void confirmArchive()} disabled={deleting}>
                <Trash2 size={14} aria-hidden="true" /> {deleting ? "Archiving…" : "Archive part"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
