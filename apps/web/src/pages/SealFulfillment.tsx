import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Banner } from '../components/ui/alert.js';
import { Combobox } from '../components/ui/combobox.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealNote, SealQty, SealToolbar, sealDate } from './seal/SealKit.js';

interface Order { id: string; reference: string; status: string; customerId?: string; ownerName?: string; compartmentName?: string; createdAt: string }
interface Lot { id: string; description: string; qtyOnHand: number; qtyAllocated?: number; uom: string; ownerId: string }
interface Customer { id: string; name: string }
export const ORDER_STATUS: Record<string, { label: string; tone: 'gray' | 'info' | 'warning' | 'success' | 'brand' }> = {
  draft: { label: 'Draft', tone: 'gray' }, picking: { label: 'Picking', tone: 'info' }, picked: { label: 'Picked', tone: 'brand' },
  packed: { label: 'Packed', tone: 'warning' }, dispatched: { label: 'Dispatched', tone: 'success' }, cancelled: { label: 'Cancelled', tone: 'gray' },
};

/** Orders to pick, pack and send out. Each pick is written to the stock ledger. */
export function SealFulfillment() {
  const navigate = useNavigate();
  const [compartmentId] = useSealCompartmentId();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [pendingLot, setPendingLot] = useState('');
  const [pendingQty, setPendingQty] = useState('');
  const [lines, setLines] = useState<{ lotId: string; description: string; qty: string; uom: string }[]>([]);

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Order[]>(`/v1/seal/fulfillment-orders${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setOrders(r); setError(null); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => { apiFetch<any>('/v1/customers').then(r => setCustomers(Array.isArray(r) ? r : r.data || r.customers || [])).catch(() => setCustomers([])); }, []);
  useEffect(() => {
    if (!customerId) { setLots([]); return; }
    apiFetch<Lot[]>(`/v1/seal/lots${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => setLots(r.filter(l => l.ownerId === customerId && l.qtyOnHand > 0))).catch(() => setLots([]));
  }, [customerId, compartmentId]);

  const lotFor = (id: string) => lots.find(l => l.id === id);
  const pending = lotFor(pendingLot);
  const maxQty = pending ? pending.qtyOnHand - (pending.qtyAllocated ?? 0) : 0;
  function addLine() {
    if (!pending || !(Number(pendingQty) > 0)) return;
    if (Number(pendingQty) > maxQty) { showAlert(`Only ${maxQty.toLocaleString()} ${pending.uom} of this lot is available.`); return; }
    setLines(prev => [...prev.filter(l => l.lotId !== pending.id), { lotId: pending.id, description: pending.description, qty: pendingQty, uom: pending.uom }]);
    setPendingLot(''); setPendingQty('');
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!compartmentId || !customerId || !lines.length) return;
    setSaving(true);
    try {
      const o = await apiFetch<{ id: string }>('/v1/seal/fulfillment-orders', { method: 'POST', body: JSON.stringify({ compartmentId, customerId, lines: lines.map(l => ({ lotId: l.lotId, qty: Number(l.qty) })) }) });
      navigate(`/seal/fulfillment/${o.id}`);
    } catch (err: any) { showAlert(err.message || 'The order could not be created.'); } finally { setSaving(false); }
  }

  const q = search.toLowerCase();
  const filtered = orders.filter(o => (!status || o.status === status) && (!q || o.reference.toLowerCase().includes(q) || (o.ownerName ?? '').toLowerCase().includes(q)));
  const count = (s: string) => orders.filter(o => o.status === s).length;
  const columns: TableColumn<Order>[] = [
    { key: 'ref', header: 'Order', sortable: true, sortValue: o => o.reference, render: o => <Link className="sk-link sk-mono" to={`/seal/fulfillment/${o.id}`} onClick={e => e.stopPropagation()}>{o.reference}</Link> },
    { key: 'owner', header: 'Customer', sortable: true, sortValue: o => o.ownerName ?? '', render: o => o.ownerName ? <span className="sk-row"><PersonAvatar userId={o.customerId} kind="customers" name={o.ownerName} size={22} />{o.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'fac', header: 'Facility', hideAt: 'md', render: o => o.compartmentName ?? <span className="sk-muted">—</span> },
    { key: 'created', header: 'Created', sortable: true, sortValue: o => o.createdAt, hideAt: 'sm', render: o => sealDate(o.createdAt) },
    { key: 'status', header: 'Status', render: o => <Badge variant={ORDER_STATUS[o.status]?.tone ?? 'gray'}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Dispatch', 'Orders']} titlePlain="Dispatch" titleEm="orders" subtitle="Pick, pack and send out goods. Every pick is written to the stock ledger."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New order</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="New dispatch order" description="Choose the customer, then add the lots and quantities to send.">
          {!compartmentId ? <SealNote tone="warning">Choose a facility in the sidebar first. An order is picked from one facility.</SealNote> : (
            <form onSubmit={create} className="sk-form">
              <SealFormGrid columns={2}>
                <SealField label="Customer" required>
                  <Combobox options={customers.map(c => ({ value: c.id, label: c.name }))} value={customerId} aria-label="Customer" placeholder="Search customers" emptyText="No matching customers."
                    onChange={v => { setCustomerId(v); setLines([]); setPendingLot(''); setPendingQty(''); }} />
                </SealField>
              </SealFormGrid>
              <div className="sk-line">
                <SealField label="Lot" hint={customerId && !lots.length ? 'This customer has no stock in this facility.' : undefined}>
                  <Combobox options={lots.filter(l => !lines.some(x => x.lotId === l.id)).map(l => ({ value: l.id, label: l.description, sublabel: `${(l.qtyOnHand - (l.qtyAllocated ?? 0)).toLocaleString()} ${l.uom} available` }))}
                    value={pendingLot} onChange={setPendingLot} disabled={!customerId} placeholder={customerId ? 'Choose a lot' : 'Choose a customer first'} emptyText="No lots." aria-label="Lot" />
                </SealField>
                <SealField label="Quantity" htmlFor="fo-qty" hint={pending ? `Up to ${maxQty.toLocaleString()} ${pending.uom}` : undefined}><Input id="fo-qty" type="number" min="0" step="any" value={pendingQty} onChange={e => setPendingQty(e.target.value)} /></SealField>
                <div />
                <Button type="button" variant="outline" disabled={!pendingLot || !(Number(pendingQty) > 0)} onClick={addLine}><Icon name="plus" size={14} /><span>Add</span></Button>
              </div>
              {lines.length > 0 && (
                <ul className="sk-list sk-list-boxed">
                  {lines.map(l => (
                    <li key={l.lotId}><span>{l.description}</span><span className="sk-row"><SealQty value={l.qty} uom={l.uom} strong /><Button type="button" variant="ghost" size="icon" aria-label={`Remove ${l.description}`} onClick={() => setLines(p => p.filter(x => x.lotId !== l.lotId))}><Icon name="close" size={14} /></Button></span></li>
                  ))}
                </ul>
              )}
              <SealFormActions>
                <Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={!customerId || !lines.length}>Create order{lines.length ? ` (${lines.length} lot${lines.length === 1 ? '' : 's'})` : ''}</Button>
              </SealFormActions>
            </form>
          )}
        </SealSection>
      )}
      <MetricsRow cards={[
        { title: 'To pick', value: String(count('draft') + count('picking')), icon: 'clipboardList', emphasis: 'primary', onClick: () => setStatus('picking') },
        { title: 'Picked or packed', value: String(count('picked') + count('packed')), icon: 'package', onClick: () => setStatus('packed') },
        { title: 'Dispatched', value: String(count('dispatched')), icon: 'truck', onClick: () => setStatus('dispatched') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Status" value={status} onChange={setStatus} options={Object.entries(ORDER_STATUS).map(([value, s]) => ({ value, label: s.label }))} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search order or customer" activeFilterCount={status ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="created" defaultSortDir="desc"
          empty={!loading && orders.length === 0} emptyIcon="truck" emptyTitle="No dispatch orders yet" emptyMessage="Create one here, or approve an owner's dispatch request."
          filteredEmpty={!loading && orders.length > 0 && filtered.length === 0} filteredEmptyMessage="No orders match."
          onRowClick={o => navigate(`/seal/fulfillment/${o.id}`)} />
      </SealSection>
    </SealPage>
  );
}
