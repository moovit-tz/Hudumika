import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listHireRates, BASIS_LABEL, ROUNDING_LABEL } from "@/lib/data/hire"
import { listAssets } from "@/lib/data/assets"
import { getCurrency } from "@/lib/get-currency"
import { formatCurrency } from "@/lib/utils"
import { RateForm } from "./rate-form"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Hire rate cards",
  description: "Hire rate cards for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function HireRatesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const [rates, assets, currency] = await Promise.all([listHireRates(), manager ? listAssets({ status: "active" }) : Promise.resolve([]), getCurrency()])
  return (
    <>
      <Header title="Hire rate cards" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/hire" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Hire</Link>
          <h2 className="jc-page-title">Rate <span className="jc-page-title-accent">cards</span></h2>
          <p className="jc-page-sub">One active rate per unit and basis. A hire keeps the terms it started with, so changing a rate never reprices a running hire.</p>
        </div></div></div>
        <div className="est-grid">
          <section className="g-card g-table-wrap" style={{ padding: 0, minWidth: 0 }} aria-label="Active rates">
            {rates.length === 0 ? <div className="g-empty"><div className="g-empty-title">No rates yet</div><p className="g-empty-desc">Add one to start hiring a unit out.</p></div> : (
              <table className="g-table">
                <thead><tr><th>Unit</th><th>Basis</th><th style={{ textAlign: "right" }}>Rate</th><th>Minimum</th><th>Rounding</th><th>Late</th><th style={{ textAlign: "right" }}>Deposit</th>{manager && <th><span className="sr-only">Actions</span></th>}</tr></thead>
                <tbody>{rates.map(r => (
                  <tr key={r.id}>
                    <td>{r.asset_name}<div className="g-td-sm g-mono">{r.permanent_code}</div></td>
                    <td className="g-td-sm">{BASIS_LABEL[r.basis]}</td>
                    <td style={{ textAlign: "right" }}>{formatCurrency(r.rate, r.currency)}</td>
                    <td className="g-td-sm">{r.minimum_units > 0 ? `${r.minimum_units} ${r.basis === "day" ? "day" : "h"}` : "None"}</td>
                    <td className="g-td-sm">{ROUNDING_LABEL[r.rounding]}</td>
                    <td className="g-td-sm">{formatCurrency(r.late_rate, r.currency)} per {r.basis === "day" ? "day" : "hour"} after {r.grace_minutes} min grace</td>
                    <td style={{ textAlign: "right" }}>{r.deposit_amount > 0 ? formatCurrency(r.deposit_amount, r.currency) : "None"}</td>
                    {manager && (
                      <td style={{ whiteSpace: "nowrap" }}>
                        <Link href={`/dashboard/hire/rates?edit=${r.id}`} className="g-btn g-btn-ghost g-btn-sm">Edit</Link>
                        <DeleteRecordButton endpoint={`/api/hire/rates/${r.id}`} label="Remove" confirmText="Stop offering this rate? Running hires keep it." />
                      </td>
                    )}
                  </tr>))}</tbody>
              </table>
            )}
          </section>
          {manager && <aside><RateForm key={edit ?? "new"} editing={rates.find(r => r.id === edit) ?? null} assets={assets.map(a => ({ id: a.id, label: `${a.permanent_code} · ${a.name}`, hours: ["engine_hours", "hydraulic_hours", "flight_hours"].includes(a.meter_type) }))} currency={currency} /></aside>}
        </div>
      </main>
    </>
  )
}
