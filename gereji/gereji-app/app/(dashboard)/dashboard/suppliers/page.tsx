import { Header } from "@/components/layout/header"
import { listPortalSuppliers, listSupplierListings, CONDITION_LABEL } from "@/lib/data/suppliers"
import { formatCurrency } from "@/lib/utils"
import { AddSupplier, SupplierLinkActions, ListingToggle } from "./suppliers-client"

export const metadata = { title: "Suppliers" }

const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—")

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ supplier?: string; q?: string; show?: string }> }) {
  const { supplier, q, show } = await searchParams
  const active = show === "hidden" ? "false" : "true"
  const [suppliers, listings] = await Promise.all([listPortalSuppliers(), listSupplierListings({ supplier_id: supplier || undefined, q: q || undefined, active })])
  const chosen = suppliers.find(s => s.id === supplier)
  return (
    <>
      <Header title="Suppliers" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div><h1 className="jc-page-title">Supplier <span className="jc-page-title-accent">price lists</span></h1>
            <p className="jc-page-sub">Give a supplier a private link and they keep their own prices and availability up to date. They need no account; you can replace or withdraw the link at any time.</p></div>
          <div className="jc-page-actions"><AddSupplier /></div>
        </div></div>

        <div className="g-card g-table-wrap" style={{ padding: 0, marginBottom: 20 }}>
          {suppliers.length === 0 ? (
            <div className="g-empty"><div className="g-empty-title">No suppliers yet</div><p className="g-empty-desc">Add a supplier, then send them their link.</p></div>
          ) : (
            <table className="g-table">
              <thead><tr><th>Supplier</th><th>Contact</th><th style={{ textAlign: "right" }}>Active listings</th><th>Last change</th><th>Link</th></tr></thead>
              <tbody>{suppliers.map(s => (
                <tr key={s.id}>
                  <td><a className="g-link" href={`/dashboard/suppliers?supplier=${s.id}`}>{s.name}</a><div className="g-td-sm">Prices in {s.currency}</div></td>
                  <td className="g-td-sm">{[s.contact_name, s.email, s.phone].filter(Boolean).join(" · ") || "—"}</td>
                  <td style={{ textAlign: "right" }}>{s.active_listings}</td>
                  <td className="g-td-sm">{fmtDate(s.listings_updated_at)}</td>
                  <td><SupplierLinkActions supplierId={s.id} supplierName={s.name} link={s.active_link} /></td>
                </tr>))}</tbody>
            </table>
          )}
        </div>

        <form className="g-filter-row" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Supplier</span>
            <select name="supplier" defaultValue={supplier ?? ""} className="g-input">
              <option value="">All suppliers</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Search</span>
            <input name="q" defaultValue={q ?? ""} className="g-input" placeholder="Part, part number or brand" /></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Showing</span>
            <select name="show" defaultValue={show === "hidden" ? "hidden" : ""} className="g-input">
              <option value="">Active listings</option><option value="hidden">Hidden listings</option>
            </select></label>
          <button className="g-btn g-btn-outline" type="submit">Apply</button>
        </form>

        <div className="g-card g-table-wrap" style={{ padding: 0 }}>
          {listings.length === 0 ? (
            <div className="g-empty"><div className="g-empty-title">No listings{chosen ? ` from ${chosen.name}` : ""}</div>
              <p className="g-empty-desc">{show === "hidden" ? "Nothing is hidden." : "Listings appear here as soon as a supplier adds them through their link."}</p></div>
          ) : (
            <table className="g-table">
              <thead><tr><th>Part</th><th>Supplier</th><th>Condition</th><th style={{ textAlign: "right" }}>Price</th><th style={{ textAlign: "right" }}>Available</th><th>Lead time</th><th>Updated</th><th /></tr></thead>
              <tbody>{listings.map(l => (
                <tr key={l.id}>
                  <td>{l.name}<div className="g-td-sm g-mono">{[l.part_number, l.brand].filter(Boolean).join(" · ") || "No part number"}</div></td>
                  <td className="g-td-sm">{l.supplier_name}</td>
                  <td className="g-td-sm">{CONDITION_LABEL[l.condition]}</td>
                  <td style={{ textAlign: "right" }}>{formatCurrency(l.unit_price, l.currency)}</td>
                  <td style={{ textAlign: "right" }}>{l.available_qty ?? <span className="g-text-muted">Not stated</span>}</td>
                  <td className="g-td-sm">{l.lead_time_days == null ? "Not stated" : l.lead_time_days === 0 ? "Same day" : `${l.lead_time_days} day${l.lead_time_days === 1 ? "" : "s"}`}</td>
                  <td className="g-td-sm">{fmtDate(l.updated_at)}</td>
                  <td><ListingToggle id={l.id} active={l.is_active} /></td>
                </tr>))}</tbody>
            </table>
          )}
        </div>
        <p className="g-td-sm" style={{ marginTop: 10 }}>Prices and availability are what the supplier states; they are not your stock. Every change a supplier makes is kept in the listing&apos;s history.</p>
      </main>
    </>
  )
}
