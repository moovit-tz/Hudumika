"use client"

/** Insurance marketplace for the businesses that buy cover: compare, apply, hold policies, claim. */
import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Plus, Send } from "lucide-react"
import { Action, Field, Select, numOf, optional, str, todayIso } from "@/components/market/action-form"
import { Badge, DeskEmpty, DeskTable, DeskTabs, Two } from "@/components/market/desk"
import { Shelf } from "@/components/market/shelf"
import { COVER_CLASS_LABEL, initialCap, opts } from "@/components/market/options"
import { NumberInput } from "@/components/ui/number-input"
import { formatCurrency } from "@/lib/utils"
import type { ClaimListRow, RequestRow } from "@/lib/data/insurance-market"
import { im } from "./_call"

const CONSENT = "gulax-insurance-consent-2026-12"
const COVER: Record<string, string> = { comprehensive: "Comprehensive", tpft: "Third party, fire and theft", tpo: "Third party only", act_only: "Act only" }
const DOC: Record<string, string> = { national_id: "Owner's national ID", driving_licence: "Driving licence", logbook: "Logbook", valuation_report: "Valuation report", inspection_photos: "Photos", proposal_form: "Proposal form" }
const USE: [string, string][] = [["garage_operations", "Running the business"], ["commercial", "Carrying goods or people"], ["hire", "Hiring it out"], ["premises", "A building"], ["custody", "Looking after customers' property"], ["private", "Private use"]]

type Product = {
  id: string; name: string; line: string; cover_type: string; currency: string; asset_classes: string[]; min_sum_insured: string; max_sum_insured: string; base_rate_pct: string; min_premium: string
  policy_fee: string; levy_pct: string; excess_pct: string; excess_min: string; term_months: number; addons: { key: string; label: string; rate_pct?: number; flat?: number }[]; limits: { label: string; amount: number }[]
  exclusions: string[]; required_documents: string[] | null; insurer_name: string; insurer_kind: string; licence_ref: string | null; contact_phone: string | null; contact_email: string | null
}
type Labels = Record<"request" | "stage" | "claim", Record<string, [string, string]>>

function Apply({ picked, label, sum, asset, onDone }: { picked: Product[]; label: string; sum: number; asset: string; onDone: () => void }) {
  // A retry after a dropped connection must not make a second request.
  const keys = useRef(new Map<string, string>())
  const keyFor = (body: object) => {
    const k = JSON.stringify(body)
    if (!keys.current.has(k)) keys.current.set(k, crypto.randomUUID())
    return keys.current.get(k)!
  }
  const shared = Object.keys(COVER_CLASS_LABEL).filter(a => picked.every(p => p.asset_classes.includes(a)))
  const cur = picked[0].currency, covers = [...new Set(picked.map(p => p.cover_type))]
  if (!shared.length || covers.length > 1 || picked.some(p => p.currency !== cur)) return <span className="mkt-tip">These policies cover different things. Apply to them one at a time.</span>
  const docs = [...new Set(picked.flatMap(p => p.required_documents ?? []))]
  return (
    <Action size="sm" label={label} icon={<Send size={14} />} variant="primary" submitLabel="Ask for quotes"
      run={async f => {
        if (f.get("agree") !== "on") throw new Error("Tick the box to agree to share this with the insurer")
        const body = {
          application_mode: "direct_business", asset_class: str(f, "asset"), asset_description: str(f, "what"), asset_identifier: optional(f, "reg"), use_type: str(f, "use"), sum_insured: numOf(f, "sum"),
          currency: cur, cover_type: covers[0], cover_start: str(f, "start"), interested_party: optional(f, "party"),
          risk_details: { location: str(f, "where"), security: str(f, "security"), claims_last_3_years: str(f, "claims") },
        }
        const r = await im<{ request: { id: string } }>("POST", "requests", { ...body, request_key: keyFor(body) })
        await im("POST", `requests/${r.request.id}/submit`, { consent: { text_version: CONSENT, customer_agreed: true }, insurers: picked.map(p => ({ product_id: p.id, document_kinds: p.required_documents ?? [] })) })
        onDone()
      }}
      steps={[
        { label: "What you insure", content: <>
          <p className="afm-hint">To {picked.map(p => `${p.insurer_name} (${p.name})`).join(", ")}</p>
          <div className="afm-grid">
            <Select label="Category" name="asset" defaultValue={shared.includes(asset) ? asset : shared[0]} options={shared.map(a => [a, COVER_CLASS_LABEL[a]])} />
            <Select label="Used for" name="use" options={USE} />
            <Field label={`Value (${cur})`} name="sum" type="number" min={1} defaultValue={sum} required />
            <Field label="Cover starts" name="start" type="date" min={todayIso()} defaultValue={todayIso()} required />
          </div>
          <Field label="Describe it" name="what" required minLength={3} maxLength={300} placeholder="Spare parts on shelves and in the store room" />
          <Field label="Registration or serial number (if it has one)" name="reg" maxLength={80} />
        </> },
        { label: "The risk", content: (
          <div className="afm-grid">
            <Field label="Where is it kept?" name="where" required maxLength={200} placeholder="Street, area, town" />
            <Field label="How is it protected?" name="security" maxLength={200} placeholder="Guard, cameras, fire extinguishers" />
            <Select label="Claims in the last 3 years" name="claims" options={[["none", "None"], ["one", "One"], ["two_or_more", "Two or more"]]} />
            <Field label="Lender with an interest (if financed)" name="party" maxLength={200} />
          </div>
        ) },
        { label: "Agree and send", content: <>
          <p className="afm-hint">Each insurer answers with its own quote. You are not covered until you accept one and it is issued.{docs.length ? ` You add these on the request afterwards: ${docs.map(d => DOC[d] ?? d).join(", ")}.` : ""}</p>
          <label className="mkt-consent"><input type="checkbox" name="agree" /><span>What I have written is true, and I agree to share it with {picked.map(p => p.insurer_name).join(", ")}.</span></label>
        </> },
      ]} />
  )
}

