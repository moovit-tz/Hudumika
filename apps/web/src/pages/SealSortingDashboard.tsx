import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { PageLoading } from '../components/ui/spinner.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealQty } from './seal/SealKit.js';

interface DestinationGroup { destinationLabel: string | null; lotCount: number; oldestDwellHours: number }
interface OverdueLot { id: string; description: string; qtyOnHand: number; uom: string; destinationLabel: string | null; dwellHours: number }
interface SortingData {
  compartment: { id: string; code: string; name: string }; lotCount: number; unsortedCount: number; avgDwellHours: number | null;
  overdueCount: number; overdueThresholdHours: number; byDestination: DestinationGroup[]; overdueLots: OverdueLot[];
}

/** A sorting centre's floor: parcels waiting, where they are going, and which have waited too long. */
export function SealSortingDashboard() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<SortingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    if (!id) return;
    setLoading(true);
    apiFetch<SortingData>(`/v1/seal/compartments/${id}/sorting-dashboard`).then(r => { setData(r); setError(null); }).catch(e => setError(e.message || 'The dashboard could not be loaded.')).finally(() => setLoading(false));
  };
  useEffect(load, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !data) return <SealPage><PageLoading /></SealPage>;
  if (!data) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Sorting']} titlePlain="Sorting" titleEm="floor" backTo="/seal/compartments" />
      <Banner variant="error"><span>{error ?? 'No data.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const hours = (h: number) => h >= 48 ? `${Math.round(h / 24)} d` : `${h} h`;
  const destCols: TableColumn<DestinationGroup>[] = [
    { key: 'dest', header: 'Destination', sortable: true, sortValue: d => d.destinationLabel ?? '', render: d => d.destinationLabel ? <strong>{d.destinationLabel}</strong> : <Badge variant="warning">Not sorted yet</Badge> },
    { key: 'count', header: 'Parcels', align: 'right', sortable: true, sortValue: d => d.lotCount, render: d => <span className="sk-qty">{d.lotCount.toLocaleString()}</span> },
    { key: 'oldest', header: 'Oldest waiting', align: 'right', sortable: true, sortValue: d => d.oldestDwellHours, render: d => d.oldestDwellHours > data.overdueThresholdHours ? <Badge variant="error">{hours(d.oldestDwellHours)}</Badge> : <span className="sk-qty">{hours(d.oldestDwellHours)}</span> },
  ];
  const lateCols: TableColumn<OverdueLot>[] = [
    { key: 'parcel', header: 'Parcel', render: l => <Link className="sk-link" to={`/seal/lots/${l.id}`}>{l.description}</Link> },
    { key: 'qty', header: 'Quantity', align: 'right', hideAt: 'sm', render: l => <SealQty value={l.qtyOnHand} uom={l.uom} /> },
    { key: 'dest', header: 'Destination', render: l => l.destinationLabel ?? <span className="sk-muted">Not sorted</span> },
    { key: 'wait', header: 'Waiting', align: 'right', sortable: true, sortValue: l => l.dwellHours, render: l => <Badge variant="error">{hours(l.dwellHours)}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }, { label: data.compartment.code, to: `/seal/compartments/${data.compartment.id}` }, 'Sorting']}
        titlePlain="Sorting" titleEm="floor" backTo={`/seal/compartments/${data.compartment.id}`} backLabel={data.compartment.name}
        subtitle={`${data.compartment.name}: what is waiting to be sorted and where it is going.`}
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive parcel</span></Button>
        </>} />
      <MetricsRow cards={[
        { title: 'Parcels on the floor', value: data.lotCount.toLocaleString(), icon: 'package' },
        { title: 'Not sorted yet', value: String(data.unsortedCount), icon: 'alertTriangle', emphasis: 'primary', comparisonLabel: 'No destination set' },
        { title: 'Average wait', value: data.avgDwellHours != null ? hours(data.avgDwellHours) : '—', icon: 'clock' },
        { title: 'Waiting too long', value: String(data.overdueCount), icon: 'alertTriangle', comparisonLabel: `More than ${data.overdueThresholdHours} h` },
      ]} />
      <div className="sk-grid-2">
        <SealSection title="By destination" flush>
          <DataTable columns={destCols} rows={data.byDestination.map((d, i) => ({ ...d, id: String(i) }))} idKey="id" defaultSortKey="count" defaultSortDir="desc" empty={!data.byDestination.length} emptyIcon="package" emptyTitle="The floor is clear" />
        </SealSection>
        <SealSection title="Waiting too long" description={`Parcels on the floor for more than ${data.overdueThresholdHours} hours.`} flush>
          <DataTable columns={lateCols} rows={data.overdueLots} idKey="id" defaultSortKey="wait" defaultSortDir="desc" empty={!data.overdueLots.length} emptyIcon="checkCircle" emptyTitle="Nothing overdue" emptyMessage="Every parcel is moving within the expected time." onRowClick={l => navigate(`/seal/lots/${l.id}`)} />
        </SealSection>
      </div>
    </SealPage>
  );
}
