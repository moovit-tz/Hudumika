import Link from "next/link"
import { Plus, Shield } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listPolicies } from "@/lib/data/insurance"
import { listDistributors } from "@/lib/data/insurance-market"
import { getWorkspace } from "@/lib/data/workspace"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurers",
  description: "Insurers workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

/**
 * Insurers this workspace actually deals with: the ones named on its policies, and the ones
 * that authorised it to sell their cover on the insurance market. Nothing here is a typed-in
 * list; an insurer appears once a policy names it or an authorisation exists.
 */
export default async function InsurersPage() {
  const [policies, auths, ws] = await Promise.all([
    listPolicies().catch(() => []),
    listDistributors().catch(() => []),
    getWorkspace().catch(() => null),
  ])

  const byInsurer = new Map<string, { total: number; active: number; openClaims: number }>()
  for (const { policy: p } of policies) {
    const name = p.insurer.trim() || "Insurer not recorded"
    const row = byInsurer.get(name) ?? { total: 0, active: 0, openClaims: 0 }
    row.total += 1
    if (p.status === "active") row.active += 1
    row.openClaims += p.openClaimCount
    byInsurer.set(name, row)
  }
  const onPolicies = [...byInsurer.entries()].sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
  // Only authorisations granted to this workspace, not ones it granted as an insurer.
  const selling = auths.filter(a => a.distributor_tenant_id === ws?.company?.id && a.insurer_name)

  return (
    <>
      <Header title="Insurers" />
      <main className="g-main" style={{ display: "grid", gap: 16 }}>
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h2 className="jc-page-title">Insurers</h2>
            <p className="jc-page-sub">The insurers on your policies, and those that let you sell their cover. Record a policy to add an insurer here; each insurer keeps its own profile on the market.</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/insurance/policies/new" className="g-btn g-btn-primary"><Plus size={15} /> Record a policy</Link>
            <Link href="/dashboard/insurance/market" className="g-btn g-btn-outline">Insurance market</Link>
          </div>
        </div></div>

        <section className="g-card g-table-wrap" style={{ padding: 0 }} aria-labelledby="ins-on-pol">
          <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="ins-on-pol">On your policies</h2><span className="g-td-muted">{onPolicies.length}</span></div>
          {onPolicies.length === 0
            ? <div className="g-empty"><div className="g-empty-title">No policies yet</div><p className="g-td-muted">Insurers appear here once a policy names them.</p></div>
            : <table className="g-table">
                <thead><tr><th>Insurer</th><th style={{ textAlign: "right" }}>Policies</th><th style={{ textAlign: "right" }}>Active</th><th style={{ textAlign: "right" }}>Open claims</th></tr></thead>
                <tbody>{onPolicies.map(([name, r]) => (
                  <tr key={name}><td><Shield size={14} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 6 }} />{name}</td>
                    <td style={{ textAlign: "right" }}>{r.total}</td><td style={{ textAlign: "right" }}>{r.active}</td><td style={{ textAlign: "right" }}>{r.openClaims}</td></tr>))}
                </tbody>
              </table>}
        </section>

        <section className="g-card g-table-wrap" style={{ padding: 0 }} aria-labelledby="ins-sell">
          <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="ins-sell">You sell cover for</h2><span className="g-td-muted">{selling.length}</span></div>
          {selling.length === 0
            ? <div className="g-empty"><div className="g-empty-title">No authorisations</div><p className="g-td-muted">An insurer on the market authorises your workspace to distribute its products. Ask the insurer to add you.</p></div>
            : <table className="g-table">
                <thead><tr><th>Insurer</th><th>Status</th><th style={{ textAlign: "right" }}>Commission</th><th>Premium</th></tr></thead>
                <tbody>{selling.map(a => (
                  <tr key={a.id}><td>{a.insurer_name}</td>
                    <td><span className={`g-badge ${a.status === "active" ? "g-badge-green" : "g-badge-gray"}`}>{a.status}</span></td>
                    <td style={{ textAlign: "right" }}>{Number(a.commission_pct)}%</td>
                    <td className="g-td-sm">{a.may_collect_premium ? "You may collect it" : "The insurer collects it"}</td></tr>))}
                </tbody>
              </table>}
        </section>
      </main>
    </>
  )
}
