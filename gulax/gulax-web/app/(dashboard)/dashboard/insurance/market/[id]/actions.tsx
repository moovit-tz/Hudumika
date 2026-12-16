"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Send, FilePlus2, X, Check, Banknote, ShieldCheck, FileWarning, RotateCcw, Undo2, Truck, Handshake, CalendarClock, Landmark, Siren, PenLine, BadgeCheck } from "lucide-react"
import { Action, Field, Text, Select, str, numOf, optional, todayIso } from "@/components/market/action-form"
import { formatCurrency } from "@/lib/utils"
import { im } from "../_call"

/** The exact wording the customer agrees to; its version is recorded with the consent. */
const CONSENT_VERSION = "gulax-insurance-consent-2026-12"
const CONSENT_TEXT = "I agree that this business may send my quote request, and only the documents ticked for each insurer, to the insurers listed. Each insurer may use them only to quote, insure this asset and handle claims under a policy I take from it."
const DOCS: [string, string][] = [["national_id", "National ID"], ["driving_licence", "Driving licence"], ["logbook", "Logbook"], ["valuation_report", "Valuation report"],
  ["inspection_photos", "Inspection photos"], ["proposal_form", "Proposal form"], ["other", "Other"]]
const key = () => crypto.randomUUID()
type Account = { code: string; name: string }
const AccountSelect = ({ accounts, name, label }: { accounts: Account[]; name: string; label: string }) =>
  <Select label={label} name={name} options={accounts.map(a => [a.code, `${a.code} · ${a.name}`])} />

// ── Distributor: request ─────────────────────────────────────────────────────

export function AddDocument({ id }: { id: string }) {
  return (
    <Action label="Add a document" icon={<FilePlus2 size={15} />} submitLabel="Add" run={f => im("POST", `requests/${id}/documents`, { kind: str(f, "kind"), file_name: str(f, "file_name"), file_ref: str(f, "file_ref") })}>
      <Select label="Kind" name="kind" options={DOCS} />
      <Field label="File name" name="file_name" required maxLength={200} />
      <Field label="Where it is kept (Drive link or document reference)" name="file_ref" required minLength={3} maxLength={300} />
    </Action>
  )
}

export function WithdrawRequest({ id }: { id: string }) {
  return (
    <Action label="Withdraw request" icon={<X size={15} />} variant="danger" submitLabel="Withdraw" hint="Every insurer is told and open quotes lapse." run={f => im("POST", `requests/${id}/withdraw`, { reason: str(f, "reason") })}>
      <Text label="Reason" name="reason" required minLength={3} maxLength={500} />
    </Action>
  )
}

type Option = {
  product_id: string; insurer: string; name: string; version: number; cover_type: string; currency: string; term_months: number; excess: { pct: number; min: number }
  exclusions: string[]; limits: { label: string; amount: number }[]; addons_available: { key: string; label: string }[]; required_documents: string[]; collection: string
  eligible: boolean; not_eligible_because: string[]; indicative: { base_premium: number; addons_premium: number; levy: number; policy_fee: number; total_payable: number }; valid_for_days: number
}

