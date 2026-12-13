import Link from "next/link"
import { Plus, Building2, Inbox, BarChart3, ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listRequests, listClaims, REQUEST_STATUS, STAGE, CLAIM_STATUS, COVER_LABEL, type RequestRow } from "@/lib/data/insurance-market"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurance marketplace",
  description: "Insurance marketplace workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

const badge = (map: Record<string, [string, string]>, k: string | null | undefined) => k
  ? <span className={`g-badge ${map[k]?.[1] ?? "g-badge-gray"}`}>{map[k]?.[0] ?? k}</span> : null

function Rows({ rows, viewer }: { rows: RequestRow[]; viewer: "distributor" | "insurer" }) {
  return (
    <div className="g-table-wrap"><table className="g-table">
      <thead><tr><th>Request</th><th>Holder</th><th>Asset</th><th>Cover</th><th style={{ textAlign: "right" }}>Sum insured</th><th>Status</th>{viewer === "insurer" && <th>From</th>}</tr></thead>
      <tbody>{rows.map(r => (
        <tr key={`${r.id}-${r.share_id ?? ""}`}>
          <td><Link href={`/dashboard/insurance/market/${r.id}`} className="g-mono">{r.request_number}</Link></td>
          <td>{r.holder_name}</td>
          <td className="g-td-sm">{r.asset_description}</td>
          <td className="g-td-sm">{COVER_LABEL[r.cover_type] ?? r.cover_type}</td>
          <td style={{ textAlign: "right" }} className="g-mono">{formatCurrency(r.sum_insured, r.currency)}</td>
          <td>{r.binding_stage ? badge(STAGE, r.binding_stage) : badge(REQUEST_STATUS, r.status)}
            {!r.binding_stage && (r.open_quotes ?? 0) > 0 && <div className="g-td-sm">{r.open_quotes} open quote{r.open_quotes! > 1 ? "s" : ""}</div>}</td>
          {viewer === "insurer" && <td className="g-td-sm">{r.distributor_name}</td>}
        </tr>))}</tbody>
    </table></div>
  )
}

export default async function InsuranceMarketPage() {
  const [{ originated, received }, claims] = await Promise.all([listRequests(), listClaims()])
  return (
    <>
      <Header title="Insurance marketplace" />
      <main className="g-main">
        <Link href="/dashboard/insurance" className="g-btn g-btn-ghost" style={{ marginBottom: 8 }}><ArrowLeft size={15} /> Insurance</Link>
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h2 className="jc-page-title">Insurance <span className="jc-page-title-accent">marketplace</span></h2>
            <p className="jc-page-sub">Ask verified insurers for quotes with the customer&apos;s consent, accept one, and follow the policy through issue, claims and renewal. Insurers decide and issue in their own books.</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/insurance/market/reports" className="g-btn g-btn-outline"><BarChart3 size={15} /> Reports</Link>
            <Link href="/dashboard/insurance/market/insurer" className="g-btn g-btn-outline"><Building2 size={15} /> Insurer set-up</Link>
            <Link href="/dashboard/insurance/market/new" className="g-btn g-btn-primary"><Plus size={15} /> New quote request</Link>
          </div>
        </div></div>

        <section className="g-card" aria-labelledby="im-mine" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="im-mine">Quote requests you made</h2></div>
          {originated.length === 0
            ? <div className="g-empty"><span className="g-empty-icon"><Plus size={20} /></span><div className="g-empty-title">None yet</div>
                <p className="g-empty-desc">Start from a vehicle, a sale or a financing application. Only insurers that have authorised your workspace can quote.</p></div>
            : <Rows rows={originated} viewer="distributor" />}
        </section>

        {received.length > 0 && (
          <section className="g-card" aria-labelledby="im-in" style={{ marginBottom: 16 }}>
            <div className="g-card-header"><h2 id="im-in"><Inbox size={16} style={{ verticalAlign: "-3px" }} /> Sent to you as insurer</h2></div>
            <Rows rows={received} viewer="insurer" />
          </section>
        )}

        {claims.length > 0 && (
          <section className="g-card" aria-labelledby="im-claims">
            <div className="g-card-header"><h2 id="im-claims">Marketplace claims</h2></div>
            <div className="g-table-wrap"><table className="g-table">
              <thead><tr><th>Claim</th><th>Policy</th><th>Holder · asset</th><th>Your role</th><th style={{ textAlign: "right" }}>Claimed</th><th>Status</th></tr></thead>
              <tbody>{claims.map(c => (
                <tr key={c.id}>
                  <td><Link href={`/dashboard/insurance/market/claims/${c.id}`} className="g-mono">{c.claim_ref}</Link></td>
                  <td className="g-mono g-td-sm">{c.policy_number ?? "—"}</td>
                  <td className="g-td-sm">{c.holder_name} · {c.asset_description}</td>
                  <td className="g-td-sm">{c.my_role}</td>
                  <td style={{ textAlign: "right" }} className="g-mono">{Number(c.claimed_amount).toLocaleString()}</td>
                  <td>{badge(CLAIM_STATUS, c.status)}</td>
                </tr>))}</tbody>
            </table></div>
          </section>
        )}
      </main>
    </>
  )
}
