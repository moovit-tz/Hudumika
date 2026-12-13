import { Header } from "@/components/layout/header"
import { listTransfers, listStockLocations, listStockItems, listBatches } from "@/lib/data/recalls"
import { DispatchForm, ReceiveButton } from "./transfer-actions"

export const metadata = { title: "Branch transfers" }
const dt = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const { item } = await searchParams
  const [transfers, locations, items] = await Promise.all([listTransfers(), listStockLocations(), listStockItems()])
  const chosen = item && /^[0-9a-f-]{36}$/i.test(item) ? items.find(i => i.id === item) ?? null : null
  const batches = chosen ? await listBatches(chosen.id) : []
  const shelves = locations.filter(l => l.is_pickable)
  return (
    <>
      <Header title="Branch transfers" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h1 className="jc-page-title">Branch <span className="jc-page-title-accent">transfers</span></h1>
          <p className="jc-page-sub">Stock sent to another branch is &quot;in transit&quot; until that branch receives it, and can&apos;t be sold on the way.</p>
        </div></div></div>
        <div className="est-grid">
          <section className="g-card g-table-wrap" style={{ padding: 0, minWidth: 0 }} aria-label="Transfers">
            {transfers.length === 0 ? <div className="g-empty"><div className="g-empty-title">No transfers yet</div></div> : (
              <table className="g-table">
                <thead><tr><th>No.</th><th>Part</th><th>Batch</th><th style={{ textAlign: "right" }}>Qty</th><th>From → to</th><th>Sent</th><th>Status</th></tr></thead>
                <tbody>{transfers.map(t => (
                  <tr key={t.id}>
                    <td className="g-mono">{t.transfer_number}</td><td>{t.item_name}<div className="g-td-sm g-mono">{t.sku}</div></td><td className="g-mono g-td-sm">{t.batch_no || "—"}</td>
                    <td style={{ textAlign: "right" }}>{t.qty}</td><td className="g-td-sm">{t.from_name} → {t.to_name}</td><td className="g-td-sm">{dt(t.dispatched_at)}</td>
                    <td>{t.status === "in_transit" ? <ReceiveButton id={t.id} /> : <span className="g-badge g-badge-green">Received {dt(t.received_at)}</span>}</td>
                  </tr>))}</tbody>
              </table>)}
          </section>
          <aside>
            <DispatchForm items={items.filter(i => i.on_hand > 0).map(i => ({ id: i.id, label: `${i.name} (${i.sku})`, batchTracked: i.is_batch_tracked }))} chosen={chosen?.id ?? ""}
              batches={batches.flatMap(b => b.locations.filter(l => l.location_type !== "transit" && l.qty > 0).map(l => ({ batch_no: b.batch_no, location_id: l.location_id,
                label: `${b.batch_no || "(no batch)"} · ${l.warehouse_name} · ${l.location_name} · ${l.qty}${b.hold ? " · on hold" : ""}` })))}
              destinations={shelves.map(l => ({ id: l.id, label: `${l.warehouse_name} · ${l.name}` }))} />
          </aside>
        </div>
      </main>
    </>
  )
}
