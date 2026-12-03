import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from '../lib/router.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Combobox } from '../components/ui/combobox.js';
import { Icon } from '../components/Icon.js';
import { PageHeader } from '../components/PageHeader.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { ORDER_STATUS } from './SealFulfillment.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealNote, SealQty, sealDate } from './seal/SealKit.js';

interface Line { id: string; lotId: string; lotDescription?: string; lotUom?: string; requestedQty: number; pickedQty: number; packed: boolean }
interface Order {
  id: string; reference: string; status: string; customerId?: string; ownerName?: string; compartmentName?: string;
  vehicleId: string | null; carrierNote: string | null; notes: string | null; createdAt: string; packedAt: string | null; dispatchedAt: string | null; lines: Line[];
}
interface Vehicle { id: string; name: string; plate_number: string | null }
const FLOW = ['draft', 'picking', 'picked', 'packed', 'dispatched'];

/** One dispatch order: pick each line, confirm packing, then send it out. */
export function SealFulfillmentDetail() {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [carrierNote, setCarrierNote] = useState('');

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<Order>(`/v1/seal/fulfillment-orders/${id}`).then(r => { setOrder(r); setError(null); }).catch(e => { setOrder(null); setError(e.message); }).finally(() => setLoading(false));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => { apiFetch<Vehicle[]>('/v1/seal/vehicles').then(setVehicles).catch(() => setVehicles([])); }, []);
  useEffect(() => {
    const s = document.createElement('style');
    s.id = 'ful-print-css';
    s.textContent = '@media print { body > * { visibility: hidden !important; } #ful-print-area, #ful-print-area * { visibility: visible !important; } #ful-print-area { position: fixed !important; inset: 0 !important; padding: 24px !important; background: #fff !important; } }';
    document.head.appendChild(s);
    return () => document.getElementById('ful-print-css')?.remove();
  }, []);

  async function run(key: string, path: string, body?: object) {
    setBusy(key);
    try { await apiFetch(`/v1/seal/fulfillment-orders/${id}/${path}`, { method: 'POST', body: body ? JSON.stringify(body) : undefined }); load(); return true; }
    catch (err: any) { showAlert(err.message || 'That did not work.'); return false; }
    finally { setBusy(null); }
  }
  async function pickLine(l: Line) {
    const qty = Number(pick[l.id]);
    if (!(qty > 0)) return;
    if (qty > l.requestedQty - l.pickedQty) { showAlert(`Only ${(l.requestedQty - l.pickedQty).toLocaleString()} ${l.lotUom ?? ''} is left to pick on this line.`); return; }
    if (await run(l.id, 'pick', { lineId: l.id, qty })) setPick(p => ({ ...p, [l.id]: '' }));
  }
  async function cancel() {
    if (!await showConfirm('Cancel this order? Nothing has been picked yet, so no stock moves.', { title: 'Cancel order', confirmLabel: 'Cancel order', variant: 'danger' })) return;
    await run('cancel', 'cancel');
  }

  if (loading && !order) return <SealPage><PageLoading /></SealPage>;
  if (!order) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Dispatch orders', to: '/seal/fulfillment' }]} titlePlain="Dispatch" titleEm="order" backTo="/seal/fulfillment" />
      <Banner variant="error"><span>{error ?? 'This order was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const st = ORDER_STATUS[order.status] ?? { label: order.status, tone: 'gray' as const };
  const pickable = order.status === 'draft' || order.status === 'picking';
  const picked = order.lines.reduce((s, l) => s + l.pickedQty, 0);
  const requested = order.lines.reduce((s, l) => s + l.requestedQty, 0);
  const vehicle = vehicles.find(v => v.id === order.vehicleId);
  const stepIndex = FLOW.indexOf(order.status);

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Dispatch orders', to: '/seal/fulfillment' }, order.reference]} titlePlain="Order" titleEm={order.reference}
        backTo="/seal/fulfillment" backLabel="Dispatch orders"
        subtitle={<>{order.ownerName ?? 'Customer not recorded'}{order.compartmentName ? ` · ${order.compartmentName}` : ''} · {order.lines.length} line{order.lines.length === 1 ? '' : 's'}</>}
        actions={<>
          <Badge variant={st.tone}>{st.label}</Badge>
          {order.status === 'draft' && <Button variant="outline" loading={busy === 'cancel'} onClick={cancel}>Cancel order</Button>}
          {order.status === 'dispatched' && <Button variant="outline" onClick={() => window.print()}><Icon name="printer" size={14} /><span>Print dispatch note</span></Button>}
        </>} />
      <SealDetail
        main={<>
          <SealSection title="Lines" description={pickable ? 'Enter the quantity picked for each line. Each pick is written to the stock ledger.' : undefined} flush>
            <div className="sk-scroll">
              <table className="settings-table">
                <thead><tr><th>Lot</th><th className="sk-num">Ordered</th><th className="sk-num">Picked</th><th>Packed</th>{pickable && <th className="sk-num">Pick now</th>}</tr></thead>
                <tbody>
                  {order.lines.map(l => {
                    const left = l.requestedQty - l.pickedQty;
                    return (
                      <tr key={l.id}>
                        <td><Link className="sk-link" to={`/seal/lots/${l.lotId}`}>{l.lotDescription ?? 'Lot'}</Link></td>
                        <td className="sk-num"><SealQty value={l.requestedQty} uom={l.lotUom} /></td>
                        <td className="sk-num"><span className={left === 0 ? 'sk-strong' : ''}>{l.pickedQty.toLocaleString()}</span><span className="sk-sub"> / {l.requestedQty.toLocaleString()}</span></td>
                        <td>{l.packed ? <Badge variant="success">Packed</Badge> : <span className="sk-muted">No</span>}</td>
                        {pickable && <td className="sk-num">{left > 0 ? (
                          <div className="sk-row sk-end">
                            <Input className="sk-count-input" type="number" min="0" max={left} step="any" inputMode="decimal" aria-label={`Quantity to pick for ${l.lotDescription ?? 'this line'}`}
                              value={pick[l.id] ?? ''} onChange={e => setPick(p => ({ ...p, [l.id]: e.target.value }))} placeholder={`${left} left`} />
                            <Button variant="outline" loading={busy === l.id} disabled={!pick[l.id]} onClick={() => pickLine(l)}>Pick</Button>
                          </div>
                        ) : <Badge variant="success">Done</Badge>}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SealSection>

          {order.status === 'picked' && (
            <SealSection title="Confirm packing" description="Every line is picked. Confirm the goods are packed and ready to go.">
              <SealFormActions><Button loading={busy === 'pack'} onClick={() => run('pack', 'pack')}><Icon name="package" size={14} /><span>Confirm packing</span></Button></SealFormActions>
            </SealSection>
          )}
          {order.status === 'packed' && (
            <SealSection title="Send out" description="Record how the goods leave. The dispatch note can be printed afterwards.">
              <SealFormGrid columns={2}>
                <SealField label="Vehicle" hint="Optional.">
                  <Combobox options={vehicles.map(v => ({ value: v.id, label: v.name, sublabel: v.plate_number ?? undefined }))} value={vehicleId} onChange={setVehicleId} placeholder="No vehicle on file" emptyText="No vehicles." aria-label="Vehicle" />
                </SealField>
                <SealField label="Carrier or driver" htmlFor="fo-carrier"><Input id="fo-carrier" value={carrierNote} onChange={e => setCarrierNote(e.target.value)} placeholder="Driver John, T 123 ABC" /></SealField>
              </SealFormGrid>
              <SealFormActions><Button loading={busy === 'dispatch'} onClick={() => run('dispatch', 'dispatch', { vehicleId: vehicleId || null, carrierNote: carrierNote.trim() || null })}><Icon name="truck" size={14} /><span>Dispatch</span></Button></SealFormActions>
            </SealSection>
          )}
          {order.status === 'dispatched' && (
            <div id="ful-print-area">
              <SealSection title="Dispatch note">
                <SealFacts columns={3} items={[
                  { label: 'Order', value: <span className="sk-mono">{order.reference}</span> },
                  { label: 'Dispatched', value: sealDate(order.dispatchedAt, true) },
                  { label: 'Customer', value: order.ownerName },
                  { label: 'Facility', value: order.compartmentName },
                  { label: 'Vehicle', value: vehicle ? `${vehicle.name}${vehicle.plate_number ? ` (${vehicle.plate_number})` : ''}` : null },
                  { label: 'Carrier', value: order.carrierNote },
                ]} />
                <table className="settings-table"><thead><tr><th>Item</th><th className="sk-num">Quantity sent</th></tr></thead>
                  <tbody>{order.lines.map(l => <tr key={l.id}><td>{l.lotDescription ?? 'Lot'}</td><td className="sk-num"><SealQty value={l.pickedQty} uom={l.lotUom} /></td></tr>)}</tbody></table>
              </SealSection>
            </div>
          )}
          {order.status === 'cancelled' && <SealNote tone="warning">This order was cancelled.</SealNote>}
        </>}
        side={<>
          <SealSideCard title="Order">
            <SealFacts columns={1} items={[
              { label: 'Customer', value: order.ownerName ? <span className="sk-row"><PersonAvatar userId={order.customerId} kind="customers" name={order.ownerName} size={22} />{order.ownerName}</span> : null },
              { label: 'Facility', value: order.compartmentName },
              { label: 'Created', value: sealDate(order.createdAt, true) },
              { label: 'Notes', value: order.notes },
            ]} />
          </SealSideCard>
          <SealSideCard title="Progress">
            <div className="sk-progress-rows">
              <div className="sk-progress-row"><span className="sk-row sk-between"><span>Picked</span><strong>{picked.toLocaleString()} of {requested.toLocaleString()}</strong></span><span className="sk-bar" aria-hidden="true"><span style={{ width: requested ? `${Math.min(100, (picked / requested) * 100)}%` : '0%' }} /></span></div>
            </div>
            <ol className="sk-steps sk-steps-col" aria-label="Order steps">
              {['Draft', 'Picking', 'Picked', 'Packed', 'Dispatched'].map((s, i) => <li key={s} data-state={order.status === 'cancelled' ? 'todo' : i < stepIndex ? 'done' : i === stepIndex ? 'current' : 'todo'}>{s}</li>)}
            </ol>
          </SealSideCard>
        </>} />
    </SealPage>
  );
}
