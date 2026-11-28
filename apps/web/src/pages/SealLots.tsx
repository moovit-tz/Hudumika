import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CUSTOMS_STATUSES, CUSTOMS_STATUS_LABELS, type SealLot as Lot } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { MetricsRow } from '../components/MetricCard.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { SealPage, SealSection, SealQty, SealToolbar } from './seal/SealKit.js';

function Clock({ days }: { days: number | null }) {
  if (days == null) return <span className="sk-muted">No limit</span>;
  if (days < 0) return <Badge variant="error">{-days} d over</Badge>;
  if (days <= 30) return <Badge variant="warning">{days} d left</Badge>;
  return <span className="sk-sub">{days} d left</span>;
}

/** Every lot: one owner, one customs status and one storage clock each. */
export function SealLots() {
  const navigate = useNavigate();
  const caps = useSealCapabilities();
  const [compartmentId] = useSealCompartmentId();
  const [lots, setLots] = useState<Lot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [clock, setClock] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    const p = new URLSearchParams();
    if (status) p.set('customs_status', status);
    if (search.trim()) p.set('q', search.trim());
    if (compartmentId) p.set('compartment_id', compartmentId);
    const t = setTimeout(() => {
      apiFetch<Lot[]>(`/v1/seal/lots?${p}`).then(r => { setLots(r); setError(null); }).catch(e => { setLots([]); setError(e.message); }).finally(() => setLoading(false));
    }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [status, search, compartmentId]);

  const over = lots.filter(l => (l.daysRemaining ?? 1) < 0).length;
  const soon = lots.filter(l => l.daysRemaining != null && l.daysRemaining >= 0 && l.daysRemaining <= 30).length;
  const visible = lots.filter(l => !clock || (clock === 'over' ? (l.daysRemaining ?? 1) < 0 : clock === 'soon' ? l.daysRemaining != null && l.daysRemaining >= 0 && l.daysRemaining <= 30 : true));

  const columns: TableColumn<Lot>[] = [
    { key: 'lot', header: 'Lot', sortable: true, sortValue: l => l.description, render: l => (
      <span className="sk-stack">
        <Link className="sk-link" to={`/seal/lots/${l.id}`} onClick={e => e.stopPropagation()}>{l.description}</Link>
        <span className="sk-sub">{[l.hsCode && `HS ${l.hsCode}`, l.entryReference, l.productId && 'Catalogue item', l.isDangerousGoods && 'Dangerous goods'].filter(Boolean).join(' · ') || 'No reference'}</span>
      </span>
    ) },
    { key: 'owner', header: 'Owner', sortable: true, sortValue: l => l.ownerName ?? '', render: l => l.ownerName ? <span className="sk-row"><PersonAvatar userId={l.ownerId} kind="customers" name={l.ownerName} size={22} />{l.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'loc', header: 'Location', hideAt: 'sm', render: l => l.currentLocationCode ? <span className="sk-mono">{l.currentLocationCode}</span> : <Badge variant="warning">Putaway needed</Badge> },
    { key: 'qty', header: 'On hand', align: 'right', sortable: true, sortValue: l => l.qtyOnHand ?? 0, render: l => <SealQty value={l.qtyOnHand} uom={l.uom} strong /> },
    ...(caps.customs ? [{ key: 'status', header: 'Customs', hideAt: 'md' as const, render: (l: Lot) => <Badge variant={CUSTOMS_STATUS_VARIANT[l.customsStatus]}>{CUSTOMS_STATUS_LABELS[l.customsStatus]}</Badge> }] : []),
    { key: 'clock', header: caps.customs ? 'Customs limit' : 'Expiry', sortable: true, sortValue: l => l.daysRemaining ?? 99999, render: l => <Clock days={l.daysRemaining} /> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Stock', 'Lots']} titlePlain="Lots and" titleEm="batches"
        subtitle={caps.customs ? 'Each quantity of goods with its owner, customs status and the days left before its limit.' : 'Each quantity of goods with its owner, location and expiry.'}
        actions={<>
          <Button variant="outline" onClick={() => navigate('/seal/adjustments')}><Icon name="clipboardList" size={14} /><span>Count stock</span></Button>
          <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive stock</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Lots', value: String(lots.length), icon: 'package', emphasis: 'primary', onClick: () => setClock(null) },
        { title: 'Past their limit', value: String(over), icon: 'alertTriangle', onClick: () => setClock('over') },
        { title: 'Within 30 days', value: String(soon), icon: 'clock', onClick: () => setClock('soon') },
        caps.customs
          ? { title: 'Seized or abandoned', value: String(lots.filter(l => ['SEIZED', 'ABANDONED'].includes(l.customsStatus)).length), icon: 'shield', onClick: () => setStatus('SEIZED') }
          : { title: 'Catalogue items', value: String(lots.filter(l => l.productId).length), icon: 'tag' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar>
            {caps.customs && <SingleSelectFilter label="Customs status" value={status} onChange={setStatus} options={CUSTOMS_STATUSES.map(s => ({ value: s, label: CUSTOMS_STATUS_LABELS[s] }))} />}
            <SingleSelectFilter label={caps.customs ? 'Limit' : 'Expiry'} value={clock} onChange={setClock} options={[{ value: 'over', label: 'Past the limit' }, { value: 'soon', label: 'Within 30 days' }]} />
          </SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search lots" activeFilterCount={(status ? 1 : 0) + (clock ? 1 : 0)} />
        </div>
        <DataTable columns={columns} rows={visible} idKey="id" loading={loading} pageSize={25}
          empty={!loading && lots.length === 0 && !status && !search} emptyIcon="package" emptyTitle="No lots yet" emptyMessage="Receive stock or destuff a container to create lots." emptyAction={{ label: 'Receive stock', onClick: () => navigate('/seal/lots/new') }}
          filteredEmpty={!loading && visible.length === 0 && (!!status || !!search || !!clock)} filteredEmptyMessage="No lots match the search or filters."
          onRowClick={l => navigate(`/seal/lots/${l.id}`)} />
      </SealSection>
    </SealPage>
  );
}
