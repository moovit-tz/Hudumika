import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getProvider, listProducts, listDealerAuths, ASSET_CLASSES, DOC_KINDS } from "@/lib/data/finance-market"
import { formatCurrency } from "@/lib/utils"
import { ProviderForm, PublishToggle, NewProduct, ProductAction, AuthoriseDealer } from "./lender-setup"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Lending set-up",
  description: "Lending set-up workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

const VERIFY: Record<string, [string, string]> = { unverified: ["Not verified", "g-badge-gray"], pending: ["Awaiting platform verification", "g-badge-yellow"], verified: ["Verified", "g-badge-green"], rejected: ["Verification refused", "g-badge-red"] }

export default async function LenderSetupPage() {
  const [provider, products, auths] = await Promise.all([getProvider(), listProducts(), listDealerAuths()])
  const me = provider?.provider_tenant_id
  const asLender = me ? auths.filter(a => a.provider_tenant_id === me) : []
  const asDealer = auths.filter(a => a.provider_tenant_id !== me)
  return (
    <>
      <Header title="Lending set-up" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/store/finance/market" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Marketplace</Link>
          <h2 className="jc-page-title">Lending <span className="jc-page-title-accent">set-up</span></h2>
          <p className="jc-page-sub">For a workspace that lends: your public profile, your published terms, and the dealers allowed to send you applications. Hudumika&apos;s platform team verifies your licence before you appear to dealers.</p>
        </div></div></div>

        <section className="g-card" aria-labelledby="ls-profile" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="ls-profile">Lender profile</h2>
            {provider && <span className={`g-badge ${VERIFY[provider.verification_status]?.[1] ?? "g-badge-gray"}`}>{VERIFY[provider.verification_status]?.[0] ?? provider.verification_status}</span>}</div>
          <div style={{ padding: 16, display: "grid", gap: 12 }}>
            <ProviderForm provider={provider} />
            {provider && <PublishToggle published={provider.status === "published"} verified={provider.verification_status === "verified"} />}
          </div>
        </section>

        <section className="g-card" aria-labelledby="ls-products" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="ls-products">Lending products</h2></div>
          {products.length > 0 && (
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Product</th><th>Amounts</th><th>Terms</th><th>Rate</th><th>Deposit · balloon</th><th>Status</th><th></th></tr></thead>
              <tbody>{products.map(p => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong><div className="g-td-sm g-mono">{p.product_key} v{p.version}</div><div className="g-td-sm">{p.asset_classes.join(", ")}</div></td>
                  <td className="g-mono g-td-sm">{formatCurrency(Number(p.min_amount), p.currency)} – {formatCurrency(Number(p.max_amount), p.currency)}</td>
                  <td className="g-td-sm">{p.min_term_months}–{p.max_term_months} months, {p.frequency}</td>
                  <td className="g-td-sm">{Number(p.rate_pct)}% {p.rate_method === "flat" ? "flat" : "reducing"}</td>
                  <td className="g-td-sm">≥{Number(p.min_deposit_pct)}% · ≤{Number(p.max_balloon_pct)}%</td>
                  <td><span className={`g-badge ${p.status === "published" ? "g-badge-green" : p.status === "draft" ? "g-badge-yellow" : "g-badge-gray"}`}>{p.status}</span></td>
                  <td>{p.status === "draft" && <ProductAction id={p.id} action="publish" />}{p.status === "published" && <ProductAction id={p.id} action="withdraw" />}</td>
                </tr>))}</tbody>
            </table></div>)}
          <div style={{ padding: 16 }}>
            <p className="g-td-sm" style={{ marginTop: 0 }}>A published version is never edited: change terms by saving a new version under the same key and publishing it, which withdraws the old one. Offers already made keep their terms.</p>
            <NewProduct assetClasses={[...ASSET_CLASSES]} docKinds={[...DOC_KINDS]} />
          </div>
        </section>

        <section className="g-card" aria-labelledby="ls-dealers">
          <div className="g-card-header"><h2 id="ls-dealers">Authorised dealers</h2></div>
          {asLender.length > 0 && (
            <div className="ins-detail-rows">{asLender.map(a => (
              <div key={a.id} className="ins-dr"><span className="ins-dr-k">{a.dealer_name}</span>
                <span className="ins-dr-v">{a.max_amount != null ? `up to ${formatCurrency(Number(a.max_amount), a.currency)} · ` : ""}<span className={`g-badge ${a.status === "active" ? "g-badge-green" : "g-badge-gray"}`}>{a.status}</span></span></div>))}</div>)}
          <div style={{ padding: 16 }}>{provider ? <AuthoriseDealer /> : <p className="g-td-sm" style={{ margin: 0 }}>Set up your lender profile first.</p>}</div>
        </section>

        {asDealer.length > 0 && (
          <section className="g-card" aria-labelledby="ls-mylenders" style={{ marginTop: 16 }}>
            <div className="g-card-header"><h2 id="ls-mylenders">Lenders that accept applications from you</h2></div>
            <div className="ins-detail-rows">{asDealer.map(a => (
              <div key={a.id} className="ins-dr"><span className="ins-dr-k">{a.lender_name ?? "Lender"}</span>
                <span className="ins-dr-v">{a.max_amount != null ? `up to ${formatCurrency(Number(a.max_amount), a.currency)} · ` : ""}<span className={`g-badge ${a.status === "active" ? "g-badge-green" : "g-badge-gray"}`}>{a.status}</span></span></div>))}</div>
          </section>
        )}
      </main>
    </>
  )
}
