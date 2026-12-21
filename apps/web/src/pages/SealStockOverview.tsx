import { useMemo, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { CUSTOMS_STATUS_LABELS, type SealStockRow } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltKpiCard, FltInlineBar } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { useSealStock } from '../hooks/useSealStock.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { SealPage, SealSection, SealNote, SealQty, SealToolbar } from './seal/SealKit.js';

/** On hand, allocated and available, lot by lot, with where each lot sits. */
export function SealStockOverview() {
  const { rows, loading, error, refresh } = useSealStock();
  const caps = useSealCapabilities();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState<string | null>(null);
  const [putaway, setPutaway] = useState<string | null>(null);

  const filtered = useMemo(() => rows.filter(r =>
    `${r.description} ${r.batch ?? ''} ${r.compartmentName} ${r.ownerName ?? ''} ${r.locationCode ?? ''}`.toLowerCase().includes(search.toLowerCase())
    && (!availability || (availability === 'available' ? r.available > 0 : r.available <= 0))
    && (!putaway || (putaway === 'needed' ? !r.locationCode : !!r.locationCode))), [rows, search, availability, putaway]);

  const onHand = rows.filter(r => r.onHand > 0);
  const needPutaway = onHand.filter(r => !r.locationCode).length;
  const fullyAllocated = onHand.filter(r => r.available <= 0).length;
  const aged = onHand.filter(r => r.daysStored >= 90).length;
  const columns: TableColumn<SealStockRow>[] = [
    { key: 'lot', header: 'Lot', sortable: true, sortValue: r => r.description, render: r => (
      <span className="sk-stack"><Link className="sk-link" to={`/seal/lots/${r.id}`} onClick={e => e.stopPropagation()}>{r.description}</Link><span className="sk-sub">{r.batch ? `Batch ${r.batch}` : 'No batch'}</span></span>
    ) },
    { key: 'owner', header: 'Owner', hideAt: 'sm', sortable: true, sortValue: r => r.ownerName ?? '', render: r => r.ownerName ? <span className="sk-row"><CompanyAvatar name={r.ownerName} size={22} />{r.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'where', header: 'Facility and location', hideAt: 'md', render: r => <span className="sk-stack"><span>{r.compartmentName}</span>{r.locationCode ? <span className="sk-mono sk-sub">{r.locationCode}</span> : <Badge variant="warning">Putaway needed</Badge>}</span> },
    { key: 'onHand', header: 'On hand', align: 'right', sortable: true, sortValue: r => r.onHand, render: r => <SealQty value={r.onHand} uom={r.uom} /> },
    { key: 'allocated', header: 'Allocated', align: 'right', hideAt: 'sm', sortable: true, sortValue: r => r.allocated, render: r => <SealQty value={r.allocated} /> },
    { key: 'available', header: 'Available', align: 'right', sortable: true, sortValue: r => r.available, render: r => <SealQty value={r.available} uom={r.uom} strong /> },
    { key: 'free', header: 'Free share', hideAt: 'md', sortable: true, sortValue: r => (r.onHand ? r.available / r.onHand : 0), render: r => <FltInlineBar pct={r.onHand ? (r.available / r.onHand) * 100 : 0} invertWarn /> },
    ...(caps.customs ? [{ key: 'status', header: 'Customs', hideAt: 'md' as const, render: (r: SealStockRow) => <Badge variant={CUSTOMS_STATUS_VARIANT[r.customsStatus] ?? 'gray'}>{CUSTOMS_STATUS_LABELS[r.customsStatus]}</Badge> }] : []),
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Stock balances']} titlePlain="Stock" titleEm="balances"
        subtitle="On hand, allocated and available quantities for every lot, and where each one is stored."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={refresh}><Icon name="refresh" size={14} /></Button>
          <Button variant="outline" onClick={() => navigate('/seal/movements')}><Icon name="clipboard" size={14} /><span>Movements</span></Button>
          <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive stock</span></Button>
        </>} />
      {error && <Banner variant="error"><span>{error}</span><Button variant="outline" size="sm" onClick={refresh}>Retry</Button></Banner>}
      <div className="flt-kpi-grid" style={{ marginBottom: 14 }}>
        <FltKpiCard variant="hero" label="Lots with stock" value={loading ? '—' : onHand.length.toLocaleString()} icon="package"
          onClick={() => { setAvailability(null); setPutaway(null); }} subText={`${onHand.reduce((s, r) => s + r.onHand, 0).toLocaleString()} units on hand`} />
        <FltKpiCard label="Awaiting putaway" value={loading ? '—' : needPutaway} icon="layers"
          ringPct={onHand.length ? ((onHand.length - needPutaway) / onHand.length) * 100 : 0} ringTone={needPutaway ? 'warning' : 'success'}
          onClick={() => setPutaway('needed')} active={putaway === 'needed'} subText="Ring: share already located" />
        <FltKpiCard label="Fully allocated" value={loading ? '—' : fullyAllocated} icon="truck"
          onClick={() => setAvailability('empty')} active={availability === 'empty'} subText="No free quantity left" />
        <FltKpiCard variant="accent" label="Stored 90+ days" value={loading ? '—' : aged} icon="clock" to="/seal/billing/aged-storage"
          deltaText={aged > 0 ? 'Review slow stock' : 'No aged stock'} deltaTone={aged > 0 ? 'warn' : 'pos'} />
      </div>
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar>
            <SingleSelectFilter label="Availability" value={availability} onChange={setAvailability} options={[{ value: 'available', label: 'Has stock available' }, { value: 'empty', label: 'Fully allocated or empty' }]} />
            <SingleSelectFilter label="Putaway" value={putaway} onChange={setPutaway} options={[{ value: 'needed', label: 'Needs a location' }, { value: 'done', label: 'Has a location' }]} />
          </SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search lot, batch, owner, facility or location" activeFilterCount={(availability ? 1 : 0) + (putaway ? 1 : 0)} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="lot"
          empty={!loading && rows.length === 0} emptyIcon="package" emptyTitle="No stock yet" emptyMessage="Receive stock or destuff a container to start." emptyAction={{ label: 'Receive stock', onClick: () => navigate('/seal/lots/new') }}
          filteredEmpty={!loading && rows.length > 0 && filtered.length === 0} filteredEmptyMessage="No lots match the search or filters."
          onRowClick={r => navigate(`/seal/lots/${r.id}`)} />
      </SealSection>
      <SealNote>These are lot balances. Item stock used by FinOps and production is a separate ledger and is not added here. <Link className="sk-link" to="/seal/stock/item-ledger">Open item stock</Link></SealNote>
    </SealPage>
  );
}
