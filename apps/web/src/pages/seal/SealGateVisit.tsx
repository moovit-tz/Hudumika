import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { SingleSelectFilter } from '../../components/ui/filter-dropdown.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { fmtDateTime, minutesBetween } from '../../lib/facility-time.js';
import { SealPage, SealSection } from './SealKit.js';

interface Timeline {
  visit: { id: string; compartment_id: string; facility_name: string; timezone: string; appointment_type: string; scheduled_at: string; status: string; reference: string | null;
    vehicle_plate: string | null; driver_name: string | null; arrived_at: string | null; docked_at: string | null; undocked_at: string | null; handling_started_at: string | null;
    handling_completed_at: string | null; gate_out_at: string | null; dock_location_id: string | null; occupied_door_code: string | null; dock_appointment_id: string | null; trip_id: string | null; is_unexpected: boolean };
  booking: { id: string; scheduled_at: string; planned_end_at: string | null; door_code: string | null; door_location_id: string | null; status: string; revision: number; reference: string | null } | null;
  revisions: { id: string; action: string; from_door: string | null; to_door: string | null; from_start: string | null; to_start: string | null; to_end: string | null; reason: string | null; actor_name: string | null; created_at: string }[];
  trip: { id: string; origin: string | null; destination: string | null; status: string; eta_at: string | null; eta_updated_at: string | null; eta_source: string | null; requires_reefer: boolean } | null;
  etaHistory: { id: string; previous_eta: string | null; eta_at: string; source: string; observed_at: string }[];
}
interface Suggestion { appointmentId: string; reference: string | null; scheduledAt: string; plate: string | null; reasons: string[]; minutesApart: number }
interface Door { id: string; code: string; blocked_reason: string | null; reefer_power: boolean }

