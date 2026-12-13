import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getRecall, listStockLocations, PROVENANCE_BADGE } from "@/lib/data/recalls"
import { HudumikaError } from "@/lib/hudumika/client"
import { RecallActions, ContactButton, EvidenceForm } from "./recall-actions"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Recall",
  description: "Recall workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
const dt = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
const STATE: Record<string, [string, string]> = { on_shelf: ["On a sale shelf", "g-badge-red"], in_transit: ["In transit", "g-badge-yellow"], quarantined: ["Quarantined", "g-badge-gray"] }
const ACTION: Record<string, string> = { opened: "Recall opened, batches put on hold", quarantined: "Moved to quarantine", outreach: "Customer contacted", unit_returned: "Unit returned",
  unit_replaced: "Unit replaced", public_notice: "Public notice", note: "Note", closed: "Recall closed" }

export default async function RecallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const data = await getRecall(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!data) notFound()
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const { recall: r, item, accounting: a, actions, provenance, to_contact, anonymous_needs_notice } = data
  const t = a.totals
  const open = r.status === "open"
  const locations = open ? (await listStockLocations()).filter(l => l.is_pickable) : []

  return (
    <>
      <Header title={r.recall_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/recalls" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Recalls</Link>
          <h2 className="jc-page-title">{r.recall_number} · {item.name}</h2>
          <p className="jc-page-sub">Batches <span className="g-mono">{r.batch_nos.join(", ")}</span> · recalled by {r.issuer}{r.issuer_reference ? ` (${r.issuer_reference})` : ""} · {r.reason}
            {" "}<span className={`g-badge ${open ? "g-badge-red" : "g-badge-gray"}`}>{open ? "Open" : "Closed"}</span></p>
          {r.remedy && <p className="g-td-sm" style={{ margin: 0 }}>Remedy: {r.remedy}</p>}
        </div></div></div>

        <div className="g-stats-grid" style={{ marginBottom: 16 }}>
          {([["Received", t.received], ["On sale shelves", t.on_shelf], ["In transit", t.in_transit], ["Quarantined", t.quarantined], ["Sold, buyer known", t.sold_identified],
            ["Sold, buyer unknown", t.sold_anonymous], ["Fitted to vehicles", t.installed], ["Came back", t.returned_in]] as [string, number][]).map(([k, v]) => (
            <div key={k} className="g-stat"><div className="g-stat-label">{k}</div><div className="g-stat-value" style={k === "On sale shelves" && v > 0 ? { color: "var(--st-red)" } : undefined}>{v}</div></div>))}
        </div>
        <div className="g-alert" role="note" style={{ marginBottom: 16 }}>
          {t.unaccounted === 0
            ? <>Every unit is accounted for: {t.received} received{t.returned_in ? ` + ${t.returned_in} returned` : ""}{t.adjusted ? ` + ${t.adjusted} adjusted` : ""} = {t.accounted_for} on hand or gone out.</>
            : <strong style={{ color: "var(--st-red)" }}>{t.unaccounted} unit(s) are unaccounted for.</strong>}
        </div>

        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
            {open && manager && <Link href={`/dashboard/recalls/${r.id}/edit`} className="g-btn g-btn-ghost g-btn-sm" style={{ justifySelf: "start" }}>Edit details</Link>}
            {open && <RecallActions id={r.id} manager={manager} onShelf={t.on_shelf} batches={r.batch_nos} locations={locations.map(l => ({ id: l.id, label: `${l.warehouse_name} · ${l.name}` }))} anonymousNeedsNotice={anonymous_needs_notice} />}

            {open && to_contact.length > 0 && (
              <section className="g-card" aria-labelledby="rc-c">
                <div className="g-card-header"><h2 id="rc-c">Still to contact</h2><span className="g-td-muted">{to_contact.length}</span></div>
                <ul style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 8 }}>
                  {to_contact.map(c => (
                    <li key={`${c.target_type}:${c.target_id}`} style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <span>{c.who ?? "Unknown"} <span className="g-td-sm">· {c.target_type === "vehicle" ? "fitted to" : "bought on"} {c.via} · {c.qty} unit(s)</span></span>
                      <ContactButton id={r.id} targetType={c.target_type} targetId={c.target_id} />
                    </li>))}
                </ul>
              </section>)}

            <section className="g-card" aria-labelledby="rc-w" style={{ minWidth: 0 }}>
              <div className="g-card-header"><h2 id="rc-w">Where every unit is</h2></div>
              <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                <thead><tr><th>Where</th><th>Batch</th><th style={{ textAlign: "right" }}>Units</th><th>Detail</th></tr></thead>
                <tbody>
                  {a.where.map((w, i) => <tr key={`w${i}`}><td>{w.name}</td><td className="g-mono">{w.batch_no}</td><td style={{ textAlign: "right" }}>{w.qty}</td>
                    <td><span className={`g-badge ${STATE[w.state][1]}`}>{STATE[w.state][0]}</span>{w.transfer_number ? <span className="g-td-sm"> · {w.transfer_number} to {w.destination}</span> : null}</td></tr>)}
                  {a.sold.map((s, i) => <tr key={`s${i}`}><td>{s.channel === "marketplace" ? "Sold online" : s.channel === "pos" ? "Sold at POS" : "Sold at the counter"}{s.counter ? <div className="g-td-sm">{s.counter}</div> : null}</td>
                    <td className="g-mono">{s.batch_no}</td><td style={{ textAlign: "right" }}>{s.qty}</td>
                    <td>{s.anonymous ? <span className="g-badge g-badge-yellow">Buyer unknown</span> : <>{s.buyer ?? s.phone}{s.phone && s.buyer ? <span className="g-td-sm"> · {s.phone}</span> : null}</>}<span className="g-td-sm"> · {s.document} · {dt(s.at)}</span></td></tr>)}
                  {a.installed.map((v, i) => <tr key={`v${i}`}><td>Fitted to {v.registration}<div className="g-td-sm">{v.vehicle}</div></td><td className="g-mono">{v.batch_no}</td><td style={{ textAlign: "right" }}>{v.qty}</td>
                    <td>{v.customer_name ?? "—"}{v.customer_phone ? <span className="g-td-sm"> · {v.customer_phone}</span> : null}<span className="g-td-sm"> · job <Link href={`/dashboard/jobcards/${v.job_card_id}`}>{v.job_reference}</Link></span></td></tr>)}
                  {a.other_issues.map((o, i) => <tr key={`o${i}`}><td>Other issue{o.location ? <div className="g-td-sm">{o.location}</div> : null}</td><td className="g-mono">{o.batch_no}</td><td style={{ textAlign: "right" }}>{o.qty}</td><td className="g-td-sm">{o.reason ?? ""} {o.reference ?? ""}</td></tr>)}
                  {a.returns.map((x, i) => <tr key={`r${i}`}><td>Came back</td><td className="g-mono">{x.batch_no}</td><td style={{ textAlign: "right" }}>+{x.qty}</td><td className="g-td-sm">{x.from} · {dt(x.at)}</td></tr>)}
                </tbody>
              </table></div>
            </section>

            <section className="g-card" aria-labelledby="rc-h">
              <div className="g-card-header"><h2 id="rc-h">What was done</h2><span className="g-td-muted">Kept permanently{manager ? <> · <a href={`/api/audit-export?kind=recall&id=${r.id}`}>Audit export (CSV)</a></> : null}</span></div>
              <ol style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 8 }}>
                {actions.map((x, i) => (
                  <li key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", borderBottom: "1px solid var(--g-border)", paddingBottom: 6 }}>
                    <span><strong>{ACTION[x.kind] ?? x.kind}</strong>{x.qty != null ? ` · ${x.qty}` : ""}{x.detail.from ? <span className="g-td-sm"> · from {x.detail.from}</span> : null}
                      {x.detail.channel ? <span className="g-td-sm"> · {x.detail.channel.replace("_", " ")}</span> : null}{x.detail.note ? <span className="g-td-sm"> · {x.detail.note}</span> : null}</span>
                    <span className="g-td-sm">{dt(x.created_at)}{x.actor_name ? ` · ${x.actor_name}` : ""}</span>
                  </li>))}
              </ol>
            </section>
          </div>

          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <section className="g-card" aria-labelledby="rc-p">
              <div className="g-card-header"><h2 id="rc-p">Provenance</h2></div>
              <div style={{ padding: "0 16px 12px", display: "grid", gap: 10 }}>
                {provenance.map(p => (
                  <div key={p.batch_no}><span className="g-mono">{p.batch_no}</span> <span className={`g-badge ${PROVENANCE_BADGE[p.status]}`}>{p.label}</span><div className="g-td-sm">{p.because}</div></div>))}
                <p className="g-td-sm" style={{ margin: 0 }}>A supplier&apos;s declaration or a scanned label is not proof; only an independent check marks a batch verified genuine.</p>
                <EvidenceForm itemId={item.id} batches={r.batch_nos} />
              </div>
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
