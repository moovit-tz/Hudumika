export const metadata = { title: "Supplier Dashboard" }

export default function SupplierDashboardPage() {
  return (
    <div>
      <div className="g-page-header">
        <div className="g-page-title">Supplier Dashboard</div>
        <a href="/supplier/listings/new" className="g-btn g-btn-primary">+ Add Listing</a>
      </div>
      <div className="g-stats-grid">
        <div className="g-stat">
          <div className="g-stat-label">Active Listings</div>
          <div className="g-stat-value">0</div>
        </div>
        <div className="g-stat">
          <div className="g-stat-label">Pending Orders</div>
          <div className="g-stat-value">0</div>
        </div>
        <div className="g-stat">
          <div className="g-stat-label">RFQ Requests</div>
          <div className="g-stat-value">0</div>
        </div>
      </div>
      <div className="g-card">
        <div className="g-card-header"><span className="g-card-title">Recent Activity</span></div>
        <div className="g-empty">
          <div className="g-empty-title">No activity yet</div>
          <div className="g-empty-desc">Add your first listing to start receiving orders from garages</div>
        </div>
      </div>
    </div>
  )
}
