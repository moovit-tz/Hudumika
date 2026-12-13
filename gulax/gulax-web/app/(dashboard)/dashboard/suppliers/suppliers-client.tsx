"use client"

/**
 * Suppliers. One card that fills the screen with two tabs: Suppliers and Price lists. Each list
 * pages to fit (no scrolling). A supplier opens in a popup that holds its contact, its private
 * price-list link (create / replace / withdraw) and edit / deactivate. A listing opens in a popup
 * with its details and Hide / Show. Adding a supplier is a popup too.
 */
import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { ChevronLeft, ChevronRight, Eye, EyeOff, List, Plus, Search, Truck, Users, Building2, X } from "lucide-react"
import { Modal, SupplierPopup, call, fmtDate, initials, useLookup, type Supplier } from "./supplier-popup"
import { SUPPLIER_CATEGORIES, supplierCategoryLabel } from "@/lib/supplier-categories"
import "./suppliers.css"

type Listing = {
  id: string; supplier_id: string; supplier_name?: string; name: string; part_number: string | null; brand: string | null; category: string | null
  description: string | null; condition: "new" | "oem" | "aftermarket" | "used" | "refurbished"; unit_price: number; currency: string
  available_qty: number | null; lead_time_days: number | null; is_active: boolean; created_at: string; updated_at: string
}

const CONDITION: Record<Listing["condition"], string> = { new: "New", oem: "Genuine (OEM)", aftermarket: "Aftermarket", used: "Used", refurbished: "Refurbished" }
const ROW_H = 60
const HEAD_H = 40
const lead = (d: number | null) => (d == null ? "Not stated" : d === 0 ? "Same day" : `${d} day${d === 1 ? "" : "s"}`)

function useFitRows(): [(n: HTMLDivElement | null) => void, number, boolean] {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), h > 0]
}

function LinkBadge({ s }: { s: Supplier }) {
  if (!s.active_link) return <span className="g-badge g-badge-gray">No link</span>
  return <span className="g-badge g-badge-green" title={`Valid until ${fmtDate(s.active_link.expires_at)}`}>Link active</span>
}

