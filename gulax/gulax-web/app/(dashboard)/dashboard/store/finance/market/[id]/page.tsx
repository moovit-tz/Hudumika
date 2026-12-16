import Link from "next/link"
import { notFound } from "next/navigation"
import { BarChart3 } from "lucide-react"
import { Header } from "@/components/layout/header"
import { HudumikaError, hudumika } from "@/lib/hudumika/client"
import { getApplication, APP_STATUS, STAGE_LABEL, DOC_LABEL, type Offer } from "@/lib/data/finance-market"
import { getMoneyAccounts } from "@/lib/data/financing"
import { listInvoices } from "@/lib/data/invoices"
import { formatCurrency } from "@/lib/utils"
import { AddDocument, SubmitToLenders, Withdraw, RespondToLender, LenderDecision, MakeOffer, OfferButtons, DealerAgreementSteps, LenderAgreementSteps } from "./actions"
import { DeskEmpty, DeskHead, DeskPanels } from "@/components/market/desk"
import { OfferTile, PopupButton } from "@/components/market/offer-tile"
import { initialCap } from "@/components/market/options"
import { businessHome } from "@/lib/business"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance application",
  description: "Finance application workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

type LoanView = { loan: { id: string; loan_number: string; status: string }; balances: { principal_outstanding: number; arrears: number; overdue_instalments: number; payoff_today: number } }

type SalesView = { period_start: string; period_end: string; currency: string; gross_sales: number; net_settled_sales: number; refunds_total: number; outstanding_receivables: number; channel_breakdown: Record<string, { gross: number; sales: number }>; data_gaps: string[] }

const EVENT: Record<string, string> = {
  application_drafted: "Application drafted", sent_to_lender: "Sent to a lender", review_started: "Lender started reviewing", information_requested: "Lender asked for more",
  information_provided: "Dealer answered the lender", declined: "Lender declined", offer_indicative: "Indicative terms given", offer_approved: "Approved offer made",
  offer_withdrawn: "Offer withdrawn", offer_accepted: "Offer accepted: agreement created", deposit_recorded: "Deposit recorded", insurance_recorded: "Insurance recorded",
  conditions_met: "Lender confirmed the conditions", disbursed: "Lender paid out", disbursement_error: "Payout error", disbursement_failed: "Payout failed",
  dealer_received: "Dealer received the money", handed_over: "Vehicle handed over", repaying: "Repaying", paid_off: "Loan paid off", collateral_released: "Ownership released",
  withdrawn: "Application withdrawn",
}