const short = (v: number, c: string) => `${c === "TZS" ? "TSh" : c} ${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)}`
type Tab = "shop" | "requests" | "policies" | "claims"
const HELD = ["bound", "issued", "delivered", "cancelled", "lapsed", "expired"]

export function InsuranceMarketClient({ requests, claims, canApply, dealer, labels }: { requests: RequestRow[]; claims: ClaimListRow[]; canApply: boolean; dealer: boolean; labels: Labels }) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>("shop")
  const [sum, setSum] = useState("20000000")
  const [asset, setAsset] = useState("")
  const [cover, setCover] = useState("")
  const s = Number(sum) || 0
  const policies = requests.filter(r => HELD.includes(r.binding_stage ?? "")), pending = requests.filter(r => !HELD.includes(r.binding_stage ?? ""))
  const toAnswer = pending.filter(r => (r.open_quotes ?? 0) > 0 && !r.binding_stage).length
  const href = (r: RequestRow) => `/dashboard/insurance/market/${r.id}`
  const shop = <button type="button" className="g-btn g-btn-primary" onClick={() => setTab("shop")}>Find cover</button>

  return (
    <section className="g-card isx" aria-label="Insurance marketplace">
      <DeskTabs<Tab> label="Insurance marketplace" value={tab} onChange={setTab}
        tabs={[{ v: "shop", l: "Find cover" }, { v: "requests", l: "My requests", n: pending.length }, { v: "policies", l: "My policies", n: policies.length }, { v: "claims", l: "Claims", n: claims.length }]}>
        {toAnswer > 0 && tab !== "requests" && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setTab("requests")}>{toAnswer} quote{toAnswer > 1 ? "s" : ""} to answer</button>}
        {dealer && <Link href="/dashboard/insurance/market/new" className="g-btn g-btn-outline g-btn-sm"><Plus size={15} /> Cover for a customer</Link>}
      </DeskTabs>

      {tab === "shop" && (
        <Shelf<Product> art="insurance" noun="policy" nouns="policies" needTitle="What do you want to insure?" tip="Premiums are estimates. The insurer's quote gives the exact figure."
          need={<>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Category</span>
              <select className="g-input" value={asset} onChange={e => setAsset(e.target.value)}><option value="">Anything</option>{opts(COVER_CLASS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Its value (TZS)</span><NumberInput className="g-input" min={0} value={sum} onChange={e => setSum(e.target.value)} /></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Cover</span>
              <select className="g-input" value={cover} onChange={e => setCover(e.target.value)}><option value="">Any cover</option>{opts(COVER).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </>}
          filter={{ asset_class: asset, value: s > 0 ? String(s) : "", cover_type: cover }} sorts={[["rate", "Lowest rate"], ["cover", "Highest cover"], ["newest", "Newest"]]}
          load={q => im("GET", `market/products?${q}`)}
          view={p => {
            const m = (v: unknown) => formatCurrency(Number(v), p.currency), lo = Number(p.min_sum_insured), hi = Number(p.max_sum_insured), fits = s > 0 && s >= lo && s <= hi
            const base = Math.max((s * Number(p.base_rate_pct)) / 100, Number(p.min_premium)), total = base * (1 + Number(p.levy_pct) / 100) + Number(p.policy_fee)
            return {
              id: p.id, name: p.name, provider: p.insurer_name, kind: COVER[p.cover_type] ?? p.cover_type, fits,
              price: fits ? m(Math.round(total)) : `Covers ${m(lo)} to ${m(hi)}`, unit: p.term_months === 12 ? "a year" : `for ${p.term_months} months`,
              facts: [["Rate", `${Number(p.base_rate_pct)}%`], ["You pay first", Number(p.excess_pct) ? `${Number(p.excess_pct)}% of claim` : Number(p.excess_min) ? m(p.excess_min) : "Nothing"], ["Covers up to", short(hi, p.currency)]],
              more: [["Least you pay first", m(p.excess_min)], ["Levy and policy fee", `${Number(p.levy_pct)}% + ${m(p.policy_fee)}`], ["Lasts", `${p.term_months} months`],
                ["Insurer", `${initialCap(p.insurer_kind)}, licence ${p.licence_ref ?? "—"}`], ["Contact", [p.contact_phone, p.contact_email].filter(Boolean).join(" · ") || "—"]],
              lists: [{ title: "Covers", items: p.asset_classes.map(a => COVER_CLASS_LABEL[a] ?? a) }, { title: "Extras you can add", items: (p.addons ?? []).map(a => `${a.label} (${a.flat ? m(a.flat) : `${a.rate_pct ?? 0}%`})`) },
                { title: "Limits", items: (p.limits ?? []).map(l => `${l.label}: ${m(l.amount)}`) }, { title: "Not covered", items: p.exclusions ?? [] }],
            }
          }}
          apply={canApply ? (picked, label, done) => <Apply picked={picked} label={label} sum={s} asset={asset} onDone={() => { done(); setTab("requests"); router.refresh() }} /> : null} />
      )}

      {tab === "requests" && (
        <DeskTable<RequestRow> rows={pending} rowKey={r => r.id} href={href} empty={<DeskEmpty art="insurance" title="No requests waiting" text="Choose cover and ask one or several insurers for a quote.">{shop}</DeskEmpty>}
          columns={[
            { head: "Request", cell: r => <Two a={r.asset_description} b={r.request_number} /> },
            ...(dealer ? [{ head: "For", cls: "isx-col-md", cell: (r: RequestRow) => r.holder_name }] : []),
            { head: "Cover", cls: "isx-col-sm", cell: r => COVER[r.cover_type] ?? r.cover_type },
            { head: "Value", cls: "num", cell: r => <strong>{formatCurrency(r.sum_insured, r.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: r => r.binding_stage ? <Badge v={labels.stage[r.binding_stage]} />
              : (r.open_quotes ?? 0) > 0 ? <span className="g-badge g-badge-blue">{r.open_quotes} quote{r.open_quotes! > 1 ? "s" : ""}</span> : <Badge v={labels.request[r.status]} /> },
          ]} />
      )}
      {tab === "policies" && (
        <DeskTable<RequestRow> rows={policies} rowKey={r => r.id} href={href} empty={<DeskEmpty art="insurance" title="No policies yet" text="A policy appears here once you accept a quote and the insurer issues it.">{shop}</DeskEmpty>}
          columns={[
            { head: "Policy", cell: r => <Two a={r.asset_description} b={r.request_number} /> },
            { head: "Cover", cls: "isx-col-sm", cell: r => COVER[r.cover_type] ?? r.cover_type },
            { head: "Value", cls: "num", cell: r => <strong>{formatCurrency(r.sum_insured, r.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: r => <Badge v={labels.stage[r.binding_stage!]} /> },
          ]} foot={<span className="isx-col-sm">Open a policy to renew it, change it or report a claim.</span>} />
      )}
      {tab === "claims" && (
        <DeskTable<ClaimListRow> rows={claims} rowKey={c => c.id} href={c => `/dashboard/insurance/market/claims/${c.id}`} empty={<DeskEmpty art="insurance" title="No claims" text="If something is lost or damaged, open its policy and report a claim." />}
          columns={[
            { head: "Claim", cell: c => <Two a={c.asset_description ?? c.claim_ref} b={c.claim_ref} /> },
            { head: "Insurer", cls: "isx-col-sm", cell: c => <Two a={c.insurer_name ?? "—"} b={c.policy_number} /> },
            { head: "Claimed", cls: "num", cell: c => <strong>{Number(c.claimed_amount).toLocaleString("en-GB")}</strong> },
            { head: "Status", cls: "isx-keep", cell: c => <Badge v={labels.claim[c.status]} /> },
          ]} />
      )}
    </section>
  )
}
