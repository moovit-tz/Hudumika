import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { fmtTime, todayIn } from '../lib/facility-time.js';
import { physicalState, type Door, type Booking } from '../lib/dock-ui.js';
import './tracking/ops.css';

interface Visit { id: string; vehicle_plate: string | null; reference: string | null; appointment_type: string; scheduled_at: string; arrived_at: string | null; docked_at: string | null; undocked_at: string | null; dock_location_id: string | null; status: string; dock_appointment_id: string | null }
interface Schedule {
  facility: { id: string; name: string; code: string; timezone: string }; date: string; dayStart: string; dayEnd: string; asOf: string;
  doors: Door[]; bookings: Booking[]; closures: { id: string; door_location_id: string | null; starts_at: string; ends_at: string; reason: string }[];
  unslottedVisits: Visit[]; onSite: Visit[];
  measures: { confirmedReservations: number; waitingTrucks: number; occupiedDoors: number; blockedDoors: number; needsReconciliation: number };
}
interface Facility { id: string; name: string; code: string; timezone: string; doors: number }


/** The HuduFreight dock schedule: doors × facility-local hours, with a list equivalent. */
export function TrackingDockSchedule() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [facilities, setFacilities] = useState<Facility[] | null>(null);
  const [facError, setFacError] = useState<string | null>(null);
  const facilityId = params.get('facility');
  const facility = facilities?.find(f => f.id === facilityId) ?? null;
  const date = params.get('date') ?? (facility ? todayIn(facility.timezone) : null);
  const mode = params.get('view') === 'list' ? 'list' : 'timeline';
  const [sched, setSched] = useState<Schedule | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) v == null ? n.delete(k) : n.set(k, v); setParams(n); };

  useEffect(() => {
    apiFetch<{ facilities: Facility[] }>('/v1/tracking/dock/facilities').then(r => {
      setFacilities(r.facilities);
      if (!facilityId && r.facilities.length) {
        const first = r.facilities.find(f => f.doors > 0) ?? r.facilities[0];
        const n = new URLSearchParams(params); n.set('facility', first.id); setParams(n, { replace: true });
      }
    }).catch(e => setFacError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!facilityId || !date) return;
    let gone = false;
    setLoading(true);
    apiFetch<Schedule>(`/v1/tracking/dock/schedule?facility=${facilityId}&date=${date}`)
      .then(r => { if (!gone) { setSched(r); setError(null); } })
      .catch(e => { if (!gone) setError(e.message); })
      .finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [facilityId, date, tick]);

  const tz = sched?.facility.timezone ?? facility?.timezone ?? 'Africa/Dar_es_Salaam';
  const dayStart = sched ? +new Date(sched.dayStart) : 0;
  const dayLen = sched ? +new Date(sched.dayEnd) - dayStart : 86400000;
  const pct = (iso: string) => Math.max(0, Math.min(100, ((+new Date(iso) - dayStart) / dayLen) * 100));
  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  const nowPct = sched && Date.now() >= dayStart && Date.now() < dayStart + dayLen ? pct(new Date().toISOString()) : null;
  const bookHref = (q: Record<string, string>) => `/tracking/dock-schedule/book?${new URLSearchParams({ facility: facilityId!, date: date!, ...q })}`;

  const listCols: TableColumn<Booking>[] = [
    { key: 'time', header: `Time (${tz})`, render: b => <span className="ops-stack"><strong>{fmtTime(b.scheduled_at, tz, date ?? undefined)}–{b.planned_end_at ? fmtTime(b.planned_end_at, tz, date ?? undefined) : '?'}</strong>
      {b.original_scheduled_at && b.original_scheduled_at !== b.scheduled_at && <span className="ops-sub">Originally {fmtTime(b.original_scheduled_at, tz, date ?? undefined)}</span>}</span> },
    { key: 'door', header: 'Door', render: b => b.door_location_id ? sched?.doors.find(d => d.id === b.door_location_id)?.code ?? '—' : <Badge variant="warning">{b.dock_number ? `Unmapped: ${b.dock_number}` : 'No door yet'}</Badge> },
    { key: 'what', header: 'Purpose', render: b => <span className="ops-stack"><span>{b.appointment_type === 'INBOUND' ? 'Inbound' : 'Outbound'}{b.requires_reefer ? ' · reefer' : ''}</span><span className="ops-sub">{[b.reference, b.plate_number, b.consignment_ref].filter(Boolean).join(' · ') || 'No reference'}</span></span> },
    { key: 'eta', header: 'Expected arrival', hideAt: 'md', render: b => b.eta_at ? <span className="ops-stack"><span>{fmtTime(b.eta_at, tz, date ?? undefined)}</span><span className="ops-sub">ETA from {b.eta_source} · updated {fmtTime(b.eta_updated_at, tz, date ?? undefined)}</span></span> : <span className="ops-muted">No ETA recorded</span> },
    { key: 'phys', header: 'Truck', render: b => { const p = physicalState(b); return <Badge variant={p.tone}>{p.label}</Badge>; } },
    { key: 'late', header: 'Risk', render: b => b.lateMinutes ? <Badge variant="error">{b.eta_at ? `ETA ${b.lateMinutes} min after slot` : `${b.lateMinutes} min past start, not arrived`}</Badge> : b.unknownDuration ? <Badge variant="warning">Duration unknown</Badge> : <span className="ops-muted">—</span> },
    { key: 'status', header: 'Booking', hideAt: 'sm', render: b => <Badge variant={b.status === 'CANCELLED' || b.status === 'COMPLETED' ? 'gray' : 'info'}>{b.status === 'COMPLETED' ? 'Released' : b.status.toLowerCase()}</Badge> },
  ];

  return (
    <div className="dock-schedule-page">
      <PageHeader crumbs={['HuduFreight', 'Warehouse', 'Dock schedule']} titlePlain="Dock" titleEm="schedule"
        subtitle={sched ? `${sched.facility.name}, ${sched.date}. Times are the facility's local time (${tz}). A booking is a plan; arrival and door occupancy come from SEAL gate events.` : 'Plan which truck uses which door, and when.'}
        actions={<>
          <Button variant="outline" onClick={() => setTick(t => t + 1)}><Icon name="refresh" size={14} /><span>Refresh</span></Button>
          {facilityId && <Button onClick={() => navigate(bookHref({}))}><Icon name="plus" size={14} /><span>Book a door</span></Button>}
        </>} />
      {facError && <Banner variant="error">Facilities couldn&apos;t load: {facError}</Banner>}
      {facilities && facilities.length === 0 && <Banner variant="info">No SEAL facilities in this workspace. Dock doors live on a SEAL facility plan; <Link to="/seal/compartments">set up a facility</Link> first.</Banner>}

      <div className="ops-toolbar">
        {facilities && facilities.length > 0 && (
          <SingleSelectFilter label="Facility" value={facilityId} onChange={v => set({ facility: v, date: null })}
            options={facilities.map(f => ({ value: f.id, label: `${f.name} (${f.doors} door${f.doors === 1 ? '' : 's'})` }))} />
        )}
        {date && <label className="ops-stack"><span className="ops-sub">Day ({tz})</span>
          <Input type="date" value={date} onChange={e => e.target.value && set({ date: e.target.value })} aria-label="Day" style={{ width: 170 }} /></label>}
        {date && <>
          <Button variant="ghost" size="sm" aria-label="Previous day" onClick={() => set({ date: new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString().slice(0, 10) })}><Icon name="chevronLeft" size={14} /></Button>
          <Button variant="ghost" size="sm" aria-label="Next day" onClick={() => set({ date: new Date(Date.parse(`${date}T12:00:00Z`) + 86400000).toISOString().slice(0, 10) })}><Icon name="chevronRight" size={14} /></Button>
          <Button variant="ghost" size="sm" onClick={() => set({ date: todayIn(tz) })}>Today</Button>
        </>}
        <div className="ops-row" role="group" aria-label="View">
          <Button variant={mode === 'timeline' ? 'default' : 'outline'} size="sm" aria-pressed={mode === 'timeline'} onClick={() => set({ view: null })}><Icon name="columns" size={14} /> Timeline</Button>
          <Button variant={mode === 'list' ? 'default' : 'outline'} size="sm" aria-pressed={mode === 'list'} onClick={() => set({ view: 'list' })}><Icon name="list" size={14} /> List</Button>
        </div>
      </div>

      {error && <Banner variant="error">The schedule couldn&apos;t load: {error}{sched ? ' Showing the last loaded schedule.' : ''}</Banner>}
      {loading && !sched && <SectionLoading label="Loading the schedule…" />}

      {sched && <>
        <MetricsRow cards={[
          { title: 'Confirmed reservations', value: String(sched.measures.confirmedReservations), icon: 'calendar', comparisonLabel: 'Live bookings with a door, this day' },
          { title: 'Trucks waiting', value: String(sched.measures.waitingTrucks), icon: 'clock', comparisonLabel: 'At the gate, not on a door (SEAL)' },
          { title: 'Doors occupied now', value: String(sched.measures.occupiedDoors), icon: 'truck', comparisonLabel: 'A truck recorded on the door (SEAL)' },
          { title: 'Doors blocked', value: String(sched.measures.blockedDoors), icon: 'alertCircle', comparisonLabel: 'Physically unusable' },
          ...(sched.measures.needsReconciliation ? [{ title: 'Need reconciling', value: String(sched.measures.needsReconciliation), icon: 'flag' as const, comparisonLabel: 'No door or no duration recorded' }] : []),
        ]} />

        {sched.doors.length === 0 ? (
          <Banner variant="info">{sched.facility.name} has no dock doors on its plan yet. Trucks can still be received at the gate in SEAL (a door can be assigned later). <Link to={`/seal/compartments/${sched.facility.id}/layout`}>Open the facility plan</Link> to add doors.</Banner>
        ) : mode === 'timeline' ? (
          <div className="dock-tl" role="region" aria-label={`Dock timeline for ${sched.facility.name}, ${sched.date}`}>
            <div className="dock-tl-inner">
              <div className="dock-tl-head">
                <div className="dock-tl-door ops-sub">Door</div>
                <div className="dock-tl-hours" aria-hidden>
                  {hours.map(h => <span key={h} className="dock-tl-hour" style={{ left: `${(h / 24) * 100}%` }}>{String(h).padStart(2, '0')}:00</span>)}
                </div>
              </div>
              {sched.doors.map(d => {
                const rows = sched.bookings.filter(b => b.door_location_id === d.id && b.status !== 'CANCELLED');
                const closures = sched.closures.filter(c => !c.door_location_id || c.door_location_id === d.id);
                return (
                  <div key={d.id} className="dock-tl-row">
                    <div className="dock-tl-door">
                      <strong>{d.code}</strong>
                      <span className="ops-sub">{[d.dock_direction && (d.dock_direction === 'both' ? 'In & out' : d.dock_direction === 'inbound' ? 'Inbound' : 'Outbound'), d.reefer_power && 'Reefer power', ...d.dock_equipment].filter(Boolean).join(' · ') || 'No capabilities recorded'}</span>
                      {d.blocked_reason ? <Badge variant="error">Blocked: {d.blocked_reason}</Badge>
                        : <Button variant="ghost" size="sm" onClick={() => navigate(bookHref({ door: d.id }))} aria-label={`Book door ${d.code}`}><Icon name="plus" size={12} /> Book</Button>}
                    </div>
                    <div className={`dock-tl-lane${d.blocked_reason ? ' dock-tl-blocked' : ''}`}>
                      {hours.map(h => <span key={h} className="dock-tl-grid" style={{ left: `${(h / 24) * 100}%` }} />)}
                      {nowPct != null && <span className="dock-tl-now" style={{ left: `${nowPct}%` }} aria-hidden />}
                      {/* Pointer shortcut: click an empty spot to book from that hour (keyboard users use "Book"). */}
                      {!d.blocked_reason && <span className="dock-tl-free" aria-hidden onClick={e => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        const h = Math.floor(((e.clientX - r.left) / r.width) * 24);
                        navigate(bookHref({ door: d.id, hour: String(Math.max(0, Math.min(23, h))) }));
                      }} />}
                      {closures.map(c => <span key={c.id} className="dock-tl-closure" title={`Closed: ${c.reason}`} style={{ left: `${pct(c.starts_at)}%`, width: `${Math.max(0.5, pct(c.ends_at) - pct(c.starts_at))}%` }} />)}
                      {rows.map(b => {
                        const end = b.planned_end_at ?? new Date(+new Date(b.scheduled_at) + 30 * 60000).toISOString();
                        const p = physicalState(b);
                        const label = `${b.appointment_type === 'INBOUND' ? 'Inbound' : 'Outbound'} ${b.reference ?? ''} ${fmtTime(b.scheduled_at, tz, sched.date)} to ${b.planned_end_at ? fmtTime(b.planned_end_at, tz, sched.date) : 'unknown end'}, ${p.label}${b.lateMinutes ? `, at risk ${b.lateMinutes} minutes late` : ''}`;
                        return (
                          <button key={b.id} type="button" className="dock-tl-block" aria-label={label} title={label}
                            data-kind={b.appointment_type === 'OUTBOUND' ? 'outbound' : 'inbound'} data-late={b.lateMinutes ? 'true' : 'false'} data-state={b.status === 'COMPLETED' || b.gate_out_at ? 'done' : 'live'}
                            style={{ left: `${pct(b.scheduled_at)}%`, width: `${Math.max(1.2, pct(end) - pct(b.scheduled_at))}%` }}
                            onClick={() => navigate(`/tracking/dock-schedule/${b.id}`)}>
                            <strong>{b.reference ?? b.plate_number ?? 'Booking'}</strong>
                            <span className="ops-sub">{fmtTime(b.scheduled_at, tz, sched.date)}{b.unknownDuration ? ' · end?' : ''}{b.requires_reefer ? ' · reefer' : ''}</span>
                            {b.docked_at && <span className="dock-tl-actual" style={{ left: `${pct(b.docked_at) - pct(b.scheduled_at)}%`, width: `${Math.max(1, pct(b.undocked_at ?? new Date().toISOString()) - pct(b.docked_at))}%` }} aria-hidden />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <DataTable columns={listCols} rows={sched.bookings} idKey="id" onRowClick={b => navigate(`/tracking/dock-schedule/${b.id}`)}
            empty={sched.bookings.length === 0} emptyIcon="calendar" emptyTitle="No bookings this day" emptyMessage="Book a door, or receive trucks at the gate in SEAL." />
        )}
        <p className="ops-sub" style={{ marginTop: 6 }}>Legend: bars are planned bookings (bar under a booking = time actually on the door); red edge = at risk of missing its slot; striped red = closed; striped amber = door blocked. Figures as of {fmtTime(sched.asOf, tz)}.</p>

        <div className="ops-grid-2">
          <SectionCard title={`On site now (${sched.onSite.length})`}>
            {sched.onSite.length === 0 ? <p className="ops-sub">No truck is recorded at this facility right now.</p> : (
              <ul className="ops-list">{sched.onSite.map(v => (
                <li key={v.id}><span className="ops-stack"><strong>{v.vehicle_plate ?? 'Plate not recorded'}</strong><span className="ops-sub">{v.reference ?? ''} · arrived {fmtTime(v.arrived_at, tz, sched.date)}{v.docked_at && !v.undocked_at ? ` · on door ${sched.doors.find(d => d.id === v.dock_location_id)?.code ?? ''}` : ' · waiting for a door'}</span></span>
                  {!v.dock_appointment_id && <Badge variant="warning">Unslotted</Badge>}<Link to={`/seal/gate-visits/${v.id}`}>Open in SEAL</Link></li>))}</ul>
            )}
          </SectionCard>
          <SectionCard title={`Gate visits with no booking (${sched.unslottedVisits.length})`}>
            {sched.unslottedVisits.length === 0 ? <p className="ops-sub">Every gate visit this day has a booking.</p> : (
              <ul className="ops-list">{sched.unslottedVisits.map(v => (
                <li key={v.id}><span className="ops-stack"><strong>{v.vehicle_plate ?? 'Plate not recorded'}</strong><span className="ops-sub">{v.appointment_type.toLowerCase()} · {v.reference ?? 'no reference'} · {fmtTime(v.scheduled_at, tz, sched.date)}</span></span>
                  <Link to={bookHref({ visit: v.id, direction: v.appointment_type })}>Book a door for it</Link></li>))}</ul>
            )}
          </SectionCard>
        </div>
        {sched.measures.needsReconciliation > 0 && (
          <SectionCard title="Needs reconciling">
            <p className="ops-sub">Older bookings recorded without a door on the plan or without a duration. They are shown as recorded; nothing has been guessed. Open one to assign a door and end time.</p>
            <ul className="ops-list">{sched.bookings.filter(b => b.unmapped || b.unknownDuration).map(b => (
              <li key={b.id}><span>{b.reference ?? 'Booking'} · {fmtTime(b.scheduled_at, tz, sched.date)} · {b.unmapped ? `door "${b.dock_number ?? 'none'}" is not on the plan` : 'no end time'}</span><Link to={`/tracking/dock-schedule/${b.id}`}>Reconcile</Link></li>))}</ul>
          </SectionCard>
        )}
      </>}
    </div>
  );
}

export default TrackingDockSchedule;