const SHARE: Record<string, [string, string]> = {
  received: ["Waiting for review", "g-badge-yellow"], in_review: ["In review", "g-badge-blue"], info_requested: ["Asked a question", "g-badge-yellow"], conditionally_approved: ["Offer made", "g-badge-blue"],
  declined: ["Declined", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}

/** A lender's offer as the parts of a tile. */
function offerTile(o: Offer) {
  const money = (v: number) => formatCurrency(v, o.currency)
  return {
    price: money(o.instalment), unit: `${o.frequency === "weekly" ? "a week" : "a month"}${o.kind === "indicative" ? ", not final" : ""}`,
    facts: [["Loan", money(o.amount_financed)], ["Months", String(o.term_months)], ["Interest a year", `${o.rate_pct}%`]] as [string, string][],
    more: [["You repay in total", money(o.total_repayment)], ["Interest", `${money(o.total_interest)}, ${o.rate_method === "flat" ? "flat" : "on the balance left"}`], ["Fees", money(o.fees)], ["Last payment", money(o.balloon > 0 ? o.balloon : o.instalment)],
      ["Valid until", new Date(o.valid_until).toLocaleDateString("en-GB")], ["Offer", o.status === "open" ? "Open" : initialCap(o.status)]] as [string, string][],
    lists: [{ title: "Conditions", items: o.conditions ?? [] }],
  }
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
  // A business borrowing for itself has no separate customer.
  const own = a.applicant_type === "tenant_business"
  const sales = !dealer && a.sales_summary_id ? await hudumika.get<{ summary: SalesView }>(`/v1/gulax/finance-market/lender/sales-summaries/${a.sales_summary_id}`).then(r => r.summary).catch(() => null) : null
  const open = !["withdrawn", "expired", "closed"].includes(a.status)
  const canSend = dealer && (a.status === "draft" || (a.status === "submitted" && !live))
  const label = APP_STATUS[a.status]
  const panels = [
    { v: "deal", l: own ? "What it is for" : "The purchase", node: <div className="mkt-cols">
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
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mkt-art" src="/work-areas/finance.webp" width={400} height={300} alt="" />
      </div> },
    ...(sales ? [{ v: "sales", l: "Sales record", node: <div className="mkt-cols">
            <dl className="mkt-detail mkt-box">
              <div><dt>Period</dt><dd>{new Date(sales.period_start).toLocaleDateString("en-GB")} to {new Date(sales.period_end).toLocaleDateString("en-GB")}</dd></div>
              <div><dt>Sold</dt><dd>{money(Number(sales.gross_sales))}</dd></div><div><dt>Paid to them</dt><dd>{money(Number(sales.net_settled_sales))}</dd></div>
              <div><dt>Refunded</dt><dd>{money(Number(sales.refunds_total))}</dd></div><div><dt>Still owed to them</dt><dd>{money(Number(sales.outstanding_receivables))}</dd></div>
              {Object.entries(sales.channel_breakdown ?? {}).map(([k, v]) => <div key={k}><dt>{initialCap(k)} ({v.sales} sales)</dt><dd>{money(Number(v.gross))}</dd></div>)}
            </dl>
            <div className="mkt-box"><strong><BarChart3 size={15} style={{ verticalAlign: -2 }} /> Counted from the sales they recorded in Gulax</strong>
              {sales.data_gaps?.length > 0 && <ul className="mkt-list">{sales.data_gaps.map(g => <li key={g}>{g}</li>)}</ul>}</div>
      </div> }] : []),
    { v: "docs", l: "Papers", n: d.documents.length, node: <div className="mkt-stack">
            {d.documents.length === 0 ? <p className="g-td-sm" >{dealer ? "None yet." : "The customer has not shared any documents with you."}</p> : (
              <div className="ins-detail-rows">{d.documents.map(doc => (
                <div key={doc.id} className="ins-dr"><span className="ins-dr-k">{DOC_LABEL[doc.kind] ?? doc.kind}</span><span className="ins-dr-v g-td-sm">{doc.file_name} · <span className="g-mono">{doc.file_ref}</span></span></div>))}</div>)}
            {dealer && open && <div><AddDocument id={a.id} /></div>}
      </div> },
    ...(d.shares.length > 0 || canSend ? [{ v: "offers", l: dealer ? "Lenders and offers" : "Your decision", n: d.offers.filter(o => o.status === "open").length, node: <div className="mkt-stack">
            <div className="mkt-offers">{d.shares.map(s => {
              const offers = d.offers.filter(o => o.share_id === s.id).sort((x, y) => y.version - x.version)
              const o = offers.find(x => x.status === "accepted") ?? offers.find(x => x.status === "open") ?? offers[0]
              const can = !live && !["declined", "withdrawn", "expired"].includes(s.status)
              return (
                <OfferTile key={s.id} name={dealer ? s.lender_name ?? "Lender" : a.applicant_name} sub={s.product_name ?? "Loan"} badge={SHARE[s.status] ?? [initialCap(s.status), "g-badge-gray"]}
                  {...(o ? offerTile(o) : { waiting: can ? (dealer ? "Their offer will show here" : "No offer yet") : "No offer" })}
                  notes={[...(s.info_request && s.status === "info_requested" ? [["Question:", s.info_request] as [string, string]] : []), ...(s.decision_note ? [["Note:", s.decision_note] as [string, string]] : []),
                    ...(!dealer && s.document_kinds.length ? [["You may read:", s.document_kinds.map(k => DOC_LABEL[k] ?? k).join(", ")] as [string, string]] : [])]}>
                  {dealer && s.status === "info_requested" && <RespondToLender shareId={s.id} />}
                  {o?.status === "open" && !live && <OfferButtons own={own} offer={{ id: o.id, kind: o.kind }} viewer={d.viewer} total={formatCurrency(o.total_repayment, o.currency)} />}
                  {!dealer && can && <LenderDecision shareId={s.id} status={s.status} />}
                  {!dealer && can && <MakeOffer shareId={s.id} requested={a.requested_amount} term={a.requested_term_months} />}
                </OfferTile>
              )
            })}</div>
            {canSend && <div><PopupButton label={a.status === "draft" ? "Send to lenders" : "Send to more lenders"} title="Send to lenders" variant={a.status === "draft" ? "primary" : "outline"}>
              <SubmitToLenders app={{ id: a.id, asset_class: a.asset_class, cash_price: a.cash_price, deposit: a.deposit, term: a.requested_term_months, currency: a.currency }}
              documents={d.documents.map(x => x.kind)} /></PopupButton></div>}
      </div> }] : []),
    ...(g ? [{ v: "agreement", l: "Agreement", node: <div className="mkt-stack">
            <strong>{g.agreement_number}: {STAGE_LABEL[g.stage] ?? g.stage}</strong>
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Deposit</span><span className="ins-dr-v">{g.deposit_evidence ?? "Not yet confirmed"}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Insurance</span><span className="ins-dr-v">{g.insurance_evidence ? `${g.insurance_evidence.insurer} ${g.insurance_evidence.policy_number}, to ${g.insurance_evidence.valid_to}` : "Not yet confirmed"}</span></div>
              {g.disbursement_reference && <div className="ins-dr"><span className="ins-dr-k">Payout reference</span><span className="ins-dr-v g-mono">{g.disbursement_reference}</span></div>}
              {g.dealer_received_at && <div className="ins-dr"><span className="ins-dr-k">Dealer received</span><span className="ins-dr-v">{new Date(g.dealer_received_at).toLocaleString()}</span></div>}
              {g.handed_over_at && <div className="ins-dr"><span className="ins-dr-k">Handed over</span><span className="ins-dr-v">{new Date(g.handed_over_at).toLocaleString()}</span></div>}
              {g.released_at && <div className="ins-dr"><span className="ins-dr-k">Ownership released</span><span className="ins-dr-v">{new Date(g.released_at).toLocaleString()}</span></div>}
            </div>
            {loan && (
              <div className="ins-detail-rows" style={{ borderTop: "1px solid var(--g-border)" }}>
                <div className="ins-dr"><span className="ins-dr-k">Loan in your books</span><span className="ins-dr-v"><Link href={`/dashboard/store/finance/loans/${loan.loan.id}`} className="g-mono">{loan.loan.loan_number}</Link> · {loan.loan.status}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Principal outstanding</span><span className="ins-dr-v g-mono">{money(loan.balances.principal_outstanding)}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Arrears</span><span className="ins-dr-v g-mono">{money(loan.balances.arrears)}{loan.balances.overdue_instalments ? ` (${loan.balances.overdue_instalments} instalments)` : ""}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Settles today for</span><span className="ins-dr-v g-mono">{money(loan.balances.payoff_today)}</span></div>
              </div>
            )}
            <div>
              {dealer
                ? <DealerAgreementSteps g={{ id: g.id, stage: g.stage, deposit: !!g.deposit_evidence, insurance: !!g.insurance_evidence }}
                    invoices={invoices.filter(i => i.balance > 0 || g.stage !== "disbursed").map(i => ({ id: i.id, label: `${i.number} · ${formatCurrency(i.balance, i.currency)} due` }))} />
                : <LenderAgreementSteps g={{ id: g.id, stage: g.stage, deposit: !!g.deposit_evidence, insurance: !!g.insurance_evidence }} accounts={accounts} />}
            </div>
      </div> }] : []),
    { v: "history", l: "History", node: d.events.length === 0 ? <DeskEmpty title="Nothing yet" text="Each step is listed here." /> : (
          <ol className="ins-detail-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>{d.events.map((e, i) => (
            <li key={i} className="ins-dr"><span className="ins-dr-k">{EVENT[e.kind] ?? e.kind.replace(/_/g, " ")}</span><span className="ins-dr-v g-td-sm">{new Date(e.created_at).toLocaleString()}</span></li>))}</ol>
      ) },
  ]
  return (
    <>
      <Header title={a.application_number} />
      <main className="g-main isx-main"><section className="g-card isx" aria-label={`Application ${a.application_number}`}>
        <DeskHead back={dealer ? "/dashboard/store/finance/market" : businessHome("finance")} backLabel="Back to applications" title={`${money(a.requested_amount)} for ${a.applicant_name}`}
          badges={<span className={`g-badge ${label?.[1] ?? "g-badge-gray"}`}>{label?.[0] ?? a.status}</span>}
          sub={<>{a.application_number} · {a.vehicle_description}{a.vehicle_identifier ? ` (${a.vehicle_identifier})` : ""}{d.next_actor && <> · waiting for <strong>{d.next_actor === d.viewer || (dealer && d.next_actor === "customer" && own) ? "you" : d.next_actor}</strong></>}</>}>
          {dealer && open && !live && <Withdraw id={a.id} />}
        </DeskHead>
        <DeskPanels label="Application" start={live ? "agreement" : d.shares.length || canSend ? "offers" : "deal"} panels={panels} />
      </section></main>
    </>
  )
}
