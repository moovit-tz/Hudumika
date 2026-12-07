import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { SectionCard } from '../components/SectionCard.js';
import { apiFetch } from '../lib/api.js';
import { postWithDetails } from '../lib/dock-ui.js';
import { fmtDateTime, zonedToIso } from '../lib/facility-time.js';
import './tracking/ops.css';

interface Exc {
  key: string; type: string; severity: 'high' | 'medium'; subject: { type: string; id: string; label: string; href: string };
  observation: string; source: string; observedAt: string | null; threshold: string; dueAt: string | null;
  facility: { id: string; name: string; timezone: string } | null;
  appointment: { id: string; revision: number; doorCode: string | null; start: string; end: string | null; originalStart: string | null; requiresReefer: boolean } | null;
  trip: { id: string; etaAt: string | null; previousEta: string | null; etaSource: string | null; etaUpdatedAt: string | null; scheduledEnd: string | null } | null;
  state: { status: string; assigneeName: string | null; assigneeId: string | null };
}
interface Opt { doorId: string; doorCode: string; start: string; end: string; addedWaitMinutes: number; shiftFromOriginalMinutes: number; missesTripPlannedEnd: boolean; reeferPower: boolean; sameDoor: boolean }
interface Options { basis: string; options: Opt[]; excluded: { doorCode: string; reason: string }[]; distanceNote?: string; note?: string }
interface Handover { since: string; until: string; events: { at: string; kind: string; text: string; href: string | null; who: string | null }[]; open: Exc[]; suggestions: { text: string; href: string; evidence: string }[] }
interface User { id: string; name: string }

const TYPE: Record<string, string> = { dock_late_eta: 'Late for dock slot', dock_door_unavailable: 'Door unavailable', temperature_excursion: 'Temperature excursion' };

/** Exceptions as decisions: evidence, threshold, owner, options with consequences, and an audit trail. */
export function TrackingExceptions() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'open';
  const [list, setList] = useState<Exc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(() => {
    const q = params.get('appointment') ? `?appointment=${params.get('appointment')}` : '';
    apiFetch<{ exceptions: Exc[] }>(`/v1/tracking/exceptions${q}`).then(r => { setList(r.exceptions); setError(null); }).catch(e => setError(e.message));
  }, [params]);
  useEffect(() => { load(); }, [load]);
  const setTab = (t: string) => { const n = new URLSearchParams(params); n.set('tab', t); setParams(n); };

  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Exceptions']} titlePlain="Operational" titleEm="exceptions"
        subtitle="Worked out from the records each time you look: late ETAs against dock slots, booked doors that are blocked or closed, and temperature readings outside the cargo band." />
      <div className="ops-row" role="tablist" aria-label="View" style={{ marginBottom: 12 }}>
        {[['open', 'Open exceptions'], ['whatif', 'What if…'], ['handover', 'Shift handover']].map(([k, l]) => <Button key={k} role="tab" aria-selected={tab === k} variant={tab === k ? 'default' : 'outline'} size="sm" onClick={() => setTab(k)}>{l}</Button>)}
      </div>
      {error && <Banner variant="error">{error}</Banner>}
      {tab === 'open' && (!list ? <SectionLoading label="Checking…" /> : list.length === 0 ? <Banner variant="success">No open exceptions right now.</Banner> : (
        <div className="ops-grid-2">
          <SectionCard title={`Open (${list.length})`} padded={false}>
            <ul className="ops-list" style={{ padding: '0 16px' }}>{list.map(e => (
              <li key={e.key}>
                <span className="ops-stack"><span className="ops-row"><Badge variant={e.severity === 'high' ? 'error' : 'warning'}>{TYPE[e.type] ?? e.type}</Badge><strong>{e.subject.label}</strong></span>
                  <span className="ops-sub">{e.observation}</span>
                  <span className="ops-sub">{e.state.assigneeName ? `Owner ${e.state.assigneeName}` : 'No owner'}{e.dueAt ? ` · due ${fmtDateTime(e.dueAt, e.facility?.timezone ?? 'Africa/Dar_es_Salaam')}` : ''}</span></span>
                <Button size="sm" variant={selected === e.key ? 'default' : 'outline'} onClick={() => setSelected(e.key)}>Review</Button>
              </li>))}</ul>
          </SectionCard>
          {selected && list.find(e => e.key === selected) ? <ExceptionPanel e={list.find(e => e.key === selected)!} onDone={() => { setSelected(null); load(); }} /> : <p className="ops-sub">Choose an exception to see the evidence and the options.</p>}
        </div>
      ))}
      {tab === 'whatif' && <WhatIf />}
      {tab === 'handover' && <HandoverView />}
    </div>
  );
}

