import Link from "next/link"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listSyncConflicts } from "@/lib/data/specialist"
import { ResolveConflict } from "./resolve-conflict"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Offline sync conflicts",
  description: "Offline sync conflicts workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
const dt = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
const KIND: Record<string, string> = { meter_reading: "Meter reading", part_issue: "Part used", job_line: "Work line", asset_event: "Inspection note" }

function describe(c: { op_type: string; payload: Record<string, unknown> }) {
  const p = c.payload
  if (c.op_type === "meter_reading") return `Reading ${String(p.reading)}`
  if (c.op_type === "part_issue") return `${String(p.quantity ?? 1)} × part ${String(p.product_id ?? p.item_id ?? "")}`
  if (c.op_type === "job_line") return `${String(p.description ?? "")} (${String(p.quantity ?? 1)} × ${String(p.unit_price ?? "")})`
  return String(p.notes ?? p.event_type ?? "")
}

export default async function FieldSyncPage() {
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const conflicts = await listSyncConflicts()
  return (
    <>
      <Header title="Offline sync" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h2 className="jc-page-title">Offline <span className="jc-page-title-accent">conflicts</span></h2>
          <p className="jc-page-sub">Field devices send work captured without a connection. Each item is applied once, however often a device resends it; anything that can&apos;t be applied as captured waits here for a manager.</p>
        </div></div></div>
        {conflicts.length === 0 ? <div className="g-card g-empty"><div className="g-empty-title">Nothing waiting</div><p className="g-empty-desc">Every item sent from the field has been applied or resolved.</p></div> : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Captured</th><th>What</th><th>Where</th><th>Why it didn&apos;t apply</th><th>{manager ? "Decision" : ""}</th></tr></thead>
              <tbody>{conflicts.map(c => (
                <tr key={c.id}>
                  <td className="g-td-sm">{dt(c.captured_at)}<div>{c.device_id}{c.submitted_by_name ? ` · ${c.submitted_by_name}` : ""}</div></td>
                  <td><strong>{KIND[c.op_type] ?? c.op_type}</strong><div className="g-td-sm">{describe(c)}</div></td>
                  <td className="g-td-sm">{c.job_card_id ? <Link href={`/dashboard/jobcards/${c.job_card_id}`}>Job card</Link> : c.asset_id ? <Link href={`/dashboard/assets/${c.asset_id}`}>Asset</Link> : "—"}</td>
                  <td className="g-td-sm">{c.result?.error ?? c.result?.message ?? "Refused"}</td>
                  <td>{manager ? <ResolveConflict id={c.id} meter={c.op_type === "meter_reading"} /> : <span className="g-td-sm">A manager decides</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
