import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { zonedToIso, isoToZonedInput, fmtTime, todayIn } from '../lib/facility-time.js';
import { postWithDetails, type Door, type ConflictDetails } from '../lib/dock-ui.js';
import './tracking/ops.css';

interface Trip { id: string; origin: string | null; destination: string | null; status: string; requires_reefer?: boolean; scheduled_start: string | null; vehicle_id: string; shipment_ref?: string | null }


/** Book a door: facility, door and interval can arrive prefilled from the timeline or the SEAL plan. */
export function TrackingDockBook() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const facilityId = params.get('facility');
  const [fac, setFac] = useState<{ id: string; name: string; timezone: string } | null>(null);
  const [doors, setDoors] = useState<Door[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const tz = fac?.timezone ?? 'Africa/Dar_es_Salaam';
  const date = params.get('date');
  const [doorId, setDoorId] = useState<string | null>(params.get('door'));
  const [direction, setDirection] = useState<'INBOUND' | 'OUTBOUND'>(params.get('direction') === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('60');
  const [tripId, setTripId] = useState<string | null>(params.get('trip'));
  const [reefer, setReefer] = useState(false);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictDetails | null>(null);
  const requestKey = useRef(crypto.randomUUID());
  const visitId = params.get('visit');

  useEffect(() => {
    if (!facilityId) return;
    Promise.all([
      apiFetch<{ facilities: { id: string; name: string; timezone: string }[] }>('/v1/tracking/dock/facilities'),
      apiFetch<{ doors: Door[] }>(`/v1/tracking/dock/schedule?facility=${facilityId}&date=${date ?? new Date().toISOString().slice(0, 10)}`),
      apiFetch<Trip[]>('/v1/tracking/trips'),
    ]).then(([f, s, t]) => {
      const me = f.facilities.find(x => x.id === facilityId) ?? null;
      setFac(me); setDoors(s.doors); setTrips(t.filter(x => ['PLANNED', 'IN_PROGRESS'].includes(x.status)));
      const z = me?.timezone ?? 'Africa/Dar_es_Salaam';
      const hour = params.get('hour');
      const d = date ?? todayIn(z);
      if (hour != null) setStart(`${d}T${String(hour).padStart(2, '0')}:00`);
      else { const now = new Date(Math.ceil(Date.now() / 1800000) * 1800000).toISOString(); setStart(d === todayIn(z) ? isoToZonedInput(now, z) : `${d}T08:00`); }
    }).catch(e => setLoadError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facilityId]);

  const trip = trips.find(t => t.id === tripId);
  const needsReefer = reefer || !!trip?.requires_reefer;
  const door = doors.find(d => d.id === doorId);
  const doorIssue = useMemo(() => {
    if (!door) return null;
    if (door.blocked_reason) return `Blocked: ${door.blocked_reason}`;
    if (door.dock_direction === 'inbound' && direction === 'OUTBOUND') return 'This door is for inbound loads only';
    if (door.dock_direction === 'outbound' && direction === 'INBOUND') return 'This door is for outbound loads only';
    if (needsReefer && !door.reefer_power) return 'No reefer power recorded for this door';
    return null;
  }, [door, direction, needsReefer]);

  async function submit() {
    setError(null); setConflict(null);
    const mins = Number(duration);
    if (!start) return setError('Choose a start time');
    if (!Number.isInteger(mins) || mins < 5 || mins > 1440) return setError('Duration must be 5 minutes to 24 hours');
    setBusy(true);
    const r = await postWithDetails<{ appointment: { id: string } }>('/v1/tracking/dock/appointments', {
      request_key: requestKey.current, facility_id: facilityId, door_id: doorId, start: zonedToIso(start, tz), duration_minutes: mins, direction,
      trip_id: tripId, gate_visit_id: visitId, requires_reefer: needsReefer, reference: reference.trim() || null, notes: notes.trim() || null,
    });
    setBusy(false);
    if (r.ok) { navigate(`/tracking/dock-schedule/${r.data.appointment.id}`); return; }
    setError(r.error);
    if (r.details) setConflict(r.details);
    // A refused booking created nothing; a fresh key lets the corrected request through.
    requestKey.current = crypto.randomUUID();
  }

  if (!facilityId) return <div><PageHeader crumbs={['HuduFreight', 'Dock schedule']} titlePlain="Book a" titleEm="door" /><Banner variant="info">Choose a facility on the <Link to="/tracking/dock-schedule">dock schedule</Link> first.</Banner></div>;
  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Dock schedule', 'Book']} titlePlain="Book a" titleEm="door"
        subtitle={fac ? `${fac.name}. Times are the facility's local time (${tz}). Booking reserves the door; it does not record the truck arriving.` : undefined}
        actions={<Button variant="outline" onClick={() => navigate(`/tracking/dock-schedule?facility=${facilityId}${date ? `&date=${date}` : ''}`)}><Icon name="arrowLeft" size={14} /><span>Schedule</span></Button>} />
      {loadError && <Banner variant="error">{loadError}</Banner>}
      {!fac && !loadError ? <SectionLoading label="Loading the facility…" /> : (
        <div className="ops-grid-2">
          <div className="ops-panel" style={{ display: 'grid', gap: 14 }}>
            {visitId && <div className="ops-note">This booking will be linked to the gate visit you came from.</div>}
            <SingleSelectFilter label="Door" value={doorId} onChange={setDoorId}
              options={doors.map(d => ({ value: d.id, label: `${d.code}${d.blocked_reason ? ' (blocked)' : ''}${d.reefer_power ? ' · reefer' : ''}${d.dock_direction && d.dock_direction !== 'both' ? ` · ${d.dock_direction} only` : ''}` }))} />
            {doors.length === 0 && <p className="ops-sub">No doors on this facility&apos;s plan. You can still book without a door and assign one later.</p>}
            {!doorId && doors.length > 0 && <p className="ops-sub">No door chosen: the booking holds the time; assign a door later.</p>}
            {doorIssue && <Banner variant="warning">{doorIssue}</Banner>}
            <div className="ops-row" role="radiogroup" aria-label="Purpose">
              {(['INBOUND', 'OUTBOUND'] as const).map(d => <Button key={d} type="button" variant={direction === d ? 'default' : 'outline'} aria-pressed={direction === d} onClick={() => setDirection(d)}>{d === 'INBOUND' ? 'Inbound (unloading)' : 'Outbound (loading)'}</Button>)}
            </div>
            <div className="ops-row">
              <div className="ops-stack"><Label htmlFor="db-start">Start ({tz})</Label><Input id="db-start" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></div>
              <div className="ops-stack"><Label htmlFor="db-dur">Expected duration (minutes)</Label><Input id="db-dur" type="number" min={5} max={1440} step={5} value={duration} onChange={e => setDuration(e.target.value)} style={{ width: 140 }} /></div>
            </div>
            {start && Number(duration) > 0 && <p className="ops-sub">Ends {fmtTime(new Date(+new Date(zonedToIso(start, tz)) + Number(duration) * 60000).toISOString(), tz, start.slice(0, 10))} facility time. The next booking can start exactly when this one ends.</p>}
            <SingleSelectFilter label="Trip (optional)" value={tripId} onChange={setTripId}
              options={trips.map(t => ({ value: t.id, label: `${t.shipment_ref ?? t.id.slice(0, 8)} · ${t.origin ?? '?'} → ${t.destination ?? '?'}${t.requires_reefer ? ' · reefer' : ''}` }))} />
            <label className="ops-row"><Checkbox checked={needsReefer} disabled={!!trip?.requires_reefer} onCheckedChange={v => setReefer(v === true)} /> Needs reefer power{trip?.requires_reefer ? ' (the trip carries temperature-controlled cargo)' : ''}</label>
            <div className="ops-stack"><Label htmlFor="db-ref">Reference</Label><Input id="db-ref" value={reference} onChange={e => setReference(e.target.value)} placeholder="e.g. PO, BL or consignment number" /></div>
            <div className="ops-stack"><Label htmlFor="db-notes">Notes</Label><Input id="db-notes" value={notes} onChange={e => setNotes(e.target.value)} /></div>
            {error && <Banner variant="error">{error}</Banner>}
            <Button onClick={submit} disabled={busy || !!doorIssue}>{busy ? 'Booking…' : 'Book'}</Button>
          </div>
          <div className="ops-panel" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
            <h2 className="ops-h" style={{ marginTop: 0 }}>{conflict?.alternatives ? 'Still possible' : 'Before you book'}</h2>
            {!conflict && <p className="ops-sub">The server checks the door, closures, direction and reefer power when you book, and refuses an overlap even if someone books the same door a moment earlier. If that happens, the free alternatives appear here.</p>}
            {conflict?.clashes && conflict.clashes.length > 0 && <div><strong>Clashes with</strong><ul className="ops-list">{conflict.clashes.map((c, i) => <li key={i}><span>{c.label}</span><span className="ops-sub">{fmtTime(c.start, tz, start.slice(0, 10))}–{fmtTime(c.end, tz, start.slice(0, 10))}</span></li>)}</ul></div>}
            {conflict?.closures && <ul className="ops-list">{conflict.closures.map((c, i) => <li key={i}><span>Closed: {c.reason}</span><span className="ops-sub">{fmtTime(c.start, tz)}–{fmtTime(c.end, tz)}</span></li>)}</ul>}
            {conflict?.alternatives && (conflict.alternatives.length === 0 ? <p className="ops-sub">No eligible door is free for that length in the next 12 hours.</p> : (
              <ul className="ops-list">{conflict.alternatives.map(a => (
                <li key={`${a.doorId}-${a.start}`}>
                  <span className="ops-stack"><strong>Door {a.doorCode}</strong><span className="ops-sub">{fmtTime(a.start, tz, start.slice(0, 10))}–{fmtTime(a.end, tz, start.slice(0, 10))}{a.waitMinutes > 0 ? ` · ${a.waitMinutes} min later than asked` : ' · as asked'}{a.reeferPower ? ' · reefer power' : ''}</span></span>
                  <Button size="sm" variant="outline" onClick={() => { setDoorId(a.doorId); setStart(isoToZonedInput(a.start, tz)); setConflict(null); setError(null); }}>Use this</Button>
                </li>))}</ul>
            ))}
            {door && <><h3 className="ops-h">Door {door.code}</h3><p className="ops-sub">{[door.zone_name, door.dock_direction && `${door.dock_direction}`, door.reefer_power ? 'reefer power' : 'no reefer power recorded', ...door.dock_equipment].filter(Boolean).join(' · ')}</p></>}
            {trip && <Badge variant="info">Trip {trip.origin ?? '?'} → {trip.destination ?? '?'}</Badge>}
          </div>
        </div>
      )}
    </div>
  );
}

export default TrackingDockBook;
