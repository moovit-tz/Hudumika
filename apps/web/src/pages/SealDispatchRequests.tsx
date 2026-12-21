import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { SealPage, SealSection, SealQty, sealDate } from './seal/SealKit.js';

interface DispatchRequest {
  id: string; lotId: string; lotDescription?: string; lotUom?: string; requestedByOrgName?: string;
  qtyRequested: number; note: string | null; status: 'PENDING' | 'APPROVED' | 'REJECTED'; fulfillmentOrderId: string | null; createdAt: string;
}
const STATUS = { PENDING: { label: 'Waiting', tone: 'warning' as const }, APPROVED: { label: 'Approved', tone: 'success' as const }, REJECTED: { label: 'Rejected', tone: 'gray' as const } };

/**
 * Requests from goods owners (through their organisation portal) to release
 * their goods. Approving one creates a draft dispatch order; this page never
 * moves stock itself (org.routes.ts, migration 232).
 */
export function SealDispatchRequests() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<DispatchRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'PENDING' | 'ALL'>('PENDING');

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<DispatchRequest[]>('/v1/seal/dispatch-requests').then(r => { setRows(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  async function decide(r: DispatchRequest, status: 'APPROVED' | 'REJECTED') {
    if (status === 'REJECTED' && !await showConfirm(`Reject the request from ${r.requestedByOrgName ?? 'this owner'}?`, { title: 'Reject request', confirmLabel: 'Reject', variant: 'danger' })) return;
    setBusy(r.id);
    try {
      const updated = await apiFetch<DispatchRequest>(`/v1/seal/dispatch-requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setRows(prev => prev.map(x => x.id === r.id ? updated : x));
      if (status === 'APPROVED' && updated.fulfillmentOrderId) showAlert('Approved. A draft dispatch order was created.', { variant: 'success' });
    } catch (err: any) { showAlert(err.message || 'The request could not be updated.'); } finally { setBusy(null); }
  }

  const pending = rows.filter(r => r.status === 'PENDING');
  const visible = tab === 'PENDING' ? pending : rows;
  const columns: TableColumn<DispatchRequest>[] = [
    { key: 'lot', header: 'Goods', render: r => <span className="sk-stack"><Link className="sk-link" to={`/seal/lots/${r.lotId}`}>{r.lotDescription ?? 'Lot'}</Link>{r.note && <span className="sk-sub sk-clamp">{r.note}</span>}</span> },
    { key: 'owner', header: 'Requested by', render: r => r.requestedByOrgName ? <span className="sk-row"><CompanyAvatar name={r.requestedByOrgName} size={22} />{r.requestedByOrgName}</span> : <span className="sk-muted">—</span> },
    { key: 'qty', header: 'Quantity', align: 'right', sortable: true, sortValue: r => r.qtyRequested, render: r => <SealQty value={r.qtyRequested} uom={r.lotUom} strong /> },
    { key: 'filed', header: 'Filed', sortable: true, sortValue: r => r.createdAt, hideAt: 'sm', render: r => sealDate(r.createdAt) },
    { key: 'status', header: 'Status', render: r => <Badge variant={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    { key: 'act', header: <span className="sr-only">Actions</span>, align: 'right', render: r => r.status === 'PENDING' ? (
      <div className="sk-row-wrap sk-end">
        <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => decide(r, 'REJECTED')}>Reject</Button>
        <Button size="sm" loading={busy === r.id} onClick={() => decide(r, 'APPROVED')}>Approve</Button>
      </div>
    ) : r.fulfillmentOrderId ? <Button size="sm" variant="ghost" onClick={() => navigate(`/seal/fulfillment/${r.fulfillmentOrderId}`)}>Open order</Button> : null },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Dispatch', 'Requests']} titlePlain="Dispatch" titleEm="requests"
        subtitle="Owners ask to release their goods from their portal. Approving a request creates a draft dispatch order."
        actions={<Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Waiting for a decision', value: String(pending.length), icon: 'clock', emphasis: 'primary', onClick: () => setTab('PENDING') },
        { title: 'Approved', value: String(rows.filter(r => r.status === 'APPROVED').length), icon: 'checkCircle', onClick: () => setTab('ALL') },
        { title: 'Rejected', value: String(rows.filter(r => r.status === 'REJECTED').length), icon: 'close', onClick: () => setTab('ALL') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <Tabs value={tab} onValueChange={v => setTab(v as 'PENDING' | 'ALL')}>
            <TabsList><TabsTrigger value="PENDING"><span>Waiting</span><Badge variant="warning">{pending.length}</Badge></TabsTrigger><TabsTrigger value="ALL"><span>All requests</span><Badge variant="gray">{rows.length}</Badge></TabsTrigger></TabsList>
          </Tabs>
        </div>
        <DataTable columns={columns} rows={visible} idKey="id" loading={loading} pageSize={25} defaultSortKey="filed" defaultSortDir="desc"
          empty={!loading && visible.length === 0} emptyIcon="link" emptyTitle={tab === 'PENDING' ? 'Nothing waiting' : 'No requests yet'}
          emptyMessage="Requests appear here when an owner asks to release goods from their organisation portal." />
      </SealSection>
    </SealPage>
  );
}