/** Compare eligible cover, pick insurers and the documents each may read, record the customer's consent, send. */
export function SubmitToInsurers({ request, documents }: { request: { id: string; asset_class: string; sum_insured: number; currency: string; cover_type: string }; documents: string[] }) {
  const router = useRouter()
  const [options, setOptions] = useState<Option[] | null>(null)
  const [pick, setPick] = useState<Record<string, string[]>>({})
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    im<{ options: Option[] }>("GET", `market?asset_class=${request.asset_class}&sum_insured=${request.sum_insured}&currency=${request.currency}`)
      .then(r => setOptions(r.options)).catch(e => setError((e as Error).message))
  }, [request.asset_class, request.sum_insured, request.currency])
  async function send() {
    setBusy(true); setError("")
    try {
      await im("POST", `requests/${request.id}/submit`, { consent: { text_version: CONSENT_VERSION, customer_agreed: true }, insurers: Object.entries(pick).map(([product_id, document_kinds]) => ({ product_id, document_kinds })) })
      router.refresh()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  if (!options) return <p className="g-td-sm">{error || "Loading eligible cover…"}</p>
  const money = (v: number, c: string) => formatCurrency(v, c)
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <p className="g-td-sm" style={{ margin: 0 }}>Indicative premium from each insurer&apos;s published rating, not a quote. Tick the insurers to ask, and for each one the documents it may read.</p>
      {options.length === 0 && <p>No published product covers this asset in {request.currency}.</p>}
      {options.map(o => (
        <div key={o.product_id} className="g-card" style={{ padding: 12, display: "grid", gap: 6, opacity: o.eligible ? 1 : 0.6 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
            <input type="checkbox" disabled={!o.eligible} checked={!!pick[o.product_id]} onChange={e => setPick(p => { const n = { ...p }; if (e.target.checked) n[o.product_id] = []; else delete n[o.product_id]; return n })} />
            <strong>{o.insurer}</strong> · {o.name} v{o.version}
            <span className="g-mono" style={{ marginLeft: "auto" }}>{money(o.indicative.total_payable, o.currency)}</span>
          </label>
          <div className="g-td-sm">{o.term_months} months · excess {o.excess.pct}% (min {money(o.excess.min, o.currency)}) · premium {money(o.indicative.base_premium, o.currency)} + levy {money(o.indicative.levy, o.currency)} + fee {money(o.indicative.policy_fee, o.currency)} · {o.collection}</div>
          {o.limits.length > 0 && <div className="g-td-sm">Limits: {o.limits.map(l => `${l.label} ${money(l.amount, o.currency)}`).join("; ")}</div>}
          {o.exclusions.length > 0 && <div className="g-td-sm">Excludes: {o.exclusions.join("; ")}</div>}
          {o.addons_available.length > 0 && <div className="g-td-sm">Add-ons the insurer can quote: {o.addons_available.map(a => a.label).join(", ")}</div>}
          {!o.eligible && <div className="g-td-sm" style={{ color: "var(--st-red)" }}>Not available: {o.not_eligible_because.join("; ")}</div>}
          {pick[o.product_id] && (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <span className="g-td-sm">May read:</span>
              {documents.length === 0 && <span className="g-td-sm">no documents added yet</span>}
              {[...new Set(documents)].map(k => (
                <label key={k} className="g-td-sm" style={{ display: "flex", gap: 4 }}>
                  <input type="checkbox" checked={pick[o.product_id].includes(k)} onChange={e => setPick(p => ({ ...p, [o.product_id]: e.target.checked ? [...p[o.product_id], k] : p[o.product_id].filter(x => x !== k) }))} />
                  {DOCS.find(d => d[0] === k)?.[1] ?? k}{o.required_documents.includes(k) ? " (required)" : ""}
                </label>))}
            </div>
          )}
        </div>
      ))}
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
        <span><strong>The customer agrees:</strong> “{CONSENT_TEXT}” <span className="g-td-sm">({CONSENT_VERSION})</span></span>
      </label>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button type="button" className="g-btn g-btn-primary" disabled={busy || !agreed || Object.keys(pick).length === 0} onClick={send}><Send size={15} /> {busy ? "Sending…" : "Send to insurers"}</button></div>
    </div>
  )
}

export function RespondToInsurer({ shareId }: { shareId: string }) {
  return (
    <Action label="Answer the insurer" icon={<Send size={15} />} variant="primary" submitLabel="Send" run={f => im("POST", `shares/${shareId}/respond`, { answer: str(f, "answer") })}>
      <Text label="Answer" name="answer" required minLength={2} maxLength={4000} />
    </Action>
  )
}

export function AcceptQuote({ quote, own }: { own: boolean; quote: { id: string; version: number; total_payable: number; currency: string } }) {
  return (
    <Action label={own ? "Accept" : "Customer accepts"} icon={<Check size={15} />} variant="primary" submitLabel={own ? "Accept this quote" : "Record acceptance"}
      hint={`${own ? "You accept" : "The customer accepts"} version ${quote.version}, ${formatCurrency(quote.total_payable, quote.currency)}, on these exact terms.`}
      run={f => im("POST", `quotes/${quote.id}/accept`, { version: quote.version, customer_confirmed: f.get("confirmed") === "on", collector: own ? "insurer" : str(f, "collector"), request_key: key() })}>
      {!own && <Select label="Who collects the premium" name="collector" options={[["insurer", "The insurer collects directly"], ["distributor", "We collect and remit (if the insurer allows)"]]} />}
      <label style={{ display: "flex", gap: 8 }}><input type="checkbox" name="confirmed" required /> {own ? "I have" : "The customer has"} read the cover, exclusions and the first part of a claim {own ? "I pay, and I accept" : "they pay, and accepts"} this version.</label>
    </Action>
  )
}

// ── Insurer: request ─────────────────────────────────────────────────────────

export function ShareDecision({ shareId }: { shareId: string }) {
  return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Action label="Ask for more" icon={<FileWarning size={15} />} submitLabel="Send question" run={f => im("POST", `shares/${shareId}/request-info`, { note: str(f, "note") })}>
        <Text label="What do you need?" name="note" required minLength={5} maxLength={2000} />
      </Action>
      <Action label="Decline" icon={<X size={15} />} variant="danger" submitLabel="Decline" run={f => im("POST", `shares/${shareId}/decline`, { note: str(f, "note") })}>
        <Text label="Reason (shown to the distributor)" name="note" required minLength={5} maxLength={2000} />
      </Action>
    </span>
  )
}

export function MakeQuote({ shareId, addons, baseRate, revising }: { shareId: string; addons: { key: string; label: string }[]; baseRate: number | null; revising: boolean }) {
  return (
    <Action label={revising ? "Revise quote" : "Quote"} icon={<PenLine size={15} />} variant="primary" submitLabel="Issue quote"
      hint="Priced from your product's rating; a revision supersedes the open version."
      run={f => im("POST", `shares/${shareId}/quotes`, {
        addons: addons.filter(a => f.get(`addon_${a.key}`) === "on").map(a => a.key),
        base_rate_pct: str(f, "base_rate_pct") ? numOf(f, "base_rate_pct") : undefined,
        conditions: str(f, "conditions").split("\n").map(x => x.trim()).filter(Boolean),
        valid_days: str(f, "valid_days") ? numOf(f, "valid_days") : undefined,
      })}>
      {addons.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 12, flexWrap: "wrap" }}><legend className="g-label">Add-ons</legend>
        {addons.map(a => <label key={a.key} style={{ display: "flex", gap: 4 }}><input type="checkbox" name={`addon_${a.key}`} /> {a.label}</label>)}</fieldset>}
      <Field label={`Rate % of sum insured${baseRate != null ? ` (published ${baseRate}%)` : ""}`} name="base_rate_pct" type="number" step="0.0001" min={0} max={100} />
      <Text label="Conditions, one per line" name="conditions" maxLength={4000} />
      <Field label="Valid for days" name="valid_days" type="number" min={1} max={90} />
    </Action>
  )
}

