import { useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { MetricsRow, type MetricCardProps } from '../components/MetricCard.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon, type IconName } from '../components/Icon.js';
import type { SealStockRow, SealLotAlert, SealLotAlertCounts } from '@hudumika/types';
import { useSealStock } from '../hooks/useSealStock.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealStatus, SealQty } from './seal/SealKit.js';

interface Deadlines { lots: { state: string }[]; containers: { state: string }[]; licences: { state: string }[] }

/** Today's warehouse at a glance: what needs doing, then where to start. */
export function SealDashboard() {
  const { rows, loading, error, refresh } = useSealStock();
  const caps = useSealCapabilities();
  const [compartmentId] = useSealCompartmentId();
  const navigate = useNavigate();
  const [deadlines, setDeadlines] = useState<Deadlines | null>(null);
  const [openMoves, setOpenMoves] = useState<number | null>(null);
  // Alert counts come from the same server predicate the lots register filters by.
  const [alerts, setAlerts] = useState<SealLotAlertCounts | null>(null);
  const [alertsError, setAlertsError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const q = compartmentId ? `?compartment_id=${compartmentId}` : '';
    apiFetch<Deadlines>(`/v1/seal/facility-compliance${q}`).then(setDeadlines).catch(() => setDeadlines(null));
  }, [compartmentId]);
  useEffect(() => {
    let gone = false;
    setAlertsError(false);
    const p = new URLSearchParams({ within: '30' });
    if (compartmentId) p.set('compartment_id', compartmentId);
    apiFetch<SealLotAlertCounts>(`/v1/seal/lot-alerts?${p}`).then(r => { if (!gone) setAlerts(r); }).catch(() => { if (!gone) { setAlerts(null); setAlertsError(true); } });
    return () => { gone = true; };
  }, [compartmentId, reloadKey]);
  useEffect(() => {
    if (!caps.containers) { setOpenMoves(null); return; }
    const q = `?status=open${compartmentId ? `&compartment_id=${compartmentId}` : ''}`;
    apiFetch<unknown[]>(`/v1/seal/yard-moves${q}`).then(r => setOpenMoves(Array.isArray(r) ? r.length : 0)).catch(() => setOpenMoves(null));
  }, [caps.containers, compartmentId]);

  const stocked = rows.filter(r => r.onHand > 0);
  const allocated = stocked.filter(r => r.allocated > 0);
  const billingGaps = stocked.filter(r => r.accrualError);
  const overdueContainers = deadlines ? deadlines.containers.filter(c => c.state === 'overdue').length : null;
  const licenceAlerts = deadlines?.licences.length ?? 0;

  /** The lots register filtered by exactly this alert; `shown` lets it say if records changed since. */
  const alertLink = (a: SealLotAlert) => {
    const p = new URLSearchParams({ alert: a });
    if (alerts?.labels[a]?.windowed) p.set('within', String(alerts.windowDays));
    if (compartmentId) p.set('facility', compartmentId);
    if (alerts) p.set('shown', String(alerts.counts[a]));
    return `/seal/lots?${p}`;
  };
  // "—" while loading or on failure: never a zero that might be false.
  const n = (a: SealLotAlert) => (alerts ? String(alerts.counts[a]) : '—');
  const c = (a: SealLotAlert) => alerts?.counts[a] ?? 0;

  const metrics: MetricCardProps[] = [
    { title: 'Lots in stock', value: String(stocked.length), icon: 'package', emphasis: 'primary', sub1Label: 'Allocated', sub1Value: String(allocated.length), onClick: () => navigate('/seal/stock') },
    { title: 'Awaiting putaway', value: n('awaiting_putaway'), icon: 'layers', comparisonLabel: 'Stock on hand with no location', onClick: () => navigate(alertLink('awaiting_putaway')) },
    caps.customs
      ? { title: 'Past the customs limit', value: n('customs_overdue'), icon: 'alertTriangle', comparisonLabel: 'Duty-suspended lots', onClick: () => navigate(alertLink('customs_overdue')) }
      : { title: 'Product expiring', value: n('product_expiring'), icon: 'clock', comparisonLabel: 'Best-before within 30 days', onClick: () => navigate(alertLink('product_expiring')) },
    caps.containers
      ? { title: 'Open yard moves', value: openMoves === null ? '—' : String(openMoves), icon: 'truck', comparisonLabel: 'Planned or accepted', onClick: () => navigate('/seal/yard-moves') }
      : { title: 'Stored 90+ days', value: n('aged'), icon: 'clock', comparisonLabel: 'Check for slow stock', onClick: () => navigate(alertLink('aged')) },
  ];

  const attention: { icon: IconName; count: number; label: string; to: string; show: boolean }[] = [
    { icon: 'layers', count: c('awaiting_putaway'), label: 'lots with stock on hand and no storage location', to: alertLink('awaiting_putaway'), show: true },
    { icon: 'alertTriangle', count: c('customs_overdue'), label: 'duty-suspended lots past their customs limit', to: alertLink('customs_overdue'), show: caps.customs },
    { icon: 'clock', count: c('customs_due'), label: 'duty-suspended lots reaching their customs limit within 30 days', to: alertLink('customs_due'), show: caps.customs },
    { icon: 'alertTriangle', count: overdueContainers ?? 0, label: 'full containers past the temporary-storage limit', to: '/seal/compliance', show: caps.customs },
    { icon: 'shield', count: licenceAlerts, label: 'facility licences expired or expiring in 60 days', to: '/seal/compliance', show: true },
    { icon: 'alertTriangle', count: c('product_expired'), label: 'lots whose product is past its expiry date', to: alertLink('product_expired'), show: true },
    { icon: 'clock', count: c('product_expiring'), label: 'lots whose product expires within 30 days', to: alertLink('product_expiring'), show: true },
    { icon: 'clock', count: c('aged'), label: 'lots stored for 90 days or more', to: alertLink('aged'), show: true },
    { icon: 'fileText', count: billingGaps.length, label: 'lots missing storage billing details', to: '/seal/billing/invoices', show: true },
  ];
  const visibleAttention = attention.filter(a => a.show && a.count > 0);

  const starts: { icon: IconName; label: string; to: string; show: boolean }[] = [
    { icon: 'truck', label: 'Gate & receiving', to: '/seal/gate-receiving', show: true },
    { icon: 'package', label: 'Receive stock', to: '/seal/lots/new', show: caps.goods },
    { icon: 'grid', label: 'Yard moves', to: '/seal/yard-moves', show: caps.containers },
    { icon: 'clipboardList', label: 'Stock counts', to: '/seal/adjustments', show: caps.goods },
    { icon: 'link', label: 'Dispatch requests', to: '/seal/dispatch-requests', show: true },
    { icon: 'fileText', label: 'Bonded releases', to: '/seal/ex-warehouse', show: caps.customs },
    { icon: 'clipboard', label: 'Tasks', to: '/seal/activities', show: true },
    { icon: 'tag', label: 'Charges & invoices', to: '/seal/billing/invoices', show: true },
  ];

  const columns: TableColumn<SealStockRow>[] = [
    { key: 'description', header: 'Lot', render: r => <span className="sk-stack"><Link className="sk-link" to={`/seal/lots/${r.id}`}>{r.description}</Link>{r.batch && <span className="sk-sub">Batch {r.batch}</span>}</span> },
    { key: 'owner', header: 'Owner', hideAt: 'sm', render: r => r.ownerName ? <span className="sk-row"><CompanyAvatar name={r.ownerName} size={22} />{r.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'compartmentName', header: 'Facility', hideAt: 'md', render: r => r.compartmentName },
    { key: 'available', header: 'Available', align: 'right', sortable: true, sortValue: r => r.available, render: r => <SealQty value={r.available} uom={r.uom} strong /> },
    { key: 'location', header: 'Location', render: r => r.locationCode ? <span className="sk-mono">{r.locationCode}</span> : <SealStatus tone="warning" label="Putaway needed" /> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Overview']} titlePlain="Warehouse" titleEm="overview"
        subtitle="What needs attention across your facilities today, and where to start."
        actions={<>
          <Button variant="outline" onClick={() => { refresh(); setReloadKey(k => k + 1); }}><Icon name="refresh" size={14} /><span>Refresh</span></Button>
          {caps.goods && <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive stock</span></Button>}
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {loading ? <SectionLoading label="Loading warehouse stock…" /> : <>
        {!error && <MetricsRow cards={metrics} />}
        <div className="sk-grid-2">
          <SealSection title="Needs attention" description={alerts?.localDate ? `Everything here links to exactly the records it counts. Dates are each facility's local day (${alerts.localDate}).` : 'Everything here links to exactly the records it counts.'} flush>
            {alertsError ? (
              <div className="sk-section-body"><Banner variant="error">Couldn&apos;t load the lot alerts, so they aren&apos;t shown. Use Refresh to try again.</Banner></div>
            ) : !alerts ? (
              <div className="sk-section-body"><SectionLoading label="Checking alerts…" /></div>
            ) : visibleAttention.length === 0 ? (
              <div className="sk-section-body"><p className="sk-sub">Nothing needs attention right now.</p></div>
            ) : (
              <ul className="sk-list">
                {visibleAttention.map(a => (
                  <li key={a.label}>
                    <span className="sk-row"><Icon name={a.icon} size={16} color="var(--ink3)" /><span><strong>{a.count.toLocaleString()}</strong> {a.label}</span></span>
                    <Link className="sk-link" to={a.to}>Open</Link>
                  </li>
                ))}
              </ul>
            )}
          </SealSection>
          <SealSection title="Start work">
            <div className="sk-start-grid">
              {starts.filter(s => s.show).map(s => (
                <Link key={s.to} to={s.to} className="sk-start"><Icon name={s.icon} size={16} /><span>{s.label}</span></Link>
              ))}
            </div>
          </SealSection>
        </div>
        <SealSection title="Stock snapshot" description="The lots with stock on hand in this facility scope." flush
          actions={<Button variant="outline" size="sm" onClick={() => navigate('/seal/stock')}>All stock</Button>}>
          <DataTable columns={columns} rows={stocked.slice(0, 8)} idKey="id" compact
            empty={stocked.length === 0} emptyIcon="package" emptyTitle="No stock here yet" emptyMessage="Receive stock or gate in a container to start."
            onRowClick={r => navigate(`/seal/lots/${r.id}`)} />
        </SealSection>
      </>}
    </SealPage>
  );
}
