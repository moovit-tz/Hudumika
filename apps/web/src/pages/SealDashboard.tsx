import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon, type IconName } from '../components/Icon.js';
import { CUSTOMS_STATUS_LABELS, type SealStockRow, type SealLotAlert, type SealLotAlertCounts } from '@hudumika/types';
import { useSealStock } from '../hooks/useSealStock.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealStatus, SealQty } from './seal/SealKit.js';
import {
  FltKpiCard, FltChartCard, FltBarChart, FltDonutChart, FltRingGauge, FltSegmentBar, FltInlineBar, FltQuickActions,
} from '../components/fleetora/FleetoraKit.js';

interface Deadlines { lots: { state: string }[]; containers: { state: string }[]; licences: { state: string }[] }

const PALETTE = ['var(--teal)', 'var(--blue, #2563eb)', 'var(--gold, #d97706)', 'var(--green, #16a34a)', 'var(--red, #dc2626)', 'var(--ink3)'];

interface FacilityAgg { id: string; name: string; lots: number; onHand: number; allocated: number; located: number; aged: number }

/** Today's warehouse at a glance: what needs doing, each facility's state, then where to start. */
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
  const located = stocked.filter(r => r.locationCode).length;
  const locatedPct = stocked.length ? (located / stocked.length) * 100 : 0;

  const facilities = useMemo<FacilityAgg[]>(() => {
    const map = new Map<string, FacilityAgg>();
    for (const r of stocked) {
      const f = map.get(r.compartmentId) ?? { id: r.compartmentId, name: r.compartmentName, lots: 0, onHand: 0, allocated: 0, located: 0, aged: 0 };
      f.lots += 1; f.onHand += r.onHand; f.allocated += r.allocated;
      if (r.locationCode) f.located += 1;
      if (r.daysStored >= 90) f.aged += 1;
      map.set(r.compartmentId, f);
    }
    return [...map.values()].sort((a, b) => b.lots - a.lots);
  }, [stocked]);

  const customsMix = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of stocked) m.set(r.customsStatus, (m.get(r.customsStatus) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v], i) => ({
      label: CUSTOMS_STATUS_LABELS[k as keyof typeof CUSTOMS_STATUS_LABELS] ?? k, value: v, color: PALETTE[i % PALETTE.length],
    }));
  }, [stocked]);

  /** The lots register filtered by exactly this alert; `shown` lets it say if records changed since. */
  const alertLink = (a: SealLotAlert) => {
    const p = new URLSearchParams({ alert: a });
    if (alerts?.labels[a]?.windowed) p.set('within', String(alerts.windowDays));
    if (compartmentId) p.set('facility', compartmentId);
    if (alerts) p.set('shown', String(alerts.counts[a]));
    return `/seal/lots?${p}`;
  };
  // "—" while loading or on failure: never a zero that might be false.
  const n = (a: SealLotAlert) => (alerts ? alerts.counts[a].toLocaleString() : '—');
  const c = (a: SealLotAlert) => alerts?.counts[a] ?? 0;

  const attention: { icon: IconName; count: number; label: string; to: string; show: boolean; crit?: boolean }[] = [
    { icon: 'layers', count: c('awaiting_putaway'), label: 'lots with stock and no storage location', to: alertLink('awaiting_putaway'), show: true },
    { icon: 'alertTriangle', count: c('customs_overdue'), label: 'duty-suspended lots past customs limit', to: alertLink('customs_overdue'), show: caps.customs, crit: true },
    { icon: 'clock', count: c('customs_due'), label: 'duty-suspended lots due within 30 days', to: alertLink('customs_due'), show: caps.customs },
    { icon: 'alertTriangle', count: overdueContainers ?? 0, label: 'containers past temporary-storage limit', to: '/seal/compliance', show: caps.customs, crit: true },
    { icon: 'shield', count: licenceAlerts, label: 'facility licences expired or expiring in 60 days', to: '/seal/compliance', show: true },
    { icon: 'alertTriangle', count: c('product_expired'), label: 'lots past product expiry', to: alertLink('product_expired'), show: true, crit: true },
    { icon: 'clock', count: c('product_expiring'), label: 'lots expiring within 30 days', to: alertLink('product_expiring'), show: true },
    { icon: 'clock', count: c('aged'), label: 'lots stored 90 days or more', to: alertLink('aged'), show: true },
    { icon: 'fileText', count: billingGaps.length, label: 'lots missing storage billing details', to: '/seal/billing/invoices', show: true },
  ];
  const visibleAttention = attention.filter(a => a.show && a.count > 0);
  const attentionTotal = visibleAttention.reduce((s, a) => s + a.count, 0);

  const starts: { icon: IconName; label: string; to: string; show: boolean; primary?: boolean }[] = [
    { icon: 'truck', label: 'Gate & receiving', to: '/seal/gate-receiving', show: true, primary: true },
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
    { key: 'ratio', header: 'Free share', hideAt: 'md', render: r => <FltInlineBar pct={r.onHand ? (r.available / r.onHand) * 100 : 0} invertWarn /> },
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
      {loading ? <SectionLoading label="Loading warehouse stock…" /> : (
        <div className="flt-page">
          {!error && (
            <div className="flt-kpi-grid">
              <FltKpiCard variant="hero" label="Lots in stock" value={stocked.length.toLocaleString()} icon="package"
                deltaText={`${allocated.length} allocated`} deltaTone="pos" subText={`${facilities.length} facilities`} to="/seal/stock" />
              <FltKpiCard label="Lots with a location" value={located.toLocaleString()} icon="layers"
                ringPct={locatedPct} ringTone={locatedPct >= 90 ? 'success' : locatedPct >= 60 ? 'brand' : 'warning'}
                subText={`${n('awaiting_putaway')} awaiting putaway`} to={alertLink('awaiting_putaway')} />
              {caps.containers
                ? <FltKpiCard label="Open yard moves" value={openMoves === null ? '—' : openMoves} icon="truck" subText="Planned or accepted" to="/seal/yard-moves" />
                : <FltKpiCard label="Stored 90+ days" value={n('aged')} icon="clock" subText="Check for slow stock" to={alertLink('aged')} />}
              <FltKpiCard variant="accent" label="Needs attention" value={alerts ? attentionTotal.toLocaleString() : '—'} icon="alertTriangle"
                deltaText={caps.customs ? `${n('customs_overdue')} past customs limit` : `${n('product_expired')} expired`}
                deltaTone={(caps.customs ? c('customs_overdue') : c('product_expired')) > 0 ? 'neg' : 'pos'} />
            </div>
          )}

          {facilities.length > 0 && (
            <div className="flt-facility-grid">
              {facilities.map(f => {
                const locPct = f.lots ? (f.located / f.lots) * 100 : 0;
                const allocPct = f.onHand ? (f.allocated / f.onHand) * 100 : 0;
                return (
                  <Link key={f.id} to={`/seal/lots?facility=${f.id}`} className="flt-facility-card">
                    <div className="flt-facility-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="flt-facility-code">{f.id.slice(0, 8).toUpperCase()}</div>
                        <div className="flt-facility-name">{f.name}</div>
                        <div className="flt-facility-meta">{f.lots.toLocaleString()} lots · {f.onHand.toLocaleString()} units on hand</div>
                      </div>
                      <FltRingGauge pct={locPct} size={52} strokeWidth={5} tone={locPct >= 90 ? 'success' : locPct >= 60 ? 'brand' : 'warning'} />
                    </div>
                    <FltSegmentBar pct={allocPct} label="Allocated share of on-hand" valueText={`${Math.round(allocPct)}%`} />
                    <div className="flt-facility-foot">
                      <span>{f.located}/{f.lots} lots located{f.aged ? ` · ${f.aged} aged 90+d` : ''}</span>
                      <Badge variant={f.lots - f.located > 0 ? 'warning' : 'success'}>{f.lots - f.located > 0 ? 'Putaway due' : 'Operational'}</Badge>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}

          <div className="flt-grid-main-side">
            <FltChartCard title="Stock distribution by facility" subtitle="Units on hand and allocated, per facility"
              actionLabel="All stock" actionTo="/seal/stock"
              tableColumns={[{ key: 'f', header: 'Facility' }, { key: 'l', header: 'Lots', align: 'right' }, { key: 'o', header: 'On hand', align: 'right' }, { key: 'a', header: 'Allocated', align: 'right' }]}
              tableRows={facilities.map(f => ({ f: f.name, l: f.lots, o: f.onHand.toLocaleString(), a: f.allocated.toLocaleString() }))}>
              {facilities.length === 0 ? <p className="flt-card-sub">No stock here yet. Receive stock or gate in a container to start.</p> : (
                <FltBarChart mode="grouped" primaryLabel="On hand" secondaryLabel="Allocated" secondaryColor="var(--gold, #d97706)"
                  data={facilities.slice(0, 10).map(f => ({ label: f.name, primary: f.onHand, secondary: f.allocated, tooltip: `${f.name}: ${f.onHand} on hand, ${f.allocated} allocated` }))} />
              )}
            </FltChartCard>
            <FltChartCard title="Customs status mix" subtitle="Lots in stock by customs status"
              tableColumns={[{ key: 's', header: 'Status' }, { key: 'n', header: 'Lots', align: 'right' }]}
              tableRows={customsMix.map(m => ({ s: m.label, n: m.value }))}>
              {customsMix.length === 0 ? <p className="flt-card-sub">Appears once lots are in stock.</p> : (
                <FltDonutChart slices={customsMix} centerValue={stocked.length} centerLabel="lots" size={150} singleColLegend />
              )}
            </FltChartCard>
          </div>

          <div className="flt-grid-main-side">
            <FltChartCard title="Needs attention" subtitle={alerts?.localDate ? `Each row opens exactly the records it counts. Facility local day ${alerts.localDate}.` : 'Each row opens exactly the records it counts.'}>
              {alertsError ? <Banner variant="error">Couldn&apos;t load the lot alerts, so they aren&apos;t shown. Use Refresh to try again.</Banner>
                : !alerts ? <SectionLoading label="Checking alerts…" />
                : visibleAttention.length === 0 ? <p className="flt-card-sub">Nothing needs attention right now.</p>
                : (
                  <div className="flt-alert-list">
                    {visibleAttention.map(a => (
                      <Link key={a.label} to={a.to} className={`flt-alert-item ${a.crit ? 'is-crit' : 'is-warn'}`}>
                        <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name={a.icon} size={15} /></span>
                          <span className="flt-alert-text"><span className="flt-alert-title">{a.count.toLocaleString()} {a.label}</span></span></span>
                        <Icon name="chevronRight" size={14} />
                      </Link>
                    ))}
                  </div>
                )}
            </FltChartCard>
            <FltChartCard title="Start work" subtitle="Common warehouse tasks">
              <FltQuickActions items={starts.filter(s => s.show).map(s => ({ label: s.label, to: s.to, icon: s.icon, primary: s.primary }))} />
            </FltChartCard>
          </div>

          <FltChartCard title="Stock snapshot" subtitle="Lots with stock on hand in this facility scope" actionLabel="All stock" actionTo="/seal/stock" flush>
            <DataTable columns={columns} rows={stocked.slice(0, 8)} idKey="id" compact
              empty={stocked.length === 0} emptyIcon="package" emptyTitle="No stock here yet" emptyMessage="Receive stock or gate in a container to start."
              onRowClick={r => navigate(`/seal/lots/${r.id}`)} />
          </FltChartCard>
        </div>
      )}
    </SealPage>
  );
}
