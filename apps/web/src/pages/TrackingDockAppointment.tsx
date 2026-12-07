import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { fmtDateTime, isoToZonedInput, zonedToIso, minutesBetween } from '../lib/facility-time.js';
import { postWithDetails, physicalState, type ConflictDetails, type Door } from '../lib/dock-ui.js';
import './tracking/ops.css';

interface Detail {
  appointment: { id: string; compartment_id: string | null; door_location_id: string | null; appointment_type: 'INBOUND' | 'OUTBOUND'; scheduled_at: string; planned_end_at: string | null;
    status: string; reference: string | null; notes: string | null; revision: number; requires_reefer: boolean; trip_id: string | null; original_scheduled_at: string | null;
    original_planned_end_at: string | null; original_door_location_id: string | null; released_at: string | null; cancelled_reason: string | null; dock_number: string | null };
  facility: { id: string; name: string; timezone: string } | null;
  door: Door | null;
  revisions: { id: string; revision: number; action: string; from_door: string | null; to_door: string | null; from_start: string | null; to_start: string | null; from_end: string | null; to_end: string | null; reason: string | null; actor_name: string | null; created_at: string }[];
  gateVisit: { id: string; arrived_at: string | null; docked_at: string | null; undocked_at: string | null; handling_started_at: string | null; handling_completed_at: string | null; gate_out_at: string | null; vehicle_plate: string | null; status: string } | null;
  trip: { id: string; origin: string | null; destination: string | null; status: string; eta_at: string | null; eta_updated_at: string | null; eta_source: string | null; requires_reefer: boolean } | null;
  etaHistory: { id: string; previous_eta: string | null; eta_at: string; source: string; observed_at: string; note: string | null }[];
}

const ACTION_LABEL: Record<string, string> = { created: 'Booked', moved: 'Moved', door_assigned: 'Door assigned', cancelled: 'Cancelled', released: 'Door released', linked: 'Linked to gate visit', legacy_import: 'Imported' };

