"use client"

/** The insurer's desk: applicants to quote, policies and claims, the cover you offer, the brokers who sell it, and your profile. */

import { useState } from "react"
import { AlertTriangle, FileCheck, Inbox, Layers, ShieldCheck } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import type { ClaimListRow, DistributorAuth, Product, Provider, RequestRow } from "@/lib/data/insurance-market"
import { Badge, DeskEmpty, DeskHead, DeskTable, DeskTabs, Two } from "@/components/market/desk"
import { COVER_CLASS_LABEL } from "@/components/market/options"
import { ProviderForm, PublishToggle, NewProduct, ProductAction, AuthoriseDistributor } from "./insurer-setup"

/** Same labels as lib/data/insurance-market (server-only, so not importable here). */
const COVER_LABEL: Record<string, string> = { comprehensive: "Comprehensive", tpft: "Third party, fire and theft", tpo: "Third party only", act_only: "Act only" }
type Tab = "applicants" | "policies" | "claims" | "products" | "brokers" | "profile"
const VERIFY: Record<string, [string, string]> = { unverified: ["Not checked yet", "g-badge-gray"], pending: ["Licence being checked", "g-badge-yellow"], verified: ["Licence checked", "g-badge-blue"], rejected: ["Licence refused", "g-badge-red"] }
const STATUS: Record<string, [string, string]> = { published: ["Published", "g-badge-blue"], draft: ["Draft", "g-badge-gray"], withdrawn: ["Withdrawn", "g-badge-gray"], active: ["Active", "g-badge-blue"], suspended: ["Suspended", "g-badge-yellow"], revoked: ["Removed", "g-badge-red"] }
const SHARE: Record<string, [string, string]> = { received: ["New", "g-badge-yellow"], info_requested: ["Waiting for answers", "g-badge-gray"], quoted: ["Quoted", "g-badge-blue"], declined: ["Declined", "g-badge-red"], withdrawn: ["Withdrawn", "g-badge-gray"], expired: ["Expired", "g-badge-gray"] }
const HELD = ["bound", "issued", "delivered", "cancelled", "lapsed", "expired"]
const OPEN_CLAIM = ["reported", "evidence_requested", "assessing", "authorised", "in_repair", "invoiced", "disputed"]
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

