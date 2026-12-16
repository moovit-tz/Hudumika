"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Send, FilePlus2, X, Check, HandCoins, Banknote, KeyRound, RefreshCw, ShieldCheck } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { fm } from "../_call"
import { NumberInput } from "@/components/ui/number-input"

/** The exact wording the customer agrees to; its version is recorded with the consent. */
const CONSENT_TEXT_VERSION = "gulax-finance-consent-2026-12"
const CONSENT_TEXT = "I agree that this dealer may send my application, and only the documents ticked for each lender, to the lenders listed. Each lender may use them only to decide on this purchase and to service a loan I take from it."
const DOCS: [string, string][] = [["national_id", "National ID"], ["driving_licence", "Driving licence"], ["payslip", "Payslip"], ["bank_statement", "Bank statement"], ["proforma_invoice", "Proforma invoice"],
  ["guarantor_id", "Guarantor's ID"], ["insurance_certificate", "Insurance certificate"], ["deposit_receipt", "Deposit receipt"], ["other", "Other"]]
const docLabel = (k: string) => DOCS.find(d => d[0] === k)?.[1] ?? k
const today = () => new Date().toISOString().slice(0, 10)

/** One button that opens a small form; refreshes the page on success. */
function Action({ label, icon, variant = "outline", children, run, submitLabel }: {
  label: string; icon?: React.ReactNode; variant?: "primary" | "outline" | "ghost" | "danger"; submitLabel?: string
  children?: React.ReactNode; run: (f: FormData) => Promise<unknown>
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    try { await run(new FormData(e.currentTarget)); setOpen(false); router.refresh() } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" className={`g-btn g-btn-${variant}`} onClick={() => setOpen(true)}>{icon} {label}</button>
  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 10, padding: 14, maxWidth: 520 }}>
      <strong>{label}</strong>
      {children}
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}>
        <button className={`g-btn g-btn-${variant === "danger" ? "danger" : "primary"}`} disabled={busy}>{busy ? "Working…" : submitLabel ?? "Confirm"}</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </span>
    </form>
  )
}
const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span>{p.type === "number" ? <NumberInput className="g-input" {...(({ type: _t, value, defaultValue, ...r }) => ({ ...r, value: value as string | number | undefined, defaultValue: defaultValue as string | number | undefined }))(p)} /> : <input className="g-input" {...p} />}</label>
)
const Text = ({ label, ...p }: { label: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">{label}</span><textarea className="g-input" rows={3} {...p} /></label>
)
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim()

// ── Dealer ──────────────────────────────────────────────────────────────────

export function AddDocument({ id }: { id: string }) {
  return (
    <Action label="Add a document" icon={<FilePlus2 size={15} />} submitLabel="Add" run={f => fm("POST", `applications/${id}/documents`, { kind: s(f, "kind"), file_name: s(f, "file_name"), file_ref: s(f, "file_ref") })}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Kind</span>
        <select name="kind" className="g-input">{DOCS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <Field label="File name" name="file_name" required maxLength={200} />
      <Field label="Where it is kept (Drive link or document reference)" name="file_ref" required minLength={3} maxLength={300} />
    </Action>
  )
}

export function Withdraw({ id }: { id: string }) {
  return (
    <Action label="Withdraw application" icon={<X size={15} />} variant="danger" submitLabel="Withdraw" run={f => fm("POST", `applications/${id}/withdraw`, { reason: s(f, "reason") })}>
      <p className="g-td-sm" style={{ margin: 0 }}>Every lender is told, and any open offers lapse.</p>
      <Text label="Reason" name="reason" required minLength={3} maxLength={500} />
    </Action>
  )
}

type Option = {
  product_id: string; lender: string; lender_kind: string; name: string; currency: string; rate_pct: number; rate_method: string; frequency: string
  insurance_required: boolean; guarantor_required: boolean; required_documents: string[]; eligible: boolean; not_eligible_because: string[]
  indicative: { amount_financed: number; term_months: number; instalment: number; fees: number; total_interest: number; total_repayment: number }
}

/** Compare published terms, pick lenders and the documents each may read, record the customer's consent, send. */
export function SubmitToLenders({ app, documents }: { app: { id: string; asset_class: string; cash_price: number; deposit: number; term: number; currency: string }; documents: string[] }) {
  const router = useRouter()
  const [options, setOptions] = useState<Option[] | null>(null)
  const [basis, setBasis] = useState("")
  const [pick, setPick] = useState<Record<string, string[]>>({})
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const q = new URLSearchParams({ asset_class: app.asset_class, cash_price: String(app.cash_price), deposit: String(app.deposit), term_months: String(app.term), currency: app.currency })
    fm<{ basis: string; options: Option[] }>("GET", `market?${q}`).then(d => { setOptions(d.options); setBasis(d.basis) }).catch(e => setError((e as Error).message))
  }, [app.asset_class, app.cash_price, app.deposit, app.term, app.currency])
  const have = new Set(documents)
  const toggle = (o: Option) => setPick(p => {
    const n = { ...p }
    if (n[o.product_id]) delete n[o.product_id]; else n[o.product_id] = o.required_documents.filter(k => have.has(k))
    return n
  })
  const toggleDoc = (pid: string, k: string) => setPick(p => ({ ...p, [pid]: p[pid].includes(k) ? p[pid].filter(x => x !== k) : [...p[pid], k] }))
  async function send() {
    setBusy(true); setError("")
    try {
      await fm("POST", `applications/${app.id}/submit`, { consent: { text_version: CONSENT_TEXT_VERSION, customer_agreed: true },
        lenders: Object.entries(pick).map(([product_id, document_kinds]) => ({ product_id, document_kinds })) })
      setPick({}); setConsent(false); router.refresh()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  if (!options) return error ? <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span> : <p className="g-td-sm">Loading lenders&apos; published terms…</p>
  if (options.length === 0) return <p className="g-td-sm">No verified lender publishes terms for this kind of asset in {app.currency} yet.</p>
  const chosen = Object.keys(pick)
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <p className="g-td-sm" style={{ margin: 0 }}>{basis}</p>
      <div className="g-table-wrap"><table className="g-table">
        <thead><tr><th></th><th>Lender · product</th><th>Rate</th><th style={{ textAlign: "right" }}>Instalment</th><th style={{ textAlign: "right" }}>Total repayable</th><th>Needs</th></tr></thead>
        <tbody>{options.map(o => (
          <tr key={o.product_id} style={o.eligible ? undefined : { opacity: 0.6 }}>
            <td><input type="checkbox" aria-label={`Send to ${o.lender}`} disabled={!o.eligible} checked={!!pick[o.product_id]} onChange={() => toggle(o)} /></td>
            <td><strong>{o.lender}</strong><div className="g-td-sm">{o.name}</div>{!o.eligible && <div className="g-td-sm" style={{ color: "var(--st-red)" }}>{o.not_eligible_because.join("; ")}</div>}</td>
            <td className="g-td-sm">{o.rate_pct}% {o.rate_method === "flat" ? "flat" : "reducing"}, {o.frequency}</td>
            <td style={{ textAlign: "right" }} className="g-mono">{formatCurrency(o.indicative.instalment, o.currency)}</td>
            <td style={{ textAlign: "right" }} className="g-mono">{formatCurrency(o.indicative.total_repayment, o.currency)}</td>
            <td className="g-td-sm">{[...o.required_documents.map(docLabel), o.insurance_required ? "insurance naming the lender" : "", o.guarantor_required ? "a guarantor" : ""].filter(Boolean).join(", ")}</td>
          </tr>))}</tbody>
      </table></div>
      {chosen.map(pid => {
        const o = options.find(x => x.product_id === pid)!
        return (
          <fieldset key={pid} className="g-card" style={{ padding: 12, margin: 0 }}>
            <legend className="g-label">Documents {o.lender} may read</legend>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>{documents.length === 0 ? <span className="g-td-sm">Add documents above first.</span> : [...have].map(k => (
              <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={pick[pid].includes(k)} onChange={() => toggleDoc(pid, k)} />{docLabel(k)}</label>))}</div>
            {o.required_documents.some(k => !have.has(k)) && <p className="g-td-sm" style={{ margin: "8px 0 0" }}>This lender asks for {o.required_documents.filter(k => !have.has(k)).map(docLabel).join(", ")}, which you have not added.</p>}
          </fieldset>
        )
      })}
      {chosen.length > 0 && (
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start" }} className="g-card">
          <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} style={{ marginTop: 4 }} />
          <span><strong>The customer has read and agreed to this:</strong> &ldquo;{CONSENT_TEXT}&rdquo; <span className="g-td-sm">({CONSENT_TEXT_VERSION})</span></span>
        </label>
      )}
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button type="button" className="g-btn g-btn-primary" disabled={busy || chosen.length === 0 || !consent} onClick={send}>
        <Send size={15} /> {busy ? "Sending…" : `Send to ${chosen.length || ""} lender${chosen.length === 1 ? "" : "s"}`}</button></div>
    </div>
  )
}