function ExceptionPanel({ e, onDone }: { e: Exc; onDone: () => void }) {
  const tz = e.facility?.timezone ?? 'Africa/Dar_es_Salaam';
  const [opts, setOpts] = useState<Options | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [assignee, setAssignee] = useState<string | null>(e.state.assigneeId);
  const [note, setNote] = useState('');
  const [chosen, setChosen] = useState<Opt | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => {
    setChosen(null);
    apiFetch<Options>(`/v1/tracking/exceptions/options?key=${encodeURIComponent(e.key)}`).then(setOpts).catch(err => setMsg({ ok: false, text: err.message }));
  }, [e.key]);
  useEffect(() => { load(); apiFetch<User[] | { users: User[] }>('/v1/ondi/users').then(r => setUsers(Array.isArray(r) ? r : r.users ?? [])).catch(() => setUsers([])); }, [load]);

  async function act(action: string, extra: Record<string, unknown>) {
    const r = await postWithDetails('/v1/tracking/exceptions/action', { key: e.key, action, ...extra });
    if (!r.ok) setMsg({ ok: false, text: r.error }); else { setMsg({ ok: true, text: 'Recorded.' }); if (action === 'dismissed') onDone(); }
  }
  async function approve() {
    if (!chosen || !e.appointment) return;
    const r = await postWithDetails('/v1/tracking/exceptions/approve', { key: e.key, expected_revision: e.appointment.revision, door_id: chosen.doorId, start: chosen.start, end: chosen.end, reason: note.trim() || `${TYPE[e.type]}: ${e.observation}` });
    if (r.ok) { setMsg({ ok: true, text: 'Booking moved. The driver itinerary is unchanged until you publish it on the dispatch board.' }); onDone(); return; }
    setMsg({ ok: false, text: `${r.error} Choose again from the refreshed options.` });
    load();   // the slot was taken or the plan changed: a fresh selection is required
  }

  return (
    <SectionCard title={TYPE[e.type] ?? e.type} action={<Link to={e.subject.href}>Open record</Link>}>
      {msg && <Banner variant={msg.ok ? 'success' : 'error'}>{msg.text}</Banner>}
      <ul className="ops-list">
        <li><span>Observed</span><span>{e.observation}</span></li>
        <li><span>Source</span><span>{e.source}{e.observedAt ? ` · ${fmtDateTime(e.observedAt, tz)}` : ''}</span></li>
        <li><span>Commitment</span><span>{e.threshold}</span></li>
        {e.appointment && <li><span>Booked slot</span><span>{e.appointment.doorCode ? `Door ${e.appointment.doorCode}, ` : ''}{fmtDateTime(e.appointment.start, tz)}–{e.appointment.end ? fmtDateTime(e.appointment.end, tz) : '?'}{e.appointment.originalStart && e.appointment.originalStart !== e.appointment.start ? ` (originally ${fmtDateTime(e.appointment.originalStart, tz)})` : ''}</span></li>}
        {e.trip?.etaAt && <li><span>ETA</span><span>{e.trip.previousEta ? `${fmtDateTime(e.trip.previousEta, tz)} → ` : ''}{fmtDateTime(e.trip.etaAt, tz)} ({e.trip.etaSource ?? 'source not recorded'}, updated {fmtDateTime(e.trip.etaUpdatedAt, tz)})</span></li>}
        <li><span>Severity</span><Badge variant={e.severity === 'high' ? 'error' : 'warning'}>{e.severity}</Badge></li>
      </ul>
      <div className="ops-row" style={{ margin: '10px 0' }}>
        <SingleSelectFilter label="Owner" value={assignee} onChange={setAssignee} options={users.map(u => ({ value: u.id, label: u.name }))} />
        <Button size="sm" variant="outline" disabled={!assignee} onClick={() => act('assigned', { assignee_id: assignee })}>Assign</Button>
        <Button size="sm" variant="outline" onClick={() => act('reviewed', {})}>Mark reviewed</Button>
      </div>
      <div className="ops-stack"><Label htmlFor="ex-note">Note / reason (kept in the audit trail)</Label><Input id="ex-note" value={note} onChange={ev => setNote(ev.target.value)} /></div>
      <h3 className="ops-h">Options</h3>
      {!opts ? <SectionLoading label="Finding alternatives…" /> : opts.note ? <p className="ops-sub">{opts.note}</p> : <>
        <p className="ops-sub">{opts.basis}. {opts.distanceNote}</p>
        {opts.options.length === 0 ? <p className="ops-sub">No eligible door is free in the next 12 hours.</p> : (
          <ul className="ops-list" role="radiogroup" aria-label="Alternatives">{opts.options.map(o => (
            <li key={`${o.doorId}${o.start}`}>
              <span className="ops-stack"><strong>Door {o.doorCode}{o.sameDoor ? ' (same door)' : ''} · {fmtDateTime(o.start, tz)}–{fmtDateTime(o.end, tz)}</strong>
                <span className="ops-sub">{o.addedWaitMinutes ? `Truck waits ${o.addedWaitMinutes} min after it arrives` : 'Ready when the truck arrives'} · {o.shiftFromOriginalMinutes >= 0 ? `${o.shiftFromOriginalMinutes} min later` : `${-o.shiftFromOriginalMinutes} min earlier`} than booked{o.reeferPower ? ' · reefer power' : ''}{o.missesTripPlannedEnd ? ' · ends after the trip\'s planned finish' : ''}</span></span>
              <Button size="sm" role="radio" aria-checked={chosen === o} variant={chosen === o ? 'default' : 'outline'} onClick={() => setChosen(o)}>{chosen === o ? 'Selected' : 'Preview'}</Button>
            </li>))}</ul>)}
        {opts.excluded.length > 0 && <p className="ops-sub">Not offered: {opts.excluded.map(x => `${x.doorCode} (${x.reason.replace(/^Door \S+ /, '')})`).join('; ')}</p>}
      </>}
      {chosen && <div className="ops-note" style={{ marginTop: 8 }}>Preview only: the booking moves from {e.appointment?.doorCode ?? '—'} {e.appointment ? fmtDateTime(e.appointment.start, tz) : ''} to {chosen.doorCode} {fmtDateTime(chosen.start, tz)}. Nothing changes until you approve; approval rechecks that the door is still free.</div>}
      <div className="ops-row" style={{ marginTop: 10 }}>
        <Button disabled={!chosen} onClick={approve}>Approve and move booking</Button>
        <Button variant="ghost" onClick={() => note.trim() ? act('dismissed', { note: note.trim() }) : setMsg({ ok: false, text: 'Write the reason in the note to dismiss.' })}>Dismiss</Button>
      </div>
    </SectionCard>
  );
}

