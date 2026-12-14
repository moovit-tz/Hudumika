import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { notFound } from "next/navigation"
import { auth } from "@/lib/auth"
import { Header } from "@/components/layout/header"
import { getCurrency } from "@/lib/get-currency"
import { getProduct, listProducts } from "@/lib/data/store"
import { getWorkspace } from "@/lib/data/workspace"
import { DetailClient, type DetailProduct, type RelatedProduct } from "./_detail-client"
import { buildPageMetadata } from "@/lib/seo"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const p = await getProduct(id).catch(() => null)
  return buildPageMetadata({
    title: p?.name ?? "Product",
    description: p?.shortDesc ?? p?.description?.slice(0, 140) ?? "Spare part pricing, stock availability, and specifications on the Gulax marketplace.",
    index: false,
  })
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

export default async function MarketplaceProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id }   = await params
  const session  = await auth()
  const currency = await getCurrency()

  const row = await getProduct(id)
  if (!row || row.status !== "active") notFound()
  const ws = await getWorkspace().catch(() => null)

  const product: DetailProduct = {
    id: row.id, name: row.name, description: row.description, shortDesc: row.shortDesc, sku: row.sku, brand: row.brand,
    category: row.categoryName, price: row.price, comparePrice: row.comparePrice,
    cost: null, // a shop page never shows the buying price
    stock: row.stock, minStock: row.minStock, unit: row.unit, weight: row.weight, thumbnail: row.thumbnail,
    images: parseJson<string[]>(row.images, []).filter(Boolean), tags: parseJson<string[]>(row.tags, []).filter(Boolean),
    meta: parseJson(row.meta, {}), supplierName: ws?.company?.name ?? null, isFeatured: row.isFeatured, productType: row.productType,
  }

  // Related: other active products in the same category.
  const related: RelatedProduct[] = row.categoryId
    ? (await listProducts({ status: "active", categoryId: row.categoryId, limit: 7 }).catch(() => []))
        .filter(r => r.id !== id).slice(0, 6)
        .map(r => ({ id: r.id, name: r.name, price: r.price, thumbnail: r.thumbnail, brand: r.brand }))
    : []

  return (
    <>
      <Header
        title={row.name}
        badge={row.categoryName ?? undefined}
        actions={
          <Link href="/dashboard/marketplace" className="g-btn g-btn-outline">
            <ArrowLeft size={14} /> Marketplace
          </Link>
        }
      />
      <main className="g-main mktd-main">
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
