import { buildPageMetadata } from "@/lib/seo"
import { listOrders } from "@/lib/data/store"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import OrdersClient from "./_page-client"

export const dynamic = "force-dynamic"

export const metadata = buildPageMetadata({
  title: "Store Orders",
  description: "Track customer spare-parts orders, fulfilment progress, and FinOps payment verification.",
  index: false,
})

export default async function Page() {
  const [orders, ws] = await Promise.all([
    listOrders({ limit: 200 }).catch(() => []),
    getWorkspace().catch(() => null),
  ])
  const currency = ws?.company ? currencyFor(ws.company.country) : "TZS"
  return <OrdersClient initialOrders={orders} currency={currency} />
}
