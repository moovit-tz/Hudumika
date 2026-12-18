import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listHireRates } from "@/lib/data/hire"
import { listAssets } from "@/lib/data/assets"
import { getCurrency } from "@/lib/get-currency"
import { RatesView } from "./rates-view"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Hire rate cards",
  description: "Hire rate cards for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function HireRatesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const industry = undefined /* Not filtered by the industry selector: this list covers the whole business. */
  const [rates, assets, currency] = await Promise.all([listHireRates(undefined, industry), manager ? listAssets({ status: "active", industry }) : Promise.resolve([]), getCurrency()])
  return (
    <>
      <Header title="Hire rate cards" />
      <main className="g-main hcx-main">
        <RatesView key={industry ?? "all"} rates={rates} currency={currency} manager={manager} initialEdit={edit}
          assets={assets.map(a => ({ id: a.id, label: `${a.permanent_code} · ${a.name}`, hours: ["engine_hours", "hydraulic_hours", "flight_hours"].includes(a.meter_type) }))} />
      </main>
    </>
  )
}
