"use client"

/** Finance marketplace for the businesses that borrow: compare loans, apply, follow the decision, and show your sales record. */
import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Ban, BarChart3, Eye, Plus, Send } from "lucide-react"
import { Action, Field, Select, numOf, optional, str } from "@/components/market/action-form"
import { Badge, DeskEmpty, DeskTable, DeskTabs, Two } from "@/components/market/desk"
import { Popup, Shelf } from "@/components/market/shelf"
import { ASSET_LABEL, initialCap, opts } from "@/components/market/options"
import { APP_STATUS, STAGE_LABEL } from "@/lib/data/finance-market-labels"
import { NumberInput } from "@/components/ui/number-input"
import { formatCurrency } from "@/lib/utils"
import type { AppRow } from "@/lib/data/finance-market"
import { fm } from "./_call"

const CONSENT = "gulax-finance-consent-2026-12"
const DOC: Record<string, string> = { national_id: "Owner's national ID", driving_licence: "Driving licence", payslip: "Payslip", bank_statement: "Bank statement", proforma_invoice: "Proforma invoice", guarantor_id: "Guarantor's ID", insurance_certificate: "Insurance certificate", deposit_receipt: "Deposit receipt", other: "Other" }
const PURPOSE: [string, string][] = [["merchant_inventory", "Buy stock"], ["working_capital", "Run the business"], ["equipment", "Buy equipment or tools"], ["asset_purchase", "Buy a vehicle or machine"], ["supplier_invoice", "Pay a supplier"], ["repair", "Repair something"]]
const LENDERS: [string, string][] = [["bank", "Bank"], ["microfinance", "Microfinance"], ["sacco", "SACCO"], ["leasing", "Leasing"], ["dealer_finance", "Vehicle dealer"]]
const WAITING: Record<string, string> = { dealer: "You", lender: "Lender", customer: "You" }

type Product = {
  id: string; name: string; currency: string; min_amount: string; max_amount: string; min_term_months: number; max_term_months: number; rate_pct: string; rate_method: string; frequency: string
  arrangement_fee_pct: string; arrangement_fee_fixed: string; min_deposit_pct: string; asset_classes: string[]; insurance_required: boolean; guarantor_over: string | null; required_documents: string[]
  lender: string; lender_kind: string; licence_ref: string | null; contact_phone: string | null; contact_email: string | null
}
export type SalesRecord = {
  id: string; period_start: string; period_end: string; currency: string; gross_sales: string; net_settled_sales: string; refunds_total: string; outstanding_receivables: string; created_at: string
  channel_breakdown: Record<string, { gross: number; settled: number; sales: number }>; data_gaps: string[]
  grants: { provider_tenant_id: string; revoked_at: string | null; expires_at: string }[]
}

const perYear = (p: Product) => (p.frequency === "weekly" ? 52 : 12)
const payments = (p: Product, months: number) => Math.max(1, Math.round((months / 12) * perYear(p)))
/** The lender's own offer is exact; this is the same arithmetic without its rounding. */
function instalment(p: Product, amount: number, months: number) {
  const n = payments(p, months), r = Number(p.rate_pct) / 100 / perYear(p)
  if (p.rate_method === "flat") return (amount + amount * (Number(p.rate_pct) / 100) * (months / 12)) / n
  return r === 0 ? amount / n : (amount * r) / (1 - Math.pow(1 + r, -n))
}
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
const live = (g: SalesRecord["grants"][number]) => !g.revoked_at && new Date(g.expires_at) > new Date()

