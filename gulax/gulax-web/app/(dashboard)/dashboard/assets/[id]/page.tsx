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
import { AssetTabs, PagedRows, type AssetTab } from "./asset-tabs"
import "./passport.css"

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

  const fuelRows = [...p.fuel].reverse().map(f => (
    <tr key={f.id}><td>{new Date(f.logged_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
      <td className="num g-mono">{Number(f.meter_reading).toLocaleString("en-GB")}</td>
      <td className="num g-mono">{Number(f.litres).toLocaleString("en-GB")}{f.full_tank ? "" : " (part)"}</td>
      <td className="num">{money(Number(f.total_cost))}</td>
      <td className="psp-muted">{f.source.replace("_", " ")}{f.external_ref ? ` · ${f.external_ref}` : ""}</td></tr>))
  const costRows = p.costs.map(k => (
    <tr key={k.id} className={k.voided_at ? "is-void" : undefined}><td>{d(k.cost_date)}</td><td>{CATEGORY[k.category] ?? k.category}</td>
      <td className="num" style={{ textDecoration: k.voided_at ? "line-through" : undefined }}>{formatCurrency(Number(k.amount), k.currency)}{k.currency !== p.currency && <small> @ {k.fx_rate}</small>}</td>
      <td className="psp-muted psp-clip">{k.voided_at ? `Voided: ${k.void_reason}` : k.notes ?? ""}{k.created_by_name ? ` · ${k.created_by_name}` : ""}</td>
      <td className="psp-act">{manager && !k.voided_at && <VoidCost assetId={id} costId={k.id} />}</td></tr>))
  const componentRows = p.components.map(c => (
    <tr key={c.id}><td className="g-mono">{c.position_code}</td>
      <td><Link href={`/dashboard/assets/${id}/components/${c.id}`}>{c.component_name}</Link>{c.life_limit_hours && <small className="psp-sub">Life limit {Number(c.life_limit_hours).toLocaleString("en-GB")} h</small>}</td>
      <td className="g-mono">{c.serial_number}</td><td>{d(c.installed_at)}</td>
      <td>{c.removed_at ? <>{d(c.removed_at)}<small className="psp-sub">{c.status.replace("_", " ")}{c.removed_reason ? `: ${c.removed_reason}` : ""}</small></> : <span className="g-badge g-badge-gray">Fitted</span>}</td>
      <td className="psp-act">{!c.removed_at && !closed && <RemoveComponent assetId={id} componentId={c.id} label={`${c.component_name} ${c.serial_number}`} />}</td></tr>))
  const historyRows = p.history.map(h => (
    <tr key={h.id}><td><strong>{EVENT[h.event_type] ?? h.event_type}</strong>{(h.from_value || h.to_value) && <small className="psp-sub">{h.from_value ?? "—"} → {h.to_value ?? "—"}</small>}</td>
      <td className="psp-muted psp-clip">{h.notes ?? ""}{h.evidence_ref ? ` · ${h.evidence_ref}` : ""}</td>
      <td className="psp-muted">{new Date(h.effective_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
      <td className="psp-muted">{h.actor_name ?? "—"}</td></tr>))
  const loadRows = (loads?.tests ?? []).map(t => (
    <tr key={t.id}><td>{d(t.tested_at)}<small className="psp-sub">{t.meter_source.replace("_", " ")}{t.tested_by_name ? ` · ${t.tested_by_name}` : ""}</small></td>
      <td className="num">{t.load_kw} of {t.rated_kw} kW<small className="psp-sub">{t.load_pct}%</small></td>
      <td className="num">{t.duration_minutes} min</td><td className="num">{t.fuel_litres ?? "—"}</td>
      <td className="num">{t.litres_per_hour ?? "—"}</td><td className="num">{t.litres_per_kwh ?? "—"}</td>
      <td><span className={`g-badge ${t.result === "pass" ? "g-badge-gray" : "g-badge-red"}`}>{t.result === "pass" ? "Pass" : "Fail"}</span></td></tr>))

  const tabs: AssetTab[] = [
    { id: "overview", label: "Overview", content: (
      <div className={`psp-grid${!closed ? " has-side" : ""}`}>
        <div className="psp-col"><SpecsPanel asset={a} canEdit={manager && !closed} /></div>
        {!closed && (
          <div className="psp-col">
            <PassportActions assetId={id} manager={manager} meterType={a.meter_type} unit={unit} currentMeter={Number(a.current_meter)} lastFuelMeter={lastMeter}
              current={{ custodian_name: a.custodian_name ?? "", registration_or_hull: a.registration_or_hull ?? "", owner_customer_id: a.owner_customer_id ?? "", branch_id: a.branch_id ?? "", status: a.status }}
              branches={branches.map(b => ({ id: b.id, name: b.name }))} customers={customers.map(c => ({ id: c.id, name: c.name }))} currency={p.currency} />
          </div>
        )}
      </div>
    ) },
    { id: "service", label: "Service", count: schedule?.length ?? 0, content: (
      <div className="psp-grid is-even">
        <div className="psp-col"><DueNextPanel assetId={id} customerId={a.owner_customer_id} items={schedule} canStart={manager && !closed && !asOf} industryKey={a.industry_key ?? "custom"} /></div>
        <div className="psp-col"><ServiceCardsPanel assetId={id} cards={cards} /></div>
      </div>
    ) },
    { id: "costs", label: "Costs", count: p.costs.length, content: (
      <div className="psp-split">
        <section className="psp-panel" aria-label="Lifetime cost">
          <h3>Lifetime cost</h3>
          <p className="psp-lede">{money(p.tco.gross_operating_cost)} spent{p.tco.recoveries_and_disposal ? ` · ${money(p.tco.recoveries_and_disposal)} recovered` : ""}</p>
          <div className="psp-kv">
            {Object.entries(p.tco.by_category).sort((x, y) => y[1] - x[1]).map(([k, v]) => (
              <div key={k}><span>{CATEGORY[k] ?? k}</span><span>{k === "recovery" || k === "disposal" ? "−" : ""}{money(v)}</span></div>))}
            {p.tco.excluded_cashflows > 0 && <div><span>Deposits and loan principal (not a cost)</span><span className="psp-muted">{money(p.tco.excluded_cashflows)}</span></div>}
            {Object.keys(p.tco.by_category).length === 0 && <p className="psp-muted">Nothing recorded yet.</p>}
          </div>
          {p.workshop_invoices.length > 0 && <p className="psp-foot">Workshop invoices (net of VAT): {p.workshop_invoices.map((i, n) => <span key={i.id}>{n ? ", " : ""}<Link href={`/dashboard/invoices/${i.id}`}>{i.invoice_number}</Link></span>)}</p>}
        </section>
        <section className="psp-panel is-flush" aria-label="Recorded costs">
          <h3>Recorded costs</h3>
          <PagedRows noun="costs" rows={costRows} empty="None recorded. Fuel and linked workshop invoices are counted automatically."
            head={<tr><th>Date</th><th>Category</th><th className="num">Amount</th><th>Note</th><th className="psp-act" aria-label="Actions" /></tr>} />
        </section>
      </div>
    ) },
    { id: "components", label: "Components", count: p.components.length, content: (
      <section className="psp-panel is-flush is-full" aria-label="Serialised components">
        <div className="psp-panel-head">
          <h3>Serialised components{asOf ? ` on ${d(asOf)}` : ""}</h3>
          <form action={`/dashboard/assets/${id}`} className="psp-asof">
            <label htmlFor="pp-asof">As of</label>
            <input id="pp-asof" type="date" name="as_of" className="g-input" defaultValue={asOf ?? ""} />
            <button className="g-btn g-btn-ghost g-btn-sm" type="submit">Show</button>
            {asOf && <Link className="g-btn g-btn-ghost g-btn-sm" href={`/dashboard/assets/${id}`}>All</Link>}
          </form>
        </div>
        <PagedRows noun="components" rows={componentRows} empty={asOf ? "Nothing was fitted on that date." : "No serialised components recorded."}
          head={<tr><th>Position</th><th>Component</th><th>Serial</th><th>Fitted</th><th>Off</th><th className="psp-act" aria-label="Actions" /></tr>} />
      </section>
    ) },
    { id: "fuel", label: "Fuel", count: p.fuel.length, content: (
      <section className="psp-panel is-flush is-full" aria-label="Fuel log">
        <div className="psp-panel-head">
          <h3>Fuel log</h3>
          <span className="psp-muted">{ft.lifetime.consumption_rate != null ? `${ft.lifetime.consumption_rate} ${ft.lifetime.unit} over its life` : "Needs two or more full-tank fills for a rate"}</span>
        </div>
        <PagedRows noun="fills" rows={fuelRows} empty="No fills logged."
          head={<tr><th>When</th><th className="num">Meter</th><th className="num">Litres</th><th className="num">Cost</th><th>Source</th></tr>} />
      </section>
    ) },
    ...(loads ? [{ id: "load", label: "Load tests", count: loads.tests.length, content: (
      <div className="psp-split is-wide-left">
        <section className="psp-panel is-flush" aria-label="Load tests">
          <h3>Load tests</h3>
          <PagedRows noun="tests" rows={loadRows} empty="No load tests recorded." rowH={56}
            head={<tr><th>Date</th><th className="num">Load</th><th className="num">Run</th><th className="num">Fuel</th><th className="num">L/h</th><th className="num">L/kWh</th><th>Result</th></tr>} />
        </section>
        <section className="psp-panel" aria-label="Record a load test">
          {loads.comparisons.length > 0 && (
            <ul className="psp-list">
              {loads.comparisons.slice(0, 3).map(c => <li key={c.to}>At similar load ({c.load_pct[0]}% vs {c.load_pct[1]}%), fuel per kWh went from {c.litres_per_kwh[0]} to {c.litres_per_kwh[1]} L ({c.change_pct > 0 ? "+" : ""}{c.change_pct}%).</li>)}
            </ul>)}
          <p className="psp-foot">Efficiency is only compared between tests within 10 points of load; a lightly loaded generator always burns more per kWh.</p>
          {!closed && !asOf && <LoadTestForm assetId={id} />}
        </section>
      </div>
    ) }] : []),
    { id: "history", label: "History", count: p.history.length, content: (
      <section className="psp-panel is-flush is-full" aria-label="History">
        <h3><History size={15} aria-hidden="true" /> History</h3>
        <PagedRows noun="events" rows={historyRows} empty="Nothing recorded yet." rowH={54}
          head={<tr><th>Event</th><th>Notes</th><th>When</th><th>By</th></tr>} />
      </section>
    ) },
    ...(manager && !asOf ? [{ id: "sharing", label: "Sharing", content: (
      <div className="psp-grid is-single"><div className="psp-col"><ShareLinks kind="passport" targetId={id} auditKind="asset_history" /></div></div>
    ) }] : []),
  ]

  return (
    <>
      <Header title={a.permanent_code} />
      <main className="g-main psp-main">
        <section className="g-card psp" aria-label={`Service record ${a.name}`}>
          <div className="psp-head">
            <Link href="/dashboard/assets" className="psp-back" aria-label="Back to Fleet & Equipment"><ArrowLeft size={17} /></Link>
            <span className="psp-head-ic" aria-hidden="true"><Wrench size={22} /></span>
            <div className="psp-head-title">
              <div className="psp-head-row">
                <h2>{a.name}</h2>
                {closed && <span className="g-badge g-badge-gray">Disposed {a.disposed_on ? d(a.disposed_on) : ""}</span>}
                {a.status === "off_road" && <span className="g-badge g-badge-yellow">Off road</span>}
                {licensed && <span className="g-badge g-badge-yellow" title="Service must be signed off by someone with a verified, current licence for this industry (Settings ▸ Team & Staff)"><ShieldCheck size={11} /> Licensed sign-off</span>}
              </div>
              <p>
                <span className="g-mono">{a.permanent_code}</span> · {a.industry_key ? kind.singular : (Object.fromEntries(ASSET_CLASSES)[a.asset_class] ?? a.asset_class)}
                {a.station_name && <> · {a.station_name}</>}
                {a.registration_or_hull && <> · <span className="g-mono">{a.registration_or_hull}</span></>}
                {a.serial_or_vin && <> · VIN/serial <span className="g-mono">{a.serial_or_vin}</span></>}
              </p>
            </div>
            <div className="psp-head-acts">
              {a.vehicle_record_id && <Link href={`/dashboard/vehicles/${a.vehicle_record_id}`} className="g-btn g-btn-outline g-btn-sm">Workshop vehicle</Link>}
              {manager && !closed && (
                <Link href={`/dashboard/bookings?action=new&customerId=${a.owner_customer_id ?? ""}&assetId=${a.id}`} className="g-btn g-btn-primary g-btn-sm">Book for customer</Link>
              )}
            </div>
          </div>

          <div className="psp-stats">
            <div className="psp-stat"><span className="psp-stat-ic"><Gauge size={16} /></span><span><strong>{Number(a.current_meter).toLocaleString("en-GB")} {unit}</strong><small>{p.tco.usage_since_acquisition.toLocaleString("en-GB")} {unit} since taken on</small></span></div>
            <div className="psp-stat"><span className="psp-stat-ic"><Coins size={16} /></span><span><strong>{money(p.tco.net_tco)}</strong><small>{p.tco.cost_per_unit != null ? `Lifetime cost · ${money(p.tco.cost_per_unit)} per ${unit}` : "Lifetime cost (net)"}</small></span></div>
            <div className={`psp-stat${ft.status === "deterioration_observed" ? " is-warn" : ""}`}><span className="psp-stat-ic"><Fuel size={16} /></span><span><strong>{ft.lifetime.consumption_rate != null ? `${ft.lifetime.consumption_rate} ${ft.lifetime.unit}` : "—"}</strong><small>{ft.status === "insufficient_data" ? "Fuel use · needs two full-tank fills" : ft.change_percent != null ? `Fuel use · ${ft.change_percent > 0 ? "+" : ""}${ft.change_percent}% last 90 days` : "Fuel use"}</small></span></div>
            <div className="psp-stat"><span className="psp-stat-ic"><Wrench size={16} /></span><span><strong>{a.custodian_name ?? "—"}</strong><small>{[a.owner_name ? `Owner ${a.owner_name}` : null, a.branch, a.ministry_agency].filter(Boolean).join(" · ") || "Custodian"}</small></span></div>
          </div>

          {ft.status === "deterioration_observed" && (
            <div className="psp-note" role="status">
              {ft.note}{ft.estimated_excess_cost > 0 ? ` About ${money(ft.estimated_excess_cost)} of extra fuel at the price paid recently.` : ""}
            </div>
          )}

          <AssetTabs tabs={tabs} initial={asOf ? "components" : undefined} />
        </section>
      </main>
    </>
  )
}
