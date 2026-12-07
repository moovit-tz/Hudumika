import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import type { OpsMetric, OpsSummary } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { MetricsRow, type MetricCardProps } from '../components/MetricCard.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { apiFetch } from '../lib/api.js';
import './TrackingDashboard.css';
import './tracking/ops.css';

interface VehicleRow {
  id: string; name: string; plate_number: string | null; driver_name: string | null;
  last_position: { latitude: number; longitude: number; speed: number | null; recorded_at: string } | null;
  current_trip: { id: string; origin: string | null; destination: string | null; eta: string | null } | null;
}
interface AlertRow { id: string; alert_type: string; severity: string; message: string; created_at: string; vehicle_id: string | null }

type Load<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; message: string };

/** Age of an observation in words, or why there is none. */
function freshness(at: string | null | undefined, staleAfterMin: number) {
  if (!at) return { label: 'No position ever received', tone: 'gray' as const };
  const min = Math.round((Date.now() - +new Date(at)) / 60000);
  const words = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
  return min > staleAfterMin ? { label: `Last seen ${words}`, tone: 'warning' as const } : { label: `Reported ${words}`, tone: 'success' as const };
}

/**
 * HuduFreight operations overview. Every figure comes from /v1/tracking/operations-summary, which
 * states its definition, scope, period and the register that lists the same records. While a
 * figure is loading or its request failed it shows "—" with a reason, never a zero.
 */
