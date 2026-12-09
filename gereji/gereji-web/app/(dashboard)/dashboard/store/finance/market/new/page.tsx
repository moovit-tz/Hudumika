import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listCustomers } from "@/lib/data/customers"
import { ASSET_CLASSES } from "@/lib/data/finance-market"
import { NewApplicationForm } from "./new-application"

export const metadata = { title: "New finance application" }

export default async function NewMarketApplicationPage() {
  const customers = await listCustomers()
  return (
    <>
      <Header title="New application" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/store/finance/market" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Marketplace</Link>
          <h1 className="jc-page-title">New finance application</h1>
          <p className="jc-page-sub">Saved as a draft. Nothing reaches a lender until you add documents, choose lenders and record the customer&apos;s consent.</p>
        </div></div></div>
        <NewApplicationForm customers={customers.map(c => ({ id: c.id, name: c.name }))} assetClasses={[...ASSET_CLASSES]} />
      </main>
    </>
  )
}
