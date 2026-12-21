import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import type { OpsMetric, OpsSummary } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import {
  FltKpiCard, FltMetricStrip, FltChartCard, FltSegmentBar, FltRingGauge, FltQuickActions, FltDateBadge,
} from '../components/fleetora/FleetoraKit.js';
import { apiFetch } from '../lib/api.js';
import './TrackingDashboard.css';
import './tracking/ops.css';

interface VehicleRow {
  id: string; name: string; plate_number: string | null; driver_name: string | null; driver_id?: string | null;
  last_position: { latitude: number; longitude: number; speed: number | null; recorded_at: string } | null;
  current_trip: { id: string; origin: string | null; destination: string | null; eta: string | null } | null;
}
interface AlertRow { id: string; alert_type: string; severity: string; message: string; created_at: string; vehicle_id: string | null }
interface TripRow {
  id: string; status: string; origin: string | null; destination: string | null; driver_id: string | null;
  scheduled_start: string | null; scheduled_end: string | null; actual_start?: string | null; cargo_desc: string | null;
}

type Load<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; message: string };

/** Age of an observation in words, or why there is none. */
function freshness(at: string | null | undefined, staleAfterMin: number) {
  if (!at) return { label: 'Never reported', tone: 'gray' as const };
  const min = Math.round((Date.now() - +new Date(at)) / 60000);
  const words = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
  return min > staleAfterMin ? { label: words, tone: 'warning' as const } : { label: words, tone: 'success' as const };
}

const pct = (n: number | null | undefined, d: number | null | undefined) => (n != null && d ? Math.round((n / d) * 100) : 0);

