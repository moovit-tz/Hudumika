import { ShoppingCart } from "lucide-react"

export const metadata = { title: "Orders" }

export default function SupplierOrdersPage() {
  return (
    <main className="g-main">
      <div className="g-page-title" style={{ marginBottom: 24 }}>Orders</div>
      <div className="g-card">
        <div className="g-empty">
          <ShoppingCart size={40} className="g-empty-icon" />
          <div className="g-empty-title">No orders yet</div>
          <div className="g-empty-desc">When garages order your parts, they will appear here</div>
        </div>
      </div>
    </main>
  )
}