function Apply({ picked, label, amount, months, asset, onDone }: { picked: Product[]; label: string; amount: number; months: number; asset: string; onDone: () => void }) {
  // A retry after a dropped connection must not make a second application.
  const keys = useRef(new Map<string, string>())
  const keyFor = (body: object) => {
    const k = JSON.stringify(body)
    if (!keys.current.has(k)) keys.current.set(k, crypto.randomUUID())
    return keys.current.get(k)!
  }
  const record = useRef<string | null>(null)
  const shared = Object.keys(ASSET_LABEL).filter(a => picked.every(p => p.asset_classes.includes(a)))
  const docs = [...new Set(picked.flatMap(p => p.required_documents ?? []))]
  const cur = picked[0].currency
  const lenders = picked.map(p => p.lender).join(", ")
  if (!shared.length || picked.some(p => p.currency !== cur)) return <span className="mkt-tip">These loans pay for different things. Apply to them one at a time.</span>
  return (
    <Action size="sm" label={label} icon={<Send size={14} />} variant="primary" submitLabel="Send application"
      run={async f => {
        if (f.get("agree") !== "on") throw new Error("Tick the box to agree to share this with the lender")
        const sales = f.get("sales") === "on"
        if (sales && !record.current) {
          const to = new Date(), from = new Date(to)
          from.setFullYear(to.getFullYear() - 1)
          const r = await fm<{ summary: { id: string } }>("POST", "sales-summaries", { period_start: from.toISOString().slice(0, 10), period_end: to.toISOString().slice(0, 10), currency: cur })
          record.current = r.summary.id
        }
        const body = {
          applicant_type: "tenant_business", facility_kind: str(f, "purpose"), asset_class: str(f, "asset"), business_purpose: str(f, "what"), currency: cur, cash_price: numOf(f, "price"),
          deposit: numOf(f, "deposit") || 0, requested_term_months: numOf(f, "months"), guarantor_name: optional(f, "g_name"), guarantor_phone: optional(f, "g_phone"),
          ...(sales ? { sales_summary_id: record.current } : {}),
        }
        const a = await fm<{ id: string }>("POST", "applications", { ...body, request_key: keyFor(body) })
        await fm("POST", `applications/${a.id}/submit`, { consent: { text_version: CONSENT, customer_agreed: true }, lenders: picked.map(p => ({ product_id: p.id, document_kinds: p.required_documents ?? [] })) })
        onDone()
      }}
      steps={[
        { label: "The loan", content: <>
          <p className="afm-hint">To {picked.map(p => `${p.lender} (${p.name})`).join(", ")}</p>
          <div className="afm-grid">
            <Select label="What is it for?" name="purpose" options={PURPOSE} />
            <Select label="Category" name="asset" defaultValue={shared.includes(asset) ? asset : shared[0]} options={shared.map(a => [a, ASSET_LABEL[a]])} />
            <Field label={`Total cost (${cur})`} name="price" type="number" min={1} defaultValue={amount} required />
            <Field label={`You pay yourself (${cur})`} name="deposit" type="number" min={0} defaultValue={0} />
            <Field label="Months to repay" name="months" type="number" min={1} max={360} step={1} defaultValue={months} required />
          </div>
          <Field label="Describe what you will buy or pay for" name="what" required minLength={3} maxLength={300} placeholder="Brake pads and filters for the Kariakoo shop" />
        </> },
        { label: "Support", content: <>
          <label className="mkt-consent"><input type="checkbox" name="sales" defaultChecked />
            <span><strong>Attach my sales record</strong><br />Your last 12 months of sales and payments in Gulax, as totals. Lenders don&apos;t see your customers, and you can stop sharing at any time.</span></label>
          <div className="afm-grid"><Field label="Guarantor's name (optional)" name="g_name" maxLength={200} /><Field label="Guarantor's phone" name="g_phone" type="tel" maxLength={40} /></div>
          {docs.length > 0 && <p className="afm-hint">You add these on the application afterwards: {docs.map(d => DOC[d] ?? d).join(", ")}.</p>}
        </> },
        { label: "Agree and send", content: <>
          <p className="afm-hint">Only the lenders you picked see this application. Sending it does not commit you to a loan.</p>
          <label className="mkt-consent"><input type="checkbox" name="agree" /><span>I have the right to apply for this business, and I agree to share this application with {lenders}.</span></label>
        </> },
      ]} />
  )
}

