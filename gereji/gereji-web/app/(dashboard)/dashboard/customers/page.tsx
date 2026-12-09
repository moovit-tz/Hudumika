import { listCustomers } from "@/lib/data/customers"
import { Header } from "@/components/layout/header"
import { Users, Plus } from "lucide-react"
import { formatDate } from "@/lib/utils"

export const metadata = { title: "Customers" }

export default async function CustomersPage() {
  const rows = await listCustomers()

  return (
    <>
      <Header title="Customers" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">All <span className="jc-page-title-accent">Customers</span>.</h1>
            <p className="jc-page-sub">{rows.length} {rows.length === 1 ? "Customer" : "Customers"} Registered</p>
          </div>
          <div className="jc-page-actions">
            <a href="/dashboard/customers/new" className="g-btn g-btn-primary jc-new-btn"><Plus size={15} /> Add Customer</a>
          </div>
        </div>
        <div className="g-card">
          {rows.length === 0 ? (
            <div className="g-empty">
              <Users size={40} style={{ opacity: 0.3, margin: "0 auto 12px", display: "block" }} />
              <div className="g-empty-title">No customers yet</div>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Address</th><th>Since</th></tr></thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td><a href={`/dashboard/customers/${c.id}`} style={{ fontWeight: 600 }}>{c.name}</a></td>
                      <td style={{ color: "var(--g-text-muted)" }}>{c.email ?? "—"}</td>
                      <td>{c.phone ?? "—"}</td>
                      <td style={{ color: "var(--g-text-muted)" }}>{c.address ?? "—"}</td>
                      <td style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{c.createdAt ? formatDate(c.createdAt) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
