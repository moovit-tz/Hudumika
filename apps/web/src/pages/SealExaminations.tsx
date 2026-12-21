import { useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { SearchToolbar } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, sealDate } from './seal/SealKit.js';

interface Examination {
  id: string; customs_entry_id: string; lot_description?: string; selectivity_channel: string; examination_type: string;
  status: string; outcome: string | null; created_at: string; scheduled_at?: string | null;
}
const CHANNEL: Record<string, { label: string; tone: 'success' | 'warning' | 'error' }> = { GREEN: { label: 'Green', tone: 'success' }, YELLOW: { label: 'Yellow', tone: 'warning' }, RED: { label: 'Red', tone: 'error' } };
const STATUS: Record<string, { label: string; tone: 'gray' | 'info' | 'brand' | 'success' }> = {
  REQUESTED: { label: 'Requested', tone: 'info' }, SCHEDULED: { label: 'Scheduled', tone: 'info' }, IN_PROGRESS: { label: 'Under way', tone: 'brand' },
  COMPLETED: { label: 'Completed', tone: 'success' }, WAIVED: { label: 'Waived', tone: 'gray' },
};
const OUTCOME: Record<string, string> = { CLEARED: 'Cleared', DISCREPANCY_FOUND: 'Discrepancy found', SEIZURE_RECOMMENDED: 'Seizure recommended' };
const TABS = { open: ['REQUESTED', 'SCHEDULED', 'IN_PROGRESS'], done: ['COMPLETED', 'WAIVED'], all: null as string[] | null };

/** Customs examinations: yellow and red channel entries must be examined before goods are released. */
export function SealExaminations() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Examination[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<keyof typeof TABS>('open');
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    apiFetch<any>('/v1/seal/examinations').then(r => { setRows(Array.isArray(r) ? r : r.data ?? []); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);

  const q = search.toLowerCase();
  const inTab = (r: Examination) => !TABS[tab] || TABS[tab]!.includes(r.status);
  const filtered = rows.filter(r => inTab(r) && (!q || `${r.lot_description ?? ''} ${r.selectivity_channel} ${r.examination_type}`.toLowerCase().includes(q)));
  const open = rows.filter(r => TABS.open.includes(r.status));
  const columns: TableColumn<Examination>[] = [
    { key: 'lot', header: 'Goods', render: r => <Link className="sk-link" to={`/seal/ex-warehouse/${r.customs_entry_id}`} onClick={e => e.stopPropagation()}>{r.lot_description ?? 'Ex-warehouse entry'}</Link> },
    { key: 'channel', header: 'Channel', render: r => <Badge variant={CHANNEL[r.selectivity_channel]?.tone ?? 'gray'}>{CHANNEL[r.selectivity_channel]?.label ?? r.selectivity_channel}</Badge> },
    { key: 'type', header: 'Examination', hideAt: 'sm', render: r => { const t = r.examination_type.toLowerCase().replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); } },
    { key: 'when', header: 'Scheduled', sortable: true, sortValue: r => r.scheduled_at ?? r.created_at, hideAt: 'md', render: r => r.scheduled_at ? sealDate(r.scheduled_at) : <span className="sk-muted">Not scheduled</span> },
    { key: 'status', header: 'Status', render: r => <Badge variant={STATUS[r.status]?.tone ?? 'gray'}>{STATUS[r.status]?.label ?? r.status}</Badge> },
    { key: 'outcome', header: 'Outcome', hideAt: 'sm', render: r => r.outcome ? OUTCOME[r.outcome] ?? r.outcome : <span className="sk-muted">—</span> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Customs', 'Inspections']} titlePlain="Customs" titleEm="inspections"
        subtitle="Entries the portal flagged yellow or red. They need an examination outcome before the goods can be released." />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Waiting', value: String(open.filter(r => r.status !== 'IN_PROGRESS').length), icon: 'clock', emphasis: 'primary', onClick: () => setTab('open') },
        { title: 'Under way', value: String(open.filter(r => r.status === 'IN_PROGRESS').length), icon: 'search', onClick: () => setTab('open') },
        { title: 'Red channel, open', value: String(open.filter(r => r.selectivity_channel === 'RED').length), icon: 'alertTriangle', comparisonLabel: 'Physical examination' },
        { title: 'Completed', value: String(rows.filter(r => r.status === 'COMPLETED').length), icon: 'checkCircle', onClick: () => setTab('done') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <Tabs value={tab} onValueChange={v => setTab(v as keyof typeof TABS)}>
            <TabsList><TabsTrigger value="open"><span>Open</span><Badge variant="warning">{open.length}</Badge></TabsTrigger><TabsTrigger value="done">Done</TabsTrigger><TabsTrigger value="all">All</TabsTrigger></TabsList>
          </Tabs>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search goods, channel or examination" />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="when"
          empty={!loading && filtered.length === 0 && !search} emptyIcon="search" emptyTitle={tab === 'open' ? 'No examinations waiting' : 'No examinations'}
          emptyMessage="Examinations are created when a filed entry comes back yellow or red."
          filteredEmpty={!loading && filtered.length === 0 && !!search} filteredEmptyMessage="Nothing matches the search."
          onRowClick={r => navigate(`/seal/ex-warehouse/${r.customs_entry_id}`)} />
      </SealSection>
    </SealPage>
  );
}
