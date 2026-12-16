import Link from "next/link"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { HudumikaError } from "@/lib/hudumika/client"
import { getRequest, listProducts, REQUEST_STATUS, STAGE, COLLECTION, CLAIM_STATUS, COVER_LABEL, DOC_LABEL, ACTOR, type Quote, type Binding } from "@/lib/data/insurance-market"
import { getApplication } from "@/lib/data/finance-market"
import { getMoneyAccounts } from "@/lib/data/financing"
import { formatCurrency } from "@/lib/utils"
import {
  AddDocument, WithdrawRequest, SubmitToInsurers, RespondToInsurer, AcceptQuote, ShareDecision, MakeQuote, WithdrawQuote,
  Collect, Decide, Issue, Deliver, Refund, Remit, Acknowledge, PayCommission, RequestChange, DecideChange, Lapse, Renew, AttachToFinance, ReportClaim,
} from "./actions"
import { DeskHead, DeskPanels } from "@/components/market/desk"
import { OfferTile, PopupButton } from "@/components/market/offer-tile"
import { initialCap } from "@/components/market/options"
import { businessHome } from "@/lib/business"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurance quote request",
  description: "Insurance quote request workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

const EVENT: Record<string, string> = {
  request_drafted: "Request drafted", sent_to_insurer: "Sent to an insurer", information_requested: "Insurer asked for more", information_provided: "Distributor answered",
  declined: "Declined", quoted: "Quote issued", quote_revised: "Quote revised", quote_withdrawn: "Quote withdrawn", quote_accepted: "Customer accepted a quote",
  premium_collected: "Premium received", bound: "Insurer bound cover", issued: "Policy issued", issuance_failed: "Issuance failed", delivered: "Policy delivered to customer",
  premium_refunded: "Premium refunded", premium_remitted: "Premium remitted to insurer", remittance_received: "Insurer confirmed the remittance", commission_paid: "Commission paid",
  amendment_requested: "Amendment requested", amendment_approved: "Amendment approved", amendment_declined: "Amendment declined", cancellation_requested: "Cancellation requested",
  cancellation_approved: "Policy cancelled", cancellation_declined: "Cancellation declined", lapsed: "Policy lapsed", renewal_started: "Renewal started",
  attached_to_finance: "Sent to the lender as insurance evidence", withdrawn: "Request withdrawn",
}
const MONEY: Record<string, string> = {
  premium_received: "Premium received", premium_refunded: "Premium refunded", remittance_sent: "Remitted to insurer", remittance_received: "Remittance received",
  commission_paid: "Commission paid", commission_received: "Commission received",
}
const d = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString() : "—")
const n = Number

