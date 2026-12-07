import { useCallback, useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Input } from '../../components/ui/input.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { SingleSelectFilter } from '../../components/ui/filter-dropdown.js';
import { apiFetch } from '../../lib/api.js';
import { fmtTime, todayIn } from '../../lib/facility-time.js';

interface Door { id: string; code: string; dock_direction: 'inbound' | 'outbound' | 'both' | null; reefer_power: boolean; dock_equipment: string[]; blocked_reason: string | null }
interface Booking { id: string; door_location_id: string | null; scheduled_at: string; planned_end_at: string | null; status: string; reference: string | null; plate_number: string | null; appointment_type: string }
interface Sched { facility: { timezone: string }; date: string; dayStart: string; dayEnd: string; bookings: Booking[]; closures: { door_location_id: string | null; starts_at: string; ends_at: string; reason: string }[];
  onSite: { id: string; vehicle_plate: string | null; dock_location_id: string | null; docked_at: string | null; undocked_at: string | null; reference: string | null }[] }

/** Free gaps of at least 30 minutes on a door, from now (or day start) to the end of the day. */
function freeGaps(s: Sched, doorId: string) {
  const busy = [
    ...s.bookings.filter(b => b.door_location_id === doorId && ['SCHEDULED', 'CHECKED_IN'].includes(b.status) && b.planned_end_at).map(b => [+new Date(b.scheduled_at), +new Date(b.planned_end_at!)]),
    ...s.closures.filter(c => !c.door_location_id || c.door_location_id === doorId).map(c => [+new Date(c.starts_at), +new Date(c.ends_at)]),
  ].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cursor = Math.max(+new Date(s.dayStart), Math.ceil(Date.now() / 900000) * 900000);
  const end = +new Date(s.dayEnd);
  for (const [a, b] of busy) { if (b <= cursor) continue; if (a - cursor >= 30 * 60000) out.push([cursor, a]); cursor = Math.max(cursor, b); }
  if (end - cursor >= 30 * 60000) out.push([cursor, end]);
  return out;
}

