import Link from "next/link"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { HudumikaError } from "@/lib/hudumika/client"
import { getClaim, CLAIM_STATUS, COVER_LABEL, DOC_LABEL, ACTOR } from "@/lib/data/insurance-market"
import { getMoneyAccounts } from "@/lib/data/financing"
import { listJobCards } from "@/lib/data/job-cards"
import { listInvoices } from "@/lib/data/invoices"
import { formatCurrency } from "@/lib/utils"
import { AddEvidence, RequestEvidence, Assess, DecideClaim, StartRepair, LinkInvoice, PayClaim, Receive, Dispute, CloseClaim, WithdrawClaim } from "./claim-actions"
import { DeskHead, DeskPanels } from "@/components/market/desk"
import { initialCap } from "@/components/market/options"
import { businessHome } from "@/lib/business"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurance claim",
  description: "Insurance claim workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

const EVENT: Record<string, string> = {
  claim_reported: "Claim reported", evidence_requested: "Insurer asked for evidence", evidence_added: "Evidence added", assessed: "Assessment recorded",
  repair_authorised: "Repair authorised", denied: "Claim denied", repair_started: "Repair started", repair_invoiced: "Repair invoiced", claim_paid: "Insurer paid the workshop",
  insurer_payment_received: "Workshop received the insurer's payment", customer_payment_received: "Workshop received the customer's share", disputed: "Disputed", closed: "Closed", withdrawn: "Withdrawn",
}
const n = Number
const d = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString() : "—")

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let data
  try { data = await getClaim(id) } catch (e) { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }
  const { claim: c, role, is_workshop, policy, documents, money, events, reconciliation: rec } = data
  const currency = policy.currency ?? money[0]?.currency ?? "TZS"
  const m = (v: number | null | undefined) => (v == null ? "—" : formatCurrency(n(v), currency))
  const isInsurer = role === "insurer"
  const [accounts, jobCards, invoices] = await Promise.all([
    getMoneyAccounts().then(x => x.accounts).catch(() => []),
    is_workshop && c.status === "authorised" ? listJobCards().catch(() => []) : Promise.resolve([]),
    is_workshop && c.status === "in_repair" ? listInvoices().catch(() => []) : Promise.resolve([]),
  ])
  const insurerOpen = n(rec.insurer_outstanding), customerOpen = n(rec.customer_outstanding)
  const settled = CLAIM_STATUS[c.status]
  const panels = [
    { v: "claim", l: "What happened", node: <div className="mkt-cols">
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">When · what</span><span className="ins-dr-v">{d(c.incident_date)} · {initialCap(c.incident_type)}</span></div>
              {c.location && <div className="ins-dr"><span className="ins-dr-k">Where</span><span className="ins-dr-v">{c.location}</span></div>}
              {c.police_ref && <div className="ins-dr"><span className="ins-dr-k">Police reference</span><span className="ins-dr-v g-mono">{c.police_ref}</span></div>}
              <div className="ins-dr"><span className="ins-dr-k">Description</span><span className="ins-dr-v">{c.description}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Cover</span><span className="ins-dr-v">{COVER_LABEL[policy.cover_type ?? ""] ?? policy.cover_type} · {d(policy.cover_start)} to {d(policy.cover_end)} · excess {n(policy.excess_pct)}% (min {m(policy.excess_min)})</span></div>
              {c.assessor_name && <div className="ins-dr"><span className="ins-dr-k">Assessment</span><span className="ins-dr-v">{c.assessor_name}: {m(c.assessed_amount)}. {c.assessment_note}</span></div>}
              {c.authorisation_ref && <div className="ins-dr"><span className="ins-dr-k">Authorisation</span><span className="ins-dr-v g-mono">{c.authorisation_ref}</span></div>}
              {c.denial_reason && <div className="ins-dr"><span className="ins-dr-k">Denied</span><span className="ins-dr-v">{c.denial_reason}</span></div>}
              {c.dispute_note && <div className="ins-dr"><span className="ins-dr-k">Dispute</span><span className="ins-dr-v">{c.dispute_note}</span></div>}
              {c.job_card_id && is_workshop && <div className="ins-dr"><span className="ins-dr-k">Job card</span><span className="ins-dr-v"><Link href={`/dashboard/jobcards/${c.job_card_id}`}>Open the repair job</Link></span></div>}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mkt-art" src="/work-areas/insurance.webp" width={400} height={300} alt="" />
      </div> },
    { v: "money", l: "Money", n: money.length, node: <div className="mkt-cols"><div className="mkt-stack">
            {!rec.balanced && <span><span className="g-badge g-badge-red">These amounts don&apos;t agree</span></span>}
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Claimed</span><span className="ins-dr-v g-mono">{m(rec.claimed)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Approved</span><span className="ins-dr-v g-mono">{m(rec.approved)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Excess (customer)</span><span className="ins-dr-v g-mono">{m(rec.excess)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Repair invoice</span><span className="ins-dr-v g-mono">{m(rec.invoiced)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Insurer pays</span><span className="ins-dr-v g-mono">{m(rec.insurer_payable)} · outstanding {m(insurerOpen)}</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Customer pays</span><span className="ins-dr-v g-mono">{m(rec.customer_payable)} · outstanding {m(customerOpen)}</span></div>
            </div>
            {rec.issues.length > 0 && <p role="alert" style={{ color: "var(--st-red)" }}>{rec.issues.join("; ")}</p>}
            </div><div className="mkt-box"><strong>Payments</strong>
            {money.length === 0 ? <p className="g-td-sm">None recorded.</p>
              : <ul style={{ margin: 0, paddingLeft: 18 }}>{money.map(x => <li key={x.id}>{d(x.occurred_on)} · {initialCap(x.kind)} · <span className="g-mono">{m(x.amount)}</span> · {x.reference}</li>)}</ul>}
      </div></div> },
    { v: "docs", l: "Evidence", n: documents.length, node: <div className="mkt-stack">
            {documents.length === 0 ? <p className="g-td-sm">None yet.</p>
              : <ul style={{ margin: 0, paddingLeft: 18 }}>{documents.map(x => <li key={x.id}>{DOC_LABEL[x.kind] ?? x.kind}: {x.file_name} <span className="g-td-sm">({x.file_ref})</span></li>)}</ul>}
      </div> },
    { v: "history", l: "History", node: (
          <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            {events.map((e, i) => <li key={i}><span className="g-td-sm">{new Date(e.created_at).toLocaleString()}</span> · {EVENT[e.kind] ?? e.kind}{e.next_actor && <span className="g-td-sm"> · next: {ACTOR[e.next_actor] ?? e.next_actor}</span>}</li>)}
          </ol>
      ) },
  ]
  return (
    <>
      <Header title={`Claim ${c.claim_ref}`} />
      <main className="g-main isx-main"><section className="g-card isx" aria-label={`Claim ${c.claim_ref}`}>
        <DeskHead back={isInsurer ? businessHome("insurance") : "/dashboard/insurance/market"} backLabel="Back" title={isInsurer ? policy.holder_name : policy.asset_description}
          badges={<span className={`g-badge ${settled?.[1] ?? "g-badge-gray"}`}>{settled?.[0] ?? c.status}</span>}
          sub={`Claim ${c.claim_ref} · ${isInsurer ? policy.asset_description : policy.insurer_name} · policy ${policy.policy_number}`} />
        <DeskPanels label="Claim" panels={panels} foot={(
          <div className="isx-head-acts">
            {!["closed", "withdrawn"].includes(c.status) && <AddEvidence id={c.id} />}
            {isInsurer && ["reported", "assessing", "evidence_requested"].includes(c.status) && <RequestEvidence id={c.id} />}
            {isInsurer && ["reported", "evidence_requested"].includes(c.status) && <Assess id={c.id} claimed={n(c.claimed_amount)} />}
            {isInsurer && c.status === "assessing" && <DecideClaim id={c.id} assessed={c.assessed_amount == null ? null : n(c.assessed_amount)} />}
            {is_workshop && (c as { settlement_basis?: string }).settlement_basis !== "cash" && c.status === "authorised" && <StartRepair id={c.id} jobCards={jobCards.map(j => ({ id: j.id, label: `${j.number} · ${j.plate} · ${j.customerName ?? ""}` }))} />}
            {is_workshop && (c as { settlement_basis?: string }).settlement_basis !== "cash" && c.status === "in_repair" && <LinkInvoice id={c.id} invoices={invoices.filter(i => !["Void", "Cancelled"].includes(i.status)).map(i => ({ id: i.id, label: `${i.number} · ${i.plate ?? ""} · ${formatCurrency(i.total, i.currency)}` }))} />}
            {isInsurer && (c.status === "invoiced" || ((c as { settlement_basis?: string }).settlement_basis === "cash" && c.status === "authorised")) && n(c.insurer_settled) === 0 && !money.some(x => x.kind === "claim_paid") && <PayClaim id={c.id} amount={m(rec.insurer_payable)} accounts={accounts} />}
            {is_workshop && (["invoiced", "disputed"].includes(c.status) || ((c as { settlement_basis?: string }).settlement_basis === "cash" && c.status === "authorised")) && insurerOpen > 0.005 && <Receive id={c.id} payer="insurer" due={insurerOpen} accounts={accounts} />}
            {is_workshop && (c as { settlement_basis?: string }).settlement_basis !== "cash" && ["invoiced", "disputed"].includes(c.status) && customerOpen > 0.005 && <Receive id={c.id} payer="customer" due={customerOpen} accounts={accounts} />}
            {["authorised", "in_repair", "invoiced", "denied", "settled"].includes(c.status) && <Dispute id={c.id} />}
            {isInsurer && ["settled", "denied", "disputed"].includes(c.status) && <CloseClaim id={c.id} />}
            {role === "distributor" && ["reported", "evidence_requested", "assessing"].includes(c.status) && <WithdrawClaim id={c.id} />}
          </div>
        )} />
      </section></main>
    </>
  )
}
