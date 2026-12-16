"use client"

import { FilePlus2, FileWarning, ClipboardCheck, Check, X, Wrench, ReceiptText, Banknote, Scale, Lock, Undo2 } from "lucide-react"
import { Action, Field, Text, Select, str, numOf, optional, todayIso } from "@/components/market/action-form"
import { im } from "../../_call"

const key = () => crypto.randomUUID()
type Account = { code: string; name: string }
const DOCS: [string, string][] = [["damage_photos", "Damage photos"], ["police_abstract", "Police abstract"], ["repair_estimate", "Repair estimate"], ["assessor_report", "Assessor's report"],
  ["repair_invoice", "Repair invoice"], ["release_note", "Release note"], ["driving_licence", "Driving licence"], ["other", "Other"]]
const AccountSelect = ({ accounts, label }: { accounts: Account[]; label: string }) => <Select label={label} name="account" options={accounts.map(a => [a.code, `${a.code} · ${a.name}`])} />

export function AddEvidence({ id }: { id: string }) {
  return (
    <Action label="Add evidence" icon={<FilePlus2 size={15} />} submitLabel="Add" run={f => im("POST", `claims/${id}/documents`, { kind: str(f, "kind"), file_name: str(f, "file_name"), file_ref: str(f, "file_ref") })}>
      <Select label="Kind" name="kind" options={DOCS} />
      <Field label="File name" name="file_name" required maxLength={200} />
      <Field label="Where it is kept (Drive link or document reference)" name="file_ref" required minLength={3} maxLength={300} />
    </Action>
  )
}

export function RequestEvidence({ id }: { id: string }) {
  return (
    <Action label="Ask for evidence" icon={<FileWarning size={15} />} submitLabel="Send" run={f => im("POST", `claims/${id}/request-evidence`, { note: str(f, "note") })}>
      <Text label="What do you need?" name="note" required minLength={5} maxLength={2000} />
    </Action>
  )
}

export function Assess({ id, claimed }: { id: string; claimed: number }) {
  return (
    <Action label="Record assessment" icon={<ClipboardCheck size={15} />} variant="primary" submitLabel="Record" hint="Registers the claim in your own claims book."
      run={f => im("POST", `claims/${id}/assess`, { assessor_name: str(f, "assessor"), assessed_amount: numOf(f, "amount"), note: str(f, "note") })}>
      <Field label="Assessor" name="assessor" required minLength={2} maxLength={200} />
      <Field label="Assessed loss" name="amount" type="number" step="0.01" min={0.01} defaultValue={claimed} required />
      <Text label="Findings" name="note" required minLength={5} maxLength={4000} />
    </Action>
  )
}

export function DecideClaim({ id, assessed }: { id: string; assessed: number | null }) {
  return (
    <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <Action label="Authorise claim" icon={<Check size={15} />} variant="primary" submitLabel="Authorise" hint="Choose repair settlement for workshop jobs, or cash settlement for direct business/theft losses."
        run={f => im("POST", `claims/${id}/decide`, { decision: "authorised", approved_amount: numOf(f, "amount"), authorisation_ref: str(f, "ref"), settlement_basis: str(f, "basis") })}>
        <Select label="Settlement basis" name="basis" options={[["repair", "Workshop repair & invoice"], ["cash", "Direct cash settlement"]]} />
        <Field label="Approved amount" name="amount" type="number" step="0.01" min={0.01} defaultValue={assessed ?? undefined} required />
        <Field label="Authorisation reference" name="ref" required minLength={3} maxLength={100} />
      </Action>
      <Action label="Deny" icon={<X size={15} />} variant="danger" submitLabel="Deny" run={f => im("POST", `claims/${id}/decide`, { decision: "denied", reason: str(f, "reason") })}>
        <Text label="Reason (shown to the policyholder's side)" name="reason" required minLength={5} maxLength={2000} />
      </Action>
    </span>
  )
}

export function StartRepair({ id, jobCards }: { id: string; jobCards: { id: string; label: string }[] }) {
  return (
    <Action label="Link job card" icon={<Wrench size={15} />} variant="primary" submitLabel="Start repair" hint="The repair stays an ordinary job card in your workshop, on the vehicle's service history."
      run={f => im("POST", `claims/${id}/repair`, { job_card_id: str(f, "job") })}>
      {jobCards.length ? <Select label="Job card" name="job" options={jobCards.map(j => [j.id, j.label])} /> : <p className="g-td-sm">Open a job card for this vehicle first.</p>}
    </Action>
  )
}

export function LinkInvoice({ id, invoices }: { id: string; invoices: { id: string; label: string }[] }) {
  return (
    <Action label="Link repair invoice" icon={<ReceiptText size={15} />} variant="primary" submitLabel="Link" hint="Splits the invoice: the insurer pays the approved repair less the excess; the customer pays the excess and anything above the approval."
      run={f => im("POST", `claims/${id}/invoice`, { invoice_id: str(f, "invoice") })}>
      {invoices.length ? <Select label="Invoice" name="invoice" options={invoices.map(i => [i.id, i.label])} /> : <p className="g-td-sm">Bill the job card first.</p>}
    </Action>
  )
}

export function PayClaim({ id, amount, accounts }: { id: string; amount: string; accounts: Account[] }) {
  return (
    <Action label={`Pay workshop ${amount}`} icon={<Banknote size={15} />} variant="primary" submitLabel="Record payment"
      run={f => im("POST", `claims/${id}/pay`, { paid_from: str(f, "account"), reference: str(f, "reference"), paid_on: optional(f, "on"), request_key: key() })}>
      <AccountSelect accounts={accounts} label="Paid from" />
      <Field label="Transfer reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Paid on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function Receive({ id, payer, due, accounts }: { id: string; payer: "insurer" | "customer"; due: number; accounts: Account[] }) {
  return (
    <Action label={payer === "insurer" ? "Insurer's payment arrived" : "Customer paid their share"} icon={<Banknote size={15} />} submitLabel="Record receipt"
      run={f => im("POST", `claims/${id}/receive`, { payer, amount: numOf(f, "amount"), received_into: str(f, "account"), reference: str(f, "reference"), received_on: optional(f, "on"), request_key: key() })}>
      <Field label="Amount" name="amount" type="number" step="0.01" min={0.01} max={due} defaultValue={due} required />
      <AccountSelect accounts={accounts} label="Received into" />
      <Field label="Reference" name="reference" required minLength={3} maxLength={100} />
      <Field label="Received on" name="on" type="date" max={todayIso()} defaultValue={todayIso()} />
    </Action>
  )
}

export function Dispute({ id }: { id: string }) {
  return (
    <Action label="Dispute" icon={<Scale size={15} />} variant="ghost" submitLabel="Raise dispute" run={f => im("POST", `claims/${id}/dispute`, { note: str(f, "note") })}>
      <Text label="What is disputed" name="note" required minLength={10} maxLength={4000} />
    </Action>
  )
}

export function CloseClaim({ id }: { id: string }) {
  return (
    <Action label="Close claim" icon={<Lock size={15} />} submitLabel="Close" run={f => im("POST", `claims/${id}/close`, { note: str(f, "note") })}>
      <Text label="Closing note" name="note" required minLength={5} maxLength={2000} />
    </Action>
  )
}

export function WithdrawClaim({ id }: { id: string }) {
  return (
    <Action label="Withdraw claim" icon={<Undo2 size={15} />} variant="danger" submitLabel="Withdraw" run={f => im("POST", `claims/${id}/withdraw`, { reason: str(f, "reason") })}>
      <Text label="Reason" name="reason" required minLength={3} maxLength={1000} />
    </Action>
  )
}
