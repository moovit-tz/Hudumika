import { Header } from "@/components/layout/header"
import { getSettings } from "@/lib/data/settings"
import { QuickCalculator } from "./quick-calculator"

export const metadata = { title: "Quick calculator" }

export default async function CalculatorPage() {
  const settings = await getSettings().catch(() => null)
  const tax = settings?.sales_tax ?? null
  return (
    <>
      <Header title="Quick calculator" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h1 className="jc-page-title">Quick <span className="jc-page-title-accent">calculator</span></h1>
          <p className="jc-page-sub">Price a job over the counter or on the phone: parts at today&apos;s catalogue price, labour and sublet work. Nothing is saved until you turn it into an estimate for a vehicle, which then keeps those prices.</p>
        </div></div></div>
        <QuickCalculator taxPct={tax?.rate ?? null} taxCode={tax?.code ?? null} />
      </main>
    </>
  )
}
