import { listCustomers, getCustomersCrm } from "@/lib/data/customers"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"
import CustomersClient from "./customers-client"

export const metadata = buildPageMetadata({
  title: "Customers",
  description: "Customers workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function CustomersPage() {
  // Same customer records as the CRM; the CRM summary only adds what the CRM keeps about each.
  const [rows, crm] = await Promise.all([
    listCustomers(),
    getCustomersCrm().catch(() => null),
  ])
  const base = hudumikaWebUrl()
  return <CustomersClient customers={rows} crm={crm} crmUrl={base ? `${base}/crm/customers` : null} />
}
