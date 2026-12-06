import { notFound } from "next/navigation"
import { auth } from "@/lib/auth"
import { db } from "@/lib/db"
import { ecProducts, ecCategories, companies } from "@/db/schema"
import { eq, and, ne } from "drizzle-orm"
import { Header } from "@/components/layout/header"
import { getCurrency } from "@/lib/get-currency"
import { DetailClient, type DetailProduct, type RelatedProduct } from "./_detail-client"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [row] = await db.select({ name: ecProducts.name }).from(ecProducts).where(eq(ecProducts.id, id)).limit(1)
  return { title: row?.name ?? "Product" }
}

export default async function MarketplaceProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id }   = await params
  const session  = await auth()
  const currency = await getCurrency()

  const [row] = await db
    .select({
      id:           ecProducts.id,
      name:         ecProducts.name,
      description:  ecProducts.description,
      shortDesc:    ecProducts.shortDesc,
      sku:          ecProducts.sku,
      brand:        ecProducts.brand,
      price:        ecProducts.price,
      comparePrice: ecProducts.comparePrice,
      cost:         ecProducts.cost,
      stock:        ecProducts.stock,
      minStock:     ecProducts.minStock,
      unit:         ecProducts.unit,
      weight:       ecProducts.weight,
      thumbnail:    ecProducts.thumbnail,
      images:       ecProducts.images,
      tags:         ecProducts.tags,
      meta:         ecProducts.meta,
      isFeatured:   ecProducts.isFeatured,
      productType:  ecProducts.productType,
      categoryId:   ecProducts.categoryId,
      companyId:    ecProducts.companyId,
      categoryName: ecCategories.name,
      supplierName: companies.name,
    })
    .from(ecProducts)
    .leftJoin(ecCategories, eq(ecProducts.categoryId, ecCategories.id))
    .leftJoin(companies, eq(ecProducts.companyId, companies.id))
    .where(and(eq(ecProducts.id, id), eq(ecProducts.status, "active")))
    .limit(1)

  if (!row) notFound()

  // Parse JSON fields safely
  function parseJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback
    try { return JSON.parse(raw) as T } catch { return fallback }
  }

  const product: DetailProduct = {
    ...row,
    description:  row.description ?? null,
    shortDesc:    row.shortDesc ?? null,
    sku:          row.sku ?? null,
    brand:        row.brand ?? null,
    cost:         row.cost ?? null,
    weight:       row.weight ?? null,
    thumbnail:    row.thumbnail ?? null,
    category:     row.categoryName ?? null,
    supplierName: row.supplierName ?? null,
    images:       parseJson<string[]>(row.images, []).filter(Boolean),
    tags:         parseJson<string[]>(row.tags, []).filter(Boolean),
    meta:         parseJson(row.meta, {}),
    minStock:     row.minStock ?? 0,
  }

  // Related products (same category, different id)
  const relatedRows = row.categoryId
    ? await db
        .select({ id: ecProducts.id, name: ecProducts.name, price: ecProducts.price, thumbnail: ecProducts.thumbnail, brand: ecProducts.brand })
        .from(ecProducts)
        .where(and(eq(ecProducts.categoryId, row.categoryId), eq(ecProducts.status, "active"), ne(ecProducts.id, id)))
        .limit(6)
    : []

  const related: RelatedProduct[] = relatedRows.map(r => ({
    id: r.id, name: r.name, price: r.price,
    thumbnail: r.thumbnail ?? null, brand: r.brand ?? null,
  }))

  return (
    <>
      <Header title={row.name} />
      <main className="g-main">
        <DetailClient
          product={product}
          related={related}
          currency={currency}
          buyerName={session?.user?.name ?? ""}
        />
      </main>
    </>
  )
}
