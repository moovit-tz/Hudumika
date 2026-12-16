"use client"

/** The lender's desk: applications to decide, the loans you offer, the dealers who send you customers, and your profile. */
import { useState } from "react"
import { BadgeCheck, Handshake, Inbox, Landmark, Layers, ShieldQuestion, Wallet } from "lucide-react"
import { Badge, DeskEmpty, DeskHead, DeskTable, DeskTabs, Two } from "@/components/market/desk"
import { ASSET_LABEL, initialCap } from "@/components/market/options"
import { APP_STATUS, STAGE_LABEL } from "@/lib/data/finance-market-labels"
import { formatCurrency } from "@/lib/utils"
import type { AppRow, DealerAuth, Product, Provider } from "@/lib/data/finance-market"
import { AuthoriseDealer, NewProduct, ProductAction, ProviderForm, PublishToggle } from "./lender-setup"

const VERIFY: Record<string, [string, string]> = { unverified: ["Not checked yet", "g-badge-gray"], pending: ["Licence being checked", "g-badge-yellow"], verified: ["Licence checked", "g-badge-blue"], rejected: ["Licence refused", "g-badge-red"] }
const STATUS: Record<string, [string, string]> = { published: ["Published", "g-badge-blue"], draft: ["Draft", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], active: ["Active", "g-badge-blue"], suspended: ["Suspended", "g-badge-yellow"], revoked: ["Removed", "g-badge-red"] }
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
type Tab = "inbox" | "products" | "dealers" | "profile"