export function RespondToLender({ shareId }: { shareId: string }) {
  return (
    <Action label="Answer the lender" icon={<Send size={15} />} variant="primary" submitLabel="Send answer"
      run={f => fm("POST", `shares/${shareId}/respond`, { note: s(f, "note"), add_document_kinds: f.getAll("docs").map(String) })}>
      <Text label="Your answer" name="note" required minLength={3} maxLength={2000} />
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="g-label">Also let this lender read (the customer must agree)</legend>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{DOCS.map(([k, l]) => <label key={k} style={{ display: "flex", gap: 6 }}><input type="checkbox" name="docs" value={k} />{l}</label>)}</div></fieldset>
    </Action>
  )
}

// ── Offers (both sides) ─────────────────────────────────────────────────────

export function OfferButtons({ offer, viewer, total, own }: { own: boolean; offer: { id: string; kind: string }; viewer: "dealer" | "lender"; total: string }) {
  const key = useRef(crypto.randomUUID())
  if (viewer === "lender") return <Action label="Withdraw offer" icon={<X size={15} />} variant="ghost" submitLabel="Withdraw" run={() => fm("POST", `offers/${offer.id}/withdraw`, {})} />
  if (offer.kind !== "approved") return <p className="g-td-sm" style={{ margin: 0 }}>Indicative only: the lender must approve before it can be accepted.</p>
  return (
    <Action label="Accept this offer" icon={<Check size={15} />} variant="primary" submitLabel={own ? "Accept the loan" : "Accept on the customer's behalf"}
      run={() => fm("POST", `offers/${offer.id}/accept`, { customer_confirmed: true, request_key: key.current })}>
      <p style={{ margin: 0 }}>{own ? "You agree" : "The customer agrees"} to repay <strong>{total}</strong> on these terms. Every other lender&apos;s offer lapses.</p>
    </Action>
  )
}

