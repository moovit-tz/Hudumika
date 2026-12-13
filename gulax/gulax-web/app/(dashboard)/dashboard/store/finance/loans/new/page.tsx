import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listCustomers } from "@/lib/data/customers"
import { listAssets } from "@/lib/data/assets"
import { NewLoanForm } from "./new-loan-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "New finance application",
  description: "New finance application workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

export default async function NewLoanPage() {
  const [customers, assets] = await Promise.all([listCustomers(), listAssets({ status: "active" }).catch(() => [])])
  return (
    <>
      <Header title="New application" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Applications</Link>
          <h2 className="jc-page-title">New finance application</h2>
          <p className="jc-page-sub">The repayment schedule is worked out as you type. A manager other than you approves it.</p>
        </div></div></div>
        <NewLoanForm customers={customers.map(c => ({ id: c.id, name: c.name }))} assets={assets.map(a => ({ id: a.id, label: `${a.permanent_code} · ${a.name}${a.registration_or_hull ? ` (${a.registration_or_hull})` : ""}`, name: a.name }))} />
      </main>
    </>
  )
}
