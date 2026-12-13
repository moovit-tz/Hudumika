import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, Gauge, Fuel, Wrench, History, Coins, ShieldCheck } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getPassport, ASSET_CLASSES, METER_LABEL } from "@/lib/data/assets"
import { getLoadTests } from "@/lib/data/specialist"
import { LoadTestForm } from "./load-test-form"
import { ShareLinks } from "@/components/share-links"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { listBranches } from "@/lib/data/branches"
import { listCustomers } from "@/lib/data/customers"
import { isAssetManager } from "../roles"
import { PassportActions, VoidCost, RemoveComponent } from "./passport-actions"
import { buildPageMetadata } from "@/lib/seo"
import { equipmentType, needsLicensedSignOff } from "@/lib/equipment-types"
import { getSchedule, listServiceCards } from "@/lib/data/equipment-service"
import { SpecsPanel } from "@/components/equipment/specs-panel"
import { DueNextPanel, ServiceCardsPanel } from "@/components/equipment/service-panels"

export const metadata = buildPageMetadata({
  title: "Service record",
  description: "Service record for one machine: identity, meters, components, costs and history.",
  index: false,
})

const EVENT: Record<string, string> = {
  acquisition: "Taken on", custody_change: "Custody changed", plate_change: "Plate changed", owner_change: "Owner changed", meter_reading: "Meter reading",
  meter_replacement: "Meter replaced", transfer: "Moved branch", status_change: "Status changed", overhaul: "Overhaul", recall: "Recall",
  inspection: "Inspection", component_installed: "Component fitted", component_removed: "Component removed", disposal: "Disposed of",
}
const CATEGORY: Record<string, string> = {
  acquisition: "Acquisition", fuel: "Fuel", lubricants: "Lubricants", parts: "Parts", tyres: "Tyres", labour: "Labour", subcontract: "Subcontract", hire: "Hire",
  insurance: "Insurance", licence: "Licence", interest: "Interest", deposit: "Deposit", loan_principal: "Loan principal", recovery: "Recovery", disposal: "Disposal proceeds", workshop: "Workshop invoices",
}
const d = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function PassportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ as_of?: string }> }) {
  const { id } = await params
  const { as_of } = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const asOf = as_of && /^\d{4}-\d{2}-\d{2}$/.test(as_of) ? as_of : undefined
  const p = await getPassport(id, asOf).catch((e) => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!p) notFound()
  const session = await auth()
  const manager = isAssetManager(session?.user.role)
  const [[branches, customers], schedule, cards] = await Promise.all([
    manager ? Promise.all([listBranches(), listCustomers()]) : Promise.resolve([[], []] as [Awaited<ReturnType<typeof listBranches>>, Awaited<ReturnType<typeof listCustomers>>]),
    getSchedule(id),
    listServiceCards(id),
  ])
  const a = p.asset
  const kind = equipmentType(a.industry_key)
  const licensed = needsLicensedSignOff(a.industry_key, a.asset_class, a.specialist_meta)
  const unit = METER_LABEL[a.meter_type] ?? a.meter_type
  const money = (n: number) => formatCurrency(n, p.currency)
  const closed = a.status === "disposed"
  const loads = a.asset_class === "generator" ? await getLoadTests(id).catch(() => null) : null
  const ft = p.fuel_trend
  const lastMeter = p.fuel.length ? Number(p.fuel[p.fuel.length - 1].meter_reading) : null

  return (
    <>
      <Header title={a.permanent_code} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <Link href="/dashboard/assets" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Fleet &amp; Equipment</Link>
            <h2 className="jc-page-title">{a.name}</h2>
            <p className="jc-page-sub">
              <span className="g-mono">{a.permanent_code}</span> · {a.industry_key ? kind.singular : (Object.fromEntries(ASSET_CLASSES)[a.asset_class] ?? a.asset_class)}
              {a.station_name && <> · {a.station_name}</>}
              {a.registration_or_hull && <> · <span className="g-mono">{a.registration_or_hull}</span></>}
              {a.serial_or_vin && <> · VIN/serial <span className="g-mono">{a.serial_or_vin}</span></>}
              {closed && <> · <span className="g-badge g-badge-gray">Disposed {a.disposed_on ? d(a.disposed_on) : ""}</span></>}
              {a.status === "off_road" && <> · <span className="g-badge g-badge-yellow">Off road</span></>}
              {licensed && <> · <span className="g-badge g-badge-yellow" title="Service must be signed off by someone with a verified, current licence for this industry (Settings ▸ Team & Staff)"><ShieldCheck size={11} /> Licensed sign-off</span></>}
            </p>
          </div>
          <div className="jc-page-actions">
            {manager && !closed && (
              <Link href={`/dashboard/bookings?action=new&customerId=${a.owner_customer_id ?? ""}&assetId=${a.id}`} className="g-btn g-btn-primary">
                Book for customer
              </Link>
            )}
            {a.vehicle_record_id && <Link href={`/dashboard/vehicles/${a.vehicle_record_id}`} className="g-btn g-btn-outline">Workshop vehicle</Link>}
          </div>
        </div></div>

        <div className="bld-kpi-grid" style={{ marginBottom: 16 }}>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Meter</span><Gauge size={15} /></div>
            <div className="bld-kpi-val">{Number(a.current_meter).toLocaleString("en-GB")} {unit}</div>
            <div className="bld-kpi-foot"><span>{p.tco.usage_since_acquisition.toLocaleString("en-GB")} {unit} since taken on</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Lifetime cost (net)</span><Coins size={15} /></div>
            <div className="bld-kpi-val">{money(p.tco.net_tco)}</div>
            <div className="bld-kpi-foot"><span>{p.tco.cost_per_unit != null ? `${money(p.tco.cost_per_unit)} per ${unit}` : "Needs meter use to give a per-unit cost"}</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Fuel use</span><Fuel size={15} /></div>
            <div className="bld-kpi-val">{ft.lifetime.consumption_rate != null ? `${ft.lifetime.consumption_rate} ${ft.lifetime.unit}` : "—"}</div>
            <div className="bld-kpi-foot"><span>{ft.status === "insufficient_data" ? "Needs two or more full-tank fills" : ft.change_percent != null ? `${ft.change_percent > 0 ? "+" : ""}${ft.change_percent}% last 90 days vs the 90 before` : ""}</span></div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head"><span>Custodian</span><Wrench size={15} /></div>
            <div className="bld-kpi-val" style={{ fontSize: 20 }}>{a.custodian_name ?? "—"}</div>
            <div className="bld-kpi-foot"><span>{[a.owner_name ? `Owner ${a.owner_name}` : null, a.branch, a.ministry_agency].filter(Boolean).join(" · ") || "—"}</span></div></div>
        </div>

        {ft.status === "deterioration_observed" && (
          <div className="g-alert" role="status" style={{ background: "var(--st-amber-bg, var(--st-yellow-bg))", color: "var(--st-amber, var(--st-yellow))", marginBottom: 16 }}>
            {ft.note}{ft.estimated_excess_cost > 0 ? ` About ${money(ft.estimated_excess_cost)} of extra fuel at the price paid recently.` : ""}
          </div>
        )}

        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
            <SpecsPanel asset={a} canEdit={manager && !closed} />
            <DueNextPanel assetId={id} customerId={a.owner_customer_id} items={schedule} canStart={manager && !closed && !asOf} industryKey={a.industry_key ?? "custom"} />
            <ServiceCardsPanel assetId={id} cards={cards} />

            <section className="g-card" aria-labelledby="pp-cost">
              <div className="g-card-header"><h2 id="pp-cost">Lifetime cost</h2><span className="g-td-muted">{money(p.tco.gross_operating_cost)} spent{p.tco.recoveries_and_disposal ? ` · ${money(p.tco.recoveries_and_disposal)} recovered` : ""}</span></div>
              <div className="ins-detail-rows">
                {Object.entries(p.tco.by_category).sort((x, y) => y[1] - x[1]).map(([k, v]) => (
                  <div key={k} className="ins-dr"><span className="ins-dr-k">{CATEGORY[k] ?? k}</span><span className="ins-dr-v">{k === "recovery" || k === "disposal" ? "−" : ""}{money(v)}</span></div>))}
                {p.tco.excluded_cashflows > 0 && <div className="ins-dr"><span className="ins-dr-k">Deposits and loan principal (not a cost)</span><span className="ins-dr-v g-td-muted">{money(p.tco.excluded_cashflows)}</span></div>}
                {Object.keys(p.tco.by_category).length === 0 && <p className="g-td-muted" style={{ margin: 0 }}>Nothing recorded yet.</p>}
              </div>
              {p.workshop_invoices.length > 0 && <p className="g-td-sm" style={{ marginBottom: 0 }}>Workshop invoices (net of VAT): {p.workshop_invoices.map((i, n) => <span key={i.id}>{n ? ", " : ""}<Link href={`/dashboard/invoices/${i.id}`}>{i.invoice_number}</Link></span>)}</p>}
            </section>

            <section className="g-card" aria-labelledby="pp-comp">
              <div className="g-card-header"><h2 id="pp-comp">Serialised components{asOf ? ` on ${d(asOf)}` : ""}</h2>
                <form action={`/dashboard/assets/${id}`} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <label className="g-td-sm" htmlFor="pp-asof">As of</label>
                  <input id="pp-asof" type="date" name="as_of" className="g-input" defaultValue={asOf ?? ""} style={{ width: 160 }} />
                  <button className="g-btn g-btn-ghost g-btn-sm" type="submit">Show</button>
                  {asOf && <Link className="g-btn g-btn-ghost g-btn-sm" href={`/dashboard/assets/${id}`}>All</Link>}
                </form></div>
              {p.components.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>{asOf ? "Nothing was fitted on that date." : "No serialised components recorded."}</p> : (
                <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                  <thead><tr><th>Position</th><th>Component</th><th>Serial</th><th>Fitted</th><th>Off</th><th aria-label="Actions" /></tr></thead>
                  <tbody>{p.components.map(c => (
                    <tr key={c.id}><td className="g-mono">{c.position_code}</td><td><Link href={`/dashboard/assets/${id}/components/${c.id}`}>{c.component_name}</Link>{c.life_limit_hours && <div className="g-td-sm">Life limit {Number(c.life_limit_hours).toLocaleString("en-GB")} h</div>}</td>
                      <td className="g-mono">{c.serial_number}</td><td>{d(c.installed_at)}</td>
                      <td>{c.removed_at ? <>{d(c.removed_at)}<div className="g-td-sm">{c.status.replace("_", " ")}{c.removed_reason ? `: ${c.removed_reason}` : ""}</div></> : <span className="g-badge g-badge-green">Fitted</span>}</td>
                      <td>{!c.removed_at && !closed && <RemoveComponent assetId={id} componentId={c.id} label={`${c.component_name} ${c.serial_number}`} />}</td></tr>))}</tbody>
                </table></div>
              )}
            </section>

            {loads && (
              <section className="g-card" aria-labelledby="pp-load">
                <div className="g-card-header"><h2 id="pp-load">Load tests</h2><span className="g-td-muted">{loads.tests.length} test{loads.tests.length === 1 ? "" : "s"}</span></div>
                {loads.tests.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>No load tests recorded.</p> : (
                  <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                    <thead><tr><th>Date</th><th style={{ textAlign: "right" }}>Load</th><th style={{ textAlign: "right" }}>Run</th><th style={{ textAlign: "right" }}>Fuel</th><th style={{ textAlign: "right" }}>L/h</th><th style={{ textAlign: "right" }}>L/kWh</th><th>Result</th></tr></thead>
                    <tbody>{loads.tests.map(t => (
                      <tr key={t.id}><td>{d(t.tested_at)}<div className="g-td-sm">{t.meter_source.replace("_", " ")}{t.tested_by_name ? ` · ${t.tested_by_name}` : ""}</div></td>
                        <td style={{ textAlign: "right" }}>{t.load_kw} of {t.rated_kw} kW<div className="g-td-sm">{t.load_pct}%</div></td>
                        <td style={{ textAlign: "right" }}>{t.duration_minutes} min</td><td style={{ textAlign: "right" }}>{t.fuel_litres ?? "—"}</td>
                        <td style={{ textAlign: "right" }}>{t.litres_per_hour ?? "—"}</td><td style={{ textAlign: "right" }}>{t.litres_per_kwh ?? "—"}</td>
                        <td><span className={`g-badge ${t.result === "pass" ? "g-badge-green" : "g-badge-red"}`}>{t.result === "pass" ? "Pass" : "Fail"}</span></td></tr>))}</tbody>
                  </table></div>)}
                {loads.comparisons.length > 0 && (
                  <ul style={{ margin: "12px 0 0", paddingLeft: 18, fontSize: 13 }}>
                    {loads.comparisons.map(c => <li key={c.to}>At similar load ({c.load_pct[0]}% vs {c.load_pct[1]}%), fuel per kWh went from {c.litres_per_kwh[0]} to {c.litres_per_kwh[1]} L ({c.change_pct > 0 ? "+" : ""}{c.change_pct}%).</li>)}
                  </ul>)}
                <p className="g-td-sm" style={{ margin: "8px 0 0" }}>Efficiency is only compared between tests within 10 points of load; a lightly loaded generator always burns more per kWh.</p>
                {!closed && !asOf && <LoadTestForm assetId={id} />}
              </section>)}

            {manager && !asOf && <ShareLinks kind="passport" targetId={id} auditKind="asset_history" />}

            <section className="g-card" aria-labelledby="pp-fuel">
              <div className="g-card-header"><h2 id="pp-fuel">Fuel log</h2><span className="g-td-muted">{p.fuel.length} fill{p.fuel.length === 1 ? "" : "s"}</span></div>
              {p.fuel.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>No fills logged.</p> : (
                <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                  <thead><tr><th>When</th><th style={{ textAlign: "right" }}>Meter</th><th style={{ textAlign: "right" }}>Litres</th><th style={{ textAlign: "right" }}>Cost</th><th>Source</th></tr></thead>
                  <tbody>{[...p.fuel].reverse().slice(0, 50).map(f => (
                    <tr key={f.id}><td>{new Date(f.logged_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
                      <td style={{ textAlign: "right" }} className="g-mono">{Number(f.meter_reading).toLocaleString("en-GB")}</td>
                      <td style={{ textAlign: "right" }} className="g-mono">{Number(f.litres).toLocaleString("en-GB")}{f.full_tank ? "" : " (part)"}</td>
                      <td style={{ textAlign: "right" }}>{money(Number(f.total_cost))}</td>
                      <td className="g-td-sm">{f.source.replace("_", " ")}{f.external_ref ? ` · ${f.external_ref}` : ""}</td></tr>))}</tbody>
                </table></div>
              )}
            </section>

            <section className="g-card" aria-labelledby="pp-costs">
              <div className="g-card-header"><h2 id="pp-costs">Recorded costs</h2></div>
              {p.costs.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>None recorded. Fuel and linked workshop invoices are counted automatically.</p> : (
                <div className="g-table-wrap" style={{ padding: 0 }}><table className="g-table">
                  <thead><tr><th>Date</th><th>Category</th><th style={{ textAlign: "right" }}>Amount</th><th>Note</th><th aria-label="Actions" /></tr></thead>
                  <tbody>{p.costs.map(k => (
                    <tr key={k.id} style={k.voided_at ? { opacity: 0.55 } : undefined}><td>{d(k.cost_date)}</td><td>{CATEGORY[k.category] ?? k.category}</td>
                      <td style={{ textAlign: "right", textDecoration: k.voided_at ? "line-through" : undefined }}>{formatCurrency(Number(k.amount), k.currency)}{k.currency !== p.currency && <div className="g-td-sm">@ {k.fx_rate}</div>}</td>
                      <td className="g-td-sm">{k.voided_at ? `Voided: ${k.void_reason}` : k.notes ?? ""}{k.created_by_name ? ` · ${k.created_by_name}` : ""}</td>
                      <td>{manager && !k.voided_at && <VoidCost assetId={id} costId={k.id} />}</td></tr>))}</tbody>
                </table></div>
              )}
            </section>
          </div>

          <aside style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
            {!closed && <PassportActions assetId={id} manager={manager} meterType={a.meter_type} unit={unit} currentMeter={Number(a.current_meter)} lastFuelMeter={lastMeter}
              current={{ custodian_name: a.custodian_name ?? "", registration_or_hull: a.registration_or_hull ?? "", owner_customer_id: a.owner_customer_id ?? "", branch_id: a.branch_id ?? "", status: a.status }}
              branches={branches.map(b => ({ id: b.id, name: b.name }))} customers={customers.map(c => ({ id: c.id, name: c.name }))} currency={p.currency} />}
            <section className="g-card" aria-labelledby="pp-hist">
              <div className="g-card-header"><h2 id="pp-hist"><History size={16} style={{ verticalAlign: -2 }} /> History</h2></div>
              <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
                {p.history.map(h => (
                  <li key={h.id} style={{ borderLeft: "2px solid var(--g-border, #e0ded7)", paddingLeft: 12 }}>
                    <div style={{ fontWeight: 600 }}>{EVENT[h.event_type] ?? h.event_type}</div>
                    {(h.from_value || h.to_value) && <div className="g-td-sm">{h.from_value ?? "—"} → {h.to_value ?? "—"}</div>}
                    {h.notes && <div className="g-td-sm">{h.notes}</div>}
                    <div className="g-td-muted" style={{ fontSize: 12 }}>{new Date(h.effective_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}{h.actor_name ? ` · ${h.actor_name}` : ""}{h.evidence_ref ? ` · ${h.evidence_ref}` : ""}</div>
                  </li>))}
              </ol>
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
