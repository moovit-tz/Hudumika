import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { ecProducts, ecCategories, companies } from "@/db/schema"
import { eq, sql } from "drizzle-orm"
import { Header } from "@/components/layout/header"
import { getCurrency } from "@/lib/get-currency"
import { ShopClient, type ShopProduct, type ShopCategory } from "./_shop-client"
import { CartDrawer } from "./_cart-drawer"
import { Store } from "lucide-react"

export const metadata = { title: "Parts Marketplace" }

export default async function MarketplacePage() {
  const session  = await auth()
  const currency = await getCurrency()

  // All published products from all companies
  const rows = await db
    .select({
      id:           ecProducts.id,
      name:         ecProducts.name,
      shortDesc:    ecProducts.shortDesc,
      sku:          ecProducts.sku,
      brand:        ecProducts.brand,
      price:        ecProducts.price,
      comparePrice: ecProducts.comparePrice,
      stock:        ecProducts.stock,
      unit:         ecProducts.unit,
      thumbnail:    ecProducts.thumbnail,
      images:       ecProducts.images,
      tags:         ecProducts.tags,
      meta:         ecProducts.meta,
      isFeatured:   ecProducts.isFeatured,
      categoryId:   ecProducts.categoryId,
      companyId:    ecProducts.companyId,
      categoryName: ecCategories.name,
      supplierName: companies.name,
    })
    .from(ecProducts)
    .leftJoin(ecCategories, eq(ecProducts.categoryId, ecCategories.id))
    .leftJoin(companies, eq(ecProducts.companyId, companies.id))
    .where(eq(ecProducts.status, "active"))
    .limit(500)

  const products: ShopProduct[] = rows.map(r => ({
    id:           r.id,
    name:         r.name,
    shortDesc:    r.shortDesc ?? null,
    sku:          r.sku ?? null,
    brand:        r.brand ?? null,
    category:     r.categoryName ?? null,
    categoryId:   r.categoryId ?? null,
    price:        r.price,
    comparePrice: r.comparePrice ?? null,
    stock:        r.stock ?? null,
    unit:         r.unit,
    thumbnail:    r.thumbnail ?? null,
    images:       r.images ?? "[]",
    tags:         r.tags ?? "[]",
    meta:         r.meta ?? "{}",
    supplierName: r.supplierName ?? null,
    isFeatured:   r.isFeatured,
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
            <h1 className="jc-page-title">Parts <span className="jc-page-title-accent">Marketplace</span>.</h1>
            <p className="jc-page-sub">
              {products.length} product{products.length !== 1 ? "s" : ""} · {categories.length} categor{categories.length !== 1 ? "ies" : "y"}
            </p>
          </div>
        </div>

        {products.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <Store size={40} className="g-empty-icon-lg" />
              <div className="g-empty-title">No published products</div>
              <div className="g-empty-desc">
                Switch to the <strong>Marketplace</strong> module → Products → click <strong>Publish</strong> on each item.
              </div>
              <a href="/dashboard/store/products" className="g-btn g-btn-primary g-empty-cta">
                <Store size={14} /> Go to Marketplace Products
              </a>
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
