"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import {
  ShoppingCart, Package, DollarSign, Clock,
  Plus, ArrowRight, TrendingUp,
} from "lucide-react"
import { Glyph } from "@/components/ui/glyph"

type Stats = {
  totalOrders: number; totalRevenue: number
  monthOrders: number; monthRevenue: number
  totalProducts: number; pendingOrders: number
  recentOrders: { id: string; orderNumber: string; customerName: string; total: number; status: string; createdAt: string }[]
}

const STATUS_CLASS: Record<string, string> = {
  pending: "ec-status ec-status-pending",
  confirmed: "ec-status ec-status-confirmed",
  processing: "ec-status ec-status-processing",
  shipped: "ec-status ec-status-shipped",
  delivered: "ec-status ec-status-delivered",
  cancelled: "ec-status ec-status-cancelled",
}

export default function StoreDashboard() {
  const { format } = useCurrency()
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/ec/stats")
      .then(async r => {
        const data = await r.json()
        if (!r.ok) throw new Error(data?.error ?? "Could not load the store")
        // Real figures only: an empty store shows zeros, never sample numbers.
        setStats(data)
        setLoading(false)
      })
      .catch(e => { setLoadError(e instanceof Error ? e.message : "Could not load the store"); setLoading(false) })
  }, [])

  return (
    <>
      <Header title="Store" />
      <main className="g-main">
        {loadError && <div role="alert" className="g-card" style={{ marginBottom: 16, color: "var(--g-red, #dc2626)" }}>{loadError}</div>}
        <div className="g-page-header">
          <div>
            <div className="g-page-title">Store Dashboard</div>
            <div className="g-page-sub">Overview of your sales, products and orders</div>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <Link href="/dashboard/store/products/new" className="g-btn g-btn-primary">
              <Plus size={15} /> Add Product
            </Link>
            <Link href="/dashboard/store/orders" className="g-btn g-btn-outline">
              View Orders
            </Link>
          </div>
        </div>

        {/* Stats */}
        <div className="ec-stats-grid">
          <div className="ec-stat-card">
            <div className="ec-stat-icon-wrap ec-stat-icon-blue"><ShoppingCart size={22} /></div>
            <div className="ec-stat-val">{loading ? "—" : stats?.totalOrders ?? 0}</div>
            <div className="ec-stat-label">Total Orders</div>
            {!loading && stats && (
              <div className={`ec-stat-badge ${stats.monthOrders > 0 ? "ec-badge-up" : "ec-badge-neu"}`}>
                <TrendingUp size={10} /> {stats.monthOrders} this month
              </div>
            )}
          </div>
          <div className="ec-stat-card">
            <div className="ec-stat-icon-wrap ec-stat-icon-green"><DollarSign size={22} /></div>
            <div className="ec-stat-val">{loading ? "—" : format(stats?.totalRevenue ?? 0)}</div>
            <div className="ec-stat-label">Total Revenue</div>
            {!loading && stats && (
              <div className={`ec-stat-badge ${stats.monthRevenue > 0 ? "ec-badge-up" : "ec-badge-neu"}`}>
                <TrendingUp size={10} /> {format(stats.monthRevenue)} this month
              </div>
            )}
          </div>
          <div className="ec-stat-card">
            <div className="ec-stat-icon-wrap ec-stat-icon-amber"><Package size={22} /></div>
            <div className="ec-stat-val">{loading ? "—" : stats?.totalProducts ?? 0}</div>
            <div className="ec-stat-label">Products Listed</div>
            <div className="ec-stat-badge ec-badge-neu">active &amp; draft</div>
          </div>
          <div className="ec-stat-card">
            <div className="ec-stat-icon-wrap ec-stat-icon-red"><Clock size={22} /></div>
            <div className="ec-stat-val">{loading ? "—" : stats?.pendingOrders ?? 0}</div>
            <div className="ec-stat-label">Pending Orders</div>
            {!loading && (stats?.pendingOrders ?? 0) > 0 && (
              <div className="ec-stat-badge ec-badge-down">needs attention</div>
            )}
          </div>
        </div>

        {/* Quick actions + recent orders */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 280px", gap: 20, alignItems: "start" }}>
          {/* Recent orders */}
          <div className="g-card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Recent Orders</div>
              <Link href="/dashboard/store/orders" className="g-link" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
                View all <ArrowRight size={12} />
              </Link>
            </div>
            {loading ? (
              <div style={{ padding: "24px 0", textAlign: "center", color: "var(--g-text-muted)", fontSize: 13 }}>Loading…</div>
            ) : !stats?.recentOrders?.length ? (
              <div className="g-empty" style={{ padding: "24px 0" }}>
                <ShoppingCart size={32} style={{ opacity: 0.25, margin: "0 auto 8px", display: "block" }} />
                <div className="g-empty-title">No orders yet</div>
                <div className="g-empty-desc">Orders from customers will appear here</div>
              </div>
            ) : (
              <div className="g-table-wrap">
                <table className="g-table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Customer</th>
                      <th>Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.recentOrders.map(o => (
                      <tr key={o.id}>
                        <td>
                          <Link href={`/dashboard/store/orders/${o.id}`} className="g-link" style={{ fontWeight: 600 }}>
                            {o.orderNumber}
                          </Link>
                        </td>
                        <td style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{o.customerName}</td>
                        <td style={{ fontWeight: 600 }}>{format(o.total)}</td>
                        <td><span className={STATUS_CLASS[o.status] ?? "ec-status ec-status-draft"}>{o.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Quick actions */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="g-card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 14 }}>Quick Actions</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  { label: "Add Product",      href: "/dashboard/store/products/new",  icon: "Package" },
                  { label: "Manage Products",  href: "/dashboard/store/products",       icon: "FolderKanban" },
                  { label: "Add Category",     href: "/dashboard/store/categories",     icon: "Tag" },
                  { label: "View Orders",      href: "/dashboard/store/orders",         icon: "ShoppingCart" },
                ].map(a => (
                  <Link key={a.href} href={a.href} className="ec-quick-link"
                    style={{
                      display: "flex", alignItems: "center", gap: 10, padding: "9px 12px",
                      borderRadius: 8, background: "var(--g-bg)", textDecoration: "none",
                      fontSize: 13, fontWeight: 500, color: "var(--g-text)", transition: "background 0.15s",
                    }}
                    onMouseOver={e => (e.currentTarget.style.background = "var(--g-blue-light)")}
                    onMouseOut={e => (e.currentTarget.style.background = "var(--g-bg)")}
                  >
                    <Glyph name={a.icon} size={18} />
                    {a.label}
                    <ArrowRight size={13} style={{ marginLeft: "auto", opacity: 0.4 }} />
                  </Link>
                ))}
              </div>
            </div>

            <div className="g-card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Store Settings</div>
              <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginBottom: 12, lineHeight: 1.5 }}>
                Configure shipping, return policy, and store terms.
              </div>
              <Link href="/dashboard/settings" className="g-btn g-btn-outline g-btn-sm" style={{ width: "100%", justifyContent: "center" }}>
                Open Settings
              </Link>
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