/** One dock booking: the plan, every revision, and what physically happened (from SEAL). */
export function TrackingDockAppointment() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [doors, setDoors] = useState<Door[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [doorId, setDoorId] = useState<string | null>(null);
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('60');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictDetails | null>(null);

  const load = useCallback(() => {
    apiFetch<Detail>(`/v1/tracking/dock/appointments/${id}`).then(r => {
      setD(r); setError(null);
      if (r.appointment.compartment_id) apiFetch<{ doors: Door[] }>(`/v1/tracking/dock/schedule?facility=${r.appointment.compartment_id}&date=${new Date().toISOString().slice(0, 10)}`).then(s => setDoors(s.doors)).catch(() => {});
    }).catch(e => setError(e.message));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <div><PageHeader crumbs={['HuduFreight', 'Dock schedule']} titlePlain="Dock" titleEm="booking" /><Banner variant="error">{error}</Banner></div>;
  if (!d) return <SectionLoading label="Loading the booking…" />;
  const a = d.appointment;
  const tz = d.facility?.timezone ?? 'Africa/Dar_es_Salaam';
  const live = ['SCHEDULED', 'CHECKED_IN'].includes(a.status);
  const phys = physicalState({ ...(d.gateVisit ?? {}), gate_visit_id: d.gateVisit?.id ?? null } as any);
  const late = d.trip?.eta_at && !d.gateVisit?.arrived_at ? minutesBetween(a.scheduled_at, d.trip.eta_at) : null;

  function openMove() {
    setDoorId(a.door_location_id); setStart(isoToZonedInput(a.scheduled_at, tz));
    setDuration(String(a.planned_end_at ? minutesBetween(a.scheduled_at, a.planned_end_at) : 60)); setReason(''); setConflict(null); setActionError(null); setMode('move');
  }
  async function move() {
    setActionError(null); setConflict(null);
    if (reason.trim().length < 3) return setActionError('Say why it is moving (kept in the history)');
    setBusy(true);
    const r = await postWithDetails(`/v1/tracking/dock/appointments/${a.id}/move`, { expected_revision: a.revision, door_id: doorId, start: zonedToIso(start, tz), duration_minutes: Number(duration), reason: reason.trim() });
    setBusy(false);
    if (r.ok) { setMode('view'); load(); return; }
    setActionError(r.error); if (r.details) setConflict(r.details);
    if (r.details?.code === 'stale') load();
  }
  async function simple(path: string, body: unknown) {
    setBusy(true); setActionError(null);
    const r = await postWithDetails(`/v1/tracking/dock/appointments/${a.id}/${path}`, body);
    setBusy(false);
    if (r.ok) { setMode('view'); load(); } else { setActionError(r.error); if (r.details?.code === 'stale') load(); }
  }

  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Dock schedule', a.reference ?? 'Booking']} titlePlain="Dock" titleEm="booking"
        subtitle={`${d.facility?.name ?? 'Facility not recorded'} · times in ${tz} · revision ${a.revision}`}
        actions={<>
          <Button variant="outline" onClick={() => navigate(`/tracking/dock-schedule?facility=${a.compartment_id ?? ''}&date=${isoToZonedInput(a.scheduled_at, tz).slice(0, 10)}`)}><Icon name="arrowLeft" size={14} /><span>Schedule</span></Button>
          {live && <Button variant="outline" onClick={openMove}><Icon name="calendar" size={14} /><span>Move</span></Button>}
          {a.status === 'SCHEDULED' && !d.gateVisit?.arrived_at && <Button variant="outline" onClick={() => { setReason(''); setMode('cancel'); }}><Icon name="xCircle" size={14} /><span>Cancel</span></Button>}
          {live && <Button variant="outline" disabled={busy} onClick={() => simple('release', { expected_revision: a.revision })}><Icon name="check" size={14} /><span>Release door</span></Button>}
        </>} />
      {actionError && <Banner variant="error">{actionError}</Banner>}
      {late != null && late > 0 && <Banner variant="warning">Latest ETA {fmtDateTime(d.trip!.eta_at, tz)} (from {d.trip!.eta_source}, updated {fmtDateTime(d.trip!.eta_updated_at, tz)}) is {late} min after this slot starts. <Link to={`/tracking/exceptions?appointment=${a.id}`}>Review options</Link></Banner>}

      {mode === 'move' && (
        <div className="ops-panel" style={{ display: 'grid', gap: 12, marginBottom: 16 }}>
          <h2 className="ops-h" style={{ margin: 0 }}>Move this booking</h2>
          <SingleSelectFilter label="Door" value={doorId} onChange={setDoorId} options={doors.map(x => ({ value: x.id, label: `${x.code}${x.blocked_reason ? ' (blocked)' : ''}${x.reefer_power ? ' · reefer' : ''}` }))} />
          <div className="ops-row">
            <div className="ops-stack"><Label htmlFor="mv-start">Start ({tz})</Label><Input id="mv-start" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></div>
            <div className="ops-stack"><Label htmlFor="mv-dur">Duration (min)</Label><Input id="mv-dur" type="number" min={5} max={1440} step={5} value={duration} onChange={e => setDuration(e.target.value)} style={{ width: 120 }} /></div>
          </div>
          <div className="ops-stack"><Label htmlFor="mv-why">Reason</Label><Input id="mv-why" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. truck delayed at the border" /></div>
          {conflict?.alternatives && <div><strong>Free instead</strong><ul className="ops-list">{conflict.alternatives.map(x => (
            <li key={`${x.doorId}${x.start}`}><span>Door {x.doorCode}, {fmtDateTime(x.start, tz)}–{fmtDateTime(x.end, tz)}{x.waitMinutes ? ` (${x.waitMinutes} min later)` : ''}</span>
              <Button size="sm" variant="outline" onClick={() => { setDoorId(x.doorId); setStart(isoToZonedInput(x.start, tz)); setConflict(null); }}>Use this</Button></li>))}</ul></div>}
          <div className="ops-row"><Button disabled={busy} onClick={move}>{busy ? 'Saving…' : 'Move booking'}</Button><Button variant="ghost" onClick={() => setMode('view')}>Back</Button></div>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="ops-panel" style={{ display: 'grid', gap: 12, marginBottom: 16 }}>
          <div className="ops-stack"><Label htmlFor="cx-why">Why is it cancelled?</Label><Input id="cx-why" value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div className="ops-row"><Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => simple('cancel', { expected_revision: a.revision, reason: reason.trim() })}>Cancel booking</Button><Button variant="ghost" onClick={() => setMode('view')}>Keep it</Button></div>
        </div>
      )}

      <div className="ops-grid-2">
        <SectionCard title="Plan">
          <ul className="ops-list">
            <li><span>Status</span><Badge variant={live ? 'info' : 'gray'}>{a.status === 'COMPLETED' ? `Released ${fmtDateTime(a.released_at, tz)}` : a.status.toLowerCase()}</Badge></li>
            <li><span>Door</span><strong>{d.door?.code ?? (a.dock_number ? `Not on plan ("${a.dock_number}")` : 'Not assigned')}</strong></li>
            <li><span>When</span><span>{fmtDateTime(a.scheduled_at, tz)} – {a.planned_end_at ? fmtDateTime(a.planned_end_at, tz) : 'end not recorded'}</span></li>
            {a.original_scheduled_at && (a.original_scheduled_at !== a.scheduled_at || a.original_door_location_id !== a.door_location_id) && (
              <li><span>Original plan</span><span className="ops-sub">{fmtDateTime(a.original_scheduled_at, tz)} – {fmtDateTime(a.original_planned_end_at, tz)}{a.original_door_location_id ? `, door ${doors.find(x => x.id === a.original_door_location_id)?.code ?? '—'}` : ''}</span></li>)}
            <li><span>Purpose</span><span>{a.appointment_type === 'INBOUND' ? 'Inbound' : 'Outbound'}{a.requires_reefer ? ' · needs reefer power' : ''}</span></li>
            {a.reference && <li><span>Reference</span><span>{a.reference}</span></li>}
            {a.cancelled_reason && <li><span>Cancelled because</span><span>{a.cancelled_reason}</span></li>}
          </ul>
        </SectionCard>
        <SectionCard title="What physically happened (SEAL)">
          {!d.gateVisit ? <p className="ops-sub">No SEAL gate visit is linked, so nothing physical is recorded against this booking. Link it from the visit in SEAL ▸ Gate &amp; receiving.</p> : (
            <ul className="ops-list">
              <li><span>Now</span><Badge variant={phys.tone}>{phys.label}</Badge></li>
              {[['Arrived at gate', d.gateVisit.arrived_at], ['On the door', d.gateVisit.docked_at], ['Handling started', d.gateVisit.handling_started_at], ['Handling finished', d.gateVisit.handling_completed_at], ['Off the door', d.gateVisit.undocked_at], ['Left the site', d.gateVisit.gate_out_at]].map(([l, v]) => (
                <li key={l as string}><span>{l}</span><span className={v ? '' : 'ops-muted'}>{v ? fmtDateTime(v as string, tz) : 'Not recorded'}</span></li>))}
              <li><span /><Link to={`/seal/gate-visits/${d.gateVisit.id}`}>Open the visit in SEAL</Link></li>
            </ul>
          )}
        </SectionCard>
        <SectionCard title="Trip and ETA">
          {!d.trip ? <p className="ops-sub">No trip linked.</p> : <>
            <p><Link to={`/tracking/shipments/${d.trip.id}`}>{d.trip.origin ?? '?'} → {d.trip.destination ?? '?'}</Link> · {d.trip.status.toLowerCase()}{d.trip.requires_reefer ? ' · temperature-controlled' : ''}</p>
            {d.etaHistory.length === 0 ? <p className="ops-sub">No ETA updates recorded.</p> : (
              <ul className="ops-list">{d.etaHistory.map(e => <li key={e.id}><span>ETA {fmtDateTime(e.eta_at, tz)}{e.previous_eta ? ` (was ${fmtDateTime(e.previous_eta, tz)})` : ''}</span><span className="ops-sub">{e.source} · observed {fmtDateTime(e.observed_at, tz)}{e.note ? ` · ${e.note}` : ''}</span></li>)}</ul>)}
          </>}
        </SectionCard>
        <SectionCard title="History">
          <ol className="ops-list">{d.revisions.map(r => (
            <li key={r.id}><span className="ops-stack"><strong>{ACTION_LABEL[r.action] ?? r.action}</strong>
              {(r.from_start || r.to_start) && <span className="ops-sub">{r.from_start ? `${r.from_door ?? 'no door'} ${fmtDateTime(r.from_start, tz)}` : ''}{r.from_start && r.to_start ? ' → ' : ''}{r.to_start ? `${r.to_door ?? 'no door'} ${fmtDateTime(r.to_start, tz)}–${fmtDateTime(r.to_end, tz)}` : ''}</span>}
              {r.reason && <span className="ops-sub">“{r.reason}”</span>}</span>
              <span className="ops-sub">{r.actor_name ?? 'Unknown user'} · {fmtDateTime(r.created_at, tz)}</span></li>))}</ol>
        </SectionCard>
      </div>
    </div>
  );
}

export default TrackingDockAppointment;