const SHARE: Record<string, [string, string]> = {
  received: ["Waiting for a quote", "g-badge-yellow"], info_requested: ["Asked a question", "g-badge-yellow"], quoted: ["Quoted", "g-badge-blue"], accepted: ["Accepted", "g-badge-blue"],
  declined: ["Declined", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"],
}

/** A quote as the parts of a tile: price and three facts up front, the rest behind Details. */
function quoteTile(q: Quote) {
  const m = (v: number) => formatCurrency(n(v), q.currency)
  return {
    price: m(q.total_payable), unit: q.status === "open" ? "to pay" : q.status, wording: q.terms_text,
    facts: [["Starts", d(q.cover_start)], ["Ends", d(q.cover_end)], ["You pay first", `${n(q.excess_pct)}% of claim`]] as [string, string][],
    more: [["Cover", COVER_LABEL[q.cover_type] ?? q.cover_type], ["Value covered", m(q.sum_insured)], ["Premium", m(q.base_premium)], ["Extras", m(q.addons_premium)], ["Levy", m(q.levy)], ["Policy fee", m(q.policy_fee)],
      ["Least you pay on a claim", m(q.excess_min)], ["Quote valid until", d(q.valid_until)]] as [string, string][],
    lists: [{ title: "Extras included", items: q.addons.map(a => `${a.label} (${m(n(a.premium ?? 0))})`) }, { title: "Limits", items: q.limits.map(l => `${l.label}: ${m(l.amount)}`) },
      { title: "Not covered", items: q.exclusions }, { title: "Conditions", items: q.conditions }],
  }
}

export default async function InsuranceRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let data
  try { data = await getRequest(id) } catch (e) { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }
  const { request: r, role, shares, quotes, bindings, documents, events } = data
  const isInsurer = role === "insurer"
  const [accounts, products, finance] = await Promise.all([
    getMoneyAccounts().then(x => x.accounts).catch(() => []),
    isInsurer ? listProducts().catch(() => []) : Promise.resolve([]),
    !isInsurer && r.finance_application_id ? getApplication(r.finance_application_id).catch(() => null) : Promise.resolve(null),
  ])
  const live = bindings.find(b => ["accepted", "bound", "issued", "delivered"].includes(b.stage))
  const canSubmit = !isInsurer && ["draft", "submitted"].includes(r.status) && !live
  const status = live ? STAGE[live.stage] : REQUEST_STATUS[r.status]

  const risk = Object.entries(((r as { risk_details?: Record<string, unknown> }).risk_details) ?? {}).filter(([, v]) => typeof v === "string" && v)
  const panels = [
    { v: "details", l: "What is insured", node: <div className="mkt-cols">
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Started from</span><span className="ins-dr-v">{r.renewal_of_binding_id ? "A policy being renewed" : initialCap(r.source)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Holder</span><span className="ins-dr-v">{r.holder_name}{r.holder_phone ? ` · ${r.holder_phone}` : ""}</span></div>
              {r.holder_id_number && <div className="ins-dr"><span className="ins-dr-k">ID number</span><span className="ins-dr-v g-mono">{r.holder_id_number}</span></div>}
              <div className="ins-dr"><span className="ins-dr-k">Use</span><span className="ins-dr-v">{initialCap(r.use_type)}{r.asset_year ? ` · ${r.asset_year}` : ""}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Cover from</span><span className="ins-dr-v">{d(r.cover_start)}</span></div>
              {r.interested_party && <div className="ins-dr"><span className="ins-dr-k">Interested party</span><span className="ins-dr-v">{r.interested_party}</span></div>}
              <div className="ins-dr"><span className="ins-dr-k">Consent</span><span className="ins-dr-v">{r.consent_given_at ? `Given ${d(r.consent_given_at)}` : "Not yet"}</span></div>
              {risk.map(([k, v]) => <div key={k} className="ins-dr"><span className="ins-dr-k">{initialCap(k)}</span><span className="ins-dr-v">{initialCap(String(v))}</span></div>)}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mkt-art" src="/work-areas/insurance.webp" width={400} height={300} alt="" />
      </div> },
    { v: "docs", l: "Papers", n: documents.length, node: <div className="mkt-stack">
            {documents.length === 0 ? <p className="g-td-sm">{isInsurer ? "None shared with you." : "None yet."}</p>
              : <ul style={{ margin: 0, paddingLeft: 18 }}>{documents.map(x => <li key={x.id}>{DOC_LABEL[x.kind] ?? x.kind}: {x.file_name} <span className="g-td-sm">({x.file_ref})</span></li>)}</ul>}
            {!isInsurer && !["withdrawn", "expired"].includes(r.status) && <div style={{ marginTop: 10 }}><AddDocument id={r.id} /></div>}
      </div> },
    ...(shares.length > 0 || canSubmit ? [{ v: "quotes", l: isInsurer ? "Your quote" : "Insurers and quotes", n: quotes.filter(q => q.status === "open").length, node: <div className="mkt-stack">
        <div className="mkt-offers">{shares.map(s => {
          const qs = quotes.filter(q => q.share_id === s.id).sort((x, y) => y.version - x.version)
          const product = products.find(p => p.id === s.product_id)
          const open = qs.find(q => q.status === "open"), q = qs.find(x => x.status === "accepted") ?? open ?? qs[0]
          const live_ = !["declined", "withdrawn", "expired"].includes(s.status)
          return (
            <OfferTile key={s.id} name={isInsurer ? r.holder_name : s.insurer_name ?? "Insurer"} sub={s.product_name ?? "Cover"} badge={SHARE[s.status] ?? [initialCap(s.status), "g-badge-gray"]}
              {...(q ? quoteTile(q) : { waiting: live_ ? (isInsurer ? "No quote yet" : "Their quote will show here") : "No quote" })}
              notes={[...(s.info_request && s.status === "info_requested" ? [["Question:", s.info_request] as [string, string]] : []), ...(s.decision_note ? [["Note:", s.decision_note] as [string, string]] : []),
                ...(isInsurer && s.document_kinds.length ? [["You may read:", s.document_kinds.map(k => DOC_LABEL[k] ?? k).join(", ")] as [string, string]] : [])]}>
              {!isInsurer && s.status === "info_requested" && <RespondToInsurer shareId={s.id} />}
              {!isInsurer && open && !live && new Date(open.valid_until) > new Date() && <AcceptQuote own={(r as { application_mode?: string }).application_mode === "direct_business"} quote={{ id: open.id, version: open.version, total_payable: n(open.total_payable), currency: open.currency }} />}
              {isInsurer && open && <WithdrawQuote id={open.id} />}
              {isInsurer && live_ && !live && <ShareDecision shareId={s.id} />}
              {isInsurer && live_ && !live && <MakeQuote shareId={s.id} addons={product?.addons.map(a => ({ key: a.key, label: a.label })) ?? []} baseRate={product ? n(product.base_rate_pct) : null} revising={!!open} />}
            </OfferTile>
          )
        })}</div>
        {canSubmit && <div><PopupButton label={shares.length ? "Ask more insurers" : "Ask insurers"} title="Ask insurers for quotes" variant={shares.length ? "outline" : "primary"}>
          <SubmitToInsurers request={{ id: r.id, asset_class: r.asset_class, sum_insured: n(r.sum_insured), currency: r.currency, cover_type: r.cover_type }} documents={documents.map(x => x.kind)} /></PopupButton></div>}
      </div> }] : []),
    ...(bindings.length ? [{ v: "policy", l: bindings.length > 1 ? "Policies" : "Policy", node: <div className="mkt-stack">
        {bindings.map(b => <BindingSection key={b.id} b={b} isInsurer={isInsurer} accounts={accounts} currency={quotes.find(q => q.id === b.quote_id)?.currency ?? r.currency}
          finance={finance?.agreement && r.finance_application_id ? { id: finance.agreement.id, number: finance.agreement.agreement_number, stage: finance.agreement.stage } : null} />)}
      </div> }] : []),
    { v: "history", l: "History", node: (
          <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            {events.map((e, i) => (
              <li key={i}><span className="g-td-sm">{new Date(e.created_at).toLocaleString()}</span> · {EVENT[e.kind] ?? e.kind}
                {e.next_actor && <span className="g-td-sm"> · next: {ACTOR[e.next_actor] ?? e.next_actor}</span>}</li>
            ))}
          </ol>
      ) },
  ]

  return (
    <>
      <Header title={`Quote request ${r.request_number}`} />
      <main className="g-main isx-main"><section className="g-card isx" aria-label={`Quote request ${r.request_number}`}>
        <DeskHead back={isInsurer ? businessHome("insurance") : "/dashboard/insurance/market"} backLabel="Back" title={isInsurer ? r.holder_name : r.asset_description}
          badges={<span className={`g-badge ${status?.[1] ?? "g-badge-gray"}`}>{status?.[0] ?? r.status}</span>}
          sub={`${r.request_number} · ${isInsurer ? `${r.asset_description} · ` : ""}${COVER_LABEL[r.cover_type] ?? r.cover_type} · value ${formatCurrency(n(r.sum_insured), r.currency)}`}>
          {!isInsurer && !live && !["withdrawn", "expired"].includes(r.status) && <WithdrawRequest id={r.id} />}
        </DeskHead>
        <DeskPanels label="Quote request" start={bindings.length ? "policy" : shares.length || canSubmit ? "quotes" : "details"} panels={panels} />
      </section></main>
    </>
  )
}

function BindingSection({ b, isInsurer, accounts, currency, finance }: {
  b: Binding; isInsurer: boolean; accounts: { code: string; name: string }[]; currency: string; finance: { id: string; number: string; stage: string } | null
}) {
  const m = (v: number) => formatCurrency(n(v), currency)
  const num = { ...b, currency, premium_due: n(b.premium_due), premium_collected: n(b.premium_collected), premium_refunded: n(b.premium_refunded), premium_remitted: n(b.premium_remitted),
    refund_owed: n(b.refund_owed), commission_pct: n(b.commission_pct) }
  const iCollect = (b.collector === "insurer") === isInsurer
  const holderIsDistributor = b.collector === "distributor" && num.premium_remitted === 0
  const inForce = ["issued", "delivered"].includes(b.stage)
  const outstanding = num.premium_due - num.premium_collected + num.premium_refunded
  const held = num.premium_collected - num.premium_refunded - num.premium_remitted
  const pending = b.endorsements.find(e => e.status === "requested")
  const nextMine = b.next.actor && ((b.next.actor === "insurer") === isInsurer)
  return (
    <section className="mkt-stack" aria-label={`Policy ${b.binding_number}`}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h2 className="g-card-title" style={{ margin: 0 }}>Policy {b.policy_number ?? b.binding_number}</h2>
        <span style={{ display: "flex", gap: 6 }}>
          <span className={`g-badge ${STAGE[b.stage]?.[1] ?? "g-badge-gray"}`}>{STAGE[b.stage]?.[0] ?? b.stage}</span>
          <span className={`g-badge ${COLLECTION[b.collection_status]?.[1] ?? "g-badge-gray"}`}>{COLLECTION[b.collection_status]?.[0] ?? b.collection_status}</span>
        </span>
      </div>
      <p style={{ margin: 0 }}><strong>Next:</strong> {b.next.actor ? `${nextMine ? "You" : ACTOR[b.next.actor]}: ${b.next.action}` : b.next.action}</p>
      <div className="ins-detail-rows">
        <div className="ins-dr"><span className="ins-dr-k">Cover</span><span className="ins-dr-v">{d(b.cover_start)} to {d(b.cover_end)}{b.certificate_ref ? ` · certificate ${b.certificate_ref}` : ""}</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Premium</span><span className="ins-dr-v g-mono">due {m(b.premium_due)} · received {m(b.premium_collected)}{num.premium_refunded > 0 ? ` · refunded ${m(b.premium_refunded)}` : ""}</span></div>
        <div className="ins-dr"><span className="ins-dr-k">Collected by</span><span className="ins-dr-v">{b.collector === "insurer" ? "the insurer" : "the distributor"}{b.collector === "distributor" ? ` · remitted ${m(b.premium_remitted)}` : ""} · commission {num.commission_pct}%</span></div>
        {b.payment_terms === "credit_terms" && <div className="ins-dr"><span className="ins-dr-k">Terms</span><span className="ins-dr-v">Bound on credit terms</span></div>}
        {b.decision_note && <div className="ins-dr"><span className="ins-dr-k">Insurer&apos;s note</span><span className="ins-dr-v">{b.decision_note}</span></div>}
        {b.issuance_error && <div className="ins-dr"><span className="ins-dr-k">Issuance</span><span className="ins-dr-v" style={{ color: "var(--st-red)" }}>{b.issuance_error}</span></div>}
        {num.refund_owed > 0 && <div className="ins-dr"><span className="ins-dr-k">Refund owed</span><span className="ins-dr-v g-mono" style={{ color: "var(--st-red)" }}>{m(num.refund_owed)}</span></div>}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        {iCollect && ["accepted", "bound", "issued", "delivered"].includes(b.stage) && outstanding > 0.005 && <Collect b={num} accounts={accounts} />}
        {isInsurer && b.stage === "accepted" && <Decide id={b.id} />}
        {isInsurer && b.stage === "bound" && <Issue id={b.id} />}
        {!isInsurer && b.stage === "issued" && <Deliver id={b.id} />}
        {num.refund_owed > 0 && holderIsDistributor !== isInsurer && <Refund b={num} accounts={accounts} />}
        {!isInsurer && b.collector === "distributor" && inForce && held > 0.005 && <Remit b={num} accounts={accounts} />}
        {isInsurer && b.collector === "insurer" && inForce && num.commission_pct > 0 && n(b.commission_settled) < (num.premium_collected - num.premium_refunded) * num.commission_pct / 100 - 0.005 && <PayCommission id={b.id} accounts={accounts} />}
        {inForce && !pending && <RequestChange id={b.id} />}
        {isInsurer && pending && <DecideChange e={pending} />}
        {isInsurer && inForce && b.payment_terms === "credit_terms" && outstanding > 0.005 && <Lapse id={b.id} />}
        {!isInsurer && inForce && !b.renewed_by_request_id && <Renew id={b.id} />}
        {!isInsurer && inForce && finance && ["contracted", "conditions_met"].includes(finance.stage) && <AttachToFinance id={b.id} agreementId={finance.id} agreementNumber={finance.number} />}
        {!isInsurer && ["issued", "delivered", "cancelled", "lapsed"].includes(b.stage) && <ReportClaim id={b.id} />}
      </div>
      {b.renewed_by_request_id && <p className="g-td-sm" style={{ margin: 0 }}>Renewal: <Link href={`/dashboard/insurance/market/${b.renewed_by_request_id}`}>open the renewal request</Link></p>}

      {b.money.length > 0 && (
        <div className="g-table-wrap"><table className="g-table">
          <thead><tr><th>Date</th><th>Movement</th><th style={{ textAlign: "right" }}>Amount</th><th>Reference</th><th>Ledger</th><th /></tr></thead>
          <tbody>{b.money.map(x => (
            <tr key={x.id}>
              <td className="g-td-sm">{d(x.occurred_on)}</td>
              <td>{MONEY[x.kind] ?? x.kind}{n(x.commission) > 0 ? <span className="g-td-sm"> (commission {m(x.commission)})</span> : null}{x.mine ? "" : <span className="g-td-sm"> · recorded by the other side</span>}</td>
              <td style={{ textAlign: "right" }} className="g-mono">{m(x.amount)}</td>
              <td className="g-mono g-td-sm">{x.reference}</td>
              <td className="g-td-sm">{x.mine ? (x.journal_id ? "Posted" : "—") : ""}</td>
              <td>{isInsurer && x.kind === "remittance_sent" && !x.acknowledged && <Acknowledge moneyId={x.id} label="Confirm received" accounts={accounts} />}
                {!isInsurer && x.kind === "commission_paid" && !x.acknowledged && <Acknowledge moneyId={x.id} label="Confirm received" accounts={accounts} />}</td>
            </tr>))}</tbody>
        </table></div>
      )}

      {b.endorsements.length > 0 && (
        <div><strong>Changes</strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{b.endorsements.map(e => (
            <li key={e.id}>#{e.seq} {e.kind} from {d(e.effective_date)}: {e.status}{n(e.premium_delta) !== 0 ? ` · premium ${n(e.premium_delta) > 0 ? "+" : ""}${m(e.premium_delta)}` : ""}{e.note ? <span className="g-td-sm"> · {e.note}</span> : null}</li>
          ))}</ul></div>
      )}

      {b.claims.length > 0 && (
        <div><strong>Claims</strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{b.claims.map(c => (
            <li key={c.id}><Link href={`/dashboard/insurance/market/claims/${c.id}`} className="g-mono">{c.claim_ref}</Link> · {CLAIM_STATUS[c.status]?.[0] ?? c.status} · claimed {m(c.claimed_amount)}{c.approved_amount != null ? ` · approved ${m(c.approved_amount)}` : ""}</li>
          ))}</ul></div>
      )}
    </section>
  )
}
