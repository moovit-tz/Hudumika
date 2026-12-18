import { listHireContracts, listHireRates, HIRE_STATUS } from "@/lib/data/hire"
import { listCustomers } from "@/lib/data/customers"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"
import HireClient from "./_hire-client"

export const dynamic = "force-dynamic"

export const metadata = buildPageMetadata({
  title: "Hire",
  description: "Hire for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function HirePage({ searchParams }: { searchParams: Promise<{ status?: string; new?: string; asset?: string }> }) {
  const { status, new: openNew, asset } = await searchParams
  const valid = status && HIRE_STATUS[status] ? status : undefined
  const industry = undefined /* Not filtered by the industry selector: this list covers the whole business. */
  const [contracts, rates, currency, customers] = await Promise.all([
    listHireContracts(undefined, industry).catch(() => []),
    listHireRates(undefined, industry).catch(() => []),
    getCurrency().catch(() => "TZS"),
    listCustomers().then(l => l.map(c => ({ id: c.id, name: c.name }))).catch(() => []),
  ])
  return <HireClient key={industry ?? "all"} contracts={contracts} rates={rates} currency={currency} initialStatus={valid} customers={customers}
    openNew={openNew === "1" ? { asset: asset && /^[0-9a-f-]{36}$/i.test(asset) ? asset : undefined } : undefined} />
}
