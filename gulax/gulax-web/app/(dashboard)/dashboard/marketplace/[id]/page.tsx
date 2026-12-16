import { notFound } from "next/navigation"
import { auth } from "@/lib/auth"
import { buildPageMetadata } from "@/lib/seo"
import { getCurrency } from "@/lib/get-currency"
import { getProduct, listCategories, listProducts } from "@/lib/data/store"
import { getWorkspace } from "@/lib/data/workspace"
import StoreProductClient, { type RelatedItem } from "../../store/products/[id]/_page-client"

export const dynamic = "force-dynamic"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const p = await getProduct(id).catch(() => null)
  return buildPageMetadata({
    title: p?.name ?? "Product",
    description: p?.shortDesc ?? p?.description?.slice(0, 140) ?? "Spare part pricing, stock availability, and specifications on the Gulax marketplace.",
    index: false,
  })
}

export default async function MarketplaceProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [session, currency, row, categories, ws] = await Promise.all([
    auth(),
    getCurrency(),
    getProduct(id).catch(() => null),
    listCategories().catch(() => []),
    getWorkspace().catch(() => null),
  ])

  if (!row || row.status !== "active") notFound()

  const sameCategory = row.categoryId
    ? await listProducts({ status: "active", categoryId: row.categoryId, limit: 12 }).catch(() => [])
    : []
  const fallbackList = sameCategory.filter(r => r.id !== row.id).length < 6
    ? await listProducts({ status: "active", limit: 18 }).catch(() => [])
    : []

  const seen = new Set<string>([row.id])
  const related: RelatedItem[] = []
  for (const item of [...sameCategory, ...fallbackList]) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    related.push({
      id: item.id,
      name: item.name,
      brand: item.brand,
      sku: item.sku,
      price: item.price,
      thumbnail: item.thumbnail,
      stock: item.stock,
      unit: item.unit,
      categoryName: item.categoryName,
    })
    if (related.length >= 15) break
  }

  return (
    <StoreProductClient
      initialProduct={{ ...row, cost: null }}
      initialCategories={categories.map(c => ({ id: c.id, name: c.name }))}
      initialRelated={related}
      currency={currency}
      buyerName={session?.user?.name ?? ""}
      supplierName={ws?.company?.name ?? null}
      mode="marketplace"
    />
  )
}