function WhatIf() {
  const [facilities, setFacilities] = useState<{ id: string; name: string; timezone: string; doors: number }[]>([]);
  const [fac, setFac] = useState<string | null>(null);
  const [doors, setDoors] = useState<{ id: string; code: string }[]>([]);
  const [door, setDoor] = useState<string | null>(null);
  const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { apiFetch<{ facilities: any[] }>('/v1/tracking/dock/facilities').then(r => setFacilities(r.facilities)).catch(e => setErr(e.message)); }, []);
  useEffect(() => { if (fac) apiFetch<{ doors: any[] }>(`/v1/tracking/dock/schedule?facility=${fac}&date=${new Date().toISOString().slice(0, 10)}`).then(r => setDoors(r.doors)).catch(() => setDoors([])); }, [fac]);
  const tz = facilities.find(f => f.id === fac)?.timezone ?? 'Africa/Dar_es_Salaam';
  async function run() {
    setErr(null);
    const r = await postWithDetails('/v1/tracking/exceptions/what-if', { kind: 'door_closure', facility_id: fac, door_id: door, start: zonedToIso(start, tz), end: zonedToIso(end, tz) });
    if (r.ok) setRes(r.data); else setErr(r.error);
  }
  return (<div className="ops-stack" style={{ gap: 16 }}>
    <SectionCard title="Preview a door closure">
      <p className="ops-sub">Shows which bookings would be hit and where they could go. Nothing is saved, moved or sent.</p>
      <div className="ops-row">
        <SingleSelectFilter label="Facility" value={fac} onChange={setFac} options={facilities.map(f => ({ value: f.id, label: f.name }))} />
        <SingleSelectFilter label="Door (empty = whole facility)" value={door} onChange={setDoor} options={doors.map(d => ({ value: d.id, label: d.code }))} />
        <Input type="datetime-local" aria-label="From" value={start} onChange={e => setStart(e.target.value)} />
        <Input type="datetime-local" aria-label="Until" value={end} onChange={e => setEnd(e.target.value)} />
        <Button disabled={!fac || !start || !end} onClick={run}>Preview</Button>
      </div>
      {err && <Banner variant="error">{err}</Banner>}
      {res && (res.affected.length === 0 ? <p className="ops-sub">No live booking would be affected.</p> : (
        <ul className="ops-list">{res.affected.map((x: any) => (
          <li key={x.appointment.id}><span className="ops-stack"><strong>{x.appointment.reference ?? 'Booking'} · {fmtDateTime(x.appointment.scheduled_at, tz)}</strong>
            <span className="ops-sub">{x.alternatives.length ? `Could move to ${x.alternatives.map((o: any) => `${o.doorCode} ${fmtDateTime(o.start, tz)}`).join(', ')}` : 'No alternative door free'}</span></span>
            <Link to={`/tracking/dock-schedule/${x.appointment.id}`}>Open</Link></li>))}</ul>))}
    </SectionCard>
    <DivertForm facilities={facilities} />
  </div>);
}