/** A dock door on the SEAL facility plan: who is on it, what is booked, when it is free, and its settings. */
export function SealDoorPanel({ compartmentId, doorId, canEdit }: { compartmentId: string; doorId: string; canEdit: boolean }) {
  const [door, setDoor] = useState<Door | null>(null);
  const [sched, setSched] = useState<Sched | null>(null);
  const [schedError, setSchedError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ dock_direction: string | null; reefer_power: boolean; equipment: string; blocked_reason: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<{ doors: Door[] }>(`/v1/seal/dock/doors?compartment_id=${compartmentId}`).then(r => setDoor(r.doors.find(d => d.id === doorId) ?? null)).catch(e => setMsg(e.message));
    // The plan belongs to HuduFreight; a workspace without it still sees the door and its settings.
    apiFetch<{ facilities: { id: string; timezone: string }[] }>('/v1/tracking/dock/facilities').then(f => {
      const tz = f.facilities.find(x => x.id === compartmentId)?.timezone ?? 'Africa/Dar_es_Salaam';
      return apiFetch<Sched>(`/v1/tracking/dock/schedule?facility=${compartmentId}&date=${todayIn(tz)}`);
    }).then(s => { setSched(s); setSchedError(null); }).catch(e => setSchedError(e.message));
  }, [compartmentId, doorId]);
  useEffect(() => { load(); }, [load]);

  async function save() {
    if (!edit) return;
    try {
      await apiFetch(`/v1/seal/dock/doors/${doorId}`, { method: 'PATCH', body: JSON.stringify({ dock_direction: edit.dock_direction, reefer_power: edit.reefer_power,
        dock_equipment: edit.equipment.split(',').map(x => x.trim()).filter(Boolean), blocked_reason: edit.blocked_reason.trim() || null }) });
      setEdit(null); setMsg('Door saved.'); load();
    } catch (e: any) { setMsg(e.message); }
  }

  if (!door) return msg ? <Banner variant="error">{msg}</Banner> : <SectionLoading label="Loading the door…" />;
  const tz = sched?.facility.timezone ?? 'Africa/Dar_es_Salaam';
  const occupant = sched?.onSite.find(v => v.dock_location_id === doorId && v.docked_at && !v.undocked_at);
  const upcoming = (sched?.bookings ?? []).filter(b => b.door_location_id === doorId && ['SCHEDULED', 'CHECKED_IN'].includes(b.status) && (!b.planned_end_at || +new Date(b.planned_end_at) > Date.now()));
  const gaps = sched && !door.blocked_reason ? freeGaps(sched, doorId) : [];
  const bookLink = (start?: number) => `/tracking/dock-schedule/book?${new URLSearchParams({ facility: compartmentId, door: doorId, ...(sched ? { date: sched.date } : {}), ...(start ? { hour: new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(start)) } : {}) })}`;

  return (
    <div className="sk-stack sk-gap">
      {msg && <Banner variant="info">{msg}</Banner>}
      <div className="sk-row-wrap">
        {door.blocked_reason ? <Badge variant="error">Blocked: {door.blocked_reason}</Badge> : <Badge variant="success">Usable</Badge>}
        <Badge variant="gray">{door.dock_direction ? (door.dock_direction === 'both' ? 'Inbound & outbound' : `${door.dock_direction} only`) : 'Direction not recorded'}</Badge>
        <Badge variant={door.reefer_power ? 'info' : 'gray'}>{door.reefer_power ? 'Reefer power' : 'No reefer power recorded'}</Badge>
        {door.dock_equipment.map(e => <Badge key={e} variant="gray">{e}</Badge>)}
      </div>
      <h3 className="sk-subhead">On the door now</h3>
      {schedError ? <p className="sk-sub">Bookings aren&apos;t available here ({schedError}). Trucks on the door are recorded in <Link className="sk-link" to="/seal/gate-receiving">Gate &amp; receiving</Link>.</p>
        : !sched ? <SectionLoading label="Loading bookings…" />
        : occupant ? <p><Link className="sk-link" to={`/seal/gate-visits/${occupant.id}`}>{occupant.vehicle_plate ?? 'Vehicle'}</Link> since {fmtTime(occupant.docked_at, tz)}{occupant.reference ? ` · ${occupant.reference}` : ''}</p>
        : <p className="sk-sub">No truck recorded on this door.</p>}
      {sched && <>
        <h3 className="sk-subhead">Booked today and later</h3>
        {upcoming.length === 0 ? <p className="sk-sub">Nothing booked for the rest of today.</p> : (
          <ul className="sk-list">{upcoming.map(b => <li key={b.id}><span>{fmtTime(b.scheduled_at, tz, sched.date)}–{b.planned_end_at ? fmtTime(b.planned_end_at, tz, sched.date) : '?'} · {b.reference ?? b.plate_number ?? b.appointment_type.toLowerCase()}</span><Link className="sk-link" to={`/tracking/dock-schedule/${b.id}`}>Open</Link></li>)}</ul>
        )}
        <h3 className="sk-subhead">Free today ({tz})</h3>
        {door.blocked_reason ? <p className="sk-sub">Blocked doors can&apos;t be booked.</p> : gaps.length === 0 ? <p className="sk-sub">No free interval of 30 minutes or more left today.</p> : (
          <ul className="sk-list">{gaps.map(([a, b]) => <li key={a}><span>{fmtTime(new Date(a).toISOString(), tz, sched.date)}–{fmtTime(new Date(b).toISOString(), tz, sched.date)}</span><Link className="sk-link" to={bookLink(a)}>Book from here</Link></li>)}</ul>
        )}
      </>}
      {!door.blocked_reason && <Button asChild variant="outline" size="sm"><Link to={bookLink()}>Book this door</Link></Button>}
      {canEdit && (edit ? (
        <div className="sk-form">
          <SingleSelectFilter label="Direction" value={edit.dock_direction} onChange={v => setEdit({ ...edit, dock_direction: v })} options={[{ value: 'inbound', label: 'Inbound only' }, { value: 'outbound', label: 'Outbound only' }, { value: 'both', label: 'Both' }]} />
          <label className="sk-row"><Checkbox checked={edit.reefer_power} onCheckedChange={v => setEdit({ ...edit, reefer_power: v === true })} /> Reefer power available</label>
          <label className="sk-stack"><span className="sk-sub">Equipment (comma separated)</span><Input value={edit.equipment} onChange={e => setEdit({ ...edit, equipment: e.target.value })} placeholder="e.g. dock leveller, forklift" /></label>
          <label className="sk-stack"><span className="sk-sub">Blocked because (empty = usable)</span><Input value={edit.blocked_reason} onChange={e => setEdit({ ...edit, blocked_reason: e.target.value })} /></label>
          <p className="sk-sub">Blocking a door does not move or cancel its bookings; they show as affected on the dock schedule.</p>
          <div className="sk-row-wrap"><Button size="sm" onClick={save}>Save door</Button><Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div>
        </div>
      ) : <Button variant="ghost" size="sm" onClick={() => setEdit({ dock_direction: door.dock_direction, reefer_power: door.reefer_power, equipment: door.dock_equipment.join(', '), blocked_reason: door.blocked_reason ?? '' })}>Edit door settings</Button>)}
    </div>
  );
}
