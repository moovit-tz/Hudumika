import { listHireContracts, listHireRates, HIRE_STATUS } from "@/lib/data/hire"
import { getCurrency } from "@/lib/get-currency"
import { buildPageMetadata } from "@/lib/seo"
import HireClient from "./_hire-client"

export const dynamic = "force-dynamic"

export const metadata = buildPageMetadata({
  title: "Hire",
  description: "Hire for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function HirePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams
  const valid = status && HIRE_STATUS[status] ? status : undefined
  const [contracts, rates, currency] = await Promise.all([
    listHireContracts().catch(() => []),
    listHireRates().catch(() => []),
    getCurrency().catch(() => "TZS"),
  ])
  return <HireClient contracts={contracts} rates={rates} currency={currency} initialStatus={valid} />
}