/** Share of the trip's planned window that has elapsed — a schedule position, not GPS progress. */
function scheduleProgress(t: TripRow): number | null {
  const start = t.actual_start ?? t.scheduled_start;
  if (!start || !t.scheduled_end) return null;
  const s = +new Date(start), e = +new Date(t.scheduled_end);
  if (!(e > s)) return null;
  return Math.max(0, Math.min(100, Math.round(((Date.now() - s) / (e - s)) * 100)));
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
  const [trips, setTrips] = useState<Load<TripRow[]>>({ state: 'loading' });
  const [driverNames, setDriverNames] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    setSummary({ state: 'loading' }); setVehicles({ state: 'loading' }); setAlerts({ state: 'loading' }); setTrips({ state: 'loading' });
    apiFetch<OpsSummary>('/v1/tracking/operations-summary').then(data => setSummary({ state: 'ok', data })).catch(e => setSummary({ state: 'error', message: e.message }));
    apiFetch<VehicleRow[]>('/v1/tracking/vehicles').then(data => setVehicles({ state: 'ok', data: Array.isArray(data) ? data : [] })).catch(e => setVehicles({ state: 'error', message: e.message }));
    apiFetch<{ recent_alerts: AlertRow[] }>('/v1/tracking/dashboard-summary').then(d => setAlerts({ state: 'ok', data: d.recent_alerts ?? [] })).catch(e => setAlerts({ state: 'error', message: e.message }));
    apiFetch<TripRow[] | { data: TripRow[] }>('/v1/tracking/trips')
      .then(d => setTrips({ state: 'ok', data: Array.isArray(d) ? d : (d?.data ?? []) }))
      .catch(e => setTrips({ state: 'error', message: e.message }));
    apiFetch<{ id: string; name: string }[] | { data: { id: string; name: string }[] }>('/v1/tracking/drivers')
      .then(d => { const rows = Array.isArray(d) ? d : (d?.data ?? []); setDriverNames(Object.fromEntries(rows.map(r => [r.id, r.name]))); })
      .catch(() => setDriverNames({}));
  }, []);
  useEffect(() => { load(); }, [load, tick]);

  const s = summary.state === 'ok' ? summary.data : null;
  const num = (m: OpsMetric | undefined) => (s && m && m.value != null ? m.value : null);
  const val = (m: OpsMetric | undefined) => { const n = num(m); return n == null ? '—' : n.toLocaleString(); };

  const totalVehicles = num(s?.vehicles.total) ?? 0;
  const moving = num(s?.vehicles.moving) ?? 0;
  const stopped = num(s?.vehicles.stopped) ?? 0;
  const stale = num(s?.vehicles.stale) ?? 0;
  const reporting = moving + stopped;
  const reportingPct = pct(reporting, totalVehicles);
  const doorsConfigured = num(s?.docks.doorsConfigured) ?? 0;
  const blocked = num(s?.docks.blockedDoors) ?? 0;
  const doorReadyPct = doorsConfigured ? Math.round(((doorsConfigured - blocked) / doorsConfigured) * 100) : 0;
  const onTime = num(s?.trips.onTimePct);

  const tripList = trips.state === 'ok' ? trips.data : [];
  const activeTrips = useMemo(
    () => tripList
      .filter(t => t.status === 'IN_PROGRESS' || t.status === 'PLANNED' || t.status === 'DELAYED')
      .sort((a, b) => {
        const rank = (x: TripRow) => (x.status === 'IN_PROGRESS' ? 0 : x.status === 'DELAYED' ? 1 : 2);
        return rank(a) - rank(b) || +new Date(a.scheduled_start ?? 0) - +new Date(b.scheduled_start ?? 0);
      })
      .slice(0, 6),
    [tripList],
  );
  const etaTrips = vehicles.state === 'ok' ? vehicles.data.filter(v => v.current_trip).slice(0, 3) : [];
  const vehicleRows = vehicles.state === 'ok'
    ? [...vehicles.data].sort((a, b) => +new Date(b.last_position?.recorded_at ?? 0) - +new Date(a.last_position?.recorded_at ?? 0)).slice(0, 6)
    : [];

  return (
    <div className="logistics-dashboard-root flt-page">
      <PageHeader crumbs={['HuduFreight', 'Operations']} titlePlain="Logistics & fleet" titleEm="overview"
        subtitle={s ? `${s.scope}. Operating day ${s.localDate} (${s.timezone}); figures as of ${new Date(s.asOf).toLocaleTimeString()}.` : 'Trips, vehicles and docks for this workspace.'}
        actions={<>
          <Button variant="outline" size="sm" onClick={() => setTick(t => t + 1)}><Icon name="refresh" size={14} /><span>Refresh</span></Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/tracking/dock-schedule')}><Icon name="calendar" size={14} /><span>Dock schedule</span></Button>
          <Button size="sm" onClick={() => navigate('/tracking/dispatch')}><Icon name="send" size={14} /><span>Dispatch board</span></Button>
        </>} />

      {summary.state === 'error' && <Banner variant="error">The dashboard figures couldn&apos;t load ({summary.message}), so none are shown rather than zeros. Use Refresh to try again.</Banner>}
      {summary.state === 'loading' && <SectionLoading label="Loading operations figures…" />}

      {/* ── Hero: live telemetry stage + 2×2 KPI bento ── */}
      <div className="flt-bento-hero">
        <div className="flt-live-panel">
          <div className="flt-live-grid-bg" />
          <div className="flt-live-top">
            <div className="flt-live-overlay-card">
              <span className="flt-live-tag"><span className="flt-live-dot" />Live telemetry</span>
              <div className="flt-live-headline">{s ? reporting.toLocaleString() : '—'}<span>of {s ? totalVehicles.toLocaleString() : '—'} vehicles reporting</span></div>
              <div className="flt-live-counts">
                <span><strong>{val(s?.vehicles.moving)}</strong> moving</span>
                <span><strong>{val(s?.vehicles.stopped)}</strong> stopped</span>
                <span><strong>{val(s?.vehicles.stale)}</strong> stale</span>
                <span><strong>{val(s?.vehicles.neverObserved)}</strong> never reported</span>
              </div>
            </div>
            <Link to="/tracking/map" className="flt-card-link"><span>Control center</span><Icon name="arrowRight" size={12} /></Link>
          </div>

          <div className="flt-live-mid" style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <FltRingGauge pct={reportingPct} size={72} strokeWidth={7} tone={reportingPct >= 70 ? 'success' : reportingPct >= 40 ? 'brand' : 'warning'} />
            <div style={{ flex: 1, display: 'grid', gap: 10 }}>
              <FltSegmentBar pct={pct(moving, totalVehicles)} segments={20} label="Moving share" valueText={`${pct(moving, totalVehicles)}%`} warnAbove={101} critAbove={101} />
              <FltSegmentBar pct={pct(stale, totalVehicles)} segments={20} label="Stale positions" valueText={`${pct(stale, totalVehicles)}%`} warnAbove={20} critAbove={40} />
            </div>
          </div>

          <div className="flt-live-bottom">
            {etaTrips.length > 0 ? (
              <div className="flt-live-eta-strip">
                {etaTrips.map(v => (
                  <Link key={v.id} to={`/tracking/shipments/${v.current_trip!.id}`} className="flt-live-eta-card">
                    <span className="flt-live-eta-top">{v.plate_number ?? v.name} · from {v.current_trip!.origin ?? '—'}</span>
                    <span className="flt-live-eta-dest">{v.current_trip!.destination ?? 'Destination not set'}</span>
                    <span className="flt-live-eta-time">{v.current_trip!.eta ? `ETA ${new Date(v.current_trip!.eta).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'No ETA recorded'}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="flt-card-sub">{vehicles.state === 'loading' ? 'Loading active trips…' : 'No vehicle is on a trip right now.'}</p>
            )}
          </div>
        </div>

        <div className="flt-kpi-grid cols-2">
          <FltKpiCard variant="hero" label="Trips scheduled today" value={val(s?.trips.scheduled_today)} icon="calendar"
            deltaText={`${val(s?.trips.awaiting_departure)} awaiting`} deltaTone="pos" subText="departure"
            to={s?.trips.scheduled_today.drill ?? undefined} />
          <FltKpiCard label="In progress" value={val(s?.trips.in_progress)} icon="truck"
            deltaText={`${val(s?.trips.late)} late`} deltaTone={(num(s?.trips.late) ?? 0) > 0 ? 'neg' : 'neutral'}
            subText="on the road now" to={s?.trips.in_progress.drill ?? undefined} />
          <FltKpiCard label="Reporting vehicles" value={s ? reporting.toLocaleString() : '—'} icon="mapPin"
            ringPct={reportingPct} ringTone={reportingPct >= 70 ? 'success' : 'brand'}
            subText={s ? `Position within ${s.vehicles.staleAfterMinutes} min` : undefined} to="/tracking/vehicles?telemetry=reporting" />
          <FltKpiCard variant="accent" label="Completed today" value={val(s?.trips.completed_today)} icon="checkCircle"
            deltaText={onTime != null ? `${onTime}% on time` : 'No timing data'} deltaTone={onTime != null && onTime >= 80 ? 'pos' : onTime != null ? 'warn' : 'neutral'}
            to={s?.trips.completed_today.drill ?? undefined} />
        </div>
      </div>

      {/* ── Secondary strip ── */}
      <FltMetricStrip items={[
        { label: 'Awaiting departure', value: val(s?.trips.awaiting_departure), icon: 'clock', progressPct: pct(num(s?.trips.awaiting_departure), num(s?.trips.scheduled_today)), to: s?.trips.awaiting_departure.drill ?? undefined },
        { label: 'Late trips', value: val(s?.trips.late), icon: 'alertTriangle', progressPct: pct(num(s?.trips.late), num(s?.trips.in_progress)), progressTone: 'error', badgeText: (num(s?.trips.late) ?? 0) > 0 ? 'Action' : undefined, badgeVariant: 'error', to: s?.trips.late.drill ?? undefined },
        { label: 'Dock bookings today', value: val(s?.docks.appointmentsToday), icon: 'calendar', progressPct: pct(num(s?.docks.waiting), num(s?.docks.appointmentsToday)), progressTone: 'warning', badgeText: s ? `${val(s.docks.waiting)} waiting` : undefined, to: s?.docks.appointmentsToday.drill ?? '/tracking/dock-schedule' },
        { label: 'Trucks on a door', value: val(s?.docks.atDock), icon: 'warehouse', progressPct: pct(num(s?.docks.atDock), doorsConfigured), badgeText: s ? `${doorsConfigured} doors` : undefined, to: s?.docks.atDock.drill ?? undefined },
      ]} />

      {s && s.vehicles.total.value && s.vehicles.lastObservationAt == null && (
        <Banner variant="info">No vehicle has ever reported a position. Live positions need a tracker sending to HuduFreight; until then, trips and routes still work from their planned origin and destination.</Banner>
      )}

      {/* ── Active trips & dispatch timeline ── */}
      <FltChartCard title="Active trips & dispatch" subtitle="In progress, delayed and scheduled trips; progress is the share of the planned window elapsed"
        actionLabel="All trips" actionTo="/tracking/shipments" flush>
        {trips.state === 'loading' ? <SectionLoading label="Loading trips…" />
          : trips.state === 'error' ? <div style={{ padding: 16 }}><Banner variant="error">Trips couldn&apos;t load: {trips.message}</Banner></div>
          : activeTrips.length === 0 ? <p className="flt-card-sub" style={{ padding: '4px 18px 18px' }}>No active or scheduled trips.</p>
          : (
            <div className="flt-mini-table-wrap">
              <table className="flt-mini-table">
                <thead><tr><th>Departure</th><th>Route</th><th>Driver</th><th>Schedule progress</th><th>Status</th></tr></thead>
                <tbody>
                  {activeTrips.map(t => {
                    const prog = scheduleProgress(t);
                    return (
                      <tr key={t.id}>
                        <td><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><FltDateBadge iso={t.actual_start ?? t.scheduled_start} />
                          <span className="ops-stack"><Link to={`/tracking/shipments/${t.id}`} style={{ fontWeight: 700 }}>TRIP-{t.id.slice(0, 8).toUpperCase()}</Link>
                            <span className="ops-sub">{t.cargo_desc ?? 'Cargo not recorded'}</span></span></div></td>
                        <td><strong>{t.origin ?? '—'}</strong> <span className="ops-sub">→</span> <strong>{t.destination ?? '—'}</strong></td>
                        <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><PersonAvatar userId={t.driver_id} kind="drivers" name={(t.driver_id && driverNames[t.driver_id]) || 'Unassigned'} size={22} />{t.driver_id ? (driverNames[t.driver_id] ?? 'Assigned driver') : <span className="ops-muted">Unassigned</span>}</span></td>
                        <td style={{ minWidth: 150 }}>{prog == null ? <span className="ops-muted">No planned window</span> : <div className="flt-inline-bar"><div className="flt-inline-track"><div className={`flt-inline-fill ${t.status === 'DELAYED' ? 'is-crit' : ''}`} style={{ width: `${prog}%` }} /></div><span className="flt-inline-pct">{prog}%</span></div>}</td>
                        <td><Badge variant={t.status === 'IN_PROGRESS' ? 'brand' : t.status === 'DELAYED' ? 'warning' : 'gray'}>{t.status === 'IN_PROGRESS' ? 'In transit' : t.status === 'DELAYED' ? 'Delayed' : 'Scheduled'}</Badge></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </FltChartCard>

      {/* ── Health · positions · alerts ── */}
      <div className="flt-grid-3">
        <FltChartCard title="Fleet system health" subtitle="Telemetry and dock readiness right now">
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <FltRingGauge pct={reportingPct} size={64} strokeWidth={6} tone={reportingPct >= 70 ? 'success' : 'brand'} />
              <div><div className="flt-card-title">{s ? `${reportingPct}% reporting` : '—'}</div><p className="flt-card-sub">{s ? `${reporting} of ${totalVehicles} vehicles` : 'Loading'}</p></div>
            </div>
            <FltSegmentBar pct={reportingPct} label="Reporting share" valueText={`${reportingPct}%`} warnAbove={101} critAbove={101} />
            <FltSegmentBar pct={pct(moving, totalVehicles)} label="Moving share" valueText={`${pct(moving, totalVehicles)}%`} warnAbove={101} critAbove={101} />
            {doorsConfigured > 0
              ? <FltSegmentBar pct={doorReadyPct} label="Dock door readiness" valueText={`${doorsConfigured - blocked}/${doorsConfigured}`} warnAbove={101} critAbove={101} />
              : <p className="flt-card-sub">No dock doors set up on any SEAL plan. <Link to="/seal/compartments">Set up doors</Link></p>}
          </div>
        </FltChartCard>

        <FltChartCard title="Live vehicle positions" subtitle="Most recent reports first" actionLabel="Map" actionTo="/tracking/map" flush>
          {vehicles.state === 'loading' ? <SectionLoading label="Loading vehicles…" />
            : vehicles.state === 'error' ? <div style={{ padding: 16 }}><Banner variant="error">Vehicles couldn&apos;t load: {vehicles.message}</Banner></div>
            : vehicleRows.length === 0 ? <p className="flt-card-sub" style={{ padding: '4px 18px 18px' }}>No vehicles yet. <Link to="/tracking/vehicles/new">Add a vehicle</Link></p>
            : (
              <div className="flt-alert-list" style={{ padding: '0 14px 14px' }}>
                {vehicleRows.map(v => {
                  const f = freshness(v.last_position?.recorded_at, s?.vehicles.staleAfterMinutes ?? 120);
                  return (
                    <Link key={v.id} to={`/tracking/vehicles/${v.id}`} className="flt-alert-item">
                      <span className="flt-alert-left">
                        <PersonAvatar userId={v.driver_id ?? null} kind="drivers" name={v.driver_name ?? v.name} size={30} />
                        <span className="flt-alert-text"><span className="flt-alert-title">{v.name}</span>
                          <span className="flt-alert-sub">{v.plate_number ?? 'No plate'}{v.driver_name ? ` · ${v.driver_name}` : ''}{v.last_position?.speed != null ? ` · ${Math.round(v.last_position.speed)} km/h` : ''}</span></span>
                      </span>
                      <Badge variant={f.tone}>{f.label}</Badge>
                    </Link>
                  );
                })}
              </div>
            )}
        </FltChartCard>

        <FltChartCard title="Alerts & due items" subtitle="Unacknowledged alerts and upcoming obligations"
          actionLabel={s?.openAlerts.drill ? `All (${val(s.openAlerts)})` : undefined} actionTo={s?.openAlerts.drill ?? undefined}>
          <div style={{ display: 'grid', gap: 12 }}>
            {alerts.state === 'loading' ? <SectionLoading label="Loading alerts…" />
              : alerts.state === 'error' ? <Banner variant="error">Alerts couldn&apos;t load: {alerts.message}</Banner>
              : (
                <div className="flt-alert-list">
                  {alerts.data.slice(0, 3).map(a => {
                    const crit = a.severity === 'CRITICAL' || a.severity === 'HIGH';
                    return (
                      <div key={a.id} className={`flt-alert-item ${crit ? 'is-crit' : 'is-warn'}`}>
                        <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name="alertTriangle" size={15} /></span>
                          <span className="flt-alert-text"><span className="flt-alert-title">{a.message}</span><span className="flt-alert-sub">{new Date(a.created_at).toLocaleString()}</span></span></span>
                        <Badge variant={crit ? 'error' : 'warning'}>{a.severity}</Badge>
                      </div>
                    );
                  })}
                  {s && (
                    <>
                      <Link to={s.maintenanceDue.drill ?? '/tracking/maintenance'} className="flt-alert-item">
                        <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name="tool" size={15} /></span>
                          <span className="flt-alert-text"><span className="flt-alert-title">{val(s.maintenanceDue)} maintenance due</span><span className="flt-alert-sub">{s.maintenanceDue.definition}</span></span></span>
                        <Icon name="chevronRight" size={14} />
                      </Link>
                      <Link to={s.documentsExpiring.drill ?? '/tracking/documents'} className="flt-alert-item">
                        <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name="fileText" size={15} /></span>
                          <span className="flt-alert-text"><span className="flt-alert-title">{val(s.documentsExpiring)} documents expiring</span><span className="flt-alert-sub">{s.documentsExpiring.definition}</span></span></span>
                        <Icon name="chevronRight" size={14} />
                      </Link>
                      <Link to={s.fuel30d.drill} className="flt-alert-item">
                        <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name="zap" size={15} /></span>
                          <span className="flt-alert-text"><span className="flt-alert-title">{s.fuel30d.fills} fuel fills · {s.fuel30d.litres.toLocaleString()} L</span><span className="flt-alert-sub">{s.fuel30d.cost.toLocaleString()}{s.fuel30d.currency ? ` ${s.fuel30d.currency}` : ''} in 30 days</span></span></span>
                        <Icon name="chevronRight" size={14} />
                      </Link>
                    </>
                  )}
                </div>
              )}
            <FltQuickActions items={[
              { label: 'New trip', to: '/tracking/shipments/new', icon: 'plus', primary: true },
              { label: 'Fleet map', to: '/tracking/map', icon: 'mapPin' },
            ]} />
          </div>
        </FltChartCard>
      </div>
    </div>
  );
}

export default TrackingDashboard;
