export default function SupplierPortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: "100vh", background: "var(--g-bg)" }}>
      <header className="g-header" style={{ marginLeft: 0 }}>
        <img src="/gereji-logo.svg" alt="Gereji" height={28} />
        <span style={{ fontSize: 13, color: "var(--g-text-muted)", marginLeft: 8 }}>Supplier Portal</span>
        <div style={{ marginLeft: "auto" }}>
          <a href="/supplier/dashboard" className="g-btn g-btn-ghost g-btn-sm">Dashboard</a>
          <a href="/supplier/listings" className="g-btn g-btn-ghost g-btn-sm">My Listings</a>
          <a href="/supplier/orders" className="g-btn g-btn-ghost g-btn-sm">Orders</a>
          <a href="/api/supplier/auth/logout" className="g-btn g-btn-outline g-btn-sm" style={{ marginLeft: 8 }}>Sign Out</a>
        </div>
      </header>
      <main style={{ padding: 24 }}>{children}</main>
    </div>
  )
}