function RecordActions({ s }: { s: SalesRecord }) {
  const [open, setOpen] = useState(false)
  const m = (v: unknown) => formatCurrency(Number(v ?? 0), s.currency)
  const on = s.grants.filter(live)
  return (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
      <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(true)}><Eye size={14} /> View</button>
      {on.length > 0 && <Action modal size="sm" label="Stop sharing" icon={<Ban size={14} />} variant="ghost" submitLabel="Stop sharing"
        hint={`${on.length} lender${on.length > 1 ? "s" : ""} can see this record. They lose access straight away.`}
        run={() => Promise.all(on.map(g => fm("POST", `sales-summaries/${s.id}/revoke`, { provider_tenant_id: g.provider_tenant_id })))} />}
      {open && (
        <Popup title={`${day(s.period_start)} to ${day(s.period_end)}`} onClose={() => setOpen(false)}>
          <dl className="mkt-detail">
            <div><dt>Sold</dt><dd>{m(s.gross_sales)}</dd></div><div><dt>Paid to you</dt><dd>{m(s.net_settled_sales)}</dd></div>
            <div><dt>Refunded</dt><dd>{m(s.refunds_total)}</dd></div><div><dt>Still owed to you</dt><dd>{m(s.outstanding_receivables)}</dd></div>
            {Object.entries(s.channel_breakdown ?? {}).map(([k, v]) => <div key={k}><dt>{initialCap(k)} ({v.sales} sales)</dt><dd>{m(v.gross)}</dd></div>)}
          </dl>
          {s.data_gaps?.length > 0 && <div><strong style={{ fontSize: 13 }}>What the lender is told about gaps</strong><ul className="mkt-list">{s.data_gaps.map(g => <li key={g}>{g}</li>)}</ul></div>}
        </Popup>
      )}
    </span>
  )
}

