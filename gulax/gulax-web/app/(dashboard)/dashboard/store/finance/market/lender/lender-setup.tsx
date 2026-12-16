"use client"

import { Archive, EyeOff, Globe, Plus, Save, Upload, UserPlus } from "lucide-react"
import { Action, Field, Select, numOf, optional, str } from "@/components/market/action-form"
import { ASSET_LABEL, opts } from "@/components/market/options"
import { fm } from "../_call"

type P = { display_name: string; kind: string; licence_ref: string | null; contact_email: string | null; contact_phone: string | null } | null
const KINDS: [string, string][] = [["bank", "Bank"], ["microfinance", "Microfinance"], ["sacco", "SACCO"], ["leasing", "Leasing company"], ["dealer_finance", "Dealer giving its own credit"], ["other", "Other"]]
const DOCS: Record<string, string> = { national_id: "National ID", driving_licence: "Driving licence", payslip: "Payslip", bank_statement: "Bank statement", proforma_invoice: "Proforma invoice", guarantor_id: "Guarantor's ID", insurance_certificate: "Insurance certificate", deposit_receipt: "Deposit receipt" }

export function ProviderForm({ provider, dealer }: { provider: P; dealer?: boolean }) {
  return (
    <Action modal size="sm" label={provider ? "Edit profile" : "Set up profile"} icon={<Save size={15} />} variant={provider ? "outline" : "primary"} submitLabel="Save"
      hint="A new or changed licence goes to the platform to be checked before borrowers can see you."
      run={f => fm("PUT", "provider", { display_name: str(f, "name"), kind: str(f, "kind"), licence_ref: optional(f, "licence"), contact_email: optional(f, "email"), contact_phone: optional(f, "phone") })}>
      <Field label="Name borrowers see" name="name" required minLength={2} maxLength={200} defaultValue={provider?.display_name} />
      <Select label="Kind of lender" name="kind" defaultValue={provider?.kind ?? (dealer ? "dealer_finance" : "bank")} options={dealer ? KINDS.filter(([k]) => k === "dealer_finance") : KINDS} />
      <Field label="Licence number" name="licence" maxLength={120} defaultValue={provider?.licence_ref ?? undefined} />
      <div className="afm-grid">
        <Field label="Contact email" name="email" type="email" defaultValue={provider?.contact_email ?? undefined} />
        <Field label="Contact phone" name="phone" maxLength={40} defaultValue={provider?.contact_phone ?? undefined} />
      </div>
    </Action>
  )
}

export function PublishToggle({ published }: { published: boolean }) {
  return published
    ? <Action modal size="sm" label="Hide from marketplace" icon={<EyeOff size={15} />} variant="ghost" submitLabel="Hide" hint="Borrowers stop seeing your loans. Applications you already have are not affected." run={() => fm("POST", "provider/publish", { publish: false })} />
    : <Action modal size="sm" label="Show in marketplace" icon={<Globe size={15} />} variant="primary" submitLabel="Show" hint="Every business on Gulax can see your published loans and apply." run={() => fm("POST", "provider/publish", { publish: true })} />
}

export function ProductAction({ id, action }: { id: string; action: "publish" | "withdraw" }) {
  return action === "publish"
    ? <Action modal size="sm" label="Publish" icon={<Upload size={14} />} submitLabel="Publish" hint="Borrowers can apply from now on. An earlier version with the same short code is withdrawn." run={() => fm("POST", `products/${id}/publish`, {})} />
    : <Action modal size="sm" label="Withdraw" icon={<Archive size={14} />} variant="ghost" submitLabel="Withdraw" hint="Stops new applications. The ones you have carry on." run={() => fm("POST", `products/${id}/withdraw`, {})} />
}