function DivertForm({ facilities }: { facilities: { id: string; name: string; timezone: string }[] }) {
  const [trips, setTrips] = useState<{ id: string; origin: string | null; destination: string | null; status: string }[]>([]);
  const [trip, setTrip] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { apiFetch<any[]>('/v1/tracking/trips').then(r => setTrips(r.filter(t => ['PLANNED', 'IN_PROGRESS'].includes(t.status)))).catch(() => setTrips([])); }, []);
  const tz = facilities.find(f => f.id === to)?.timezone ?? 'Africa/Dar_es_Salaam';
  async function run() {
    setErr(null);
    const r = await postWithDetails('/v1/tracking/exceptions/what-if', { kind: 'diversion', trip_id: trip, facility_id: to });
    if (r.ok) setRes(r.data); else setErr(r.error);
  }
  return (
    <SectionCard title="Preview a diversion">
      <p className="ops-sub">What sending a trip to another facility would mean. Nothing is booked, moved or sent.</p>
      <div className="ops-row">
        <SingleSelectFilter label="Trip" value={trip} onChange={setTrip} options={trips.map(t => ({ value: t.id, label: `${t.origin ?? '?'} → ${t.destination ?? '?'}` }))} />
        <SingleSelectFilter label="Divert to" value={to} onChange={setTo} options={facilities.map(f => ({ value: f.id, label: f.name }))} />
        <Button disabled={!trip || !to} onClick={run}>Preview</Button>
      </div>
      {err && <Banner variant="error">{err}</Banner>}
      {res && <ul className="ops-list">
        <li><span>Change in distance</span><span>{res.addedKm != null ? `${res.addedKm > 0 ? '+' : ''}${res.addedKm} km, ${res.addedMinutes > 0 ? '+' : ''}${res.addedMinutes} min` : `Not calculable: missing ${res.missing?.join('; ')}`}</span></li>
        {res.estimatedArrival && <li><span>Estimated arrival at {res.to}</span><span>{fmtDateTime(res.estimatedArrival, tz)}{res.missesTripPlannedEnd ? ' · ends after the trip’s planned finish' : ''}</span></li>}
        <li><span>Doors free there</span><span>{res.alternatives.length ? res.alternatives.map((o: any) => `${o.doorCode} ${fmtDateTime(o.start, tz)}`).join(', ') : 'None eligible in the next 12 hours'}</span></li>
        <li><span /><span className="ops-sub">{res.method}{res.positionAt ? ` Truck position from ${fmtDateTime(res.positionAt, tz)}.` : ''}</span></li>
      </ul>}
    </SectionCard>
  );
}