// ── Lender ──────────────────────────────────────────────────────────────────

export function LenderDecision({ shareId, status }: { shareId: string; status: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {status === "received" && <button type="button" className="g-btn g-btn-outline" disabled={busy}
        onClick={async () => { setBusy(true); try { await fm("POST", `shares/${shareId}/review`, {}); router.refresh() } finally { setBusy(false) } }}>Start review</button>}
      <Action label="Ask for more" run={f => fm("POST", `shares/${shareId}/request-info`, { note: s(f, "note") })} submitLabel="Send question">
        <Text label="What you need" name="note" required minLength={3} maxLength={2000} />
      </Action>
      <Action label="Decline" variant="danger" run={f => fm("POST", `shares/${shareId}/decline`, { note: s(f, "note") })} submitLabel="Decline">
        <Text label="Reason (the dealer sees it)" name="note" required minLength={3} maxLength={2000} />
      </Action>
    </div>
  )
}

export function MakeOffer({ shareId, requested, term }: { shareId: string; requested: number; term: number }) {
  return (
    <Action label="Make an offer" icon={<HandCoins size={15} />} variant="primary" submitLabel="Send offer" run={f => {
      const num = (k: string) => (s(f, k) === "" ? undefined : Number(s(f, k)))
      return fm("POST", `shares/${shareId}/offers`, { kind: s(f, "kind"), amount_financed: num("amount"), term_months: num("term"), rate_pct: num("rate"), balloon: num("balloon") ?? 0,
        valid_days: num("valid_days") ?? 14, conditions: s(f, "conditions").split("\n").map(x => x.trim()).filter(Boolean) })
    }}>
      <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Kind</span>
        <select name="kind" className="g-input" defaultValue="approved"><option value="approved">Approved (the customer can accept it)</option><option value="indicative">Indicative (subject to review)</option></select></label>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
        <Field label="Amount financed" name="amount" type="number" min="1" step="any" defaultValue={requested} />
        <Field label="Term (months)" name="term" type="number" min="1" max="360" step="1" defaultValue={term} />
        <Field label="Rate % (blank: product rate)" name="rate" type="number" min="0" max="200" step="any" />
        <Field label="Balloon" name="balloon" type="number" min="0" step="any" defaultValue={0} />
        <Field label="Valid for (days)" name="valid_days" type="number" min="1" max="60" step="1" defaultValue={14} />
      </div>
      <Text label="Conditions, one per line" name="conditions" placeholder={"Comprehensive cover naming us as interested party\nLogbook held by us until paid off"} />
      <p className="g-td-sm" style={{ margin: 0 }}>Instalments and totals are worked out from your published product with the same schedule your ledger uses.</p>
    </Action>
  )
}

