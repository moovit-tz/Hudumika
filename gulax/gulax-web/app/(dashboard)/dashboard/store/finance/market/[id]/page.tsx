import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { HudumikaError, hudumika } from "@/lib/hudumika/client"
import { getApplication, APP_STATUS, STAGE_LABEL, DOC_LABEL, type Offer } from "@/lib/data/finance-market"
import { getMoneyAccounts } from "@/lib/data/financing"
import { listInvoices } from "@/lib/data/invoices"
import { formatCurrency } from "@/lib/utils"
import { AddDocument, SubmitToLenders, Withdraw, RespondToLender, LenderDecision, MakeOffer, OfferButtons, DealerAgreementSteps, LenderAgreementSteps } from "./actions"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance application",
  description: "Finance application workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

type LoanView = { loan: { id: string; loan_number: string; status: string }; balances: { principal_outstanding: number; arrears: number; overdue_instalments: number; payoff_today: number } }

const EVENT: Record<string, string> = {
  application_drafted: "Application drafted", sent_to_lender: "Sent to a lender", review_started: "Lender started reviewing", information_requested: "Lender asked for more",
  information_provided: "Dealer answered the lender", declined: "Lender declined", offer_indicative: "Indicative terms given", offer_approved: "Approved offer made",
  offer_withdrawn: "Offer withdrawn", offer_accepted: "Offer accepted: agreement created", deposit_recorded: "Deposit recorded", insurance_recorded: "Insurance recorded",
  conditions_met: "Lender confirmed the conditions", disbursed: "Lender paid out", disbursement_error: "Payout error", disbursement_failed: "Payout failed",
  dealer_received: "Dealer received the money", handed_over: "Vehicle handed over", repaying: "Repaying", paid_off: "Loan paid off", collateral_released: "Ownership released",
  withdrawn: "Application withdrawn",
}

function OfferCard({ o, children }: { o: Offer; children?: React.ReactNode }) {
  const money = (v: number) => formatCurrency(v, o.currency)
  return (
    <div className="g-card" style={{ padding: 14, display: "grid", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong>{o.kind === "approved" ? "Approved offer" : "Indicative terms"} · v{o.version}</strong>
        <span className={`g-badge ${o.status === "open" ? "g-badge-green" : o.status === "accepted" ? "g-badge-blue" : "g-badge-gray"}`}>{o.status}</span>
      </div>
      <div className="ins-detail-rows">
        <div className="ins-dr"><span className="ins-dr-k">Financed</span><span className="ins-dr-v g-mono">{money(o.amount_financed)} over {o.term_months} months</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Rate</span><span className="ins-dr-v">{o.rate_pct}% {o.rate_method === "flat" ? "flat" : "reducing balance"}, {o.frequency}</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Instalment</span><span className="ins-dr-v g-mono">{money(o.instalment)}{o.balloon > 0 ? ` + final balloon ${money(o.balloon)}` : ""}</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Fees · interest</span><span className="ins-dr-v g-mono">{money(o.fees)} · {money(o.total_interest)}</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Total repayable</span><span className="ins-dr-v g-mono"><strong>{money(o.total_repayment)}</strong></span></div>
        <div className="ins-dr"><span className="ins-dr-k">Valid until</span><span className="ins-dr-v">{new Date(o.valid_until).toLocaleDateString()}</span></div>
      </div>
      {o.conditions && o.conditions.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }} className="g-td-sm">{o.conditions.map((c, i) => <li key={i}>{c}</li>)}</ul>}
      {children}
    </div>
  )
}

