"use client"

/**
 * Store ▸ Product Showcase (/dashboard/store/products/[id]).
 * Single viewport-fitted card with zero vertical/horizontal sliding:
 * - Unified header band (Back, Title + Breadcrumbs, Status pill, Search, Cart button, Edit Modal trigger, Delete)
 * - Left column: Media gallery + Buy box (price, stock, qty, Add to Cart, accepted payments) + Description / Specifications / Pricing & Stock tabs
 * - Right column: Paginated Related Products (5 per page)
 * - Full Edit Product modal preserves all 5 editing tabs (Overview, Pricing & stock, Specs, Photos, Organise).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, Boxes, Building2, Car, CheckCircle, ChevronLeft, ChevronRight,
  FileText, Image as ImageIcon, Lock, Minus, Package, Pencil, Plus, Save, Search,
  ShoppingCart, SlidersHorizontal, Smartphone, Star, Tag, Tags, Trash2, Upload, Wallet, X,
} from "lucide-react"
import { openGulaxSearch, PageCrumbs } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"
import { NumberInput } from "@/components/ui/number-input"
import { CartDrawer } from "@/app/(dashboard)/dashboard/marketplace/_cart-drawer"
import { useCart } from "@/lib/cart-context"
import { useCurrency } from "@/lib/currency-context"
import type { StoreProduct } from "@/lib/data/store"
import { equipmentType } from "@/lib/equipment-types"
import { productFields } from "@/lib/product-fields"
import { PublishMarketplaceButton } from "./_publish-marketplace-btn"
import "./product-detail.css"

export type RelatedItem = {
  id: string
  name: string
  brand: string | null
  sku: string | null
  price: number
  thumbnail: string | null
  stock: number | null
  unit: string
  categoryName: string | null
}

type Category = { id: string; name: string }
type EditTab = "overview" | "pricing" | "details" | "photos" | "organise"

const PRODUCT_TYPES = [
  { value: "spare_part", type: "product", icon: "Wrench", label: "Spare part / product" },
  { value: "insurance", type: "service", icon: "ShieldCheck", label: "Insurance product" },
  { value: "finance", type: "service", icon: "Wallet", label: "Finance / loan" },
  { value: "other", type: "service", icon: "Cog", label: "Other service" },
]
const UNITS = ["piece", "set", "pair", "bottle", "litre", "kit", "kg", "metre", "box", "roll", "bag", "each"]
const STATUSES = [
  { v: "draft", l: "Draft", badge: "g-badge g-badge-yellow" },
  { v: "active", l: "Live", badge: "g-badge g-badge-green" },
  { v: "archived", l: "Archived", badge: "g-badge g-badge-gray" },
] as const
const PAYMENT_PILLS = [
  { icon: <Wallet size={11} aria-hidden="true" />, label: "HuduPay" },
  { icon: <Smartphone size={11} aria-hidden="true" />, label: "M-Pesa / Tigo" },
  { icon: <Building2 size={11} aria-hidden="true" />, label: "Bank" },
  { icon: <Car size={11} aria-hidden="true" />, label: "COD" },
]
const RELATED_PER_PAGE = 6

function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string") return (v as T) ?? fallback
  try { return JSON.parse(v) as T } catch { return fallback }
}

function openCartDrawer() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("gulax:open-cart"))
  }
}

export default function StoreProductClient({
  initialProduct,
  initialCategories,
  initialRelated,
  currency: initialCurrency,
  buyerName,
  supplierName,
  mode = "store",
}: {
  initialProduct: StoreProduct
  initialCategories: Category[]
  initialRelated: RelatedItem[]
  currency: string
  buyerName: string
  supplierName: string | null
  mode?: "store" | "marketplace"
}) {
  const isMarketplace = mode === "marketplace"
  const backHref = isMarketplace ? "/dashboard/marketplace" : "/dashboard/store/products"
  const relatedBaseHref = isMarketplace ? "/dashboard/marketplace" : "/dashboard/store/products"
  const router = useRouter()
  const { add, cart, count, total } = useCart()
  const { currency: ctxCurrency, format } = useCurrency()
  const currency = ctxCurrency || initialCurrency || "TZS"

  const [categories, setCategories] = useState<Category[]>(initialCategories)
  const [industries, setIndustries] = useState<{ key: string; name: string }[]>([])

  // Product state (hydrated cleanly from server initialProduct)
  const initialMeta = useMemo(() => parseJson<Record<string, unknown>>(initialProduct.meta, {}), [initialProduct.meta])
  const initialImages = useMemo(() => parseJson<string[]>(initialProduct.images, []).filter(Boolean), [initialProduct.images])
  const initialTags = useMemo(() => parseJson<string[]>(initialProduct.tags, []).filter(Boolean), [initialProduct.tags])

  const metaBase = useRef<Record<string, unknown>>(initialMeta)
  const [productType, setProductType] = useState(initialProduct.productType ?? "spare_part")
  const [images, setImages] = useState<string[]>(initialImages)
  const [tags, setTags] = useState<string[]>(initialTags)
  const [featured, setFeatured] = useState(Boolean(initialProduct.isFeatured))
  const [status, setStatus] = useState(initialProduct.status ?? "draft")
  const [totalSold] = useState(Number(initialProduct.totalSold ?? 0))
  const [heldUnits] = useState(Number(initialProduct.held ?? 0))

  const [form, setForm] = useState(() => ({
    name: initialProduct.name ?? "",
    sku: initialProduct.sku ?? "",
    brand: initialProduct.brand ?? "",
    description: initialProduct.description ?? "",
    shortDesc: initialProduct.shortDesc ?? "",
    price: initialProduct.price != null ? String(initialProduct.price) : "",
    comparePrice: initialProduct.comparePrice != null ? String(initialProduct.comparePrice) : "",
    cost: initialProduct.cost != null ? String(initialProduct.cost) : "",
    stock: (initialProduct.onHand ?? initialProduct.stock) != null ? String(initialProduct.onHand ?? initialProduct.stock) : "",
    minStock: String(initialProduct.minStock ?? 0),
    unit: initialProduct.unit ?? "piece",
    weight: initialProduct.weight != null ? String(initialProduct.weight) : "",
    categoryId: initialProduct.categoryId ?? "",
  }))
  const [industry, setIndustry] = useState(() => (typeof initialMeta.industry === "string" ? initialMeta.industry : "custom"))
  const [extra, setExtra] = useState<Record<string, string>>(() => {
    const entries: [string, string][] = []
    for (const [k, v] of Object.entries(initialMeta)) {
      if (k !== "industry" && k !== "specifications" && typeof v === "string") entries.push([k, v])
    }
    return Object.fromEntries(entries)
  })
  const [customSpecs] = useState<Record<string, string>>(() => {
    const sp = initialMeta.specifications
    if (sp && typeof sp === "object" && !Array.isArray(sp)) {
      return Object.fromEntries(Object.entries(sp as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
    }
    return {}
  })

  // Showcase interactions
  const [qty, setQty] = useState(1)
  const [mainImg, setMainImg] = useState<string | null>(initialImages[0] ?? initialProduct.thumbnail ?? null)
  const [imgFailed, setImgFailed] = useState(false)
  const [relPage, setRelPage] = useState(0)

  // Popups (Edit Product + Delete confirmation)
  const [editOpen, setEditOpen] = useState(false)
  const [editTab, setEditTab] = useState<EditTab>("overview")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [savedNotice, setSavedNotice] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [tagInput, setTagInput] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const selectedType = PRODUCT_TYPES.find(t => t.value === productType) ?? PRODUCT_TYPES[0]
  const isProduct = selectedType.type === "product"
  const setF = (key: keyof typeof form, val: string) => setForm(prev => ({ ...prev, [key]: val }))

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = `${form.name.trim() || "Product"} | Gulax`
    }
  }, [form.name])

  useEffect(() => {
    fetch("/api/gulax-v2/industries")
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const ws: { industry_key: string; display_name: string; is_enabled: boolean }[] = d?.workspace_industries ?? []
        setIndustries(ws.filter(w => w.is_enabled).map(w => ({ key: w.industry_key, name: w.display_name })))
      })
      .catch(() => {})
    if (categories.length === 0) {
      fetch("/api/ec/categories")
        .then(r => (r.ok ? r.json() : { categories: [] }))
        .then(d => setCategories(d.categories ?? []))
        .catch(() => {})
    }
  }, [categories.length])

  useEffect(() => {
    if (!editOpen && !confirmDelete) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditOpen(false)
        setConfirmDelete(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [editOpen, confirmDelete])

  const allImages = useMemo(() => images.filter(Boolean).filter((v, i, a) => a.indexOf(v) === i), [images])
  const priceNum = Number(form.price) || 0
  const compareNum = form.comparePrice ? Number(form.comparePrice) : null
  const costNum = form.cost !== "" ? Number(form.cost) : null
  const onHandNum = isProduct && form.stock !== "" ? Number(form.stock) : null
  const freeStock = onHandNum !== null ? Math.max(0, onHandNum - heldUnits) : null
  const minStockNum = Number(form.minStock) || 0
  const soldOut = isProduct && freeStock !== null && freeStock <= 0
  const isLow = !soldOut && freeStock !== null && freeStock <= minStockNum
  const margin = costNum !== null && priceNum > 0 ? Math.round(((priceNum - costNum) / priceNum) * 100) : null
  const savings = compareNum && compareNum > priceNum ? compareNum - priceNum : 0
  const discountPct = compareNum && compareNum > priceNum ? Math.round(100 - (priceNum / compareNum) * 100) : null
  const categoryName = categories.find(c => c.id === form.categoryId)?.name ?? initialProduct.categoryName ?? "Uncategorised"
  const statusObj = STATUSES.find(s => s.v === status) ?? STATUSES[0]
  const inCart = cart.find(c => c.id === initialProduct.id)

  const addToCart = useCallback(() => {
    if (soldOut) return
    for (let i = 0; i < qty; i++) {
      add({
        id: initialProduct.id,
        name: form.name.trim() || initialProduct.name,
        brand: form.brand.trim() || null,
        sku: form.sku.trim() || null,
        price: priceNum,
        thumbnail: images[0] ?? null,
        unit: form.unit,
        stock: freeStock,
        supplierName: supplierName,
        category: categoryName,
      })
    }
  }, [soldOut, qty, add, initialProduct.id, initialProduct.name, form.name, form.brand, form.sku, form.unit, priceNum, images, freeStock, supplierName, categoryName])

  // Build clean specifications entries from industry fields + meta.specifications + core attrs
  const specRows = useMemo(() => {
    const rows: { label: string; value: string }[] = []
    const fields = productFields(productType, industry)
    const labelMap = new Map(fields.map(f => [f.key, f.unit ? `${f.label} (${f.unit})` : f.label]))

    for (const [k, v] of Object.entries(extra)) {
      const val = v.trim()
      if (!val || val === "Not applicable") continue
      rows.push({
        label: labelMap.get(k) ?? k.replace(/_/g, " ").replace(/([A-Z])/g, " $1").trim(),
        value: val,
      })
    }
    for (const [k, v] of Object.entries(customSpecs)) {
      const val = String(v).trim()
      if (!val) continue
      rows.push({
        label: k.replace(/_/g, " ").replace(/([A-Z])/g, " $1").trim(),
        value: val,
      })
    }
    if (form.sku.trim()) rows.push({ label: "SKU / Part No.", value: form.sku.trim() })
    if (form.brand.trim()) rows.push({ label: "Brand", value: form.brand.trim() })
    if (categoryName) rows.push({ label: "Category", value: categoryName })
    rows.push({ label: "Industry", value: industry === "custom" ? "General Automotive" : equipmentType(industry).label })
    rows.push({ label: "Unit of Sale", value: form.unit })
    if (form.weight.trim()) rows.push({ label: "Weight", value: `${form.weight.trim()} kg` })
    rows.push({ label: "Catalog Type", value: selectedType.label })
    return rows
  }, [productType, industry, extra, customSpecs, form.sku, form.brand, form.unit, form.weight, categoryName, selectedType.label])

  // Header title split for accent last word
  const titleParts = (form.name || "Untitled product").trim().split(/\s+/)
  const titleAccent = titleParts.length > 1 ? titleParts.pop() : ""
  const titleLead = titleParts.length > 0 ? `${titleParts.join(" ")} ` : ""

  // Related pagination (5 per page, no scrollbars)
  const relPages = Math.max(1, Math.ceil(initialRelated.length / RELATED_PER_PAGE))
  const safeRelPage = Math.min(relPage, relPages - 1)
  const visibleRelated = initialRelated.slice(safeRelPage * RELATED_PER_PAGE, (safeRelPage + 1) * RELATED_PER_PAGE)

  async function addImages(files: FileList | null) {
    if (!files) return
    setUploading(true); setSaveError("")
    for (const file of Array.from(files).slice(0, 6 - images.length)) {
      const fd = new FormData()
      fd.append("file", file)
      fd.append("field", "product")
      const res = await fetch("/api/settings/logo", { method: "POST", body: fd }).catch(() => null)
      if (res?.ok) {
        const { url } = await res.json()
        setImages(prev => {
          const next = [...prev, url]
          if (!mainImg) setMainImg(url)
          return next
        })
      } else {
        setSaveError((await res?.json().catch(() => ({})))?.error ?? `Couldn't upload ${file.name}`)
      }
    }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ""
  }

  function addTag() {
    const t = tagInput.trim()
    if (t && !tags.includes(t)) setTags(prev => [...prev, t])
    setTagInput("")
  }

  async function saveChanges() {
    if (!form.name.trim()) { setEditTab("overview"); setSaveError("The product needs a name"); return }
    if (form.price === "" || !(Number(form.price) >= 0)) { setEditTab("pricing"); setSaveError("Enter a selling price"); return }
    setSaving(true); setSaveError("")
    const meta: Record<string, unknown> = { ...metaBase.current, industry }
    for (const [k, v] of Object.entries(extra)) {
      if (v.trim() && v !== "Not applicable") meta[k] = v
      else delete meta[k]
    }
    const body = {
      name: form.name.trim(),
      sku: form.sku || null,
      brand: form.brand || null,
      description: form.description || null,
      shortDesc: form.shortDesc || null,
      type: selectedType.type,
      productType,
      price: Number(form.price),
      comparePrice: form.comparePrice ? Number(form.comparePrice) : null,
      cost: form.cost ? Number(form.cost) : null,
      stock: isProduct && form.stock !== "" ? Number(form.stock) : null,
      minStock: Number(form.minStock) || 0,
      unit: form.unit,
      weight: form.weight ? Number(form.weight) : null,
      categoryId: form.categoryId || null,
      images,
      thumbnail: images[0] ?? null,
      status,
      isFeatured: featured,
      tags,
      meta,
    }
    const res = await fetch(`/api/ec/products/${encodeURIComponent(initialProduct.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null)
    setSaving(false)
    if (!res?.ok) {
      setSaveError((await res?.json().catch(() => ({})))?.error ?? "Couldn't save changes. Try again.")
      return
    }
    setMainImg(images[0] ?? null)
    setImgFailed(false)
    setEditOpen(false)
    setSavedNotice(true)
    setTimeout(() => setSavedNotice(false), 3000)
    router.refresh()
  }

  async function removeProduct() {
    const res = await fetch(`/api/ec/products/${encodeURIComponent(initialProduct.id)}`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) {
      setConfirmDelete(false)
      setSaveError("Couldn't archive/delete it. Try again.")
      return
    }
    router.push("/dashboard/store/products")
  }

  return (
    <>
      <main className="g-main spd-main">
        <section className="g-card spd" aria-label={form.name || "Product"}>
          {/* ── Unified Header Band ─────────────────────────────────── */}
          <header className="spd-head">
            <Link href={backHref} className="spd-back" aria-label={isMarketplace ? "Back to marketplace" : "All products"}>
              <ArrowLeft size={16} />
            </Link>
            <div className="spd-id">
              <div className="spd-title-line">
                <h1 className="spd-title">
                  {titleAccent ? (
                    <>
                      {titleLead}
                      <span className="jc-page-title-accent">{titleAccent}</span>
                    </>
                  ) : (
                    form.name || "Untitled product"
                  )}
                </h1>
                {featured && <Star size={14} className="spd-star" aria-label="Featured" />}
                <span className={statusObj.badge}>{statusObj.l}</span>
                {savedNotice && <span className="g-badge g-badge-green">Saved ✓</span>}
              </div>
              <div className="spd-meta-row">
                <PageCrumbs current={form.sku || initialProduct.id} className="spd-crumbs" />
                {categoryName && <span className="spd-meta-sep" aria-hidden="true">·</span>}
                {categoryName && <span className="spd-meta-line">{categoryName}</span>}
              </div>
            </div>
            <div className="spd-head-tools">
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm spd-tool-btn"
                onClick={openGulaxSearch}
                aria-label="Open search"
                title="Search (⌘K or ⌘/)"
              >
                <Search size={14} aria-hidden="true" />
                <span>Search</span>
              </button>
              {!isMarketplace && (
                <>
                  <PublishMarketplaceButton productId={initialProduct.id} productName={form.name || initialProduct.name} />
                  <button
                    type="button"
                    className="g-btn g-btn-outline g-btn-sm spd-tool-btn"
                    onClick={() => { setSaveError(""); setEditTab("overview"); setEditOpen(true) }}
                  >
                    <Pencil size={14} />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    className="g-btn g-btn-ghost g-btn-sm spd-del spd-tool-btn"
                    onClick={() => setConfirmDelete(true)}
                    aria-label="Delete product"
                    title="Archive / delete product"
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
          </header>

          {/* ── 2-Column Showcase Grid (No Scrolling) ──────────────── */}
          <div className="spd-workspace">
            {/* Left: Hero Buy Box + Side-by-Side Description/Stock & Specifications Bento */}
            <div className="spd-left">
              <div className="spd-hero">
                <div className="spd-media-col">
                  <div className={`spd-media-frame${mainImg && !imgFailed ? " has-img" : ""}`}>
                    {mainImg && !imgFailed ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={mainImg} alt={form.name || "Product"} onError={() => setImgFailed(true)} />
                    ) : (
                      <div className="spd-placeholder">
                        <Glyph name={selectedType.icon} size={48} />
                        <span>{selectedType.label}</span>
                      </div>
                    )}
                    {discountPct && <span className="spd-disc-badge">−{discountPct}%</span>}
                    {soldOut && <div className="spd-sold-overlay">Out of Stock</div>}
                  </div>
                </div>

                <div className="spd-buy">
                  <div className="spd-chips">
                    {form.brand.trim() && <span className="spd-chip is-brand">{form.brand.trim()}</span>}
                    {categoryName && <span className="spd-chip">{categoryName}</span>}
                    {soldOut ? (
                      <span className="spd-chip is-out">Out of Stock{heldUnits > 0 ? ` · ${heldUnits} held` : ""}</span>
                    ) : isLow ? (
                      <span className="spd-chip is-low">Low Stock · {freeStock} {form.unit} left</span>
                    ) : (
                      <span className="spd-chip is-ok">
                        <CheckCircle size={11} aria-hidden="true" />
                        {freeStock !== null ? `In Stock · ${freeStock} ${form.unit}` : isProduct ? "Available" : "Service"}
                      </span>
                    )}
                    {!isMarketplace && margin !== null && <span className="spd-chip">Margin {margin}%</span>}
                  </div>

                  {form.shortDesc.trim() && <p className="spd-shortdesc">{form.shortDesc.trim()}</p>}

                  <div className="spd-meta-line">
                    {form.sku.trim() && <span><Tag size={11} aria-hidden="true" /> SKU: <strong>{form.sku.trim()}</strong></span>}
                    <span>Unit: <strong>{form.unit}</strong></span>
                    <span>Sold: <strong>{totalSold}</strong></span>
                    {supplierName && <span>Store: <strong>{supplierName}</strong></span>}
                  </div>

                  <div className="spd-price-box">
                    <span className="spd-price">{format(priceNum)}</span>
                    {compareNum && compareNum > priceNum && (
                      <span className="spd-old-price">{format(compareNum)}</span>
                    )}
                    {savings > 0 && <span className="spd-savings">Save {format(savings)}</span>}
                    {!isMarketplace && costNum !== null && (
                      <span className="spd-cost-note">Cost: {format(costNum)}</span>
                    )}
                  </div>

                  <div className="spd-actions">
                    {!soldOut && (
                      <div className="spd-qty">
                        <button
                          type="button"
                          aria-label="Decrease quantity"
                          onClick={() => setQty(q => Math.max(1, q - 1))}
                          disabled={qty <= 1}
                        >
                          <Minus size={14} />
                        </button>
                        <span>{qty}</span>
                        <button
                          type="button"
                          aria-label="Increase quantity"
                          onClick={() => setQty(q => (freeStock !== null ? Math.min(freeStock, q + 1) : q + 1))}
                          disabled={freeStock !== null && qty >= freeStock}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      className="g-btn g-btn-primary spd-add-btn"
                      onClick={addToCart}
                      disabled={soldOut}
                    >
                      <ShoppingCart size={15} />
                      {soldOut
                        ? "Out of Stock"
                        : inCart
                          ? `In Cart (${inCart.qty}) — Add More`
                          : `Add ${qty > 1 ? `${qty} × ` : ""}to Cart`}
                    </button>
                  </div>

                  <div className="spd-pay-row">
                    <span><Lock size={11} aria-hidden="true" /> Checkout:</span>
                    {PAYMENT_PILLS.map(pi => (
                      <span key={pi.label} className="spd-pay-pill">{pi.icon} {pi.label}</span>
                    ))}
                  </div>

                  {allImages.length > 0 && (
                    <div className="spd-gallery-bar">
                      <div className="spd-gallery-head">
                        <span><ImageIcon size={12} aria-hidden="true" /> More images ({allImages.length})</span>
                        {!isMarketplace && (
                          <button
                            type="button"
                            className="spd-gallery-manage"
                            onClick={() => { setSaveError(""); setEditTab("photos"); setEditOpen(true) }}
                          >
                            Manage photos
                          </button>
                        )}
                      </div>
                      <div className="spd-thumbs">
                        {allImages.slice(0, 6).map((img, i) => (
                          <button
                            key={img + i}
                            type="button"
                            className={`spd-thumb-btn${mainImg === img ? " is-on" : ""}`}
                            onClick={() => { setMainImg(img); setImgFailed(false) }}
                            aria-label={`View photo ${i + 1}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img} alt="" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Lower Left Bento: Description & Stock side-by-side with Specifications */}
              <div className="spd-bento">
                <section className="spd-bento-card" aria-label="Description and stock summary">
                  <div className="spd-bento-head">
                    <h3><FileText size={14} /> Description &amp; Stock</h3>
                    {tags.length > 0 && <span className="spd-chip">{tags.length} tags</span>}
                  </div>
                  <div className="spd-bento-body">
                    <p className="spd-desc-text">
                      {form.description.trim() || form.shortDesc.trim() || "No detailed description recorded for this item yet. Click Edit to add fitment notes, inclusions, or warranty terms."}
                    </p>
                    {extra.fits && (
                      <div className="spd-fit-banner">
                        <strong>Fits:</strong> <span>{extra.fits}</span>
                      </div>
                    )}
                    {tags.length > 0 && (
                      <div className="spd-chips">
                        {tags.map(t => <span key={t} className="spd-chip">#{t}</span>)}
                      </div>
                    )}
                    <dl className="spd-inv-mini">
                      <div><dt>Available</dt><dd>{freeStock !== null ? `${freeStock} ${form.unit}` : "Not tracked"}</dd></div>
                      <div><dt>On Hand</dt><dd>{onHandNum !== null ? `${onHandNum} ${form.unit}` : "—"}</dd></div>
                      <div><dt>Held</dt><dd>{heldUnits > 0 ? `${heldUnits} ${form.unit}` : "0"}</dd></div>
                      {!isMarketplace && <div><dt>Low Alert</dt><dd>{minStockNum} {form.unit}</dd></div>}
                      {!isMarketplace && <div><dt>Unit Cost</dt><dd>{costNum !== null ? format(costNum) : "—"}</dd></div>}
                      {!isMarketplace && <div><dt>Margin</dt><dd>{margin !== null ? `${margin}%` : "—"}</dd></div>}
                    </dl>
                  </div>
                </section>

                <section className="spd-bento-card" aria-label="Specifications">
                  <div className="spd-bento-head">
                    <h3><SlidersHorizontal size={14} /> Specifications</h3>
                    <span className="spd-chip">{specRows.length}</span>
                  </div>
                  <div className="spd-bento-body">
                    <dl className="spd-specs-list">
                      {specRows.map((s) => (
                        <div key={`${s.label}-${s.value}`} className="spd-spec-row">
                          <dt>{s.label}</dt>
                          <dd>{s.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </section>
              </div>
            </div>

            {/* Right Column: Related Products + Pager + Docked Bottom-Right Cart */}
            <aside className="spd-right" aria-label="Related products and cart">
              <div className="spd-rel-head">
                <h2>Related Products</h2>
                <div className="spd-rel-head-r">
                  <span className="spd-chip">{initialRelated.length}</span>
                  {relPages > 1 && (
                    <div className="spd-rel-pager">
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        aria-label="Previous related products"
                        disabled={safeRelPage === 0}
                        onClick={() => setRelPage(x => Math.max(0, x - 1))}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <span>{safeRelPage + 1}/{relPages}</span>
                      <button
                        type="button"
                        className="g-btn g-btn-outline g-btn-sm"
                        aria-label="Next related products"
                        disabled={safeRelPage >= relPages - 1}
                        onClick={() => setRelPage(x => Math.min(relPages - 1, x + 1))}
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {initialRelated.length === 0 ? (
                <div className="spd-rel-empty">
                  <Package size={26} aria-hidden="true" />
                  <span>No other products in this store yet.</span>
                  <Link href={backHref} className="g-btn g-btn-outline g-btn-sm">Browse all products</Link>
                </div>
              ) : (
                <div className="spd-rel-list">
                  {visibleRelated.map((r) => (
                    <Link key={r.id} href={`${relatedBaseHref}/${r.id}`} className="spd-rel-card">
                      <div className={`spd-rel-thumb${r.thumbnail ? " has-img" : ""}`}>
                        {r.thumbnail ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={r.thumbnail} alt={r.name} />
                        ) : (
                          <Package size={18} aria-hidden="true" />
                        )}
                      </div>
                      <div className="spd-rel-info">
                        {(r.brand || r.categoryName) && (
                          <div className="spd-rel-brand">{r.brand || r.categoryName}</div>
                        )}
                        <div className="spd-rel-name">{r.name}</div>
                      </div>
                      <div className="spd-rel-right">
                        <span className="spd-rel-price">{format(r.price)}</span>
                        <span className="spd-rel-stock">
                          {r.stock === null ? r.unit : r.stock > 0 ? `${r.stock} left` : "Out"}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}

              {/* Bottom-Right Cart Checkout Dock */}
              <div className="spd-cart-dock">
                <div className="spd-cart-dock-top">
                  <span className="spd-cart-dock-lbl">
                    <ShoppingCart size={14} /> Order Cart
                  </span>
                  <span className="spd-chip">{count} item{count === 1 ? "" : "s"}</span>
                </div>
                <div className="spd-cart-dock-row">
                  <div className="spd-cart-dock-total">
                    <small>Subtotal</small>
                    <strong>{format(total)}</strong>
                  </div>
                  <button
                    type="button"
                    className="g-btn g-btn-primary spd-cart-open"
                    onClick={openCartDrawer}
                  >
                    <ShoppingCart size={14} />
                    <span>{count > 0 ? "Open Cart & Pay" : "Open Cart"}</span>
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </section>
      </main>

      {/* Cart Drawer wired cleanly for instant checkout with HuduPay & configured payment links */}
      <CartDrawer currency={currency} buyerName={buyerName} hideFab />

      {/* ── Edit Product Popup Modal (keeps main page non-scrolling) ── */}
      {editOpen && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget && !saving) setEditOpen(false) }}>
          <div className="g-modal spd-edit-modal" role="dialog" aria-modal="true" aria-label="Edit product">
            <div className="g-modal-header" style={{ padding: "14px 18px" }}>
              <div className="g-modal-title"><Pencil size={15} /> Edit Product</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div className="spd-seg" role="radiogroup" aria-label="Status">
                  {STATUSES.map(s => (
                    <button key={s.v} type="button" role="radio" aria-checked={status === s.v} className={status === s.v ? "is-on" : ""} onClick={() => setStatus(s.v)}>{s.l}</button>
                  ))}
                </div>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={saving} onClick={() => setEditOpen(false)} aria-label="Close"><X size={15} /></button>
              </div>
            </div>

            <div className="spd-edit-tabs" role="tablist">
              {[
                { id: "overview", label: "Overview", icon: <FileText size={13} /> },
                { id: "pricing", label: isProduct ? "Pricing & stock" : "Pricing", icon: <Wallet size={13} /> },
                { id: "details", label: "Specifications", icon: <Boxes size={13} /> },
                { id: "photos", label: `Photos (${images.length})`, icon: <ImageIcon size={13} /> },
                { id: "organise", label: "Organise", icon: <Tags size={13} /> },
              ].map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={editTab === t.id} className={editTab === t.id ? "is-on" : ""} onClick={() => setEditTab(t.id as EditTab)}>
                  {t.icon} <span>{t.label}</span>
                </button>
              ))}
            </div>

            <div className="g-modal-body spd-edit-body">
              {editTab === "overview" && (
                <div className="spd-grid">
                  <div className="g-form-group spd-full"><label className="g-label" htmlFor="spd-name">Name</label>
                    <input id="spd-name" className="g-input" value={form.name} onChange={e => setF("name", e.target.value)} /></div>
                  <div className="g-form-group"><label className="g-label" htmlFor="spd-type">What it is</label>
                    <select id="spd-type" className="g-select" value={productType} onChange={e => setProductType(e.target.value)}>
                      {PRODUCT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select></div>
                  <div className="g-form-group"><label className="g-label" htmlFor="spd-short">Short description</label>
                    <input id="spd-short" className="g-input" value={form.shortDesc} onChange={e => setF("shortDesc", e.target.value)} maxLength={160} placeholder="One line shown in the store list" /></div>
                  <div className="g-form-group spd-full"><label className="g-label" htmlFor="spd-desc">Full description</label>
                    <textarea id="spd-desc" className="g-textarea" rows={4} value={form.description} onChange={e => setF("description", e.target.value)} placeholder="What it fits, what is included, warranty…" /></div>
                </div>
              )}

              {editTab === "pricing" && (
                <div className="spd-cols">
                  <fieldset className="spd-panel">
                    <legend>Pricing <small>in {currency}</small></legend>
                    <div className="spd-grid">
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-price">Selling price</label>
                        <NumberInput id="spd-price" className="g-input" min="0" step="any" value={form.price} onChange={e => setF("price", e.target.value)} /></div>
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-compare">Was / compare price</label>
                        <NumberInput id="spd-compare" className="g-input" min="0" step="any" value={form.comparePrice} onChange={e => setF("comparePrice", e.target.value)} placeholder="Optional" /></div>
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-cost">Your cost</label>
                        <NumberInput id="spd-cost" className="g-input" min="0" step="any" value={form.cost} onChange={e => setF("cost", e.target.value)} placeholder="Optional" /></div>
                      <div className="g-form-group"><span className="g-label">Margin</span>
                        <div className="g-input spd-static">{margin !== null && costNum !== null ? `${margin}% (${format(priceNum - costNum)}/${form.unit})` : "Add cost to compute"}</div></div>
                    </div>
                  </fieldset>
                  {isProduct && (
                    <fieldset className="spd-panel">
                      <legend>Stock</legend>
                      <div className="spd-grid">
                        <div className="g-form-group"><label className="g-label" htmlFor="spd-stock">In stock (on hand)</label>
                          <NumberInput id="spd-stock" className="g-input" min="0" value={form.stock} onChange={e => setF("stock", e.target.value)} placeholder="Leave blank if untracked" /></div>
                        <div className="g-form-group"><label className="g-label" htmlFor="spd-min">Warn when stock reaches</label>
                          <NumberInput id="spd-min" className="g-input" min="0" value={form.minStock} onChange={e => setF("minStock", e.target.value)} /></div>
                        <div className="g-form-group"><label className="g-label" htmlFor="spd-unit">Sold per</label>
                          <select id="spd-unit" className="g-select" value={form.unit} onChange={e => setF("unit", e.target.value)}>{UNITS.map(u => <option key={u} value={u}>{u}</option>)}</select></div>
                        <div className="g-form-group"><label className="g-label" htmlFor="spd-weight">Weight (kg)</label>
                          <NumberInput id="spd-weight" className="g-input" min="0" step="0.001" value={form.weight} onChange={e => setF("weight", e.target.value)} /></div>
                      </div>
                    </fieldset>
                  )}
                </div>
              )}

              {editTab === "details" && (() => {
                const fields = productFields(productType, industry)
                const options = [...industries, ...(industries.some(i => i.key === industry) ? [] : [{ key: industry, name: industry === "custom" ? "Other / general" : equipmentType(industry).label }])]
                return (
                  <div className="spd-grid spd-details">
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-ind">Industry</label>
                      <select id="spd-ind" className="g-select" value={industry} onChange={e => setIndustry(e.target.value)}>
                        {options.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
                      </select></div>
                    {isProduct && (
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-sku">SKU / part code</label>
                        <input id="spd-sku" className="g-input" value={form.sku} onChange={e => setF("sku", e.target.value)} /></div>
                    )}
                    {isProduct && (
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-brand">Brand</label>
                        <input id="spd-brand" className="g-input" value={form.brand} onChange={e => setF("brand", e.target.value)} /></div>
                    )}
                    {fields.map(fl => {
                      const v = extra[fl.key] ?? ""
                      const fieldId = `spd-x-${fl.key}`
                      const setV = (val: string) => setExtra(x => ({ ...x, [fl.key]: val }))
                      return (
                        <div key={fl.key} className={`g-form-group${fl.full || fl.kind === "textarea" ? " spd-full" : ""}`}>
                          <label className="g-label" htmlFor={fieldId}>{fl.label}{fl.unit ? ` (${fl.unit})` : ""}</label>
                          {fl.kind === "select" ? (
                            <select id={fieldId} className="g-select" value={v} onChange={e => setV(e.target.value)}>
                              <option value="">Not recorded</option>
                              {v && !fl.options!.includes(v) && <option value={v}>{v}</option>}
                              {fl.options!.map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : fl.kind === "textarea" ? (
                            <textarea id={fieldId} className="g-textarea spd-ta" rows={2} value={v} onChange={e => setV(e.target.value)} />
                          ) : (
                            <input id={fieldId} className="g-input" value={v} placeholder={fl.placeholder} inputMode={fl.kind === "number" ? "decimal" : undefined} onChange={e => setV(e.target.value)} />
                          )}
                        </div>
                      )
                    })}
                  </div>
                )
              })()}

              {editTab === "photos" && (
                <div className="spd-photos">
                  <div className="spd-gallery">
                    {images.map((url, i) => (
                      <figure key={url + i} className={i === 0 ? "is-main" : ""}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`Photo ${i + 1}`} />
                        {i === 0 ? <figcaption>Main photo</figcaption> : (
                          <button type="button" className="spd-photo-act" onClick={() => setImages(p => [url, ...p.filter((_, j) => j !== i)])}>Make main</button>
                        )}
                        <button type="button" className="spd-photo-del" onClick={() => setImages(p => p.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}><X size={13} /></button>
                      </figure>
                    ))}
                    {images.length < 6 && (
                      <button type="button" className="spd-add" onClick={() => fileRef.current?.click()} disabled={uploading}>
                        <Upload size={20} /><span>{uploading ? "Uploading…" : "Add photos"}</span><small>{6 - images.length} left · PNG, JPEG, WebP</small>
                      </button>
                    )}
                  </div>
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e => void addImages(e.target.files)} aria-label="Upload product photos" />
                </div>
              )}

              {editTab === "organise" && (
                <div className="spd-cols">
                  <fieldset className="spd-panel">
                    <legend>Category &amp; visibility</legend>
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-cat">Category</label>
                      <select id="spd-cat" className="g-select" value={form.categoryId} onChange={e => setF("categoryId", e.target.value)}>
                        <option value="">Uncategorised</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select></div>
                    <label className="spd-toggle">
                      <input type="checkbox" checked={featured} onChange={e => setFeatured(e.target.checked)} />
                      <span><strong>Featured</strong><small>Shown first on the store homepage</small></span>
                    </label>
                  </fieldset>
                  <fieldset className="spd-panel">
                    <legend>Tags <small>help customers find it</small></legend>
                    <div className="spd-tags">
                      {tags.length === 0 && <span className="g-td-muted">No tags yet.</span>}
                      {tags.map(t => (
                        <span key={t} className="spd-tag">{t}<button type="button" onClick={() => setTags(p => p.filter(x => x !== t))} aria-label={`Remove tag ${t}`}><X size={11} /></button></span>
                      ))}
                    </div>
                    <div className="spd-tag-add">
                      <input className="g-input" placeholder="e.g. Toyota, Hilux" value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }} aria-label="New tag" />
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={addTag} disabled={!tagInput.trim()}><Plus size={13} /> Add</button>
                    </div>
                  </fieldset>
                </div>
              )}
              {saveError && <p role="alert" className="spd-err" style={{ marginTop: 10 }}>{saveError}</p>}
            </div>

            <div className="g-modal-footer" style={{ padding: "12px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={saving} onClick={() => setEditOpen(false)}>Cancel</button>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={saving} onClick={() => void saveChanges()}>
                <Save size={14} /> {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* ── Delete Confirmation Modal ────────────────────────────────── */}
      {confirmDelete && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget) setConfirmDelete(false) }}>
          <div className="g-modal" role="dialog" aria-modal="true" aria-label="Delete product" style={{ maxWidth: 440 }}>
            <div className="g-modal-header" style={{ padding: "14px 18px" }}>
              <div className="g-modal-title">Archive product</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirmDelete(false)} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body" style={{ padding: 18 }}>
              <p style={{ margin: 0 }}>Archive <strong>{form.name || "this product"}</strong>?</p>
              <p className="g-td-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>It will be hidden from the active store while preserving existing sales and invoice history.</p>
            </div>
            <div className="g-modal-footer" style={{ padding: "12px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void removeProduct()}><Trash2 size={14} /> Archive</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
