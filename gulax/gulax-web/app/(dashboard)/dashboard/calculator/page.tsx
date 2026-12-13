import { Header } from "@/components/layout/header"
import { getSettings } from "@/lib/data/settings"
import { QuickCalculator } from "./quick-calculator"
import { getWorkspace } from "@/lib/data/workspace"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Quote calculator",
  description: "Price a job from services, spare parts and tool hire, then show the customer how to pay it over time.",
  index: false,
})

export default async function CalculatorPage() {
  const [settings, ws] = await Promise.all([getSettings().catch(() => null), getWorkspace().catch(() => null)])
  const tax = settings?.sales_tax ?? null
  return (
    <>
      <Header title="Quote calculator" />
      <main className="g-main qc-main">
        <QuickCalculator taxPct={tax?.rate ?? null} taxCode={tax?.code ?? null} workshop={ws?.company?.name ?? "Workshop"} />
      </main>
    </>
  )
}