function HandoverView() {
  const [hours, setHours] = useState('12');
  const [h, setH] = useState<Handover | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setH(null); apiFetch<Handover>(`/v1/tracking/handover?hours=${hours}`).then(setH).catch(e => setErr(e.message)); }, [hours]);
  const tz = 'Africa/Dar_es_Salaam';
  return (
    <div className="ops-stack" style={{ gap: 16 }}>
      <SingleSelectFilter label="Covering the last" value={hours} onChange={v => setHours(v ?? '12')} options={['8', '12', '24'].map(x => ({ value: x, label: `${x} hours` }))} />
      {err && <Banner variant="error">{err}</Banner>}
      {!h ? <SectionLoading label="Building the handover…" /> : <>
        <SectionCard title="For the next shift">
          {h.suggestions.length === 0 && h.open.length === 0 ? <p className="ops-sub">Nothing open.</p> : (
            <ul className="ops-list">
              {h.open.map(e => <li key={e.key}><span className="ops-stack"><strong>{e.subject.label}</strong><span className="ops-sub">{e.observation} · {e.state.assigneeName ? `owner ${e.state.assigneeName}` : 'no owner'}{e.dueAt ? ` · due ${fmtDateTime(e.dueAt, e.facility?.timezone ?? tz)}` : ''}</span></span><Link to={e.subject.href}>Open</Link></li>)}
              {h.suggestions.map((s, i) => <li key={i}><span className="ops-stack"><span>{s.text}</span><span className="ops-sub">Because: {s.evidence}</span></span><Link to={s.href}>Open</Link></li>)}
            </ul>)}
          <p className="ops-sub">Suggestions are fixed rules applied to recorded events; no AI is involved.</p>
        </SectionCard>
        <SectionCard title={`What happened since ${fmtDateTime(h.since, tz)} (${h.events.length})`}>
          {h.events.length === 0 ? <p className="ops-sub">Nothing was recorded in this period.</p> : (
            <ul className="ops-list">{h.events.map((e, i) => <li key={i}><span>{e.text}{e.who ? <span className="ops-sub"> · {e.who}</span> : null}</span><span className="ops-row"><span className="ops-sub">{fmtDateTime(e.at, tz)}</span>{e.href && <Link to={e.href}>Open</Link>}</span></li>)}</ul>)}
        </SectionCard>
      </>}
    </div>
  );
}

export default TrackingExceptions;