export default function InsurerClient({ provider, products, brokers, requests, claims, labels, canManage }: {
  provider: Provider | null; products: Product[]; brokers: DistributorAuth[]; requests: RequestRow[]; claims: ClaimListRow[]
  labels: Record<"stage" | "claim", Record<string, [string, string]>>; canManage: boolean
}) {
  const [tab, setTab] = useState<Tab>(provider ? "applicants" : "profile")
  const live = products.filter(p => p.status === "published").length
  const verified = provider?.verification_status === "verified", published = provider?.status === "published"
  const policies = requests.filter(r => HELD.includes(r.binding_stage ?? "")), applicants = requests.filter(r => !HELD.includes(r.binding_stage ?? ""))
  const toDo = (r: RequestRow) => r.binding_stage === "accepted" || (!r.binding_stage && r.status !== "withdrawn" && r.share_status === "received")
  const waiting = applicants.filter(toDo), openClaims = claims.filter(c => OPEN_CLAIM.includes(c.status))
  const href = (r: RequestRow) => `/dashboard/insurance/market/${r.id}`

  return (
    <section className="g-card isx" aria-label="Insurer desk">
      <DeskHead icon={<ShieldCheck size={22} />} title={provider?.display_name ?? "Insurer desk"}
        sub={provider ? `${cap(provider.kind)} · licence ${provider.licence_ref ?? "not given"}${provider.jurisdictions?.length ? ` · ${provider.jurisdictions.join(", ")}` : ""}` : "Set up your profile, then publish cover for businesses to apply for"}
        badges={provider && <><Badge v={VERIFY[provider.verification_status]} /><span className="g-badge g-badge-gray">{published ? "In the marketplace" : "Hidden"}</span></>}>
        {canManage && verified && <PublishToggle published={!!published} />}
        {canManage && provider && <ProviderForm provider={provider} />}
      </DeskHead>

      {provider?.verification_note && <div className="isx-note">From the platform: {provider.verification_note}</div>}

      {provider && (
        <div className="isx-stats">
          <button type="button" className="isx-stat" onClick={() => setTab("applicants")}><span className="isx-stat-ic"><Inbox size={16} /></span><span><strong>{waiting.length}</strong><small>Applicants waiting for you</small></span></button>
          <button type="button" className="isx-stat" onClick={() => setTab("policies")}><span className="isx-stat-ic"><FileCheck size={16} /></span><span><strong>{policies.filter(r => ["issued", "delivered"].includes(r.binding_stage!)).length}</strong><small>Policies in force</small></span></button>
          <button type="button" className="isx-stat" onClick={() => setTab("claims")}><span className="isx-stat-ic"><AlertTriangle size={16} /></span><span><strong>{openClaims.length}</strong><small>Open claims</small></span></button>
          <button type="button" className="isx-stat" onClick={() => setTab("products")}><span className="isx-stat-ic"><Layers size={16} /></span><span><strong>{live}</strong><small>Products published</small></span></button>
        </div>
      )}

      <DeskTabs<Tab> label="Insurer desk" value={tab} onChange={setTab}
        tabs={provider ? [{ v: "applicants", l: "Applicants", n: applicants.length }, { v: "policies", l: "Policies", n: policies.length }, { v: "claims", l: "Claims", n: claims.length }, { v: "products", l: "Cover you offer", n: products.length }, { v: "brokers", l: "Brokers", n: brokers.length }, { v: "profile", l: "Profile" }] : [{ v: "profile", l: "Profile" }]}>
        {canManage && tab === "products" && <NewProduct />}
        {canManage && tab === "brokers" && <AuthoriseDistributor />}
      </DeskTabs>

      {tab === "applicants" && (
        <DeskTable<RequestRow> rows={[...waiting, ...applicants.filter(r => !waiting.includes(r))]} rowKey={r => r.share_id ?? r.id} href={href}
          empty={<DeskEmpty art="insurance" title="No applicants yet" text={live && published ? "Businesses can see your cover. Their applications arrive here." : "Publish cover and show your profile in the marketplace to receive applications."} />}
          columns={[
            { head: "Applicant", cell: r => <Two a={r.holder_name} b={r.request_number} /> },
            { head: "Insures", cls: "isx-col-sm", cell: r => <Two a={r.asset_description} b={COVER_LABEL[r.cover_type] ?? cap(r.cover_type)} /> },
            { head: "Value", cls: "num", cell: r => <strong>{formatCurrency(r.sum_insured, r.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: r => r.binding_stage ? <Badge v={labels.stage[r.binding_stage]} /> : <Badge v={SHARE[r.share_status ?? ""] ?? [cap(r.share_status ?? r.status), "g-badge-gray"]} /> },
            { head: "Sent by", cls: "isx-col-md", cell: r => r.distributor_name === r.holder_name ? "Themselves" : r.distributor_name ?? "—" },
          ]} />
      )}
      {tab === "policies" && (
        <DeskTable<RequestRow> rows={policies} rowKey={r => r.share_id ?? r.id} href={href} empty={<DeskEmpty art="insurance" title="No policies yet" text="When an applicant accepts your quote and you issue it, the policy appears here." />}
          columns={[
            { head: "Holder", cell: r => <Two a={r.holder_name} b={r.request_number} /> },
            { head: "Insures", cls: "isx-col-sm", cell: r => <Two a={r.asset_description} b={COVER_LABEL[r.cover_type] ?? cap(r.cover_type)} /> },
            { head: "Value", cls: "num", cell: r => <strong>{formatCurrency(r.sum_insured, r.currency)}</strong> },
            { head: "Status", cls: "isx-keep", cell: r => <Badge v={labels.stage[r.binding_stage!]} /> },
          ]} />
      )}
      {tab === "claims" && (
        <DeskTable<ClaimListRow> rows={[...openClaims, ...claims.filter(c => !openClaims.includes(c))]} rowKey={c => c.id} href={c => `/dashboard/insurance/market/claims/${c.id}`} empty={<DeskEmpty art="insurance" title="No claims" text="Claims on policies you issued arrive here to be assessed and settled." />}
          columns={[
            { head: "Claim", cell: c => <Two a={c.holder_name ?? c.claim_ref} b={c.claim_ref} /> },
            { head: "About", cls: "isx-col-sm", cell: c => <Two a={c.asset_description ?? "—"} b={c.policy_number} /> },
            { head: "Claimed", cls: "num", cell: c => <strong>{Number(c.claimed_amount).toLocaleString("en-GB")}</strong> },
            { head: "Approved", cls: "num isx-col-md", cell: c => c.approved_amount == null ? "—" : Number(c.approved_amount).toLocaleString("en-GB") },
            { head: "Status", cls: "isx-keep", cell: c => <Badge v={labels.claim[c.status]} /> },
          ]} />
      )}
      {tab === "products" && (
        <DeskTable<Product> rows={products} rowKey={p => p.id} empty={<DeskEmpty art="insurance" title="No cover yet" text="Set what it covers, the price and the wording, then publish it." />}
          columns={[
            { head: "Product", cell: p => <Two a={p.name} b={`${COVER_LABEL[p.cover_type] ?? cap(p.cover_type)} · version ${p.version}`} /> },
            { head: "Covers", cls: "isx-col-md", cell: p => <span className="isx-clip" style={{ display: "block" }}>{p.asset_classes.map(a => COVER_CLASS_LABEL[a] ?? cap(a)).join(", ")}</span> },
            { head: "Rate", cls: "num", cell: p => <strong>{Number(p.base_rate_pct)}%</strong> },
            { head: "Value covered", cls: "isx-col-sm", cell: p => <Two a={`Up to ${formatCurrency(Number(p.max_sum_insured), p.currency)}`} b={`from ${formatCurrency(Number(p.min_sum_insured), p.currency)}`} /> },
            { head: "Status", cls: "isx-keep", cell: p => <Badge v={STATUS[p.status]} /> },
            ...(canManage ? [{ head: "Action", cls: "isx-col-act isx-keep", cell: (p: Product) => p.status === "draft" ? <ProductAction id={p.id} action="publish" /> : p.status === "published" ? <ProductAction id={p.id} action="withdraw" /> : null }] : []),
          ]} />
      )}
      {tab === "brokers" && (
        <DeskTable<DistributorAuth> rows={brokers} rowKey={a => a.id} empty={<DeskEmpty title="No brokers yet" text="Add dealers or brokers who may arrange your cover for their customers. Businesses insuring themselves apply directly." />}
          columns={[
            { head: "Broker", cell: a => <span className="isx-who"><span className="isx-avatar" aria-hidden="true">{(a.distributor_name ?? "?").slice(0, 2).toUpperCase()}</span><strong>{a.distributor_name}</strong></span> },
            { head: "Role", cls: "isx-col-sm", cell: a => cap(a.role) },
            { head: "Commission", cls: "num", cell: a => <strong>{Number(a.commission_pct)}%</strong> },
            { head: "Collects premium", cls: "isx-col-md", cell: a => a.may_collect_premium ? "Yes, and pays it to you" : "No" },
            { head: "Status", cls: "isx-keep", cell: a => <Badge v={STATUS[a.status]} /> },
          ]} />
      )}
      {tab === "profile" && (
        <div className="isx-body is-pad" role="tabpanel">
          {provider ? (
            <div className="isx-profile">
              <dl className="isx-kv">
                <div><dt>Contact email</dt><dd>{provider.contact_email ?? "—"}</dd></div>
                <div><dt>Contact phone</dt><dd>{provider.contact_phone ?? "—"}</dd></div>
              </dl>
              <ol className="isx-path" aria-label="Steps to your first policy">
                <li className="is-done"><b>1</b><span>Set up the profile</span></li>
                <li className={verified ? "is-done" : "is-on"}><b>2</b><span>The platform checks your licence</span></li>
                <li className={live ? "is-done" : verified ? "is-on" : ""}><b>3</b><span>Publish a product</span></li>
                <li className={published ? "is-done" : live ? "is-on" : ""}><b>4</b><span>Show your profile in the marketplace</span></li>
                <li className={requests.length ? "is-done" : published ? "is-on" : ""}><b>5</b><span>Quote applicants</span></li>
              </ol>
            </div>
          ) : <DeskEmpty art="insurance" title="Start selling cover on Gulax" text="Set up your profile. The platform checks your licence before buyers see you.">{canManage && <ProviderForm provider={null} />}</DeskEmpty>}
        </div>
      )}
    </section>
  )
}