export function WithdrawQuote({ id }: { id: string }) {
  return <Action label="Withdraw quote" icon={<X size={15} />} variant="ghost" submitLabel="Withdraw" run={() => im("POST", `quotes/${id}/withdraw`, {})} />
}

// ── Binding ──────────────────────────────────────────────────────────────────

type B = { id: string; binding_number: string; stage: string; collector: string; currency: string; premium_due: number; premium_collected: number; premium_refunded: number; premium_remitted: number; refund_owed: number; commission_pct: number }

export function Collect({ b, accounts }: { b: B; accounts: Account[] }) {
  const outstanding = Math.max(0, b.premium_due - b.premium_collected + b.premium_refunded)
  return (
    <Action label="Record premium received" icon={<Banknote size={15} />} variant="primary" submitLabel="Record" hint="Record money that has actually arrived, with its reference."
      run={f => im("POST", `bindings/${b.id}/collect`, { amount: numOf(f, "amount"), received_into: str(f, "account"), reference: str(f, "reference"), received_on: optional(f, "on"), exchange_rate: str(f, "fx") ? numOf(f, "fx") : undefined, request_key: key() })}>
      <Field label="Amount" name="amount" type="number" step="0.01" min={0.01} defaultValue={outstanding || undefined} required />
      <AccountSelect accounts={accounts} name="account" label="Received into" />
      <Field label="Bank or mobile-money reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Received on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
      <Field label={`Exchange rate (only if your books are not in ${b.currency})`} name="fx" type="number" step="0.000001" min={0} />
    </Action>
  )
}

export function Decide({ id }: { id: string }) {
  return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Action label="Bind cover" icon={<ShieldCheck size={15} />} variant="primary" submitLabel="Record binding" hint="Your underwriting decision, recorded with a note."
        run={f => im("POST", `bindings/${id}/decide`, { decision: "bound", note: str(f, "note"), payment_terms: str(f, "terms") })}>
        <Select label="Payment terms" name="terms" options={[["upfront", "Paid up front"], ["credit_terms", "On credit terms (may lapse if unpaid)"]]} />
        <Text label="Decision note" name="note" required minLength={3} maxLength={2000} />
      </Action>
      <Action label="Decline to bind" icon={<X size={15} />} variant="danger" submitLabel="Decline" run={f => im("POST", `bindings/${id}/decide`, { decision: "declined", note: str(f, "note") })}>
        <Text label="Reason" name="note" required minLength={3} maxLength={2000} />
      </Action>
    </span>
  )
}

