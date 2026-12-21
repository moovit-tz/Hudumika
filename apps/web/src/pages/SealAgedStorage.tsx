import { useState } from 'react';
import { Link } from '../lib/router.js';
import type { SealStockRow } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { useSealStock } from '../hooks/useSealStock.js';
import { SealPage, SealSection, SealQty, SealToolbar, sealMoney } from './seal/SealKit.js';

/** How long each lot has been stored, and what it has built up in charges. */
export function SealAgedStorage() {
  const { rows, loading, error, refresh } = useSealStock();
  const [search, setSearch] = useState('');
  const [age, setAge] = useState<string | null>(null);
  const stocked = rows.filter(r => r.onHand > 0);
  const filtered = stocked.filter(r => `${r.description} ${r.compartmentName} ${r.ownerName ?? ''}`.toLowerCase().includes(search.toLowerCase()) && (!age || r.daysStored >= Number(age)));
  const band = (d: number) => stocked.filter(r => r.daysStored >= d).length;
  const columns: TableColumn<SealStockRow>[] = [
    { key: 'lot', header: 'Lot', sortable: true, sortValue: r => r.description, render: r => <Link className="sk-link" to={`/seal/lots/${r.id}`}>{r.description}</Link> },
    { key: 'owner', header: 'Owner', hideAt: 'sm', render: r => r.ownerName ? <span className="sk-row"><CompanyAvatar name={r.ownerName} size={22} />{r.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'fac', header: 'Facility', hideAt: 'md', render: r => r.compartmentName },
    { key: 'qty', header: 'On hand', align: 'right', render: r => <SealQty value={r.onHand} uom={r.uom} /> },
    { key: 'days', header: 'Stored', align: 'right', sortable: true, sortValue: r => r.daysStored, render: r => <Badge variant={r.daysStored >= 90 ? 'error' : r.daysStored >= 30 ? 'warning' : 'gray'}>{r.daysStored} days</Badge> },
    { key: 'charge', header: 'Unbilled', align: 'right', sortable: true, sortValue: r => r.accrual?.amount ?? 0, render: r => r.accrualError ? <span className="sk-sub" title={r.accrualError}>Needs billing details</span> : r.accrual ? <span className="sk-qty">{sealMoney(r.accrual.amount, r.accrual.currency)}</span> : <span className="sk-muted">—</span> },
  ];
  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Reports', 'Stock aging']} titlePlain="Stock" titleEm="aging" subtitle="How long each lot has been in storage and what it has built up in unbilled charges."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={refresh}><Icon name="refresh" size={14} /></Button>
          <Button variant="outline" asChild><Link to="/seal/billing/invoices">Billing</Link></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      <MetricsRow cards={[
        { title: 'Lots in stock', value: String(stocked.length), icon: 'package', onClick: () => setAge(null) },
        { title: '30 days or more', value: String(band(30)), icon: 'clock', onClick: () => setAge('30') },
        { title: '90 days or more', value: String(band(90)), icon: 'alertTriangle', emphasis: 'primary', onClick: () => setAge('90') },
        { title: '180 days or more', value: String(band(180)), icon: 'alertTriangle', comparisonLabel: 'The usual bonded limit', onClick: () => setAge('180') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Stored for" value={age} onChange={setAge} options={[{ value: '7', label: '7 days or more' }, { value: '30', label: '30 days or more' }, { value: '90', label: '90 days or more' }, { value: '180', label: '180 days or more' }]} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search lot, owner or facility" activeFilterCount={age ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="days" defaultSortDir="desc"
          empty={!loading && stocked.length === 0} emptyIcon="clock" emptyTitle="No stock in this scope"
          filteredEmpty={!loading && stocked.length > 0 && filtered.length === 0} filteredEmptyMessage="No lots match." />
      </SealSection>
    </SealPage>
  );
}