const EVENTS: { key: string; label: string; done: (v: Timeline['visit']) => boolean; allowed: (v: Timeline['visit']) => boolean }[] = [
  { key: 'arrive', label: 'Truck arrived at the gate', done: v => !!v.arrived_at, allowed: v => !v.arrived_at && !['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(v.status) },
  { key: 'dock', label: 'On a door', done: v => !!v.docked_at && !v.undocked_at, allowed: v => !!v.arrived_at && !v.gate_out_at && !(v.docked_at && !v.undocked_at) },
  { key: 'start_handling', label: 'Handling started', done: v => !!v.handling_started_at, allowed: v => !!v.docked_at && !v.undocked_at && !v.handling_started_at },
  { key: 'finish_handling', label: 'Handling finished', done: v => !!v.handling_completed_at, allowed: v => !!v.handling_started_at && !v.handling_completed_at },
  { key: 'undock', label: 'Off the door', done: v => !!v.undocked_at, allowed: v => !!v.docked_at && !v.undocked_at },
  { key: 'depart', label: 'Left the site', done: v => !!v.gate_out_at, allowed: v => !!v.arrived_at && !v.gate_out_at && !(v.docked_at && !v.undocked_at) },
];

/** One gate visit in SEAL: the physical events (each its own time and actor), its booking and its history. */
export function SealGateVisit() {
  const { id } = useParams<{ id: string }>();
  const [t, setT] = useState<Timeline | null>(null);
  const [doors, setDoors] = useState<Door[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [door, setDoor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<Timeline>(`/v1/seal/appointments/${id}/timeline`).then(r => {
      setT(r); setError(null);
      setDoor(d => d ?? r.booking?.door_location_id ?? null);
      apiFetch<{ doors: Door[] }>(`/v1/seal/dock/doors?compartment_id=${r.visit.compartment_id}`).then(x => setDoors(x.doors)).catch(() => setDoors([]));
      if (!r.visit.dock_appointment_id) apiFetch<{ suggestions: Suggestion[] }>(`/v1/seal/appointments/${id}/link-suggestions`).then(x => setSuggestions(x.suggestions)).catch(() => setSuggestions([]));
    }).catch(e => setError(e.message));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function act(path: string, body: unknown, key: string) {
    setBusy(key); setError(null);
    try { await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }); load(); }
    catch (e: any) { setError(e.message); } finally { setBusy(null); }
  }

  if (!t) return <SealPage>{error ? <Banner variant="error">{error}</Banner> : <SectionLoading label="Loading the visit…" />}</SealPage>;
  const v = t.visit, tz = v.timezone;
  const lateBy = t.trip?.eta_at && !v.arrived_at && t.booking ? minutesBetween(t.booking.scheduled_at, t.trip.eta_at) : null;

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Gate & receiving', to: '/seal/gate-receiving' }, v.vehicle_plate ?? 'Visit']} titlePlain="Gate" titleEm="visit"
        subtitle={`${v.facility_name} · ${v.appointment_type === 'INBOUND' ? 'Delivery' : 'Collection'}${v.reference ? ` · ${v.reference}` : ''} · times in ${tz}`} />
      {error && <Banner variant="error">{error}</Banner>}
      {lateBy != null && lateBy > 0 && <Banner variant="warning">Expected {fmtDateTime(t.trip!.eta_at, tz)} (ETA from {t.trip!.eta_source}, updated {fmtDateTime(t.trip!.eta_updated_at, tz)}): {lateBy} min after its booked slot.</Banner>}

      <div className="sk-grid-2">
        <SealSection title="Physical events" description="Each is recorded once, with its own time and who recorded it. A booking never records any of these.">
          <ol className="sk-list">
            {EVENTS.map(e => {
              const done = e.done(v);
              const at = { arrive: v.arrived_at, dock: v.docked_at, start_handling: v.handling_started_at, finish_handling: v.handling_completed_at, undock: v.undocked_at, depart: v.gate_out_at }[e.key];
              return (
                <li key={e.key}>
                  <span className="sk-stack"><strong>{e.label}</strong><span className="sk-sub">{at ? fmtDateTime(at, tz) : 'Not recorded'}{e.key === 'dock' && v.occupied_door_code ? ` · door ${v.occupied_door_code}` : ''}</span></span>
                  {e.allowed(v) && (e.key === 'dock'
                    ? <span className="sk-row">
                        {doors.length > 0 ? <SingleSelectFilter label="Door" value={door} onChange={setDoor} options={doors.filter(d => !d.blocked_reason).map(d => ({ value: d.id, label: `${d.code}${d.reefer_power ? ' · reefer' : ''}${t.booking?.door_location_id === d.id ? ' (booked)' : ''}` }))} />
                          : <span className="sk-sub">No doors on this facility&apos;s plan</span>}
                        <Button size="sm" disabled={!door || busy === 'dock'} onClick={() => act(`/v1/seal/appointments/${v.id}/events`, { event: 'dock', door_id: door }, 'dock')}>Record on door</Button>
                      </span>
                    : <Button size="sm" variant="outline" disabled={busy === e.key} onClick={() => act(`/v1/seal/appointments/${v.id}/events`, { event: e.key }, e.key)}>Record now</Button>)}
                  {!e.allowed(v) && done && <Badge variant="success">Done</Badge>}
                </li>
              );
            })}
          </ol>
          {!v.arrived_at && v.status === 'SCHEDULED' && <Button variant="ghost" size="sm" onClick={() => act(`/v1/seal/appointments/${v.id}/events`, { event: 'no_show' }, 'no_show')}>Mark no-show</Button>}
          <p className="sk-sub">Receiving goods and customs release are recorded on the shipment and lots, not here.</p>
        </SealSection>

        <SealSection title="Dock booking (HuduFreight)">
          {t.booking ? (
            <ul className="sk-list">
              <li><span>Booked</span><span>{t.booking.door_code ? `Door ${t.booking.door_code}` : 'No door yet'} · {fmtDateTime(t.booking.scheduled_at, tz)}–{t.booking.planned_end_at ? fmtDateTime(t.booking.planned_end_at, tz) : '?'}</span></li>
              <li><span>Booking status</span><Badge variant="info">{t.booking.status === 'COMPLETED' ? 'released' : t.booking.status.toLowerCase()} · rev {t.booking.revision}</Badge></li>
              <li><span /><Link className="sk-link" to={`/tracking/dock-schedule/${t.booking.id}`}>Open in the dock schedule</Link></li>
            </ul>
          ) : (
            <>
              <p className="sk-sub">{v.is_unexpected ? 'A walk-in with no booking. ' : 'Not linked to a dock booking. '}Receiving works without one; link it if a booking exists, or book a door.</p>
              {suggestions === null ? <SectionLoading label="Looking for matching bookings…" /> : suggestions.length === 0 ? <p className="sk-sub">No booking within 6 hours at this facility looks like this visit.</p> : (
                <ul className="sk-list">{suggestions.map(sg => (
                  <li key={sg.appointmentId}>
                    <span className="sk-stack"><strong>{sg.reference ?? 'Booking'} · {fmtDateTime(sg.scheduledAt, tz)}</strong><span className="sk-sub">{sg.reasons.join(' · ')}</span></span>
                    <Button size="sm" variant="outline" disabled={busy === sg.appointmentId} onClick={() => act(`/v1/seal/appointments/${v.id}/link`, { dock_appointment_id: sg.appointmentId }, sg.appointmentId)}>Link</Button>
                  </li>))}</ul>
              )}
              <Link className="sk-link" to={`/tracking/dock-schedule/book?facility=${v.compartment_id}&visit=${v.id}&direction=${v.appointment_type}`}><Icon name="plus" size={12} /> Book a door for this visit</Link>
            </>
          )}
        </SealSection>
      </div>

      <SealSection title="History" description="The plan, every change to it, ETA updates and what physically happened, in order.">
        <ol className="sk-list">
          {[
            ...t.revisions.map(r => ({ at: r.created_at, what: `Booking ${r.action.replace('_', ' ')}${r.to_start ? `: ${r.to_door ?? 'no door'} ${fmtDateTime(r.to_start, tz)}` : ''}${r.reason ? ` (“${r.reason}”)` : ''}`, who: r.actor_name ?? '' })),
            ...t.etaHistory.map(e => ({ at: e.observed_at, what: `ETA ${fmtDateTime(e.eta_at, tz)}${e.previous_eta ? ` (was ${fmtDateTime(e.previous_eta, tz)})` : ''}`, who: e.source })),
            ...([['Arrived at the gate', v.arrived_at], ['On the door', v.docked_at], ['Handling started', v.handling_started_at], ['Handling finished', v.handling_completed_at], ['Off the door', v.undocked_at], ['Left the site', v.gate_out_at]] as const)
              .filter(([, at]) => !!at).map(([what, at]) => ({ at: at!, what, who: 'Gate' })),
          ].sort((x, y) => +new Date(x.at) - +new Date(y.at)).map((row, i) => (
            <li key={i}><span>{row.what}</span><span className="sk-sub">{row.who ? `${row.who} · ` : ''}{fmtDateTime(row.at, tz)}</span></li>
          ))}
        </ol>
        {t.trip && <p className="sk-sub">Trip: <Link className="sk-link" to={`/tracking/shipments/${t.trip.id}`}>{t.trip.origin ?? '?'} → {t.trip.destination ?? '?'}</Link>{t.trip.requires_reefer ? ' · temperature-controlled' : ''}</p>}
      </SealSection>
    </SealPage>
  );
}

export default SealGateVisit;