export function NewProduct() {
  return (
    <Action size="sm" label="New loan product" icon={<Plus size={15} />} variant="primary" submitLabel="Save as draft" hint="Saved as a draft until you publish it. Reusing a short code makes a new version."
      run={f => {
        const classes = Object.keys(ASSET_LABEL).filter(c => f.get(`class_${c}`) === "on")
        if (!classes.length) throw new Error("Choose at least one thing this loan can pay for")
        return fm("POST", "products", {
          product_key: str(f, "key"), name: str(f, "name"), currency: str(f, "currency").toUpperCase(), min_amount: numOf(f, "min"), max_amount: numOf(f, "max"), min_term_months: numOf(f, "min_term"), max_term_months: numOf(f, "max_term"),
          rate_pct: numOf(f, "rate"), rate_method: str(f, "method"), frequency: str(f, "frequency"), arrangement_fee_pct: numOf(f, "fee_pct") || 0, arrangement_fee_fixed: numOf(f, "fee") || 0,
          min_deposit_pct: numOf(f, "deposit") || 0, max_balloon_pct: numOf(f, "balloon") || 0, guarantor_over: numOf(f, "guarantor") || undefined, insurance_required: f.get("insurance") === "on",
          asset_classes: classes, required_documents: Object.keys(DOCS).filter(d => f.get(`doc_${d}`) === "on"),
        })
      }}
      steps={[
        { label: "The loan", content: <>
          <div className="afm-grid">
            <Field label="Name" name="name" required minLength={3} maxLength={200} placeholder="Shop stock loan" />
            <Field label="Short code (small letters, numbers, dashes)" name="key" required pattern="[a-z0-9-]{3,60}" placeholder="shop-stock" />
            <Field label="Currency" name="currency" required defaultValue="TZS" pattern="[A-Za-z]{3}" maxLength={3} />
          </div>
          <fieldset className="afm-checks"><legend className="g-label">What it can pay for</legend>
            {opts(ASSET_LABEL).map(([c, l]) => <label key={c} className="afm-check"><input type="checkbox" name={`class_${c}`} /> {l}</label>)}
          </fieldset>
        </> },
        { label: "Terms", content: (
          <div className="afm-grid">
            <Field label="Smallest loan" name="min" type="number" required min={1} />
            <Field label="Largest loan" name="max" type="number" required min={1} />
            <Field label="Shortest (months)" name="min_term" type="number" required min={1} max={360} step={1} defaultValue={3} />
            <Field label="Longest (months)" name="max_term" type="number" required min={1} max={360} step={1} defaultValue={24} />
            <Field label="Interest % a year" name="rate" type="number" required min={0} max={200} step="any" />
            <Select label="Interest is charged on" name="method" options={[["reducing_balance", "What is still owed"], ["flat", "The full loan (flat)"]]} />
            <Select label="Repaid" name="frequency" options={[["monthly", "Every month"], ["weekly", "Every week"]]} />
            <Field label="Fee %" name="fee_pct" type="number" min={0} max={20} step="any" defaultValue={0} />
            <Field label="Fixed fee" name="fee" type="number" min={0} step="any" defaultValue={0} />
          </div>
        ) },
        { label: "What you ask for", content: <>
          <div className="afm-grid">
            <Field label="Smallest deposit %" name="deposit" type="number" min={0} max={90} step="any" defaultValue={0} />
            <Field label="Largest final payment %" name="balloon" type="number" min={0} max={80} step="any" defaultValue={0} />
            <Field label="Guarantor needed above" name="guarantor" type="number" min={1} />
          </div>
          <fieldset className="afm-checks"><legend className="g-label">Papers the borrower sends</legend>
            {opts(DOCS).map(([d, l]) => <label key={d} className="afm-check"><input type="checkbox" name={`doc_${d}`} defaultChecked={d === "national_id"} /> {l}</label>)}
          </fieldset>
          <label className="mkt-consent"><input type="checkbox" name="insurance" /><span>The item must be insured in your name before you pay out</span></label>
        </> },
      ]} />
  )
}

export function AuthoriseDealer() {
  return (
    <Action modal size="sm" label="Add a dealer" icon={<UserPlus size={15} />} variant="primary" submitLabel="Save" hint="A dealer sends you its customers' purchases. Businesses borrowing for themselves need no permission."
      run={f => fm("POST", "dealers", { dealer_workspace: str(f, "slug"), currency: str(f, "currency").toUpperCase(), max_amount: numOf(f, "max") || undefined, status: str(f, "status") })}>
      <Field label="Dealer's workspace address" name="slug" required minLength={2} maxLength={100} placeholder="The dealer gives you this" />
      <div className="afm-grid">
        <Field label="Currency" name="currency" required defaultValue="TZS" pattern="[A-Za-z]{3}" maxLength={3} />
        <Field label="Largest application (blank: no limit)" name="max" type="number" min={1} />
        <Select label="Status" name="status" options={[["active", "Active"], ["suspended", "Suspended"], ["revoked", "Removed"]]} />
      </div>
    </Action>
  )
}
