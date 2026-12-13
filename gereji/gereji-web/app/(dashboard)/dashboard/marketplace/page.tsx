import Link from "next/link"
import { auth } from "@/lib/auth"
import { Header } from "@/components/layout/header"
import { getCurrency } from "@/lib/get-currency"
import { listProducts } from "@/lib/data/store"
import { getWorkspace } from "@/lib/data/workspace"
import { ShopClient, type ShopProduct, type ShopCategory } from "./_shop-client"
import { CartDrawer } from "./_cart-drawer"
import { Store, CreditCard } from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Parts Marketplace",
  description: "Parts Marketplace workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function MarketplacePage() {
  const session  = await auth()
  const currency = await getCurrency()

  // This workspace's published store catalogue (Hudumika products on the gereji_store channel).
  const [rows, ws] = await Promise.all([
    (async () => { const out = []; for (let off = 0; off < 1000; off += 200) { const page = await listProducts({ status: "active", limit: 200, offset: off }); out.push(...page); if (page.length < 200) break } return out })(),
    getWorkspace().catch(() => null),
  ])
  const seller = ws?.company?.name ?? null

  const products: ShopProduct[] = rows.map(r => ({
    id: r.id, name: r.name, shortDesc: r.shortDesc, sku: r.sku, brand: r.brand, category: r.categoryName, categoryId: r.categoryId,
    price: r.price, comparePrice: r.comparePrice, stock: r.stock, unit: r.unit, thumbnail: r.thumbnail, images: r.images,
    tags: r.tags, meta: r.meta, supplierName: seller, isFeatured: r.isFeatured,
  }))

  // Build category list with product counts
  const catMap = new Map<string, { id: string; name: string; count: number }>()
  for (const p of products) {
    if (p.categoryId && p.category) {
      const ex = catMap.get(p.categoryId)
      if (ex) ex.count++
      else catMap.set(p.categoryId, { id: p.categoryId, name: p.category, count: 1 })
    }
  }
  const categories: ShopCategory[] = Array.from(catMap.values()).sort((a, b) => b.count - a.count)

  return (
    <>
      <Header title="Parts Marketplace" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <h2 className="jc-page-title">Parts <span className="jc-page-title-accent">Marketplace</span>.</h2>
            <p className="jc-page-sub">
              {products.length} product{products.length !== 1 ? "s" : ""} · {categories.length} categor{categories.length !== 1 ? "ies" : "y"}
            </p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/store/pos" className="g-btn g-btn-primary"><CreditCard size={15} /> Point of sale</Link>
          </div>
        </div>

        {products.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <Store size={40} className="g-empty-icon-lg" />
              <div className="g-empty-title">No published products</div>
              <div className="g-empty-desc">
                Products appear here once they are active in the Spares Store: Store → Products → set the status to Active.
              </div>
              <Link href="/dashboard/store/products" className="g-btn g-btn-primary g-empty-cta">
                <Store size={14} /> Go to Marketplace Products
              </Link>
            </div>
          </div>
        ) : (
          <>
            <ShopClient products={products} categories={categories} currency={currency} />
            <CartDrawer currency={currency} buyerName={session?.user?.name ?? ""} />
          </>
        )}
      </main>
    </>
  )
}