// ── Agreement ───────────────────────────────────────────────────────────────

type G = { id: string; stage: string; deposit: boolean; insurance: boolean }

export function DealerAgreementSteps({ g, invoices }: { g: G; invoices: { id: string; label: string }[] }) {
  const A = `agreements/${g.id}`
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
      {["contracted", "conditions_met"].includes(g.stage) && !g.deposit && (
        <Action label="Record the deposit" icon={<Banknote size={15} />} run={f => fm("POST", `${A}/deposit`, { evidence: s(f, "evidence") })}>
          <Field label="Receipt or reference" name="evidence" required minLength={3} maxLength={300} />
        </Action>)}
      {["contracted", "conditions_met"].includes(g.stage) && !g.insurance && (
        <Action label="Record insurance" icon={<ShieldCheck size={15} />} run={f => fm("POST", `${A}/insurance`, { kind: "external", insurer: s(f, "insurer"), policy_number: s(f, "policy_number"),
          valid_to: s(f, "valid_to"), lender_noted: f.get("lender_noted") === "on" })}>
          <Field label="Insurer" name="insurer" required minLength={2} maxLength={200} />
          <Field label="Policy number" name="policy_number" required minLength={2} maxLength={100} />
          <Field label="Cover ends" name="valid_to" type="date" required min={today()} />
          <label style={{ display: "flex", gap: 8 }}><input type="checkbox" name="lender_noted" /> The policy names the lender as interested party</label>
        </Action>)}
      {g.stage === "contracted" && g.deposit && g.insurance && <p className="g-td-sm" style={{ margin: 0 }}>Waiting for the lender to confirm the conditions.</p>}
      {g.stage === "conditions_met" && <p className="g-td-sm" style={{ margin: 0 }}>Waiting for the lender to pay out.</p>}
      {g.stage === "disbursed" && (
        <Action label="Record the money received" icon={<Banknote size={15} />} variant="primary" run={f => fm("POST", `${A}/dealer-receipt`, { invoice_id: s(f, "invoice_id"), bank_reference: s(f, "bank_reference"), received_on: s(f, "received_on") || undefined })}>
          <p className="g-td-sm" style={{ margin: 0 }}>Records the lender&apos;s payment against your sale invoice for this customer.</p>
          {invoices.length === 0 ? <span role="alert">This customer has no invoice with a balance. Raise the sale invoice first.</span> : (
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Sale invoice</span>
              <select name="invoice_id" className="g-input" required>{invoices.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</select></label>)}
          <Field label="Bank reference" name="bank_reference" required minLength={3} maxLength={100} />
          <Field label="Received on" name="received_on" type="date" defaultValue={today()} max={today()} />
        </Action>)}
      {g.stage === "dealer_received" && (
        <Action label="Hand over the vehicle" icon={<KeyRound size={15} />} variant="primary" run={f => fm("POST", `${A}/handover`, { note: s(f, "note"), odometer: s(f, "odometer") ? Number(s(f, "odometer")) : undefined })}>
          <Text label="What was handed over" name="note" required minLength={3} maxLength={1000} placeholder="Keys (2), logbook copy, service book" />
          <Field label="Odometer" name="odometer" type="number" min="0" step="1" />
        </Action>)}
    </div>
  )
}

