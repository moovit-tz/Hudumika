import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getHireContract, HIRE_STATUS, BASIS_LABEL, ROUNDING_LABEL } from "@/lib/data/hire"
import { getMoneyAccounts } from "@/lib/data/financing"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { HireActions } from "./hire-actions"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Hire contract",
  description: "Hire contract for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})
const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—")
const EVENT: Record<string, string> = {
  reserved: "Reserved", extended: "Extended", deposit_received: "Deposit received", out: "Went out", returned: "Returned", damage_assessed: "Damage assessed",
  invoiced: "Invoiced", deposit_applied: "Deposit applied to the invoice", deposit_refunded: "Deposit refunded", cancelled: "Cancelled",
}

export default async function HireContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const data = await getHireContract(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!data) notFound()
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const { contract: c, asset, customer, events, invoice, charges } = data
  const money = (n: number) => formatCurrency(n, c.currency)
  const accounts = ["reserved", "out", "returned"].includes(c.status) ? (await getMoneyAccounts()).accounts : []
  const priced = charges && !("error" in charges) ? charges : null
  const unit = c.basis === "day" ? "day" : "hour"

  return (
    <>
      <Header title={c.contract_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/hire" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Hire</Link>
          <h2 className="jc-page-title">{c.contract_number} · {asset.name}</h2>
          <p className="jc-page-sub">{customer.name}{customer.phone ? ` · ${customer.phone}` : ""} · <span className={`g-badge ${HIRE_STATUS[c.status]?.[1] ?? "g-badge-gray"}`}>{HIRE_STATUS[c.status]?.[0] ?? c.status}</span>
            {c.status === "out" && new Date(c.agreed_end) < new Date() && <span className="g-badge g-badge-red" style={{ marginLeft: 6 }}>Overdue since {dt(c.agreed_end)}</span>}</p>
        </div>
        {c.status === "reserved" && <div className="jc-page-actions"><Link href={`/dashboard/hire/${c.id}/edit`} className="g-btn g-btn-outline">Edit reservation</Link></div>}
        </div></div>

        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, minWidth: 0, alignContent: "start" }}>
            <HireActions id={c.id} status={c.status} basis={c.basis} currency={c.currency} agreedEnd={c.agreed_end} manager={manager} accounts={accounts}
              depositDue={Math.max(0, c.deposit_required - c.deposit_held)} meter={asset.current_meter} />

            {(c.status === "returned" || c.status === "settled") && priced && (
              <section className="g-card" aria-labelledby="h-c" style={{ minWidth: 0 }}>
                <div className="g-card-header"><h2 id="h-c">Charges</h2>{priced.total != null && <strong>{money(priced.total)}</strong>}</div>
                <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                  <thead><tr><th>Item</th><th style={{ textAlign: "right" }}>Units</th><th style={{ textAlign: "right" }}>Rate</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
                  <tbody>
                    {priced.lines.map((l, i) => <tr key={i}><td>{l.kind === "late" ? "Late return" : "Hire"}<div className="g-td-sm">{l.explanation}</div></td><td style={{ textAlign: "right" }}>{l.units} {l.unit}</td><td style={{ textAlign: "right" }}>{money(l.rate)}</td><td style={{ textAlign: "right" }}>{money(l.amount)}</td></tr>)}
                    {priced.damage.map(d => <tr key={d.id}><td>Damage: {d.description}<div className="g-td-sm">{d.decision === "waive" ? `Waived${d.reason ? `: ${d.reason}` : ""}` : "Charged"}</div></td><td /><td /><td style={{ textAlign: "right" }}>{d.decision === "waive" ? <s>{money(Number(d.amount))}</s> : money(Number(d.amount))}</td></tr>)}
                  </tbody>
                </table></div>
                {c.status === "returned" && <p className="g-td-sm" style={{ padding: "0 16px 12px", margin: 0 }}>Before tax. Settling issues one invoice with the workspace&apos;s sales tax, applies the deposit to it and refunds what&apos;s left.</p>}
              </section>
            )}
            {charges && "error" in charges && <div className="g-alert" role="alert">{charges.error}</div>}

            <section className="g-card" aria-labelledby="h-e">
              <div className="g-card-header"><h2 id="h-e">History</h2><span className="g-td-muted">Kept permanently{manager ? <> · <a href={`/api/audit-export?kind=hire&id=${c.id}`}>Audit export (CSV)</a></> : null}</span></div>
              <ol style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 8 }}>
                {events.map((e, i) => (
                  <li key={i} style={{ display: "flex", gap: 10, justifyContent: "space-between", flexWrap: "wrap", borderBottom: "1px solid var(--g-border)", paddingBottom: 8 }}>
                    <span><strong>{EVENT[e.kind] ?? e.kind}</strong>{e.amount != null ? ` · ${money(e.amount)}` : ""}
                      {typeof e.detail.reason === "string" && <span className="g-td-sm"> · {e.detail.reason}</span>}
                      {typeof e.detail.description === "string" && <span className="g-td-sm"> · {e.detail.description}</span>}
                      {typeof e.detail.condition === "string" && e.detail.condition && <span className="g-td-sm"> · {e.detail.condition}</span>}
                      {e.journal_id && <span className="g-td-sm"> · posted to the ledger</span>}</span>
                    <span className="g-td-sm">{dt(e.created_at)}{e.actor_name ? ` · ${e.actor_name}` : ""}</span>
                  </li>))}
              </ol>
            </section>
          </div>

          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <section className="g-card" aria-labelledby="h-t">
              <div className="g-card-header"><h2 id="h-t">Terms</h2></div>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">Unit</span><span className="ins-dr-v"><Link href={`/dashboard/assets/${asset.id}`}>{asset.permanent_code} · {asset.name}</Link></span></div>
                <div className="ins-dr"><span className="ins-dr-k">Charged</span><span className="ins-dr-v">{BASIS_LABEL[c.basis]} · {money(c.rate)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Minimum</span><span className="ins-dr-v">{c.minimum_units > 0 ? `${c.minimum_units} ${unit}s` : "None"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Part {unit}s</span><span className="ins-dr-v">{ROUNDING_LABEL[c.rounding]}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Late</span><span className="ins-dr-v">{money(c.late_rate)} per {unit} after {c.grace_minutes} min</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Agreed</span><span className="ins-dr-v">{dt(c.agreed_start)} → {dt(c.agreed_end)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Out</span><span className="ins-dr-v">{dt(c.out_at)}{c.out_meter != null ? ` · meter ${c.out_meter}` : ""}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Returned</span><span className="ins-dr-v">{dt(c.returned_at)}{c.return_meter != null ? ` · meter ${c.return_meter}` : ""}</span></div>
              </div>
            </section>
            <section className="g-card" aria-labelledby="h-d">
              <div className="g-card-header"><h2 id="h-d">Deposit</h2></div>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">Required</span><span className="ins-dr-v">{money(c.deposit_required)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Held</span><span className="ins-dr-v">{money(c.deposit_held - c.deposit_applied - c.deposit_refunded)}</span></div>
                {c.deposit_applied > 0 && <div className="ins-dr"><span className="ins-dr-k">Applied to invoice</span><span className="ins-dr-v">{money(c.deposit_applied)}</span></div>}
                {c.deposit_refunded > 0 && <div className="ins-dr"><span className="ins-dr-k">Refunded</span><span className="ins-dr-v">{money(c.deposit_refunded)}</span></div>}
              </div>
            </section>
            {invoice && (
              <section className="g-card" aria-labelledby="h-i">
                <div className="g-card-header"><h2 id="h-i">Invoice</h2></div>
                <div className="ins-detail-rows">
                  <div className="ins-dr"><span className="ins-dr-k">Number</span><span className="ins-dr-v"><Link href={`/dashboard/invoices/${invoice.id}`}>{invoice.invoice_number}</Link></span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Total</span><span className="ins-dr-v">{c.charge_total != null ? money(c.charge_total) : "—"}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Received</span><span className="ins-dr-v">{money(invoice.received)}</span></div>
                  <div className="ins-dr"><span className="ins-dr-k">Status</span><span className="ins-dr-v">{invoice.status}</span></div>
                </div>
                {invoice.status !== "Paid" && <p className="g-td-sm" style={{ padding: "0 16px 12px", margin: 0 }}>Take the rest on the invoice, in one payment or several.</p>}
              </section>
            )}
          </aside>
        </div>
      </main>
    </>
  )
}