export default function SuppliersClient({ suppliers, listings, initialSupplier }: { suppliers: Supplier[]; listings: Listing[]; initialSupplier: string }) {
  const router = useRouter()
  const [tab, setTab] = useState<"suppliers" | "listings">(initialSupplier ? "listings" : "suppliers")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<"active" | "inactive" | "">("active")
  const [category, setCategory] = useState("")
  const [supplierFilter, setSupplierFilter] = useState(initialSupplier)
  const [shown, setShown] = useState<"active" | "hidden">("active")
  const [page, setPage] = useState(0)
  const [openSupplier, setOpenSupplier] = useState<string | null>(null)
  const [openListing, setOpenListing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [bodyRef, per, measured] = useFitRows()

  useEffect(() => {
    if (!toast || toast.err) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const nameOf = useMemo(() => new Map(suppliers.map(s => [s.id, s.name])), [suppliers])
  const s = search.trim().toLowerCase()
  const supplierRows = useMemo(() => suppliers.filter(x =>
    (!status || (status === "active" ? x.status === "active" : x.status !== "active")) &&
    (!category || (category === "none" ? !x.category : x.category === category)) &&
    (!s || [x.name, x.contact_name, x.email, x.phone].some(v => (v ?? "").toLowerCase().includes(s)))), [suppliers, status, category, s])
  const usedCategories = useMemo(() => new Set(suppliers.map(x => x.category ?? "")), [suppliers])
  const listingRows = useMemo(() => listings.filter(l =>
    (shown === "active" ? l.is_active : !l.is_active) && (!supplierFilter || l.supplier_id === supplierFilter) &&
    (!s || [l.name, l.part_number, l.brand, l.category].some(v => (v ?? "").toLowerCase().includes(s)))), [listings, shown, supplierFilter, s])

  const all = tab === "suppliers" ? supplierRows.length : listingRows.length
  const pages = Math.max(1, Math.ceil(all / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per

  const reset = (fn: () => void) => { fn(); setPage(0) }
  const done = (text: string) => { setToast({ text }); router.refresh() }
  const sup = openSupplier ? suppliers.find(x => x.id === openSupplier) ?? null : null
  const lst = openListing ? listings.find(x => x.id === openListing) ?? null : null
  const activeCount = suppliers.filter(x => x.status === "active").length
  const liveListings = listings.filter(l => l.is_active).length

  return (
    <>
      <Header
        title="Suppliers"
        badge={`${activeCount} active`}
        actions={<button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add supplier</button>}
      />
      <main className="g-main sup-main">
        <section className="g-card sup" aria-label="Suppliers">
          <div className="sup-toolbar">
            <div className="sup-seg" role="tablist" aria-label="View">
              <button type="button" role="tab" aria-selected={tab === "suppliers"} className={tab === "suppliers" ? "is-on" : ""} onClick={() => reset(() => { setTab("suppliers"); setSearch("") })}>
                <Truck size={14} aria-hidden="true" /> Suppliers<span className="sup-count">{suppliers.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === "listings"} className={tab === "listings" ? "is-on" : ""} onClick={() => reset(() => { setTab("listings"); setSearch("") })}>
                <List size={14} aria-hidden="true" /> Price lists<span className="sup-count">{liveListings}</span>
              </button>
            </div>
            <label className="sup-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))}
                placeholder={tab === "suppliers" ? "Search name, contact, email or phone" : "Search part, part number or brand"} aria-label="Search" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {tab === "suppliers" ? (
              <>
              <select className="g-select sup-select" aria-label="Category" value={category} onChange={e => reset(() => setCategory(e.target.value))}>
                <option value="">All categories</option>
                {SUPPLIER_CATEGORIES.filter(c => usedCategories.has(c.value)).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                {[...usedCategories].filter(v => v && !SUPPLIER_CATEGORIES.some(c => c.value === v)).map(v => <option key={v} value={v}>{supplierCategoryLabel(v)}</option>)}
                {usedCategories.has("") && <option value="none">Uncategorised</option>}
              </select>
              <div className="sup-seg sup-seg-sm" role="radiogroup" aria-label="Status">
                {([["active", "Active"], ["inactive", "Inactive"], ["", "All"]] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={status === v} className={status === v ? "is-on" : ""} onClick={() => reset(() => setStatus(v))}>{l}</button>
                ))}
              </div>
              </>
            ) : (
              <>
                <select className="g-select sup-select" aria-label="Supplier" value={supplierFilter} onChange={e => reset(() => setSupplierFilter(e.target.value))}>
                  <option value="">All suppliers</option>
                  {suppliers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <div className="sup-seg sup-seg-sm" role="radiogroup" aria-label="Showing">
                  {([["active", "Shown"], ["hidden", "Hidden"]] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={shown === v} className={shown === v ? "is-on" : ""} onClick={() => reset(() => setShown(v))}>{l}</button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div ref={bodyRef} className="sup-body">
            {all === 0 ? (
              <div className="sup-empty">
                {tab === "suppliers" ? <Truck size={28} aria-hidden="true" /> : <List size={28} aria-hidden="true" />}
                <span>{tab === "suppliers"
                  ? (suppliers.length === 0 ? "No suppliers yet. Add one, then send them their private link." : "Nothing matches.")
                  : (s || supplierFilter ? "Nothing matches." : shown === "hidden" ? "Nothing is hidden." : "Listings appear here as soon as a supplier adds them through their link.")}</span>
                {tab === "suppliers" && suppliers.length === 0 && <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add supplier</button>}
              </div>
            ) : measured && (tab === "suppliers" ? (
              <table className="sup-table sup-t-sup">
                <thead><tr><th>Supplier</th><th className="sup-col-cat">Category</th><th className="sup-col-contact">Contact</th><th>CRM link</th><th className="num">Listings</th><th className="sup-col-date">Last change</th><th>Price-list link</th></tr></thead>
                <tbody>
                  {supplierRows.slice(from, from + per).map(x => {
                    const ppl = Number(x.crm_people_count ?? 0)
                    const custs = Number(x.crm_customer_count ?? 0)
                    const tasks = Number(x.open_tasks_count ?? 0)
                    return (
                    <tr key={x.id} className="sup-row" tabIndex={0} aria-label={`Open ${x.name}`} onClick={() => setOpenSupplier(x.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenSupplier(x.id) } }}>
                      <td>
                        <div className="sup-name">
                          <span className="sup-avatar" aria-hidden="true">{initials(x.name)}</span>
                          <span className="sup-two"><strong>{x.name}</strong><small>Prices in {x.currency}{x.status !== "active" ? ` · ${x.status}` : ""}</small></span>
                        </div>
                      </td>
                      <td className="sup-col-cat"><span className={`sup-chip${x.category ? "" : " is-empty"}`}>{supplierCategoryLabel(x.category)}</span></td>
                      <td className="sup-col-contact"><span className="sup-two"><strong className="is-light">{x.contact_name || "—"}</strong><small>{x.phone || x.email || ""}</small></span></td>
                      <td className="sup-col-crm">
                        <div className="sup-crm-pills">
                          <span className={`g-badge ${ppl > 0 || x.party_id ? "g-badge-blue" : "g-badge-gray"}`}>
                            {ppl > 0 ? `${ppl} CRM ${ppl === 1 ? "person" : "people"}` : x.party_id ? "CRM org" : "Not linked"}
                          </span>
                          {custs > 0 && <span className="g-badge g-badge-green">Also customer</span>}
                          {tasks > 0 && <span className="g-badge g-badge-amber">{tasks} task{tasks === 1 ? "" : "s"}</span>}
                        </div>
                      </td>
                      <td className="num"><strong>{x.active_listings}</strong></td>
                      <td className="sup-col-date g-td-muted">{fmtDate(x.listings_updated_at)}</td>
                      <td><LinkBadge s={x} /></td>
                    </tr>
                  )})}
                </tbody>
              </table>
            ) : (
              <table className="sup-table sup-t-lst">
                <thead><tr><th>Part</th><th className="sup-col-contact">Supplier</th><th className="sup-col-cond">Condition</th><th className="num">Price</th><th className="num sup-col-avail">Available</th><th className="sup-col-date">Lead time</th></tr></thead>
                <tbody>
                  {listingRows.slice(from, from + per).map(l => (
                    <tr key={l.id} className="sup-row" tabIndex={0} aria-label={`Open ${l.name}`} onClick={() => setOpenListing(l.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenListing(l.id) } }}>
                      <td><span className="sup-two"><strong>{l.name}</strong><small className="g-mono">{[l.part_number, l.brand].filter(Boolean).join(" · ") || "No part number"}</small></span></td>
                      <td className="sup-col-contact g-td-muted">{l.supplier_name ?? nameOf.get(l.supplier_id) ?? "—"}</td>
                      <td className="sup-col-cond"><span className="sup-chip">{CONDITION[l.condition]}</span></td>
                      <td className="num"><strong>{formatCurrency(l.unit_price, l.currency)}</strong></td>
                      <td className="num sup-col-avail">{l.available_qty ?? <span className="g-td-muted">—</span>}</td>
                      <td className="sup-col-date g-td-muted">{lead(l.lead_time_days)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            {toast && (
              <div className={`sup-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
                {toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
          </div>

          <footer className="sup-foot">
            <span>{all === 0 ? (tab === "suppliers" ? "0 suppliers" : "0 listings") : `${from + 1}–${Math.min(all, from + per)} of ${all}`}</span>
            <span className="sup-foot-note">{tab === "listings" ? "Prices and stock are what the supplier states, not your stock." : "Suppliers update their own price list through a private link. No account needed."}</span>
            {pages > 1 && (
              <div className="sup-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {sup && <SupplierPopup s={sup} onClose={() => setOpenSupplier(null)} onDone={done}
        onShowList={() => { setOpenSupplier(null); setTab("listings"); setSupplierFilter(sup.id); setShown("active"); setSearch(""); setPage(0) }} />}
      {lst && <ListingPopup l={lst} supplierName={lst.supplier_name ?? nameOf.get(lst.supplier_id) ?? "—"} onClose={() => setOpenListing(null)}
        onDone={t => { setOpenListing(null); done(t) }} onError={t => setToast({ text: t, err: true })} />}
      {adding && <AddSupplierPopup onClose={() => setAdding(false)} onDone={t => { setAdding(false); setTab("suppliers"); setStatus("active"); setPage(0); done(t) }} />}
    </>
  )
}

function ListingPopup({ l, supplierName, onClose, onDone, onError }: { l: Listing; supplierName: string; onClose: () => void; onDone: (t: string) => void; onError: (t: string) => void }) {
  const [busy, setBusy] = useState(false)
  async function toggle() {
    setBusy(true)
    try { await call(`listings/${l.id}`, "PATCH", { is_active: !l.is_active }); onDone(l.is_active ? `${l.name} is hidden.` : `${l.name} is shown again.`) }
    catch (e) { onError((e as Error).message); setBusy(false) }
  }
  return (
    <Modal title={l.name} onClose={onClose} footer={<>
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Close</button>
      <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void toggle()} disabled={busy}>
        {l.is_active ? <><EyeOff size={14} /> {busy ? "Hiding…" : "Hide listing"}</> : <><Eye size={14} /> {busy ? "Showing…" : "Show listing"}</>}
      </button>
    </>}>
      <div className="sup-hero">
        <div className="sup-two">
          <strong>{formatCurrency(l.unit_price, l.currency)}</strong>
          <small>from {supplierName}</small>
        </div>
        {l.is_active ? <span className="g-badge g-badge-green">Shown</span> : <span className="g-badge g-badge-gray">Hidden</span>}
      </div>
      <dl className="sup-facts">
        <div><dt>Part number</dt><dd className="g-mono">{l.part_number || "—"}</dd></div>
        <div><dt>Brand</dt><dd>{l.brand || "—"}</dd></div>
        <div><dt>Condition</dt><dd>{CONDITION[l.condition]}</dd></div>
        <div><dt>Category</dt><dd>{l.category || "—"}</dd></div>
        <div><dt>Available</dt><dd>{l.available_qty ?? "Not stated"}</dd></div>
        <div><dt>Lead time</dt><dd>{lead(l.lead_time_days)}</dd></div>
      </dl>
      {l.description && <p className="sup-desc">{l.description}</p>}
      <p className="g-td-muted sup-small">Updated {fmtDate(l.updated_at)}. The supplier states the price and stock. Every change they make is kept in the listing&apos;s history.</p>
    </Modal>
  )
}

type PickContact = { id: string; name: string; email: string | null; phone: string | null; company: string | null; job_title: string | null }
type PickCustomer = { id: string; name: string; email: string | null; phone: string | null }

function AddSupplierPopup({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [contactMode, setContactMode] = useState<"new" | "existing">("new")
  const [saveContactToCrm, setSaveContactToCrm] = useState(true)
  const [pickedContact, setPickedContact] = useState<PickContact | null>(null)
  const [linkCustomer, setLinkCustomer] = useState(false)
  const [pickedCustomer, setPickedCustomer] = useState<PickCustomer | null>(null)

  const contactLookup = useLookup<PickContact>(contactMode === "existing" && !pickedContact ? "crm/contacts" : null)
  const customerLookup = useLookup<PickCustomer>(linkCustomer && !pickedCustomer ? "crm/customers" : null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError("")
    const f = new FormData(e.currentTarget)
    const name = String(f.get("name") ?? "").trim()
    try {
      await call("suppliers", "POST", {
        name,
        category: String(f.get("category") ?? "") || undefined,
        currency: String(f.get("currency") ?? "").trim().toUpperCase() || undefined,
        contact_name: contactMode === "new" ? f.get("contact_name") : undefined,
        contact_role: f.get("contact_role"),
        email: contactMode === "new" ? f.get("email") : undefined,
        phone: contactMode === "new" ? f.get("phone") : undefined,
        create_crm_contact: contactMode === "new" ? saveContactToCrm : false,
        attach_contact_id: contactMode === "existing" && pickedContact ? pickedContact.id : undefined,
        same_as_customer_id: pickedCustomer ? pickedCustomer.id : undefined,
      })
      onDone(`${name} added and synced with CRM. Open it to share their price-list link.`)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="Add supplier" wide onClose={onClose} footer={<>
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="submit" form="sup-add" className="g-btn g-btn-primary g-btn-sm" disabled={busy}><Plus size={14} /> {busy ? "Saving…" : "Add supplier"}</button>
    </>}>
      <form id="sup-add" className="sup-form" onSubmit={submit}>
        <label className="g-form-group sup-field sup-span">
          <span className="g-label">Supplier name</span>
          <input name="name" required minLength={2} className="g-input" placeholder="e.g. AutoParts East Africa Ltd" autoFocus />
        </label>

        <label className="g-form-group sup-field">
          <span className="g-label">Category</span>
          <select name="category" className="g-select" defaultValue="">
            <option value="">Choose what they supply…</option>
            {SUPPLIER_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>

        <label className="g-form-group sup-field">
          <span className="g-label">Price currency</span>
          <select name="currency" className="g-select" defaultValue="">
            <option value="">Workspace default</option>
            <option value="TZS">TZS · Tanzanian Shilling</option>
            <option value="USD">USD · US Dollar</option>
            <option value="KES">KES · Kenyan Shilling</option>
            <option value="UGX">UGX · Ugandan Shilling</option>
            <option value="EUR">EUR · Euro</option>
            <option value="GBP">GBP · British Pound</option>
          </select>
        </label>

        <div className="sup-block sup-span">
          <div className="sup-block-head">
            <span><Users size={14} aria-hidden="true" /> Primary CRM contact</span>
            <div className="sup-seg sup-seg-sm" role="radiogroup" aria-label="Contact source">
              <button
                type="button"
                role="radio"
                aria-checked={contactMode === "new"}
                className={contactMode === "new" ? "is-on" : ""}
                onClick={() => { setContactMode("new"); setPickedContact(null) }}
              >
                New contact
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={contactMode === "existing"}
                className={contactMode === "existing" ? "is-on" : ""}
                onClick={() => setContactMode("existing")}
              >
                Pick from CRM
              </button>
            </div>
          </div>

          {contactMode === "new" ? (
            <div className="sup-form">
              <label className="g-form-group sup-field">
                <span className="g-label">Contact person</span>
                <input name="contact_name" className="g-input" placeholder="e.g. Asha Salim" />
              </label>
              <label className="g-form-group sup-field">
                <span className="g-label">Role / title</span>
                <input name="contact_role" className="g-input" placeholder="e.g. Sales rep, Accounts" />
              </label>
              <label className="g-form-group sup-field">
                <span className="g-label">Phone</span>
                <input name="phone" type="tel" className="g-input" placeholder="+255…" />
              </label>
              <label className="g-form-group sup-field">
                <span className="g-label">Email</span>
                <input name="email" type="email" className="g-input" placeholder="sales@supplier.co.tz" />
              </label>
              <label className="sup-crm-check sup-span">
                <input type="checkbox" checked={saveContactToCrm} onChange={e => setSaveContactToCrm(e.target.checked)} />
                <span>Create primary CRM contact &amp; link to this supplier organization</span>
              </label>
            </div>
          ) : pickedContact ? (
            <div className="sup-line">
              <span className="sup-avatar" aria-hidden="true">{initials(pickedContact.name)}</span>
              <span className="sup-two">
                <strong>{pickedContact.name}</strong>
                <small>{[pickedContact.job_title, pickedContact.company, pickedContact.phone || pickedContact.email].filter(Boolean).join(" · ") || "CRM contact"}</small>
              </span>
              <button type="button" className="sup-icon" onClick={() => setPickedContact(null)} aria-label="Change selected CRM contact"><X size={14} /></button>
            </div>
          ) : (
            <div className="sup-picker">
              <label className="sup-search sup-search-sm">
                <Search size={14} aria-hidden="true" />
                <input
                  value={contactLookup.q}
                  onChange={e => contactLookup.setQ(e.target.value)}
                  placeholder="Search CRM contacts by name, phone or email"
                  aria-label="Search CRM contacts"
                />
              </label>
              <div className="sup-picks">
                {contactLookup.rows.slice(0, 4).map(c => (
                  <button key={c.id} type="button" className="sup-pick" onClick={() => setPickedContact(c)}>
                    <span className="sup-two">
                      <strong>{c.name}</strong>
                      <small>{[c.job_title, c.company, c.phone || c.email].filter(Boolean).join(" · ") || "CRM contact"}</small>
                    </span>
                    <span className="sup-pick-act">Select</span>
                  </button>
                ))}
                {!contactLookup.busy && contactLookup.rows.length === 0 && (
                  <p className="sup-muted">No matching CRM contacts yet. Switch to &ldquo;New contact&rdquo; to create one.</p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="sup-block sup-span">
          <div className="sup-block-head">
            <span><Building2 size={14} aria-hidden="true" /> Also a CRM customer</span>
            {!linkCustomer && !pickedCustomer && (
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setLinkCustomer(true)}>
                <Plus size={13} /> Link customer
              </button>
            )}
          </div>
          {pickedCustomer ? (
            <div className="sup-line">
              <span className="sup-two">
                <strong>{pickedCustomer.name}</strong>
                <small>{[pickedCustomer.phone, pickedCustomer.email].filter(Boolean).join(" · ") || "Same company link"}</small>
              </span>
              <button type="button" className="sup-icon" onClick={() => { setPickedCustomer(null); setLinkCustomer(false) }} aria-label="Clear linked customer"><X size={14} /></button>
            </div>
          ) : linkCustomer ? (
            <div className="sup-picker">
              <label className="sup-search sup-search-sm">
                <Search size={14} aria-hidden="true" />
                <input
                  value={customerLookup.q}
                  onChange={e => customerLookup.setQ(e.target.value)}
                  placeholder="Search CRM customers to link as the same company"
                  aria-label="Search customers"
                  autoFocus
                />
                <button type="button" onClick={() => setLinkCustomer(false)} aria-label="Cancel linking customer"><X size={13} /></button>
              </label>
              <div className="sup-picks">
                {customerLookup.rows.slice(0, 4).map(c => (
                  <button key={c.id} type="button" className="sup-pick" onClick={() => setPickedCustomer(c)}>
                    <span className="sup-two">
                      <strong>{c.name}</strong>
                      <small>{[c.phone, c.email].filter(Boolean).join(" · ") || "Customer"}</small>
                    </span>
                    <span className="sup-pick-act">Same company</span>
                  </button>
                ))}
                {!customerLookup.busy && customerLookup.rows.length === 0 && (
                  <p className="sup-muted">No matching CRM customers found.</p>
                )}
              </div>
            </div>
          ) : (
            <p className="sup-muted">Optional — connect an existing customer record if they also buy from you.</p>
          )}
        </div>

        {error && <p className="sup-error sup-span" role="alert">{error}</p>}
      </form>
    </Modal>
  )
}
