import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Textarea } from '../components/ui/textarea.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormActions, SealNote, SealToolbar, sealDate } from './seal/SealKit.js';

interface CycleCount {
  id: string; count_ref: string; status: string; initiated_by: string | null; initiated_by_name?: string | null;
  initiated_at: string; closed_at: string | null; notes: string | null; compartment_id: string | null; line_count?: number; variance_count?: number;
}
export const COUNT_STATUS: Record<string, { label: string; tone: 'brand' | 'gray' | 'success' | 'warning' | 'info' }> = {
  OPEN: { label: 'Open', tone: 'info' }, IN_PROGRESS: { label: 'Counting', tone: 'brand' }, RECONCILING: { label: 'Reviewing variances', tone: 'warning' },
  CLOSED: { label: 'Posted', tone: 'success' }, CANCELLED: { label: 'Cancelled', tone: 'gray' },
};
const active = (s: string) => ['OPEN', 'IN_PROGRESS', 'RECONCILING'].includes(s);

/** Physical counts of lots against the ledger, and the adjustments they post. */
export function SealAdjustments() {
  const navigate = useNavigate();
  const [compartmentId] = useSealCompartmentId();
  const [counts, setCounts] = useState<CycleCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<any>(`/v1/seal/cycle-counts${compartmentId ? `?compartment_id=${compartmentId}` : ''}`)
      .then(r => { setCounts(Array.isArray(r) ? r : r.data ?? []); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const r = await apiFetch<{ id: string }>('/v1/seal/cycle-counts', { method: 'POST', body: JSON.stringify({ compartmentId: compartmentId ?? undefined, notes: notes.trim() || undefined }) });
      navigate(`/seal/adjustments/${r.id}`);
    } catch (err: any) { showAlert(err.message || 'The count could not be started.'); } finally { setSaving(false); }
  }

  const q = search.toLowerCase();
  const filtered = counts.filter(c => (!status || c.status === status) && (!q || c.count_ref.toLowerCase().includes(q) || (c.notes ?? '').toLowerCase().includes(q)));
  const columns: TableColumn<CycleCount>[] = [
    { key: 'ref', header: 'Count', sortable: true, sortValue: c => c.count_ref, render: c => <span className="sk-stack"><Link className="sk-link sk-mono" to={`/seal/adjustments/${c.id}`} onClick={e => e.stopPropagation()}>{c.count_ref}</Link>{c.notes && <span className="sk-sub sk-clamp">{c.notes}</span>}</span> },
    { key: 'by', header: 'Started by', hideAt: 'md', render: c => c.initiated_by_name ? <span className="sk-row"><PersonAvatar userId={c.initiated_by ?? undefined} name={c.initiated_by_name} size={22} />{c.initiated_by_name}</span> : <span className="sk-muted">System</span> },
    { key: 'when', header: 'Started', sortable: true, sortValue: c => c.initiated_at, render: c => <span className="sk-stack"><span>{sealDate(c.initiated_at)}</span>{c.closed_at && <span className="sk-sub">Posted {sealDate(c.closed_at)}</span>}</span> },
    { key: 'lines', header: 'Lots', align: 'right', hideAt: 'sm', sortable: true, sortValue: c => c.line_count ?? 0, render: c => <span className="sk-qty">{(c.line_count ?? 0).toLocaleString()}</span> },
    { key: 'var', header: 'Variances', align: 'right', sortable: true, sortValue: c => c.variance_count ?? 0, render: c => (c.variance_count ?? 0) > 0 ? <Badge variant="warning">{c.variance_count}</Badge> : <span className="sk-muted">None</span> },
    { key: 'status', header: 'Status', render: c => <Badge variant={COUNT_STATUS[c.status]?.tone ?? 'gray'}>{COUNT_STATUS[c.status]?.label ?? c.status}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Stock', to: '/seal/stock' }, 'Stock counts']} titlePlain="Stock" titleEm="counts"
        subtitle="Count what is physically there, review the differences, then post the adjustments to the ledger."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New count</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="Start a count" description="Takes a snapshot of every active lot in the selected facility, so you can count each one against its ledger balance.">
          <form onSubmit={create} className="sk-form">
            <SealField label="Scope and notes" htmlFor="cc-notes" hint="Optional. For example: quarter-end full count, or high-value lots only.">
              <Textarea id="cc-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
            </SealField>
            {!compartmentId && <SealNote tone="warning">No facility is selected in the sidebar, so the count covers every facility.</SealNote>}
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving}>Start count</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <MetricsRow cards={[
        { title: 'In progress', value: String(counts.filter(c => active(c.status)).length), icon: 'clipboardList', emphasis: 'primary', onClick: () => setStatus(null) },
        { title: 'Variances found', value: String(counts.reduce((s, c) => s + (c.variance_count ?? 0), 0)), icon: 'alertTriangle', comparisonLabel: 'Lots whose count differed' },
        { title: 'Posted', value: String(counts.filter(c => c.status === 'CLOSED').length), icon: 'checkCircle', onClick: () => setStatus('CLOSED') },
        { title: 'All counts', value: String(counts.length), icon: 'layers' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar end={<Link className="sk-link" to="/seal/counts">Item stock counts</Link>}>
            <SingleSelectFilter label="Status" value={status} onChange={setStatus} options={Object.entries(COUNT_STATUS).map(([value, s]) => ({ value, label: s.label }))} />
          </SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search count number or notes" activeFilterCount={status ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="when" defaultSortDir="desc"
          empty={!loading && counts.length === 0} emptyIcon="clipboardList" emptyTitle="No counts yet" emptyMessage="Start a count to check physical stock against the ledger." emptyAction={{ label: 'New count', onClick: () => setShowNew(true) }}
          filteredEmpty={!loading && counts.length > 0 && filtered.length === 0} filteredEmptyMessage="No counts match."
          onRowClick={c => navigate(`/seal/adjustments/${c.id}`)} />
      </SealSection>
    </SealPage>
  );
}