export function Issue({ id }: { id: string }) {
  return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Action label="Record issue" icon={<BadgeCheck size={15} />} variant="primary" submitLabel="Issue" hint="The policy goes into your own insurance book under this number."
        run={f => im("POST", `bindings/${id}/issue`, { policy_number: str(f, "policy_number"), certificate_ref: str(f, "certificate_ref") })}>
        <Field label="Policy number" name="policy_number" required minLength={3} maxLength={60} />
        <Field label="Certificate reference (e.g. regulator sticker number)" name="certificate_ref" required minLength={3} maxLength={200} />
      </Action>
      <Action label="Issuance failed" icon={<FileWarning size={15} />} variant="danger" submitLabel="Record failure" hint="Any premium collected becomes a refund owed."
        run={f => im("POST", `bindings/${id}/issuance-failed`, { reason: str(f, "reason") })}>
        <Text label="What failed" name="reason" required minLength={5} maxLength={1000} />
      </Action>
    </span>
  )
}

export function Deliver({ id }: { id: string }) {
  return (
    <Action label="Delivered to customer" icon={<Truck size={15} />} variant="primary" submitLabel="Record delivery" run={f => im("POST", `bindings/${id}/deliver`, { channel: str(f, "channel"), note: optional(f, "note") })}>
      <Select label="How" name="channel" options={[["email", "Email"], ["sms", "SMS"], ["whatsapp", "WhatsApp"], ["in_person", "In person"], ["portal", "Customer portal"]]} />
      <Field label="Note" name="note" maxLength={500} />
    </Action>
  )
}

