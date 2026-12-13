import Link from "next/link"
import { Plus, Tags } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listHireContracts, HIRE_STATUS, BASIS_LABEL } from "@/lib/data/hire"
import { formatCurrency } from "@/lib/utils"

export const metadata = { title: "Hire" }
const dt = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")
const TABS: [string, string][] = [["", "All"], ["reserved", "Reserved"], ["out", "Out"], ["returned", "To settle"], ["settled", "Settled"], ["cancelled", "Cancelled"]]

export default async function HirePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams
  const valid = status && HIRE_STATUS[status] ? status : undefined
  const rows = await listHireContracts(valid)
  return (
    <>
      <Header title="Hire" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div><h1 className="jc-page-title">Equipment <span className="jc-page-title-accent">hire</span></h1>
            <p className="jc-page-sub">Replacement units, tools and equipment hired out by the hour, meter hour or day. Deposits are held until settlement.</p></div>
          <div className="jc-page-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/dashboard/hire/rates" className="g-btn g-btn-outline"><Tags size={15} /> Rate cards</Link>
            <Link href="/dashboard/hire/new" className="g-btn g-btn-primary"><Plus size={15} /> New hire</Link>
          </div>
        </div></div>
        <nav aria-label="Filter by status" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          {TABS.map(([v, l]) => (
            <Link key={v} href={v ? `/dashboard/hire?status=${v}` : "/dashboard/hire"} className={`njc-mode-tab${(valid ?? "") === v ? " active" : ""}`} aria-current={(valid ?? "") === v ? "page" : undefined}>{l}</Link>))}
        </nav>
        {rows.length === 0 ? (
          <div className="g-card g-empty"><div className="g-empty-title">No hires{valid ? " here" : " yet"}</div>
            <p className="g-empty-desc">Set a rate card on an asset, then start a hire.</p></div>
        ) : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>No.</th><th>Unit</th><th>Customer</th><th>Terms</th><th>Agreed period</th><th style={{ textAlign: "right" }}>Deposit</th><th>Status</th></tr></thead>
              <tbody>{rows.map(c => (
                <tr key={c.id}>
                  <td className="g-mono"><Link href={`/dashboard/hire/${c.id}`}>{c.contract_number}</Link></td>
                  <td>{c.asset_name}<div className="g-td-sm g-mono">{c.permanent_code}</div></td>
                  <td>{c.customer_name}</td>
                  <td className="g-td-sm">{BASIS_LABEL[c.basis]} · {formatCurrency(c.rate, c.currency)}</td>
                  <td className="g-td-sm">{dt(c.agreed_start)} → {dt(c.agreed_end)}</td>
                  <td style={{ textAlign: "right" }}>{c.deposit_required > 0 ? <>{formatCurrency(c.deposit_held, c.currency)}<div className="g-td-sm">of {formatCurrency(c.deposit_required, c.currency)}</div></> : "—"}</td>
                  <td><span className={`g-badge ${HIRE_STATUS[c.status]?.[1] ?? "g-badge-gray"}`}>{HIRE_STATUS[c.status]?.[0] ?? c.status}</span>
                    {c.overdue && <span className="g-badge g-badge-red" style={{ marginLeft: 6 }}>Overdue</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
