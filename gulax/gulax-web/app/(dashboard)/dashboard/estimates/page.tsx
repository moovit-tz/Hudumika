import Link from "next/link"
import { Plus, FileText } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { listEstimates } from "@/lib/data/estimates"
import { activeIndustry, workspaceIndustries } from "@/lib/data/industry"
import { unitWords, withArticle } from "@/lib/units"
import { IndustryTag } from "@/components/industry/industry-select"
import { ESTIMATE_BADGE } from "./[id]/estimate-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Estimates",
  description: "Estimates workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

const FILTERS = [["", "All"], ["draft", "Drafts"], ["sent", "Awaiting customer"], ["approved,partially_approved", "Approved"], ["converted", "Job opened"], ["rejected,expired", "Declined / expired"]] as const

export default async function EstimatesPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { status, q } = await searchParams
  const [currency, industry, industries] = await Promise.all([getCurrency(), activeIndustry(), workspaceIndustries()])
  const words = unitWords(industry, industries)
  let rows: Awaited<ReturnType<typeof listEstimates>> = []
  let loadError: string | null = null
  try { rows = await listEstimates({ status: status || undefined, q, industry }) } catch (e) { loadError = e instanceof Error ? e.message : "Couldn't load estimates" }
  const qs = (s: string) => { const p = new URLSearchParams(); if (s) p.set("status", s); if (q) p.set("q", q); const t = p.toString(); return t ? `?${t}` : "" }

  return (
    <>
      <Header title="Estimates" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <h2 className="jc-page-title">Estimates</h2>
              <p className="jc-page-sub">Quote first, then open the job at the price the customer approved.</p>
            </div>
            <div className="jc-page-actions">
              <form action="/dashboard/estimates">{status && <input type="hidden" name="status" value={status} />}
                <input className="g-input" name="q" defaultValue={q ?? ""} placeholder={`Number, ${words.id.toLowerCase()} or customer`} aria-label="Search estimates" style={{ minWidth: 240 }} />
              </form>
              <Link href="/dashboard/estimates/new" className="g-btn g-btn-primary"><Plus size={15} /> New estimate</Link>
            </div>
          </div>
        </div>

        <nav className="mkt2-tab-bar" aria-label="Filter estimates" style={{ marginBottom: 16 }}>
          {FILTERS.map(([v, l]) => <Link key={v} href={`/dashboard/estimates${qs(v)}`} className={`mkt2-tab-btn${(status ?? "") === v ? " active" : ""}`} aria-current={(status ?? "") === v ? "page" : undefined}>{l}</Link>)}
        </nav>

        {loadError && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}>{loadError}</div>}

        <div className="g-card" style={{ padding: 0 }}>
          {rows.length === 0 ? (
            <div className="g-empty">
              <span className="g-empty-icon"><FileText size={22} /></span>
              <div className="g-empty-title">{q || status ? "No estimates match" : "No estimates yet"}</div>
              <p className="g-empty-desc">Start one from {withArticle(words.one)}, a diagram part or the calculator.</p>
              <Link href="/dashboard/estimates/new" className="g-btn g-btn-primary">New estimate</Link>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Estimate</th><th>{words.One}</th><th>Customer</th><th>Lines</th><th>Status</th><th>Total</th><th>Approved</th><th>Created</th></tr></thead>
                <tbody>
                  {rows.map(e => {
                    const b = ESTIMATE_BADGE[e.status] ?? { label: e.status, cls: "g-badge-gray" }
                    return (
                      <tr key={e.id}>
                        <td>
                          <Link href={`/dashboard/estimates/${e.id}`} className="g-link">{e.estimate_number}</Link>
                          {e.revision > 1 && <span className="g-td-sm"> rev {e.revision}</span>}
                          {e.kind === "supplementary" && <span className="g-td-sm"> · supplementary</span>}
                          {e.job_card_id && (
                            <div>
                              <Link href={`/dashboard/jobcards/${e.job_card_id}`} className="g-td-sm" style={{ color: "var(--g-brand-text)" }}>
                                Open job card
                              </Link>
                            </div>
                          )}
                        </td>
                        <td>
                          <Link href={`/dashboard/vehicles/${e.vehicle_id}`} style={{ color: "inherit", textDecoration: "none" }}>
                            <span className="g-plate-pill">{e.registration}</span>{" "}
                            <span className="g-td-sm">{[e.make, e.model].filter(Boolean).join(" ")}</span> <IndustryTag industry={e.industry_key} />
                          </Link>
                        </td>
                        <td>
                          {e.customer_id && e.customer_name ? (
                            <Link href={`/dashboard/customers/${e.customer_id}`} className="g-link">{e.customer_name}</Link>
                          ) : (
                            e.customer_name ?? "—"
                          )}
                        </td>
                        <td className="g-td-muted">{e.line_count ?? 0}</td>
                        <td><span className={`g-badge ${b.cls}`}>{b.label}</span></td>
                        <td style={{ fontWeight: 700 }}>{formatCurrency(e.grand_total, currency)}</td>
                        <td>{e.approved_amount != null ? formatCurrency(e.approved_amount, currency) : "—"}</td>
                        <td className="g-td-muted">{new Date(e.created_at).toLocaleDateString("en-GB")}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
