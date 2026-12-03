import React, { useCallback, useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { Icon } from '../../components/Icon.js';
import { SealSection, SealField, SealFormGrid, SealFormActions, sealMoney } from './SealKit.js';

interface Pending { key: string; sourceType: string; sourceId: string; containerNumber: string | null; description: string; qty: number; rate: number; amount: number; currency: string }
interface ManualCharge { id: string; code: string; name: string; unit: string; rate20: number; rate40: number | null; currency: string }
interface Charges {
  tariff: { id: string; name: string; version: number; billingMethod: string; freeDays: number; currency: string } | null;
  manualCharges: ManualCharge[]; pending: Pending[]; totals: { currency: string; amount: number }[];
  billed: { invoice_id: string; invoice_number: string | null; amount: number; currency: string; charge_code: string; container_number: string | null }[];
}
interface Box { id: string; container_number: string; container_size: string }

/**
 * What this shipment owes under its customer's tariff book: container storage,
 * event charges, lifts and charges a clerk adds. One action turns it into draft
 * invoices, one per currency. Anything billed never comes back.
 */
export function SealHandlingCharges({ consignmentId, containers }: { consignmentId: string; containers: Box[] }) {
  const [data, setData] = useState<Charges | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ chargeId: '', containerId: '__none__', qty: '1', note: '' });

  const load = useCallback(() => { apiFetch<Charges>(`/v1/seal/consignments/${consignmentId}/service-charges`).then(setData).catch(() => setData(null)); }, [consignmentId]);
  useEffect(load, [load]);

  async function bill() {
    setBusy(true);
    try {
      const r = await apiFetch<any>(`/v1/seal/consignments/${consignmentId}/bill-services`, { method: 'POST', body: '{}' });
      showAlert(`Draft invoice${r.invoices.length > 1 ? 's' : ''} ${r.invoices.map((i: any) => `${i.invoice.invoice_number} (${sealMoney(i.total, i.currency)})`).join(', ')} created. Finish ${r.invoices.length > 1 ? 'them' : 'it'} in FinOps.`, { variant: 'success' });
    } catch (e: any) { showAlert(e.message || 'The invoice could not be created.'); } finally { setBusy(false); load(); }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/v1/seal/consignments/${consignmentId}/charges`, { method: 'POST', body: JSON.stringify({ chargeId: f.chargeId, containerId: f.containerId === '__none__' ? null : f.containerId, qty: Number(f.qty) || 1, note: f.note.trim() || null }) });
      setAdding(false); setF({ chargeId: '', containerId: '__none__', qty: '1', note: '' }); load();
    } catch (err: any) { showAlert(err.message || 'The charge could not be added.'); }
  }

  if (!data || (!data.tariff && data.pending.length === 0 && data.billed.length === 0)) return null;
  const invoices = [...new Map(data.billed.map(b => [b.invoice_id, b.invoice_number ?? 'draft'])).values()];
  const chosen = data.manualCharges.find(m => m.id === f.chargeId);

  return (
    <SealSection title="Charges" flush
      description={data.tariff ? `${data.tariff.name}, version ${data.tariff.version}${data.tariff.billingMethod === 'per_container' ? ` · ${data.tariff.freeDays} free days per container` : ''}` : 'Facility rate (no customer tariff)'}
      actions={<>
        {data.manualCharges.length > 0 && <Button variant="outline" onClick={() => setAdding(a => !a)} aria-expanded={adding}><Icon name="plus" size={14} /><span>Add charge</span></Button>}
        {data.pending.length > 0 && <Button loading={busy} onClick={bill}><Icon name="fileText" size={14} /><span>Invoice {data.totals.map(t => sealMoney(t.amount, t.currency)).join(' + ')}</span></Button>}
      </>}>
      {adding && (
        <form onSubmit={add} className="sk-section-body sk-form">
          <SealFormGrid columns={4}>
            <SealField label="Charge" htmlFor="hc-charge" required>
              <Select value={f.chargeId} onValueChange={v => setF({ ...f, chargeId: v })}><SelectTrigger id="hc-charge" className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{data.manualCharges.map(m => <SelectItem key={m.id} value={m.id}>{m.name} · {sealMoney(m.rate20, m.currency)}{m.rate40 != null ? ` / ${sealMoney(m.rate40, m.currency)}` : ''}</SelectItem>)}</SelectContent></Select>
            </SealField>
            {chosen?.unit === 'per_container' && (
              <SealField label="Container" htmlFor="hc-box">
                <Select value={f.containerId} onValueChange={v => setF({ ...f, containerId: v })}><SelectTrigger id="hc-box" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="__none__">Whole shipment</SelectItem>{containers.map(c => <SelectItem key={c.id} value={c.id}>{c.container_number} ({c.container_size})</SelectItem>)}</SelectContent></Select>
              </SealField>
            )}
            <SealField label="Quantity" htmlFor="hc-qty"><Input id="hc-qty" type="number" min="0.01" step="any" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} /></SealField>
            <SealField label="Note" htmlFor="hc-note"><Input id="hc-note" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></SealField>
          </SealFormGrid>
          <SealFormActions><Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" disabled={!f.chargeId}>Add charge</Button></SealFormActions>
        </form>
      )}
      {data.pending.length === 0 ? <div className="sk-section-body"><p className="sk-sub">Nothing waiting to be billed.</p></div> : (
        <div className="sk-scroll">
          <table className="settings-table">
            <thead><tr><th>Charge</th><th className="sk-num">Quantity × rate</th><th className="sk-num">Amount</th></tr></thead>
            <tbody>{data.pending.map(p => <tr key={p.key}><td>{p.description}</td><td className="sk-num sk-sub">{p.qty} × {sealMoney(p.rate, p.currency)}</td><td className="sk-num"><strong>{sealMoney(p.amount, p.currency)}</strong></td></tr>)}</tbody>
          </table>
        </div>
      )}
      {invoices.length > 0 && <div className="sk-section-body"><p className="sk-sub">{data.billed.length} item{data.billed.length === 1 ? '' : 's'} already billed on {invoices.join(', ')}. <Link className="sk-link" to="/seal/billing/invoices">Charges and invoices</Link></p></div>}
    </SealSection>
  );
}
