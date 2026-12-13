"use client"

/**
 * Insurer set-up as one card filling the screen, no scrolling:
 * head (back · insurer · verification · publish / edit) · figures · tabs
 * (Products · Distributors you authorise · Insurers you distribute for · Profile), lists paged to fit.
 * Every form opens in a popup; a new product is a three-step popup.
 */

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, BadgeCheck, Building2, ChevronLeft, ChevronRight, Handshake, Layers, ShieldCheck, ShieldQuestion, Store } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import type { DistributorAuth, Product, Provider } from "@/lib/data/insurance-market"
import { ProviderForm, PublishToggle, NewProduct, ProductAction, AuthoriseDistributor } from "./insurer-setup"
import "./insurer.css"

/** Same labels as lib/data/insurance-market (server-only, so not importable here). */
const COVER_LABEL: Record<string, string> = { comprehensive: "Comprehensive", tpft: "Third party, fire and theft", tpo: "Third party only", act_only: "Act only" }
type Tab = "products" | "mine" | "forme" | "profile"
const VERIFY: Record<string, string> = { unverified: "Not verified", pending: "Awaiting platform verification", verified: "Verified", rejected: "Verification rejected" }
const VERIFY_BADGE: Record<string, string> = { unverified: "g-badge-gray", pending: "g-badge-yellow", verified: "g-badge-blue", rejected: "g-badge-red" }
const STATUS_BADGE: Record<string, string> = { published: "g-badge-blue", draft: "g-badge-gray", withdrawn: "g-badge-gray", active: "g-badge-blue", suspended: "g-badge-yellow", revoked: "g-badge-red" }
const ROW_H = 60
const HEAD_H = 40
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

function useFitRows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), measured: h > 0 }
}

