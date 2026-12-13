import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getProvider, listProducts, listDistributors, COVER_LABEL } from "@/lib/data/insurance-market"
import { formatCurrency } from "@/lib/utils"
import { ProviderForm, PublishToggle, NewProduct, ProductAction, AuthoriseDistributor } from "./insurer-setup"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurer set-up",
  description: "Insurer set-up workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

const VERIFY: Record<string, [string, string]> = { unverified: ["Not verified", "g-badge-gray"], pending: ["Awaiting platform verification", "g-badge-yellow"], verified: ["Verified", "g-badge-green"], rejected: ["Verification rejected", "g-badge-red"] }

export default async function InsurerSetupPage() {
  const [provider, products, auths] = await Promise.all([getProvider(), listProducts(), listDistributors()])
  const mine = provider ? auths.filter(a => a.provider_tenant_id === provider.provider_tenant_id) : []
  const forMe = auths.filter(a => !mine.includes(a))
  return (
    <>
      <Header title="Insurer set-up" />
      <main className="g-main">
        <Link href="/dashboard/insurance/market" className="g-btn g-btn-ghost" style={{ marginBottom: 8 }}><ArrowLeft size={15} /> Insurance marketplace</Link>
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h2 className="jc-page-title">Insurer <span className="jc-page-title-accent">set-up</span></h2>
          <p className="jc-page-sub">For workspaces that underwrite cover. Distributors see you only once the platform has verified your licence and you have published.</p>
        </div></div></div>

        <section className="g-card" aria-labelledby="is-profile" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 10 }}>
          <h2 id="is-profile" className="g-card-title" style={{ margin: 0 }}>Profile</h2>
          {provider ? (
            <div className="ins-detail-rows">
              <div className="ins-dr"><span className="ins-dr-k">Name</span><span className="ins-dr-v">{provider.display_name} ({provider.kind})</span></div>
              <div className="ins-dr"><span className="ins-dr-k">Licence</span><span className="ins-dr-v">{provider.licence_ref ?? "—"} <span className={`g-badge ${VERIFY[provider.verification_status]?.[1]}`}>{VERIFY[provider.verification_status]?.[0]}</span></span></div>
              {provider.verification_note && <div className="ins-dr"><span className="ins-dr-k">Platform note</span><span className="ins-dr-v">{provider.verification_note}</span></div>}
              <div className="ins-dr"><span className="ins-dr-k">Marketplace</span><span className="ins-dr-v">{provider.status === "published" ? "Visible to distributors" : "Hidden"}</span></div>
            </div>
          ) : <p className="g-td-sm" style={{ margin: 0 }}>This workspace is not set up as an insurer.</p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <ProviderForm provider={provider} />
            {provider?.verification_status === "verified" && <PublishToggle published={provider.status === "published"} />}
          </div>
        </section>

        {provider && (
          <section className="g-card" aria-labelledby="is-products" style={{ marginBottom: 16 }}>
            <div className="g-card-header"><h2 id="is-products">Products</h2><NewProduct /></div>
            {products.length === 0 ? <p className="g-td-sm" style={{ padding: 16 }}>No products yet.</p> : (
              <div className="g-table-wrap"><table className="g-table">
                <thead><tr><th>Product</th><th>Cover</th><th>Rate</th><th>Excess</th><th>Sum insured</th><th>Status</th><th /></tr></thead>
                <tbody>{products.map(p => (
                  <tr key={p.id}>
                    <td>{p.name} <span className="g-td-sm g-mono">{p.product_key} v{p.version}</span></td>
                    <td className="g-td-sm">{COVER_LABEL[p.cover_type] ?? p.cover_type} · {p.asset_classes.join(", ")}</td>
                    <td className="g-mono">{Number(p.base_rate_pct)}%</td>
                    <td className="g-td-sm">{Number(p.excess_pct)}%, min {formatCurrency(Number(p.excess_min), p.currency)}</td>
                    <td className="g-td-sm g-mono">{formatCurrency(Number(p.min_sum_insured), p.currency)}–{formatCurrency(Number(p.max_sum_insured), p.currency)}</td>
                    <td><span className={`g-badge ${p.status === "published" ? "g-badge-green" : "g-badge-gray"}`}>{p.status}</span></td>
                    <td>{p.status === "draft" && <ProductAction id={p.id} action="publish" />}{p.status === "published" && <ProductAction id={p.id} action="withdraw" />}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </section>
        )}

        {provider && (
          <section className="g-card" aria-labelledby="is-dist" style={{ marginBottom: 16 }}>
            <div className="g-card-header"><h2 id="is-dist">Distributors you authorise</h2><AuthoriseDistributor /></div>
            {mine.length === 0 ? <p className="g-td-sm" style={{ padding: 16 }}>None yet. A distributor gives you its workspace address.</p> : (
              <div className="g-table-wrap"><table className="g-table">
                <thead><tr><th>Workspace</th><th>Role</th><th>Commission</th><th>Collects premium</th><th>Status</th></tr></thead>
                <tbody>{mine.map(a => <tr key={a.id}><td>{a.distributor_name}</td><td>{a.role}</td><td className="g-mono">{Number(a.commission_pct)}%</td><td>{a.may_collect_premium ? "Yes" : "No"}</td><td>{a.status}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>
        )}

        <section className="g-card" aria-labelledby="is-for-me">
          <div className="g-card-header"><h2 id="is-for-me">Insurers that let you distribute</h2></div>
          {forMe.length === 0 ? <p className="g-td-sm" style={{ padding: 16 }}>None yet. Give an insurer your workspace address to be authorised.</p> : (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Insurer</th><th>Role</th><th>Commission</th><th>You may collect premium</th><th>Status</th></tr></thead>
              <tbody>{forMe.map(a => <tr key={a.id}><td>{a.insurer_name ?? "—"}</td><td>{a.role}</td><td className="g-mono">{Number(a.commission_pct)}%</td><td>{a.may_collect_premium ? "Yes" : "No"}</td><td>{a.status}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>
      </main>
    </>
  )
}
