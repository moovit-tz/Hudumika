import { useEffect, useState } from 'react';
import { Link, useNavigate } from '../../lib/router.js';
import { SEAL_DECLARATION_STATUS_LABELS, SEAL_DECLARATION_PROCEDURE_LABELS, type SealDeclarationStatus } from '@hudumika/types';
import { PageHeader } from '../../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../../components/fleetora/FleetoraKit.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { SearchToolbar, SingleSelectFilter } from '../../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { SealPage, SealSection, SealToolbar, sealDate, sealMoney } from './SealKit.js';

interface Declaration {
  id: string; lot_description?: string; procedure_code: string; declaration_date: string; hs_code: string;
  status: SealDeclarationStatus; currency: string; total_payable_local?: number | null;
}
export const DECLARATION_TONE: Record<SealDeclarationStatus, 'gray' | 'info' | 'warning' | 'brand' | 'success'> = {
  DRAFT: 'gray', SUBMITTED: 'info', QUERIED: 'warning', ASSESSED: 'brand', PAID: 'info', RELEASED: 'success', CANCELLED: 'gray',
};

/** Ex-warehouse entries: taking goods out of bond for home use, re-export or another warehouse. */
export function SealExWarehouseEntries() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Declaration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    apiFetch<any>(`/v1/seal/customs-entries${status ? `?status=${status}` : ''}`).then(r => { setRows(Array.isArray(r) ? r : r.data ?? []); setError(null); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [status]);

  const q = search.toLowerCase();
  const filtered = rows.filter(e => !q || (e.lot_description ?? '').toLowerCase().includes(q) || (e.hs_code ?? '').includes(q) || (SEAL_DECLARATION_PROCEDURE_LABELS[e.procedure_code] ?? '').toLowerCase().includes(q));
  // Duty is shown per currency: amounts in different currencies are never added together.
  const open = rows.filter(e => e.status === 'ASSESSED' || e.status === 'SUBMITTED');
  const dueByCurrency = open.reduce<Record<string, number>>((m, e) => { if (e.total_payable_local) m[e.currency] = (m[e.currency] ?? 0) + e.total_payable_local; return m; }, {});
  const dueLabel = Object.entries(dueByCurrency).map(([c, v]) => sealMoney(v, c)).join(' · ') || 'Nothing due';
  const count = (s: SealDeclarationStatus) => rows.filter(e => e.status === s).length;

  const columns: TableColumn<Declaration>[] = [
    { key: 'lot', header: 'Goods', sortable: true, sortValue: e => e.lot_description ?? '', render: e => <span className="sk-stack"><Link className="sk-link" to={`/seal/ex-warehouse/${e.id}`} onClick={x => x.stopPropagation()}>{e.lot_description ?? 'Lot'}</Link><span className="sk-sub sk-mono">HS {e.hs_code}</span></span> },
    { key: 'proc', header: 'Procedure', hideAt: 'sm', render: e => SEAL_DECLARATION_PROCEDURE_LABELS[e.procedure_code] ?? e.procedure_code },
    { key: 'date', header: 'Date', sortable: true, sortValue: e => e.declaration_date, hideAt: 'md', render: e => sealDate(e.declaration_date) },
    { key: 'duty', header: 'Duty and taxes', align: 'right', sortable: true, sortValue: e => e.total_payable_local ?? 0, render: e => e.total_payable_local != null ? <span className="sk-qty">{sealMoney(e.total_payable_local, e.currency)}</span> : <span className="sk-muted">Not assessed</span> },
    { key: 'status', header: 'Status', render: e => <Badge variant={DECLARATION_TONE[e.status]}>{SEAL_DECLARATION_STATUS_LABELS[e.status]}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Customs', 'Bonded releases']} titlePlain="Bonded" titleEm="releases"
        subtitle="Ex-warehouse entries for home use, re-export or transfer to another bond. Duty is worked out from your saved tariff rates."
        actions={<Button onClick={() => navigate('/seal/ex-warehouse/new')}><Icon name="plus" size={14} /><span>New entry</span></Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Drafts', value: String(count('DRAFT')), icon: 'fileText', onClick: () => setStatus('DRAFT') },
        { title: 'Waiting for customs', value: String(count('SUBMITTED') + count('QUERIED')), icon: 'clock', comparisonLabel: `${count('QUERIED')} queried`, onClick: () => setStatus('SUBMITTED') },
        { title: 'Assessed, to pay', value: String(count('ASSESSED')), icon: 'creditCard', emphasis: 'primary', comparisonLabel: dueLabel, onClick: () => setStatus('ASSESSED') },
        { title: 'Released', value: String(count('RELEASED')), icon: 'checkCircle', onClick: () => setStatus('RELEASED') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Status" value={status} onChange={setStatus} options={Object.entries(SEAL_DECLARATION_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search goods, HS code or procedure" activeFilterCount={status ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="date" defaultSortDir="desc"
          empty={!loading && rows.length === 0 && !status} emptyIcon="fileText" emptyTitle="No entries yet" emptyMessage="Create an entry when goods are leaving bond." emptyAction={{ label: 'New entry', onClick: () => navigate('/seal/ex-warehouse/new') }}
          filteredEmpty={!loading && filtered.length === 0 && (!!status || !!search)} filteredEmptyMessage="No entries match."
          onRowClick={e => navigate(`/seal/ex-warehouse/${e.id}`)} />
      </SealSection>
    </SealPage>
  );
}