export function Refund({ b, accounts }: { b: B; accounts: Account[] }) {
  return (
    <Action label={`Refund ${formatCurrency(b.refund_owed, b.currency)}`} icon={<Undo2 size={15} />} variant="danger" submitLabel="Record refund"
      run={f => im("POST", `bindings/${b.id}/refund`, { amount: numOf(f, "amount"), paid_from: str(f, "account"), reference: str(f, "reference"), paid_on: optional(f, "on"), request_key: key() })}>
      <Field label="Amount" name="amount" type="number" step="0.01" min={0.01} max={b.refund_owed} defaultValue={b.refund_owed} required />
      <AccountSelect accounts={accounts} name="account" label="Paid from" />
      <Field label="Bank or mobile-money reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Paid on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function Remit({ b, accounts }: { b: B; accounts: Account[] }) {
  const held = Math.max(0, b.premium_collected - b.premium_refunded - b.premium_remitted)
  return (
    <Action label="Remit to insurer" icon={<Handshake size={15} />} variant="primary" submitLabel="Record remittance" hint={`You keep ${b.commission_pct}% commission; the rest goes to the insurer.`}
      run={f => im("POST", `bindings/${b.id}/remit`, { gross: numOf(f, "gross"), paid_from: str(f, "account"), reference: str(f, "reference"), paid_on: optional(f, "on"), request_key: key() })}>
      <Field label="Gross premium remitted" name="gross" type="number" step="0.01" min={0.01} max={held} defaultValue={held} required />
      <AccountSelect accounts={accounts} name="account" label="Paid from" />
      <Field label="Transfer reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Paid on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function Acknowledge({ moneyId, label, accounts }: { moneyId: string; label: string; accounts: Account[] }) {
  return (
    <Action label={label} icon={<Check size={15} />} submitLabel="Confirm receipt" run={f => im("POST", `money/${moneyId}/acknowledge`, { account: str(f, "account"), reference: str(f, "reference"), on: optional(f, "on") })}>
      <AccountSelect accounts={accounts} name="account" label="Received into" />
      <Field label="Reference on your statement" name="reference" required minLength={3} maxLength={100} />
      <Field label="Received on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function PayCommission({ id, accounts }: { id: string; accounts: Account[] }) {
  return (
    <Action label="Pay commission" icon={<Banknote size={15} />} submitLabel="Record payment" hint="Pays the distributor's commission still owed on premium received."
      run={f => im("POST", `bindings/${id}/pay-commission`, { paid_from: str(f, "account"), reference: str(f, "reference"), paid_on: optional(f, "on"), request_key: key() })}>
      <AccountSelect accounts={accounts} name="account" label="Paid from" />
      <Field label="Transfer reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Paid on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function RequestChange({ id }: { id: string }) {
  return (
    <Action label="Change or cancel" icon={<PenLine size={15} />} submitLabel="Send to insurer" hint="The insurer prices an amendment; a cancellation refunds unused premium pro rata (levy and fee are not refundable)."
      run={f => im("POST", `bindings/${id}/endorsements`, { kind: str(f, "kind"), effective_date: str(f, "effective"), note: str(f, "note"),
        changes: str(f, "change") ? { description: str(f, "change") } : {} })}>
      <Select label="Kind" name="kind" options={[["amendment", "Amendment (endorsement)"], ["cancellation", "Cancellation"]]} />
      <Field label="Takes effect" name="effective" type="date" defaultValue={todayIso()} required />
      <Field label="What changes (for an amendment)" name="change" maxLength={500} />
      <Text label="Note" name="note" required minLength={3} maxLength={1000} />
    </Action>
  )
}

export function DecideChange({ e }: { e: { id: string; kind: string; seq: number } }) {
  return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Action label={`Approve ${e.kind} #${e.seq}`} icon={<Check size={15} />} variant="primary" submitLabel="Approve"
        run={f => im("POST", `endorsements/${e.id}/decide`, { decision: "approved", premium_delta: e.kind === "amendment" && str(f, "delta") ? numOf(f, "delta") : undefined, note: str(f, "note") })}>
        {e.kind === "amendment" && <Field label="Premium change (+ more due, − refund)" name="delta" type="number" step="0.01" />}
        <Text label="Note" name="note" required minLength={3} maxLength={1000} />
      </Action>
      <Action label="Decline" icon={<X size={15} />} variant="ghost" submitLabel="Decline" run={f => im("POST", `endorsements/${e.id}/decide`, { decision: "declined", note: str(f, "note") })}>
        <Text label="Reason" name="note" required minLength={3} maxLength={1000} />
      </Action>
    </span>
  )
}

export function Lapse({ id }: { id: string }) {
  return (
    <Action label="Lapse for non-payment" icon={<CalendarClock size={15} />} variant="danger" submitLabel="Lapse" run={f => im("POST", `bindings/${id}/lapse`, { note: str(f, "note") })}>
      <Text label="Note" name="note" required minLength={3} maxLength={1000} />
    </Action>
  )
}

export function Renew({ id }: { id: string }) {
  const router = useRouter()
  return (
    <Action label="Start renewal" icon={<RotateCcw size={15} />} submitLabel="Start" hint="Creates a new quote request from this policy; send it to insurers as usual."
      run={async f => { const r = await im<{ request: { id: string } }>("POST", `bindings/${id}/renew`, { sum_insured: str(f, "sum") ? numOf(f, "sum") : undefined, request_key: key() }); router.push(`/dashboard/insurance/market/${r.request.id}`) }}>
      <Field label="New sum insured (leave blank to keep)" name="sum" type="number" step="0.01" min={1} />
    </Action>
  )
}

export function AttachToFinance({ id, agreementId, agreementNumber }: { id: string; agreementId: string; agreementNumber: string }) {
  return (
    <Action label={`Satisfy lender (${agreementNumber})`} icon={<Landmark size={15} />} variant="primary" submitLabel="Send as insurance evidence"
      hint="Records this policy as the financing agreement's insurance condition and tells the lender."
      run={() => im("POST", `bindings/${id}/finance-agreement`, { agreement_id: agreementId })} />
  )
}

export function ReportClaim({ id }: { id: string }) {
  const router = useRouter()
  return (
    <Action label="Report a claim" icon={<Siren size={15} />} submitLabel="Report"
      run={async f => {
        const r = await im<{ claim: { id: string } }>("POST", `bindings/${id}/claims`, { incident_date: str(f, "date"), incident_type: str(f, "type"), description: str(f, "description"),
          location: optional(f, "location"), police_ref: optional(f, "police"), claimed_amount: numOf(f, "amount"), workshop_workspace: optional(f, "workshop"), request_key: key() })
        router.push(`/dashboard/insurance/market/claims/${r.claim.id}`)
      }}>
      <Field label="Incident date" name="date" type="date" max={todayIso()} required />
      <Select label="Type" name="type" options={[["collision", "Collision"], ["theft", "Theft"], ["fire", "Fire"], ["flood", "Flood"], ["glass", "Glass"], ["vandalism", "Vandalism"], ["third_party", "Third-party"], ["other", "Other"]]} />
      <Text label="What happened" name="description" required minLength={10} maxLength={4000} />
      <Field label="Where" name="location" maxLength={200} />
      <Field label="Police reference" name="police" maxLength={100} />
      <Field label="Amount claimed (estimate)" name="amount" type="number" step="0.01" min={1} required />
      <Field label="Repairing workshop's workspace address (blank = your own workshop)" name="workshop" maxLength={100} />
    </Action>
  )
}