export default function LenderClient({ provider, products, dealers, apps, canDecide, dealer }: { provider: Provider | null; products: Product[]; dealers: DealerAuth[]; apps: AppRow[]; canDecide: boolean; dealer: boolean }) {
  const [tab, setTab] = useState<Tab>(provider ? "inbox" : "profile")
  const verified = provider?.verification_status === "verified"
  const published = provider?.status === "published"
  const mine = apps.filter(a => a.next_actor === "lender"), live = products.filter(p => p.status === "published").length
  const paid = apps.filter(a => ["disbursed", "dealer_received", "handed_over", "repaying"].includes(a.agreement_stage ?? ""))
  const cur = apps[0]?.currency ?? "TZS"
  const tabs: { v: Tab; l: string; n?: number }[] = provider
    ? [{ v: "inbox", l: "Applications", n: apps.length }, { v: "products", l: "Loans you offer", n: products.length }, { v: "dealers", l: "Dealers", n: dealers.length }, { v: "profile", l: "Profile" }]
    : [{ v: "profile", l: "Profile" }]

  return (
    <section className="g-card isx" aria-label="Lender desk">
      <DeskHead icon={<Landmark size={22} />} title={provider?.display_name ?? (dealer ? "Credit for your customers" : "Lender desk")}
        sub={provider ? `${dealer ? "Dealer credit" : initialCap(provider.kind)} · licence ${provider.licence_ref ?? "not given"}` : "Set up your profile, then publish loans for businesses to apply for"}
        badges={provider && <><Badge v={VERIFY[provider.verification_status]} /><span className="g-badge g-badge-gray">{published ? "In the marketplace" : "Hidden"}</span></>}>
        {canDecide && verified && <PublishToggle published={!!published} />}
        {canDecide && provider && <ProviderForm provider={provider} dealer={dealer} />}
      </DeskHead>

      {provider && (
        <div className="isx-stats">
          <button type="button" className="isx-stat" onClick={() => setTab("inbox")}><span className="isx-stat-ic"><Inbox size={16} /></span><span><strong>{mine.length}</strong><small>Waiting for you</small></span></button>
          <div className="isx-stat"><span className="isx-stat-ic"><BadgeCheck size={16} /></span><span><strong>{apps.filter(a => a.open_offers > 0 && !a.agreement_stage).length}</strong><small>Offers awaiting an answer</small></span></div>
          <div className="isx-stat"><span className="isx-stat-ic"><Wallet size={16} /></span><span><strong>{formatCurrency(paid.reduce((s, a) => s + Number(a.requested_amount), 0), cur)}</strong><small>{paid.length} loan{paid.length === 1 ? "" : "s"} paid out</small></span></div>
          <button type="button" className="isx-stat" onClick={() => setTab("products")}><span className="isx-stat-ic"><Layers size={16} /></span><span><strong>{live}</strong><small>Loans published</small></span></button>
        </div>
      )}

      <DeskTabs<Tab> label="Lender desk" value={tab} onChange={setTab} tabs={tabs}>
        {canDecide && tab === "products" && <NewProduct />}
        {canDecide && tab === "dealers" && <AuthoriseDealer />}
      </DeskTabs>

      {tab === "inbox" && (
        <DeskTable<AppRow> rows={[...mine, ...apps.filter(a => !mine.includes(a))]} rowKey={a => a.id} href={a => `/dashboard/store/finance/market/${a.id}`}
          empty={<DeskEmpty art="finance" title="No applications yet" text={live && published ? "Businesses can see your loans. Their applications arrive here." : "Publish a loan and show your profile in the marketplace to receive applications."} />}
          columns={[
            { head: "Applicant", cell: a => <Two a={a.applicant_name} b={a.application_number} /> },
            { head: "For", cls: "isx-col-sm", cell: a => <span className="isx-clip" style={{ display: "block" }}>{a.vehicle_description}</span> },
            { head: "Amount", cls: "num", cell: a => <strong>{formatCurrency(a.requested_amount, a.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: a => a.next_actor === "lender" ? <span className="g-badge g-badge-yellow">Waiting for you</span> : a.agreement_stage ? <Two a={<Badge v={APP_STATUS[a.status]} />} b={STAGE_LABEL[a.agreement_stage]} /> : <Badge v={a.open_offers > 0 ? ["Offer sent", "g-badge-blue"] : APP_STATUS[a.status]} /> },
            { head: "Received", cls: "isx-col-md", cell: a => day(a.created_at) },
          ]} />
      )}
      {tab === "products" && (
        <DeskTable<Product> rows={products} rowKey={p => p.id} empty={<DeskEmpty art="finance" title="No loans yet" text="Describe a loan you offer, then publish it." />}
          columns={[
            { head: "Loan", cell: p => <Two a={p.name} b={`${p.product_key} · version ${p.version}`} /> },
            { head: "Pays for", cls: "isx-col-md", cell: p => <span className="isx-clip" style={{ display: "block" }}>{p.asset_classes.map(a => ASSET_LABEL[a] ?? a).join(", ")}</span> },
            { head: "Interest", cls: "num", cell: p => <strong>{Number(p.rate_pct)}%</strong> },
            { head: "Amount and time", cls: "isx-col-sm", cell: p => <Two a={`${formatCurrency(Number(p.min_amount), p.currency)} to ${formatCurrency(Number(p.max_amount), p.currency)}`} b={`${p.min_term_months} to ${p.max_term_months} months`} /> },
            { head: "Status", cls: "isx-keep", cell: p => <Badge v={STATUS[p.status]} /> },
            ...(canDecide ? [{ head: "Action", cls: "isx-col-act isx-keep", cell: (p: Product) => p.status === "draft" ? <ProductAction id={p.id} action="publish" /> : p.status === "published" ? <ProductAction id={p.id} action="withdraw" /> : null }] : []),
          ]} />
      )}
      {tab === "dealers" && (
        <DeskTable<DealerAuth> rows={dealers} rowKey={d => d.id} empty={<DeskEmpty title="No dealers yet" text="Add the vehicle and equipment dealers who may send you their customers." />}
          columns={[
            { head: "Dealer", cell: d => <span className="isx-who"><span className="isx-avatar" aria-hidden="true">{(d.dealer_name ?? "?").slice(0, 2).toUpperCase()}</span><strong>{d.dealer_name}</strong></span> },
            { head: "Largest application", cls: "num", cell: d => d.max_amount ? formatCurrency(Number(d.max_amount), d.currency) : "No limit" },
            { head: "Status", cls: "isx-keep", cell: d => <Badge v={STATUS[d.status]} /> },
          ]} foot={<span className="isx-col-sm"><Handshake size={13} style={{ verticalAlign: -2 }} /> Businesses borrowing for themselves apply to you directly.</span>} />
      )}
      {tab === "profile" && (
        <div className="isx-body is-pad" role="tabpanel">
          {provider ? (
            <div className="isx-profile">
              <dl className="isx-kv">
                <div><dt>Contact email</dt><dd>{provider.contact_email ?? "—"}</dd></div>
                <div><dt>Contact phone</dt><dd>{provider.contact_phone ?? "—"}</dd></div>
              </dl>
              <ol className="isx-path" aria-label="Steps to your first loan">
                <li className="is-done"><b>1</b><span>Set up the profile</span></li>
                <li className={verified ? "is-done" : "is-on"}><b>2</b><span>The platform checks your licence</span></li>
                <li className={live ? "is-done" : verified ? "is-on" : ""}><b>3</b><span>Publish a loan</span></li>
                <li className={published ? "is-done" : live ? "is-on" : ""}><b>4</b><span>Show your profile in the marketplace</span></li>
                <li className={apps.length ? "is-done" : published ? "is-on" : ""}><b>5</b><span>Decide on applications</span></li>
              </ol>
            </div>
          ) : canDecide ? <DeskEmpty art="finance" title={dealer ? "Offer your own credit" : "Start lending on Gulax"} text={dealer ? "Set up a profile to sell vehicles and machines on credit." : "Set up your profile. The platform checks your licence before borrowers see you."}><ProviderForm provider={null} dealer={dealer} /></DeskEmpty>
            : <div className="isx-empty"><ShieldQuestion size={28} aria-hidden="true" /><strong>Not set up yet</strong><span>Ask a manager to set up the lender profile.</span></div>}
        </div>
      )}
    </section>
  )
}
