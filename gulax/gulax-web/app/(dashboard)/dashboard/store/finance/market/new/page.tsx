import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listCustomers } from "@/lib/data/customers"
import { ASSET_CLASSES } from "@/lib/data/finance-market"
import { NewApplicationForm } from "./new-application"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "New finance application",
  description: "New finance application workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

export default async function NewMarketApplicationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [customers, sp] = await Promise.all([listCustomers(), searchParams])
  // From the quote calculator's "Apply to a lender": start with its amounts (all still editable).
  const num = (v?: string) => (v && /^\d+(\.\d+)?$/.test(v) ? v : undefined)
  const defaults = { cash_price: num(sp.cash_price), deposit: num(sp.deposit), term: num(sp.term) && Number(sp.term) <= 360 ? sp.term : undefined,
    currency: sp.currency && /^[A-Za-z]{3}$/.test(sp.currency) ? sp.currency.toUpperCase() : undefined }
  return (
    <>
      <Header title="New application" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/store/finance/market" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Marketplace</Link>
          <h2 className="jc-page-title">New finance application</h2>
          <p className="jc-page-sub">Saved as a draft. Nothing reaches a lender until you add documents, choose lenders and record the customer&apos;s consent.</p>
        </div></div></div>
        <NewApplicationForm customers={customers.map(c => ({ id: c.id, name: c.name }))} assetClasses={[...ASSET_CLASSES]} defaults={defaults} />
      </main>
    </>
  )
}
