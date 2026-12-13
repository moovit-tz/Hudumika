import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listHireRates } from "@/lib/data/hire"
import { listCustomers } from "@/lib/data/customers"
import { NewHireForm } from "./new-hire-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "New hire",
  description: "New hire for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function NewHirePage({ searchParams }: { searchParams: Promise<{ asset?: string }> }) {
  const { asset } = await searchParams
  const [rates, customers] = await Promise.all([listHireRates(), listCustomers()])
  return (
    <>
      <Header title="New hire" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/hire" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Hire</Link>
          <h2 className="jc-page-title">New <span className="jc-page-title-accent">hire</span></h2>
          <p className="jc-page-sub">Reserve a unit for an agreed period. The unit can&apos;t be booked twice for the same time.</p>
        </div></div></div>
        {rates.length === 0
          ? <div className="g-card g-empty"><div className="g-empty-title">No unit has a hire rate yet</div><p className="g-empty-desc"><Link href="/dashboard/hire/rates">Set a rate card</Link> first.</p></div>
          : <NewHireForm rates={rates} customers={customers.map(c => ({ id: c.id, name: c.name }))} preselect={asset} />}
      </main>
    </>
  )
}
