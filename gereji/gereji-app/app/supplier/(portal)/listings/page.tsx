import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { supplierListings, suppliers } from "@/db/schema"
import { eq } from "drizzle-orm"
import { Plus, Package } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"

export const metadata = { title: "My Listings" }

export default async function SupplierListingsPage() {
  const session = await auth()
  const currency = await getCurrency()
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.email, session!.user.email!)).limit(1)
  const rows = supplier
    ? await db.select().from(supplierListings).where(eq(supplierListings.supplierId, supplier.id))
    : []

  return (
    <main className="g-main">
      <div className="g-page-header">
        <div><div className="g-page-title">My Listings</div><div className="g-text-muted">{rows.length} parts listed</div></div>
        <a href="/supplier/listings/new" className="g-btn g-btn-primary"><Plus size={15} /> Add Listing</a>
      </div>
      <div className="g-card">
        {rows.length === 0 ? (
          <div className="g-empty">
            <Package size={40} className="g-empty-icon" />
            <div className="g-empty-title">No listings yet</div>
            <div className="g-empty-desc">Start listing your spare parts to reach garages on the marketplace</div>
          </div>
        ) : (
          <div className="g-table-wrap">
            <table className="g-table">
              <thead><tr><th>Part Name</th><th>Brand</th><th>Price</th><th>Stock</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={item.id}>
                    <td><a href={`/supplier/listings/${item.id}`} className="g-link">{item.name}</a></td>
                    <td className="g-text-muted">{item.brand ?? "—"}</td>
                    <td className="g-fw-bold">{formatCurrency(item.price, currency)}</td>
                    <td>{item.stock}</td>
                    <td><span className={`g-badge ${item.isActive ? "g-badge-green" : "g-badge-gray"}`}>{item.isActive ? "Active" : "Inactive"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  )
}
