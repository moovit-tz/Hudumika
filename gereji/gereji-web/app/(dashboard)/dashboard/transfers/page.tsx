import { listTransfers, listStockLocations, listStockItems } from "@/lib/data/recalls"
import { buildPageMetadata } from "@/lib/seo"
import TransfersClient from "./transfers-client"

export const metadata = buildPageMetadata({
  title: "Branch transfers",
  description: "Branch transfers workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function TransfersPage() {
  const [transfers, locations, items] = await Promise.all([listTransfers(), listStockLocations(), listStockItems()])
  return (
    <TransfersClient
      transfers={transfers}
      items={items.filter(i => i.on_hand > 0).map(i => ({ id: i.id, name: i.name, sku: i.sku, onHand: i.on_hand, uom: i.base_uom }))}
      destinations={locations.filter(l => l.is_pickable).map(l => ({ id: l.id, label: `${l.warehouse_name} · ${l.name}` }))}
    />
  )
}