export function LenderAgreementSteps({ g, accounts }: { g: G; accounts: { code: string; name: string }[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const A = `agreements/${g.id}`
  const quick = async (path: string) => { setBusy(true); setError(""); try { await fm("POST", path, {}); router.refresh() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        {g.stage === "contracted" && (g.deposit && g.insurance
          ? <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={() => quick(`${A}/confirm-conditions`)}><Check size={15} /> Confirm conditions are met</button>
          : <p className="g-td-sm" style={{ margin: 0 }}>Waiting for the dealer to record the deposit and insurance.</p>)}
        {g.stage === "conditions_met" && (
          <Action label="Pay out to the dealer" icon={<Banknote size={15} />} variant="primary" submitLabel="Confirm payout"
            run={f => fm("POST", `${A}/disburse`, { paid_from: s(f, "paid_from"), bank_reference: s(f, "bank_reference"), disbursed_on: s(f, "disbursed_on") || undefined })}>
            <p className="g-td-sm" style={{ margin: 0 }}>Creates the borrower and the loan in your own books and posts the payout: Loans Receivable (1140) up, the chosen account down.</p>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Paid from</span>
              <select name="paid_from" className="g-input">{accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
            <Field label="Transfer reference" name="bank_reference" required minLength={3} maxLength={100} />
            <Field label="Payout date" name="disbursed_on" type="date" defaultValue={today()} max={today()} />
          </Action>)}
        {["contracted", "conditions_met"].includes(g.stage) && (
          <Action label="Payout failed" variant="danger" submitLabel="Mark failed" run={f => fm("POST", `${A}/disbursement-failed`, { reason: s(f, "reason") })}>
            <p className="g-td-sm" style={{ margin: 0 }}>Frees the purchase so the dealer can go to another lender.</p>
            <Text label="What happened" name="reason" required minLength={5} maxLength={500} />
          </Action>)}
        {["handed_over", "repaying", "dealer_received", "disbursed"].includes(g.stage) && (
          <button type="button" className="g-btn g-btn-outline" disabled={busy} onClick={() => quick(`${A}/sync`)}><RefreshCw size={15} /> Update from the loan</button>)}
        {g.stage === "paid_off" && (
          <Action label="Release ownership" icon={<KeyRound size={15} />} variant="primary" submitLabel="Release" run={f => fm("POST", `${A}/release`, { evidence: s(f, "evidence") })}>
            <Text label="Release letter or logbook transfer reference" name="evidence" required minLength={5} maxLength={500} />
          </Action>)}
      </div>
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
    </div>
  )
}
