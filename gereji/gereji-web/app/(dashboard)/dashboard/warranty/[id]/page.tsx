import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getWarrantyClaim, WARRANTY_STATUS } from "@/lib/data/warranty"
import { getMoneyAccounts } from "@/lib/data/financing"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { ClaimActions } from "./claim-actions"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Warranty claim",
  description: "Warranty claim workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
const d = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—")

export default async function WarrantyClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const c = await getWarrantyClaim(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!c) notFound()
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const money = (n: number | string | null) => (n == null ? "—" : formatCurrency(Number(n), c.currency))
  const canSettle = manager && ["approved", "partially_approved"].includes(c.status)
  const accounts = canSettle ? (await getMoneyAccounts()).accounts : []
  return (
    <>
      <Header title={c.claim_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/warranty" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Warranty</Link>
          {["submitted", "under_review"].includes(c.status) && (
            <div style={{ marginBottom: 10 }}><DeleteRecordButton endpoint={`/api/warranty/${c.id}/review`} method="PATCH" body={{ status: "withdrawn" }} askReason reasonField="notes" label="Withdraw" confirmText="Withdraw this warranty claim? It is kept as withdrawn." /></div>
          )}
          <h2 className="jc-page-title">{c.claim_number}</h2>
          <p className="jc-page-sub">{c.description} · <span className={`g-badge ${WARRANTY_STATUS[c.status][1]}`}>{WARRANTY_STATUS[c.status][0]}</span></p>
        </div></div></div>
        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
            {manager && <ClaimActions id={c.id} status={c.status} claimed={Number(c.claimed_amount)} approved={c.approved_amount == null ? null : Number(c.approved_amount)} currency={c.currency} accounts={accounts} />}
            {c.status === "settled" && (
              <section className="g-card" aria-labelledby="w-r">
                <div className="g-card-header"><h2 id="w-r">Recovery</h2></div>
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Recovered</span><span className="ins-dr-v"><strong>{money(c.recovered_amount)}</strong> on {d(c.recovered_on)}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Into</span><span className="ins-dr-v">{c.recovered_into ?? "—"}{c.recovery_reference ? ` · ${c.recovery_reference}` : ""}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Books</span><span className="ins-dr-v">{c.recovery_journal_id ? "Posted: cash in, direct costs reduced" : "Settled before recoveries were posted"}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Service record</span><span className="ins-dr-v">{c.recovery_asset_cost_id ? "Lifetime cost reduced in the vehicle's service record" : "Not in your own fleet, so no service record to update"}</span></div>
                </div>
              </section>)}
          </div>
          <aside>
            <section className="g-card" aria-labelledby="w-d">
              <div className="g-card-header"><h2 id="w-d">Claim</h2></div>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">Covers</span><span className="ins-dr-v">{c.claim_type === "both" ? "Parts and labour" : c.claim_type === "parts" ? "Parts" : "Labour"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Claimed from</span><span className="ins-dr-v">{c.supplier_name ?? "—"}{c.supplier_ref ? ` · ${c.supplier_ref}` : ""}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Claimed</span><span className="ins-dr-v">{money(c.claimed_amount)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Approved</span><span className="ins-dr-v">{money(c.approved_amount)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Warranty</span><span className="ins-dr-v">{d(c.warranty_start)} → {d(c.warranty_end)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Raised</span><span className="ins-dr-v">{d(c.created_at)}</span></div>
                {c.job_card_id && <div className="ins-dr"><span className="ins-dr-k">Job card</span><span className="ins-dr-v"><Link href={`/dashboard/jobcards/${c.job_card_id}`}>Open</Link></span></div>}
                {c.notes && <div className="ins-dr"><span className="ins-dr-k">Notes</span><span className="ins-dr-v">{c.notes}</span></div>}
              </div>
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