export default async function MarketApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const d = await getApplication(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!d) notFound()
  const a = d.application, dealer = d.viewer === "dealer", g = d.agreement
  const money = (v: number) => formatCurrency(v, a.currency)
  const live = g && !["cancelled", "disbursement_failed"].includes(g.stage)
  const [accounts, invoices, loan] = await Promise.all([
    !dealer && live ? getMoneyAccounts().then(r => r.accounts).catch(() => []) : Promise.resolve([]),
    dealer && live ? listInvoices({ customerId: a.customer_id }).catch(() => []) : Promise.resolve([]),
    !dealer && g?.lender_loan_id ? hudumika.get<LoanView>(`/v1/gulax/finance-market/agreements/${g.id}/loan`).catch(() => null) : Promise.resolve(null),
  ])
  const open = !["withdrawn", "expired", "closed"].includes(a.status)
  return (
    <>
      <Header title={a.application_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <Link href="/dashboard/store/finance/market" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Marketplace</Link>
            <h2 className="jc-page-title">{a.application_number} <span className={`g-badge ${APP_STATUS[a.status]?.[1] ?? "g-badge-gray"}`} style={{ verticalAlign: "middle" }}>{APP_STATUS[a.status]?.[0] ?? a.status}</span></h2>
            <p className="jc-page-sub">{a.applicant_name} · {a.vehicle_description}{a.vehicle_identifier ? ` (${a.vehicle_identifier})` : ""} · you are the {dealer ? "dealer" : "lender"}
              {d.next_actor && <> · waiting on <strong>{d.next_actor === d.viewer ? "you" : d.next_actor}</strong></>}</p>
          </div>
          {dealer && open && !live && <div className="jc-page-actions"><Withdraw id={a.id} /></div>}
        </div></div>

        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
          <section className="g-card" aria-labelledby="fa-deal">
            <div className="g-card-header"><h2 id="fa-deal">The purchase</h2></div>
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Cash price</span><span className="ins-dr-v g-mono">{money(a.cash_price)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Deposit</span><span className="ins-dr-v g-mono">{money(a.deposit)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">To finance</span><span className="ins-dr-v g-mono"><strong>{money(a.requested_amount)}</strong> over {a.requested_term_months} months</span></div>
              {a.monthly_income != null && <div className="ins-dr"><span className="ins-dr-k">Monthly income</span><span className="ins-dr-v g-mono">{money(Number(a.monthly_income))}</span></div>}
              {a.employment && <div className="ins-dr"><span className="ins-dr-k">Employment</span><span className="ins-dr-v">{a.employment}</span></div>}
              {a.applicant_id_number && <div className="ins-dr"><span className="ins-dr-k">National ID</span><span className="ins-dr-v g-mono">{a.applicant_id_number}</span></div>}
              {a.guarantor_name && <div className="ins-dr"><span className="ins-dr-k">Guarantor</span><span className="ins-dr-v">{a.guarantor_name}{a.guarantor_phone ? ` · ${a.guarantor_phone}` : ""}</span></div>}
              {a.consent_given_at && <div className="ins-dr"><span className="ins-dr-k">Customer consent</span><span className="ins-dr-v g-td-sm">{new Date(a.consent_given_at).toLocaleString()} ({a.consent_text_version})</span></div>}
            </div>
          </section>

          <section className="g-card" aria-labelledby="fa-docs">
            <div className="g-card-header"><h2 id="fa-docs">Documents</h2></div>
            {d.documents.length === 0 ? <p className="g-td-sm" style={{ padding: "0 16px" }}>{dealer ? "None yet." : "The customer has not shared any documents with you."}</p> : (
              <div className="ins-detail-rows">{d.documents.map(doc => (
                <div key={doc.id} className="ins-dr"><span className="ins-dr-k">{DOC_LABEL[doc.kind] ?? doc.kind}</span><span className="ins-dr-v g-td-sm">{doc.file_name} · <span className="g-mono">{doc.file_ref}</span></span></div>))}</div>)}
            {dealer && open && <div style={{ padding: 16 }}><AddDocument id={a.id} /></div>}
          </section>
        </div>

        {dealer && (a.status === "draft" || (a.status === "submitted" && !live)) && (
          <section className="g-card" aria-labelledby="fa-send" style={{ marginTop: 16 }}>
            <div className="g-card-header"><h2 id="fa-send">{a.status === "draft" ? "Send to lenders" : "Send to more lenders"}</h2></div>
            <div style={{ padding: 16 }}><SubmitToLenders app={{ id: a.id, asset_class: a.asset_class, cash_price: a.cash_price, deposit: a.deposit, term: a.requested_term_months, currency: a.currency }}
              documents={d.documents.map(x => x.kind)} /></div>
          </section>
        )}

        {d.shares.length > 0 && (
          <section aria-labelledby="fa-lenders" style={{ marginTop: 16, display: "grid", gap: 12 }}>
            <h2 id="fa-lenders" style={{ margin: 0 }}>{dealer ? "Lenders and their offers" : "Your decision"}</h2>
            {d.shares.map(s => {
              const offers = d.offers.filter(o => o.share_id === s.id)
              return (
                <div key={s.id} className="g-card" style={{ padding: 16, display: "grid", gap: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <strong>{s.lender_name ?? "Lender"} · {s.product_name} v{s.product_version}</strong>
                    <span className="g-badge g-badge-gray">{s.status.replace(/_/g, " ")}</span>
                  </div>
                  <div className="g-td-sm">Documents shared: {s.document_kinds.length ? s.document_kinds.map(k => DOC_LABEL[k] ?? k).join(", ") : "none"}</div>
                  {s.info_request && <div className="g-alert" role="note"><strong>Lender asked:</strong> {s.info_request}</div>}
                  {s.decision_note && <div className="g-td-sm"><strong>Note:</strong> {s.decision_note}</div>}
                  {dealer && s.status === "info_requested" && <RespondToLender shareId={s.id} />}
                  {!dealer && !live && !["declined", "withdrawn", "expired"].includes(s.status) && <LenderDecision shareId={s.id} status={s.status} />}
                  {offers.length > 0 && <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>{offers.map(o => (
                    <OfferCard key={o.id} o={o}>{o.status === "open" && !live && <OfferButtons offer={{ id: o.id, kind: o.kind }} viewer={d.viewer} total={formatCurrency(o.total_repayment, o.currency)} />}</OfferCard>))}</div>}
                  {!dealer && !live && !["declined", "withdrawn", "expired"].includes(s.status) && <MakeOffer shareId={s.id} requested={a.requested_amount} term={a.requested_term_months} />}
                </div>
              )
            })}
          </section>
        )}

        {g && (
          <section className="g-card" aria-labelledby="fa-agr" style={{ marginTop: 16 }}>
            <div className="g-card-header"><h2 id="fa-agr">Agreement {g.agreement_number}: {STAGE_LABEL[g.stage] ?? g.stage}</h2></div>
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Deposit</span><span className="ins-dr-v">{g.deposit_evidence ?? "Not yet confirmed"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Insurance</span><span className="ins-dr-v">{g.insurance_evidence ? `${g.insurance_evidence.insurer} ${g.insurance_evidence.policy_number}, to ${g.insurance_evidence.valid_to}` : "Not yet confirmed"}</span></div>
              {g.disbursement_reference && <div className="ins-dr"><span className="ins-dr-k">Payout reference</span><span className="ins-dr-v g-mono">{g.disbursement_reference}</span></div>}
              {g.dealer_received_at && <div className="ins-dr"><span className="ins-dr-k">Dealer received</span><span className="ins-dr-v">{new Date(g.dealer_received_at).toLocaleString()}</span></div>}
              {g.handed_over_at && <div className="ins-dr"><span className="ins-dr-k">Handed over</span><span className="ins-dr-v">{new Date(g.handed_over_at).toLocaleString()}</span></div>}
              {g.released_at && <div className="ins-dr"><span className="ins-dr-k">Ownership released</span><span className="ins-dr-v">{new Date(g.released_at).toLocaleString()}</span></div>}
            </div>
            {loan && (
              <div className="ins-detail-rows" style={{ borderTop: "1px solid var(--line, #e0ded7)" }}>
                <div className="ins-dr"><span className="ins-dr-k">Loan in your books</span><span className="ins-dr-v"><Link href={`/dashboard/store/finance/loans/${loan.loan.id}`} className="g-mono">{loan.loan.loan_number}</Link> · {loan.loan.status}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Principal outstanding</span><span className="ins-dr-v g-mono">{money(loan.balances.principal_outstanding)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Arrears</span><span className="ins-dr-v g-mono">{money(loan.balances.arrears)}{loan.balances.overdue_instalments ? ` (${loan.balances.overdue_instalments} instalments)` : ""}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Settles today for</span><span className="ins-dr-v g-mono">{money(loan.balances.payoff_today)}</span></div>
              </div>
            )}
            <div style={{ padding: 16 }}>
              {dealer
                ? <DealerAgreementSteps g={{ id: g.id, stage: g.stage, deposit: !!g.deposit_evidence, insurance: !!g.insurance_evidence }}
                    invoices={invoices.filter(i => i.balance > 0 || g.stage !== "disbursed").map(i => ({ id: i.id, label: `${i.number} · ${formatCurrency(i.balance, i.currency)} due` }))} />
                : <LenderAgreementSteps g={{ id: g.id, stage: g.stage, deposit: !!g.deposit_evidence, insurance: !!g.insurance_evidence }} accounts={accounts} />}
            </div>
          </section>
        )}

        <section className="g-card" aria-labelledby="fa-log" style={{ marginTop: 16 }}>
          <div className="g-card-header"><h2 id="fa-log">History</h2></div>
          <ol className="ins-detail-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.events.map((e, i) => (
            <li key={i} className="ins-dr"><span className="ins-dr-k">{EVENT[e.kind] ?? e.kind.replace(/_/g, " ")}</span><span className="ins-dr-v g-td-sm">{new Date(e.created_at).toLocaleString()}</span></li>))}</ol>
        </section>
      </main>
    </>
  )
}
