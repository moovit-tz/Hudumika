import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealToolbar, sealDate } from './seal/SealKit.js';

interface Transfer {
  id: string; transfer_ref: string; status: string; from_compartment_id: string | null; to_compartment_id: string | null;
  from_zone: string | null; to_zone: string | null; requested_by: string | null; requested_by_name: string | null;
  requested_at: string; expected_at: string | null; executed_at: string | null; notes: string | null;
}
export const TRANSFER_STATUS: Record<string, { label: string; tone: 'brand' | 'gray' | 'success' | 'warning' | 'error' | 'info' }> = {
  DRAFT: { label: 'Draft', tone: 'gray' }, PENDING_APPROVAL: { label: 'Waiting for approval', tone: 'warning' }, APPROVED: { label: 'Approved', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', tone: 'brand' }, COMPLETED: { label: 'Completed', tone: 'success' }, CANCELLED: { label: 'Cancelled', tone: 'gray' },
};
const open = (s: string) => ['PENDING_APPROVAL', 'APPROVED', 'IN_PROGRESS'].includes(s);
const late = (t: Transfer) => !!t.expected_at && open(t.status) && new Date(t.expected_at) < new Date();

/** Moving lots between facilities: what is waiting, moving and done. */
export function SealStockTransfers() {
  const navigate = useNavigate();
  const [compartmentId] = useSealCompartmentId();
  const [rows, setRows] = useState<Transfer[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<any[]>('/v1/seal/compartments').then(d => setNames(Object.fromEntries((d ?? []).map(c => [c.id, c.name || c.code])))).catch(() => setNames({}));
  }, []);
  const load = useCallback(() => {
    setLoading(true);
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (compartmentId) p.set('compartment_id', compartmentId);
    apiFetch<any>(`/v1/seal/stock-transfers?${p}`).then(r => { setRows(Array.isArray(r) ? r : r.data ?? []); setError(null); })
      .catch(e => { setRows([]); setError(e.message); }).finally(() => setLoading(false));
  }, [status, compartmentId]);
  useEffect(load, [load]);

  const place = (zone: string | null, comp: string | null) => {
    const name = comp ? names[comp] ?? 'Unknown facility' : null;
    return name && zone ? <span className="sk-stack"><span>{name}</span><span className="sk-sub">{zone}</span></span> : name ?? zone ?? <span className="sk-muted">—</span>;
  };
  const q = search.toLowerCase();
  const filtered = rows.filter(t => !q || t.transfer_ref.toLowerCase().includes(q) || (t.notes ?? '').toLowerCase().includes(q) || (t.requested_by_name ?? '').toLowerCase().includes(q));

  const columns: TableColumn<Transfer>[] = [
    { key: 'ref', header: 'Transfer', sortable: true, sortValue: t => t.transfer_ref, render: t => <span className="sk-stack"><Link className="sk-link sk-mono" to={`/seal/stock-transfers/${t.id}`} onClick={e => e.stopPropagation()}>{t.transfer_ref}</Link>{t.notes && <span className="sk-sub sk-clamp">{t.notes}</span>}</span> },
    { key: 'from', header: 'From', render: t => place(t.from_zone, t.from_compartment_id) },
    { key: 'to', header: 'To', render: t => place(t.to_zone, t.to_compartment_id) },
    { key: 'by', header: 'Requested by', hideAt: 'md', render: t => t.requested_by_name ? <span className="sk-row"><PersonAvatar userId={t.requested_by ?? undefined} name={t.requested_by_name} size={22} />{t.requested_by_name}</span> : <span className="sk-muted">—</span> },
    { key: 'when', header: 'Requested', sortable: true, sortValue: t => t.requested_at, hideAt: 'sm', render: t => <span className="sk-stack"><span>{sealDate(t.requested_at)}</span>{t.expected_at && <span className={late(t) ? 'sk-out-of-range sk-sub' : 'sk-sub'}>Due {sealDate(t.expected_at)}</span>}</span> },
    { key: 'status', header: 'Status', render: t => <Badge variant={late(t) ? 'error' : TRANSFER_STATUS[t.status]?.tone ?? 'gray'}>{late(t) ? 'Overdue' : TRANSFER_STATUS[t.status]?.label ?? t.status}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Stock', to: '/seal/stock' }, 'Transfers']} titlePlain="Stock" titleEm="transfers"
        subtitle="Move lots that are not allocated between facilities. Each completed transfer is written to the movement ledger."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => navigate('/seal/stock-transfers/new')}><Icon name="plus" size={14} /><span>New transfer</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Open', value: String(rows.filter(t => open(t.status)).length), icon: 'clock', emphasis: 'primary', comparisonLabel: 'Waiting, approved or moving' },
        { title: 'Requested today', value: String(rows.filter(t => new Date(t.requested_at).toDateString() === new Date().toDateString()).length), icon: 'arrowRight' },
        { title: 'Completed', value: String(rows.filter(t => t.status === 'COMPLETED').length), icon: 'checkCircle' },
        { title: 'Overdue', value: String(rows.filter(late).length), icon: 'alertTriangle', comparisonLabel: 'Past the expected date' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Status" value={status} onChange={setStatus} options={Object.entries(TRANSFER_STATUS).map(([value, s]) => ({ value, label: s.label }))} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search transfer number, notes or requester" activeFilterCount={status ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="when" defaultSortDir="desc"
          empty={!loading && rows.length === 0 && !status} emptyIcon="arrowRight" emptyTitle="No transfers yet" emptyMessage="Start a transfer to move lots from one facility to another."
          emptyAction={{ label: 'New transfer', onClick: () => navigate('/seal/stock-transfers/new') }}
          filteredEmpty={!loading && filtered.length === 0 && (!!status || !!search)} filteredEmptyMessage="No transfers match."
          onRowClick={t => navigate(`/seal/stock-transfers/${t.id}`)} />
      </SealSection>
    </SealPage>
  );
}
