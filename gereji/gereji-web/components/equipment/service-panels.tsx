import Link from "next/link"
import { CalendarClock, FileCheck2, ShieldCheck } from "lucide-react"
import type { ScheduleItem, ServiceCard } from "@/lib/data/equipment-service"
import { METER_NAME, type MeterUnit } from "@/lib/equipment-types"
import { StartServicePlan } from "./start-service-plan"

const STATUS: Record<string, { label: string; cls: string }> = {
  overdue: { label: "Overdue", cls: "g-badge-red" },
  due: { label: "Due now", cls: "g-badge-yellow" },
  due_soon: { label: "Due soon", cls: "g-badge-yellow" },
  ok: { label: "OK", cls: "g-badge-green" },
}
const day = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
const unitName = (u: string | null | undefined) => (u && u in METER_NAME ? METER_NAME[u as MeterUnit].toLowerCase() : u ?? "")

/** "Due next": the machine's service plan, most urgent first. Shared by the service record and the vehicle profile. */
export function DueNextPanel({ assetId, customerId, items, canStart, industryKey, compact }: {
  assetId: string; customerId?: string | null; items: ScheduleItem[] | null; canStart: boolean; industryKey: string; compact?: boolean
}) {
  const shown = compact ? (items ?? []).slice(0, 4) : items ?? []
  return (
    <section className="g-card" aria-labelledby={`due-${assetId}`}>
      <div className="g-card-header">
        <h2 id={`due-${assetId}`}><CalendarClock size={16} style={{ verticalAlign: -2 }} /> Due next</h2>
        {items && items.length > 0 && <span className="g-td-muted">{items.filter(i => ["overdue", "due"].includes(i.evaluated?.status)).length} need attention</span>}
      </div>
      {items === null ? (
        <p className="g-td-muted" style={{ margin: 0 }}>The service plan couldn&apos;t be loaded right now.</p>
      ) : items.length === 0 ? (
        <div style={{ display: "grid", gap: 8 }}>
          <p className="g-td-muted" style={{ margin: 0 }}>No service plan yet, so nothing is scheduled.</p>
          {canStart && <StartServicePlan assetId={assetId} industryKey={industryKey} />}
        </div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
          {shown.map(it => {
            const st = STATUS[it.evaluated?.status] ?? { label: it.evaluated?.status ?? "—", cls: "g-badge-gray" }
            const when = [it.evaluated?.next_due_at ? day(it.evaluated.next_due_at) : null,
              it.evaluated?.next_due_meter != null ? `${Number(it.evaluated.next_due_meter).toLocaleString("en-GB")} ${unitName(it.meter_unit)}` : null].filter(Boolean).join(" or ")
            return (
              <li key={it.id} style={{ display: "grid", gap: 2 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 13.5, minWidth: 0 }}>{it.title}</strong>
                  <div style={{ display: "inline-flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
                    <span className={`g-badge ${st.cls}`}>{st.label}</span>
                    {canStart && (
                      <Link
                        href={`/dashboard/bookings?action=new&customerId=${customerId ?? ""}&assetId=${assetId}&serviceItemId=${it.id}&componentId=${it.component_id ?? ""}&task=${encodeURIComponent(it.title)}`}
                        className="g-btn g-btn-ghost g-btn-sm"
                        style={{ minHeight: 26, padding: "0 8px", fontSize: 12 }}
                      >
                        Book
                      </Link>
                    )}
                  </div>
                </div>
                <div className="g-td-sm">
                  {when ? `Next: ${when}` : it.evaluated?.due_reason}
                  {it.requires_sign_off && <> · <ShieldCheck size={11} style={{ verticalAlign: -1 }} aria-hidden="true" /> licensed sign-off</>}
                  {it.evaluated?.meter_is_stale && " · meter reading is out of date"}
                </div>
              </li>
            )
          })}
          {compact && (items?.length ?? 0) > shown.length && (
            <li className="g-td-sm"><Link href={`/dashboard/assets/${assetId}`}>{(items?.length ?? 0) - shown.length} more in the service record</Link></li>
          )}
        </ul>
      )}
    </section>
  )
}

/** Signed digital service cards: what was done, deferred and fitted at each visit. */
export function ServiceCardsPanel({ assetId, cards, compact }: { assetId: string; cards: ServiceCard[] | null; compact?: boolean }) {
  const shown = compact ? (cards ?? []).slice(0, 3) : cards ?? []
  return (
    <section className="g-card" aria-labelledby={`cards-${assetId}`}>
      <div className="g-card-header">
        <h2 id={`cards-${assetId}`}><FileCheck2 size={16} style={{ verticalAlign: -2 }} /> Service cards</h2>
        {cards && <span className="g-td-muted">{cards.length}</span>}
      </div>
      {cards === null ? (
        <p className="g-td-muted" style={{ margin: 0 }}>Service cards couldn&apos;t be loaded right now.</p>
      ) : cards.length === 0 ? (
        <p className="g-td-muted" style={{ margin: 0 }}>No signed service cards yet. They are issued when a fundi or technician finishes a booking.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
          {shown.map(c => {
            const done = (c.components_serviced ?? []).filter(x => x?.status === "completed").map(x => x.name).filter(Boolean)
            const deferred = (c.deferred_work ?? []).map(x => (x.title ?? "") + (x.reason ? ` (${x.reason})` : "")).filter(Boolean)
            const parts = (c.parts_fitted ?? []).map(p => `${p.name ?? ""}${p.part_number ? ` ${p.part_number}` : ""}${Number(p.quantity) > 1 ? ` ×${p.quantity}` : ""}`).filter(Boolean)
            return (
              <li key={c.id} style={{ display: "grid", gap: 3 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13.5 }}>{day(c.service_date)}{c.meter_reading != null ? ` · ${Number(c.meter_reading).toLocaleString("en-GB")} ${unitName(c.meter_unit)}` : ""}</strong>
                  <code className="g-td-sm">{c.card_number}</code>
                </div>
                {done.length > 0 && <div className="g-td-sm"><strong>Done:</strong> {done.join(", ")}</div>}
                {parts.length > 0 && <div className="g-td-sm"><strong>Parts:</strong> {parts.join(", ")}</div>}
                {deferred.length > 0 && <div className="g-td-sm" style={{ color: "#9a5800" }}><strong>Deferred:</strong> {deferred.join("; ")}</div>}
                <div className="g-td-muted" style={{ fontSize: 12 }}>Signed by {c.signed_off_name ?? c.provider_name ?? "provider"}</div>
              </li>
            )
          })}
          {compact && (cards?.length ?? 0) > shown.length && (
            <li className="g-td-sm"><Link href={`/dashboard/assets/${assetId}`}>{(cards?.length ?? 0) - shown.length} older cards in the service record</Link></li>
          )}
        </ul>
      )}
    </section>
  )
}