export default function InsurerClient({ provider, products, mine, forMe }: { provider: Provider | null; products: Product[]; mine: DistributorAuth[]; forMe: DistributorAuth[] }) {
  const [tab, setTab] = useState<Tab>(provider ? "products" : forMe.length ? "forme" : "profile")
  const [page, setPage] = useState(0)
  const fit = useFitRows()

  const live = products.filter(p => p.status === "published").length
  const activeMine = mine.filter(a => a.status === "active").length
  const list = tab === "products" ? products.length : tab === "mine" ? mine.length : tab === "forme" ? forMe.length : 0
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(list / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const verified = provider?.verification_status === "verified"

  const TABS: { v: Tab; l: string; n?: number; show: boolean }[] = [
    { v: "products", l: "Products", n: products.length, show: !!provider },
    { v: "mine", l: "Distributors you authorise", n: mine.length, show: !!provider },
    { v: "forme", l: "Insurers you distribute for", n: forMe.length, show: true },
    { v: "profile", l: "Profile", show: true },
  ]

  return (
    <section className="g-card isx" aria-label="Insurer set-up">
      <div className="isx-head">
        <Link href="/dashboard/insurance/market" className="isx-back" aria-label="Back to the insurance marketplace"><ArrowLeft size={17} /></Link>
        <span className="isx-head-ic" aria-hidden="true">{verified ? <ShieldCheck size={22} /> : <ShieldQuestion size={22} />}</span>
        <div className="isx-head-title">
          <div className="isx-head-row">
            <h2>{provider?.display_name ?? "Insurer set-up"}</h2>
            {provider && <span className={`g-badge ${VERIFY_BADGE[provider.verification_status] ?? "g-badge-gray"}`}>{VERIFY[provider.verification_status] ?? cap(provider.verification_status)}</span>}
            {provider && <span className="g-badge g-badge-gray">{provider.status === "published" ? "In the marketplace" : "Hidden"}</span>}
          </div>
          <p>{provider ? `${cap(provider.kind)} · licence ${provider.licence_ref ?? "not given"}${provider.jurisdictions?.length ? ` · ${provider.jurisdictions.join(", ")}` : ""}` : "For workspaces that underwrite cover. Distributors see you once the platform has verified your licence and you publish."}</p>
        </div>
        <div className="isx-head-acts">
          {verified && <PublishToggle published={provider!.status === "published"} />}
          <ProviderForm provider={provider} />
        </div>
      </div>

      {provider?.verification_note && <div className="isx-note">Platform note: {provider.verification_note}</div>}

      <div className="isx-stats">
        <div className="isx-stat"><span className="isx-stat-ic"><BadgeCheck size={16} /></span><span><strong>{provider ? VERIFY[provider.verification_status] ?? cap(provider.verification_status) : "Not set up"}</strong><small>Licence verification</small></span></div>
        <button type="button" className="isx-stat" onClick={() => { setTab("products"); setPage(0) }} disabled={!provider}><span className="isx-stat-ic"><Layers size={16} /></span><span><strong>{live} live</strong><small>{products.length - live} draft or withdrawn</small></span></button>
        <button type="button" className="isx-stat" onClick={() => { setTab("mine"); setPage(0) }} disabled={!provider}><span className="isx-stat-ic"><Handshake size={16} /></span><span><strong>{activeMine} active</strong><small>Distributors selling your cover</small></span></button>
        <button type="button" className="isx-stat" onClick={() => { setTab("forme"); setPage(0) }}><span className="isx-stat-ic"><Store size={16} /></span><span><strong>{forMe.length}</strong><small>Insurers you can sell for</small></span></button>
      </div>

      <div className="isx-toolbar">
        <div className="isx-tabs" role="tablist" aria-label="Insurer set-up">
          {TABS.filter(t => t.show).map(t => (
            <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => { setTab(t.v); setPage(0) }}>
              {t.l}{t.n !== undefined && <span className="isx-count">{t.n}</span>}
            </button>
          ))}
        </div>
        <div className="isx-tool-acts">
          {tab === "products" && provider && <NewProduct />}
          {tab === "mine" && provider && <AuthoriseDistributor />}
        </div>
      </div>

      <div ref={fit.ref} className={`isx-body${tab === "profile" ? " is-pad" : ""}`} role="tabpanel">
        {tab === "products" && (products.length === 0 ? (
          <div className="isx-empty"><Layers size={28} aria-hidden="true" /><strong>No products yet</strong><span>Add a product to set its cover, pricing and wording, then publish it.</span><NewProduct /></div>
        ) : fit.measured && (
          <table className="isx-table">
            <thead><tr><th>Product</th><th className="isx-col-cover">Cover</th><th className="num">Rate</th><th className="isx-col-excess">Excess</th><th className="isx-col-sum">Sum insured</th><th>Status</th><th className="isx-col-act" aria-label="Action" /></tr></thead>
            <tbody>
              {products.slice(from, from + per).map(p => (
                <tr key={p.id}>
                  <td><span className="isx-two"><strong>{p.name}</strong><small className="g-mono">{p.product_key} · v{p.version} · {p.term_months} months</small></span></td>
                  <td className="isx-col-cover"><span className="isx-two"><strong className="is-light">{COVER_LABEL[p.cover_type] ?? cap(p.cover_type)}</strong><small>{p.asset_classes.map(cap).join(", ")}</small></span></td>
                  <td className="num"><strong>{Number(p.base_rate_pct)}%</strong></td>
                  <td className="isx-col-excess"><span className="isx-two"><strong className="is-light">{Number(p.excess_pct)}%</strong><small>min {formatCurrency(Number(p.excess_min), p.currency)}</small></span></td>
                  <td className="isx-col-sum isx-clip">{formatCurrency(Number(p.min_sum_insured), p.currency)} – {formatCurrency(Number(p.max_sum_insured), p.currency)}</td>
                  <td><span className={`g-badge ${STATUS_BADGE[p.status] ?? "g-badge-gray"}`}>{cap(p.status)}</span></td>
                  <td className="isx-col-act">{p.status === "draft" && <ProductAction id={p.id} action="publish" />}{p.status === "published" && <ProductAction id={p.id} action="withdraw" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

        {(tab === "mine" || tab === "forme") && ((tab === "mine" ? mine : forMe).length === 0 ? (
          <div className="isx-empty">
            {tab === "mine" ? <Handshake size={28} aria-hidden="true" /> : <Building2 size={28} aria-hidden="true" />}
            <strong>{tab === "mine" ? "No distributors yet" : "No insurer has authorised you yet"}</strong>
            <span>{tab === "mine" ? "A distributor gives you its workspace address; authorise it here." : "Give an insurer your workspace address so it can authorise you to sell its cover."}</span>
            {tab === "mine" && <AuthoriseDistributor />}
          </div>
        ) : fit.measured && (
          <table className="isx-table">
            <thead><tr><th>{tab === "mine" ? "Distributor" : "Insurer"}</th><th>Role</th><th className="num">Commission</th><th>{tab === "mine" ? "Collects premium" : "You collect premium"}</th><th>Status</th></tr></thead>
            <tbody>
              {(tab === "mine" ? mine : forMe).slice(from, from + per).map(a => (
                <tr key={a.id}>
                  <td><span className="isx-who"><span className="isx-avatar" aria-hidden="true">{((tab === "mine" ? a.distributor_name : a.insurer_name) ?? "?").slice(0, 2).toUpperCase()}</span><strong>{(tab === "mine" ? a.distributor_name : a.insurer_name) ?? "—"}</strong></span></td>
                  <td>{cap(a.role)}</td>
                  <td className="num"><strong>{Number(a.commission_pct)}%</strong></td>
                  <td>{a.may_collect_premium ? "Yes, and remits it" : "No"}</td>
                  <td><span className={`g-badge ${STATUS_BADGE[a.status] ?? "g-badge-gray"}`}>{cap(a.status)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

        {tab === "profile" && (provider ? (
          <div className="isx-profile">
            <dl className="isx-kv">
              <div><dt>Name shown to distributors</dt><dd>{provider.display_name}</dd></div>
              <div><dt>Kind</dt><dd>{cap(provider.kind)}</dd></div>
              <div><dt>Licence</dt><dd>{provider.licence_ref ?? "—"}</dd></div>
              <div><dt>Verification</dt><dd>{VERIFY[provider.verification_status] ?? cap(provider.verification_status)}</dd></div>
              <div><dt>Countries</dt><dd>{provider.jurisdictions?.join(", ") || "—"}</dd></div>
              <div><dt>Marketplace</dt><dd>{provider.status === "published" ? "Visible to distributors" : "Hidden"}</dd></div>
              <div><dt>Contact email</dt><dd>{provider.contact_email ?? "—"}</dd></div>
              <div><dt>Contact phone</dt><dd>{provider.contact_phone ?? "—"}</dd></div>
            </dl>
            <ol className="isx-path" aria-label="How you appear in the marketplace">
              <li className="is-done"><b>1</b><span>Set up the profile</span></li>
              <li className={provider.verification_status === "verified" ? "is-done" : "is-on"}><b>2</b><span>Platform verifies the licence</span></li>
              <li className={provider.status === "published" ? "is-done" : verified ? "is-on" : ""}><b>3</b><span>Publish to the marketplace</span></li>
              <li className={live > 0 ? "is-done" : provider.status === "published" ? "is-on" : ""}><b>4</b><span>Publish a product</span></li>
              <li className={activeMine > 0 ? "is-done" : live > 0 ? "is-on" : ""}><b>5</b><span>Authorise distributors</span></li>
            </ol>
          </div>
        ) : (
          <div className="isx-empty"><ShieldQuestion size={28} aria-hidden="true" /><strong>This workspace isn&apos;t set up as an insurer</strong><span>Set it up to publish cover for distributors to sell.</span><ProviderForm provider={null} /></div>
        ))}
      </div>

      <footer className="isx-foot">
        {tab === "profile" ? <span>A changed licence goes back to the platform for verification.</span> : (
          <>
            <span>{list === 0 ? "Nothing yet" : `${from + 1}–${Math.min(list, from + per)} of ${list}`}</span>
            {pages > 1 && (
              <div className="isx-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </>
        )}
      </footer>
    </section>
  )
}