export function TrackingDashboard() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<Load<OpsSummary>>({ state: 'loading' });
  const [vehicles, setVehicles] = useState<Load<VehicleRow[]>>({ state: 'loading' });
  const [alerts, setAlerts] = useState<Load<AlertRow[]>>({ state: 'loading' });
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    setSummary({ state: 'loading' }); setVehicles({ state: 'loading' }); setAlerts({ state: 'loading' });
    apiFetch<OpsSummary>('/v1/tracking/operations-summary').then(data => setSummary({ state: 'ok', data })).catch(e => setSummary({ state: 'error', message: e.message }));
    apiFetch<VehicleRow[]>('/v1/tracking/vehicles').then(data => setVehicles({ state: 'ok', data })).catch(e => setVehicles({ state: 'error', message: e.message }));
    apiFetch<{ recent_alerts: AlertRow[] }>('/v1/tracking/dashboard-summary').then(d => setAlerts({ state: 'ok', data: d.recent_alerts ?? [] })).catch(e => setAlerts({ state: 'error', message: e.message }));
  }, []);
  useEffect(() => { load(); }, [load, tick]);

  const s = summary.state === 'ok' ? summary.data : null;
  const val = (m: OpsMetric | undefined) => (s && m && m.value != null ? String(m.value) : '—');
  const card = (title: string, m: OpsMetric | undefined, icon: MetricCardProps['icon'], extra: Partial<MetricCardProps> = {}): MetricCardProps => ({
    title, value: val(m), icon, comparisonLabel: m?.definition, onClick: m?.drill ? () => navigate(m.drill!) : undefined, ...extra,
  });

  const tripCards: MetricCardProps[] = [
    card('Trips scheduled today', s?.trips.scheduled_today, 'calendar', { emphasis: 'primary' }),
    card('Awaiting departure', s?.trips.awaiting_departure, 'clock'),
    card('In progress', s?.trips.in_progress, 'truck'),
    card('Late', s?.trips.late, 'alertTriangle'),
    card('Completed today', s?.trips.completed_today, 'checkCircle', s?.trips.onTimePct.value != null ? { sub1Label: 'On time', sub1Value: `${s.trips.onTimePct.value}%` } : {}),
  ];
  const fleetCards: MetricCardProps[] = [
    card('Vehicles', s?.vehicles.total, 'truck'),
    card('Reporting now', s ? { ...s.vehicles.moving, value: (s.vehicles.moving.value ?? 0) + (s.vehicles.stopped.value ?? 0), definition: `Position within ${s.vehicles.staleAfterMinutes} min (${s.vehicles.moving.value} moving, ${s.vehicles.stopped.value} stopped)`, drill: '/tracking/vehicles?telemetry=reporting' } : undefined, 'mapPin'),
    card('Position stale', s?.vehicles.stale, 'eyeOff'),
    card('Never reported', s?.vehicles.neverObserved, 'helpCircle'),
  ];
  const dockCards: MetricCardProps[] = [
    card('Dock bookings today', s?.docks.appointmentsToday, 'calendar'),
    card('Trucks waiting', s?.docks.waiting, 'clock'),
    card('On a door now', s?.docks.atDock, 'truck'),
    card('Doors blocked', s?.docks.blockedDoors, 'alertCircle', s ? { sub1Label: 'Doors on plans', sub1Value: String(s.docks.doorsConfigured.value ?? 0) } : {}),
  ];

  const vCols: TableColumn<VehicleRow>[] = [
    { key: 'v', header: 'Vehicle', render: v => <span className="ops-stack"><Link to={`/tracking/vehicles/${v.id}`}>{v.name}</Link><span className="ops-sub">{v.plate_number ?? 'No plate'}{v.driver_name ? ` · ${v.driver_name}` : ''}</span></span> },
    { key: 'pos', header: 'Position', render: v => {
      const f = freshness(v.last_position?.recorded_at, s?.vehicles.staleAfterMinutes ?? 120);
      return <span className="ops-stack"><Badge variant={f.tone === 'success' ? 'success' : f.tone === 'warning' ? 'warning' : 'gray'}>{f.label}</Badge>
        {v.last_position && <span className="ops-sub">{v.last_position.latitude.toFixed(4)}, {v.last_position.longitude.toFixed(4)}{v.last_position.speed != null ? ` · ${Math.round(v.last_position.speed)} km/h` : ''}</span>}</span>;
    } },
    { key: 'trip', header: 'Current trip', hideAt: 'md', render: v => v.current_trip ? <Link to={`/tracking/shipments/${v.current_trip.id}`}>{v.current_trip.origin ?? '—'} → {v.current_trip.destination ?? '—'}</Link> : <span className="ops-muted">None in progress</span> },
  ];

  return (
    <div className="logistics-dashboard-root">
      <PageHeader crumbs={['HuduFreight', 'Operations']} titlePlain="Logistics & fleet" titleEm="overview"
        subtitle={s ? `${s.scope}. Operating day ${s.localDate} (${s.timezone}); figures as of ${new Date(s.asOf).toLocaleTimeString()}.` : 'Trips, vehicles and docks for this workspace.'}
        actions={<>
          <Button variant="outline" size="sm" onClick={() => setTick(t => t + 1)}><Icon name="refresh" size={14} /><span>Refresh</span></Button>
          <Button size="sm" onClick={() => navigate('/tracking/dispatch')}><Icon name="send" size={14} /><span>Dispatch board</span></Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/tracking/dock-schedule')}><Icon name="calendar" size={14} /><span>Dock schedule</span></Button>
        </>} />

      {summary.state === 'error' && <Banner variant="error">The dashboard figures couldn&apos;t load ({summary.message}), so none are shown rather than zeros. Use Refresh to try again.</Banner>}
      {summary.state === 'loading' && <SectionLoading label="Loading operations figures…" />}

      <h2 className="ops-h">Trips</h2>
      <MetricsRow cards={tripCards} />
      <h2 className="ops-h">Fleet telemetry</h2>
      <MetricsRow cards={fleetCards} />
      {s && s.vehicles.total.value && s.vehicles.lastObservationAt == null && (
        <Banner variant="info">No vehicle has ever reported a position. Live positions need a tracker sending to HuduFreight; until then, trips and routes still work from their planned origin and destination.</Banner>
      )}
      <h2 className="ops-h">Docks</h2>
      <MetricsRow cards={dockCards} />
      {s && s.docks.doorsConfigured.value === 0 && <Banner variant="info">No dock doors are set up on any SEAL facility plan yet, so dock figures are zero because there is nothing to book, not because docks are idle. <Link to="/seal/compartments">Set up doors</Link>.</Banner>}

      <div className="ops-grid-2" style={{ marginTop: 16 }}>
        <SectionCard title="Where vehicles are" action={<Link to="/tracking/map">Open map</Link>} padded={false}>
          {vehicles.state === 'loading' ? <SectionLoading label="Loading vehicles…" />
            : vehicles.state === 'error' ? <div style={{ padding: 16 }}><Banner variant="error">Vehicles couldn&apos;t load: {vehicles.message}</Banner></div>
            : <DataTable columns={vCols} rows={vehicles.data} idKey="id" compact pageSize={8} empty={vehicles.data.length === 0} emptyIcon="truck" emptyTitle="No vehicles yet" emptyMessage="Add a vehicle to start tracking." />}
        </SectionCard>
        <SectionCard title="Unacknowledged alerts" action={s?.openAlerts.drill ? <Link to={s.openAlerts.drill}>All alerts ({val(s.openAlerts)})</Link> : undefined}>
          {alerts.state === 'loading' ? <SectionLoading label="Loading alerts…" />
            : alerts.state === 'error' ? <Banner variant="error">Alerts couldn&apos;t load: {alerts.message}</Banner>
            : alerts.data.length === 0 ? <p className="ops-sub">No unacknowledged alerts.</p>
            : <ul className="ops-list">{alerts.data.map(a => (
                <li key={a.id}><span className="ops-row"><Badge variant={a.severity === 'CRITICAL' || a.severity === 'HIGH' ? 'error' : 'warning'}>{a.severity}</Badge><span>{a.message}</span></span>
                  <span className="ops-sub">{new Date(a.created_at).toLocaleString()}</span></li>))}</ul>}
        </SectionCard>
      </div>

      {s && (
        <SectionCard title="Also due" collapsible>
          <ul className="ops-list">
            <li><span><strong>{val(s.maintenanceDue)}</strong> {s.maintenanceDue.definition.toLowerCase()}</span><Link to={s.maintenanceDue.drill!}>Open</Link></li>
            <li><span><strong>{val(s.documentsExpiring)}</strong> {s.documentsExpiring.definition.toLowerCase()}</span><Link to={s.documentsExpiring.drill!}>Open</Link></li>
            <li><span><strong>{s.fuel30d.fills}</strong> fuel fills, {s.fuel30d.litres.toLocaleString()} L, {s.fuel30d.cost.toLocaleString()}{s.fuel30d.currency ? ` ${s.fuel30d.currency}` : ''} in 30 days. <span className="ops-sub">{s.fuel30d.definition}</span></span><Link to={s.fuel30d.drill}>Open</Link></li>
          </ul>
        </SectionCard>
      )}
    </div>
  );
}

export default TrackingDashboard;