type Tab = "shop" | "mine" | "record"
export function FinanceMarketClient({ apps, records, canApply, dealer }: { apps: AppRow[]; records: SalesRecord[]; canApply: boolean; dealer: boolean }) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>("shop")
  const [amount, setAmount] = useState("10000000")
  const [months, setMonths] = useState("12")
  const [asset, setAsset] = useState("")
  const [kind, setKind] = useState("")
  const amt = Number(amount) || 0, mon = Math.max(1, Number(months) || 1)
  const toAnswer = apps.filter(a => a.open_offers > 0 && !a.agreement_stage).length

  return (
    <section className="g-card isx" aria-label="Finance marketplace">
      <DeskTabs<Tab> label="Finance marketplace" value={tab} onChange={setTab}
        tabs={[{ v: "shop", l: "Find a loan" }, { v: "mine", l: "My applications", n: apps.length }, ...(canApply ? [{ v: "record" as const, l: "My sales record" }] : [])]}>
        {toAnswer > 0 && tab !== "mine" && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setTab("mine")}>{toAnswer} offer{toAnswer > 1 ? "s" : ""} to answer</button>}
        {dealer && <Link href="/dashboard/store/finance/market/new" className="g-btn g-btn-outline g-btn-sm"><Plus size={15} /> Apply for a customer</Link>}
        {tab === "record" && (
          <Action modal size="sm" label="New sales record" icon={<BarChart3 size={14} />} variant="primary" submitLabel="Make record" hint="Totals your sales in Gulax for a period. No lender sees it until you attach it to an application."
            run={f => fm("POST", "sales-summaries", { period_start: str(f, "from"), period_end: str(f, "to") })}>
            <div className="afm-grid"><Field label="From" name="from" type="date" required /><Field label="To" name="to" type="date" required /></div>
          </Action>
        )}
      </DeskTabs>

      {tab === "shop" && (
        <Shelf<Product> art="finance" noun="loan" needTitle="What do you need?" tip="Repayments are estimates. The lender's offer gives the exact figure."
          need={<>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount (TZS)</span><NumberInput className="g-input" min={0} value={amount} onChange={e => setAmount(e.target.value)} /></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Months to repay</span><NumberInput className="g-input" min={1} max={360} step={1} value={months} onChange={e => setMonths(e.target.value)} /></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">To pay for</span>
              <select className="g-input" value={asset} onChange={e => setAsset(e.target.value)}><option value="">Anything</option>{opts(ASSET_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Lender</span>
              <select className="g-input" value={kind} onChange={e => setKind(e.target.value)}><option value="">Any lender</option>{LENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </>}
          filter={{ asset_class: asset, kind, amount: amt > 0 ? String(amt) : "", months: String(mon) }} sorts={[["rate", "Lowest rate"], ["amount", "Largest loan"], ["newest", "Newest"]]}
          load={q => fm("GET", `market/products?${q}`)}
          view={p => {
            const m = (v: unknown) => formatCurrency(Number(v), p.currency), lo = Number(p.min_amount), hi = Number(p.max_amount)
            const fits = amt >= lo && amt <= hi && mon >= p.min_term_months && mon <= p.max_term_months
            const fee = (Number(p.arrangement_fee_pct) / 100) * amt + Number(p.arrangement_fee_fixed), each = instalment(p, amt, mon)
            return {
              id: p.id, name: p.name, provider: p.lender, kind: LENDERS.find(([k]) => k === p.lender_kind)?.[1] ?? initialCap(p.lender_kind), fits,
              price: fits ? m(Math.round(each)) : amt < lo || amt > hi ? `Lends ${m(lo)} to ${m(hi)}` : `${p.min_term_months} to ${p.max_term_months} months only`, unit: p.frequency === "weekly" ? "a week" : "a month",
              facts: [["Interest a year", `${Number(p.rate_pct)}%${p.rate_method === "flat" ? " flat" : ""}`], ["Fees", m(Math.round(fee))], ["Deposit", Number(p.min_deposit_pct) ? `${Number(p.min_deposit_pct)}%` : "None"]],
              more: [["Total to repay", fits ? m(Math.round(each * payments(p, mon) + fee)) : "—"], ["Lends", `${m(lo)} to ${m(hi)}`], ["Over", `${p.min_term_months} to ${p.max_term_months} months`],
                ["Insurance", p.insurance_required ? "Needed before payout" : "Not needed"], ["Guarantor", p.guarantor_over ? `Above ${m(p.guarantor_over)}` : "Not needed"], ["Licence", p.licence_ref ?? "—"],
                ["Contact", [p.contact_phone, p.contact_email].filter(Boolean).join(" · ") || "—"]],
              lists: [{ title: "What it pays for", items: p.asset_classes.map(a => ASSET_LABEL[a] ?? a) }, { title: "Papers the lender asks for", items: (p.required_documents ?? []).map(d => DOC[d] ?? d) }],
            }
          }}
          apply={canApply ? (picked, label, done) => <Apply picked={picked} label={label} amount={amt} months={mon} asset={asset} onDone={() => { done(); setTab("mine"); router.refresh() }} /> : null} />
      )}

      {tab === "mine" && (
        <DeskTable<AppRow> rows={apps} rowKey={a => a.id} href={a => `/dashboard/store/finance/market/${a.id}`}
          empty={<DeskEmpty art="finance" title="No applications yet" text="Pick a loan, or compare a few and apply to them together."><button type="button" className="g-btn g-btn-primary" onClick={() => setTab("shop")}>Find a loan</button></DeskEmpty>}
          columns={[
            { head: "Application", cell: a => <Two a={a.vehicle_description} b={a.application_number} /> },
            ...(dealer ? [{ head: "For", cls: "isx-col-md", cell: (a: AppRow) => a.applicant_name }] : []),
            { head: "Amount", cls: "num", cell: a => <strong>{formatCurrency(a.requested_amount, a.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: a => a.agreement_stage ? <Two a={<Badge v={APP_STATUS[a.status]} />} b={STAGE_LABEL[a.agreement_stage]} />
              : a.open_offers > 0 ? <span className="g-badge g-badge-blue">{a.open_offers} offer{a.open_offers > 1 ? "s" : ""}</span> : <Badge v={APP_STATUS[a.status] ?? [a.status, "g-badge-gray"]} /> },
            { head: "Waiting for", cls: "isx-col-sm", cell: a => WAITING[a.next_actor ?? ""] ?? "—" },
            { head: "Started", cls: "isx-col-md", cell: a => day(a.created_at) },
          ]} />
      )}

      {tab === "record" && (
        <DeskTable<SalesRecord> rows={records} rowKey={s => s.id}
          empty={<DeskEmpty art="marketplace" title="No sales record yet" text="Lenders can see your real sales when you attach one. Make one here, or tick it when you apply." />}
          columns={[
            { head: "Period", cell: s => <Two a={`${day(s.period_start)} to ${day(s.period_end)}`} b={`Made ${day(s.created_at)}`} /> },
            { head: "Sold", cls: "num", cell: s => <strong>{formatCurrency(Number(s.gross_sales), s.currency)}</strong> },
            { head: "Paid to you", cls: "num isx-col-sm", cell: s => formatCurrency(Number(s.net_settled_sales), s.currency) },
            { head: "Shared with", cls: "isx-col-md", cell: s => { const n = s.grants.filter(live).length; return n ? `${n} lender${n > 1 ? "s" : ""}` : "Nobody" } },
            { head: "Action", cls: "isx-keep", cell: s => <RecordActions s={s} /> },
          ]} />
      )}
    </section>
  )
}
