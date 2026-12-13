import { listPortalSuppliers, listSupplierListings } from "@/lib/data/suppliers"
import { buildPageMetadata } from "@/lib/seo"
import SuppliersClient from "./suppliers-client"

export const metadata = buildPageMetadata({
  title: "Suppliers",
  description: "Suppliers workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const { supplier } = await searchParams
  const [suppliers, listings] = await Promise.all([listPortalSuppliers(), listSupplierListings({ active: "all" })])
  return <SuppliersClient suppliers={suppliers} listings={listings} initialSupplier={supplier ?? ""} />
}
