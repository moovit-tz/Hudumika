import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from '../lib/router.js';
import { FAILURE_REASON_LABELS, type EtaRunResult } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { postWithDetails } from '../lib/dock-ui.js';
import { fmtTime, fmtDateTime, zonedToIso, todayIn } from '../lib/facility-time.js';
import './tracking/ops.css';

interface Stop { id: string; sequence: number | null; kind: string; address: string; latitude: number | null; window_start: string | null; window_end: string | null; instructions: string | null;
  handling: string[]; pod_required: string; parcels: number | null; weight_kg: number | null; reference: string | null; status: string; contact_name: string | null; lastFailure?: { failure_reason: string; notes: string | null; recorded_at: string; attempt_no: number } | null }
interface Run {
  trip: { id: string; status: string; origin: string | null; destination: string | null; plan_version: number; published_revision: number; driver_id: string | null; driver_name: string | null; has_driver_phone: boolean;
    vehicle_name: string | null; plate_number: string | null; payload_capacity_kg: number | null; requires_reefer: boolean };
  position: { latitude: number; longitude: number; recorded_at: string; state: string } | null;
  stops: Stop[]; eta: EtaRunResult; counts: { total: number; delivered: number; failed: number; remaining: number };
  capacityProblem: string | null; unpublishedChanges: boolean;
  driverLink: { revision: number; channel: string; send_status: string; send_error: string | null; first_opened_at: string | null; acknowledged_at: string | null; provider_status: string | null; created_at: string } | null;
}
interface Board { asOf: string; timezone: string; date: string; assumptions: { averageSpeedKmh: number; roadFactor: number; serviceMinutes: number }; runs: Run[]; unassigned: Stop[]; failed: Stop[] }
interface Evaluation { planVersion: number; before: EtaRunResult; after: EtaRunResult; changes: { stopId: string; address: string; windowEnd: string | null; beforeEta: string | null; afterEta: string | null; beforeLate: number | null; afterLate: number | null }[];
  fuel: { beforeLitres: number | null; afterLitres: number | null; beforeCost: number | null; afterCost: number | null; currency: string | null; basis: string } }

const DONE = ['delivered', 'failed', 'returned', 'cancelled', 'arrived'];

/** Driver link evidence in words: only what the system actually recorded. */
function linkState(l: Run['driverLink'], published: number) {
  if (!published) return { text: 'Not published to the driver yet', tone: 'gray' as const };
  if (!l) return { text: `Revision ${published} published; no link sent`, tone: 'warning' as const };
  const parts = [`Revision ${l.revision}`];
  if (l.channel === 'none') parts.push(`not sent (${l.send_error ?? 'no channel'})`);
  else if (l.send_status === 'failed') parts.push(`SMS failed: ${l.send_error ?? 'unknown error'}`);
  else if (l.send_status === 'sent') parts.push(l.provider_status === 'delivered' ? 'SMS delivered (provider report)' : 'SMS accepted by provider; no delivery report');
  parts.push(l.first_opened_at ? `opened ${new Date(l.first_opened_at).toLocaleTimeString()}` : 'not opened');
  parts.push(l.acknowledged_at ? 'acknowledged by driver' : 'not acknowledged');
  const tone = l.send_status === 'failed' || l.channel === 'none' ? 'error' as const : l.acknowledged_at ? 'success' as const : 'info' as const;
  return { text: parts.join(' · '), tone };
}

/** The working day: who is out, where, what is late, and what changed. */
export function TrackingDispatch() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [b, setB] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const date = params.get('date');
  const load = useCallback(() => apiFetch<Board>(`/v1/tracking/dispatch/board${date ? `?date=${date}` : ''}`).then(r => { setB(r); setError(null); }).catch(e => setError(e.message)), [date]);
  useEffect(() => { void load(); }, [load]);

  const tz = b?.timezone ?? 'Africa/Dar_es_Salaam';
  async function act(path: string, body: unknown, done: string) {
    setNotice(null);
    const r = await postWithDetails(path, body);
    if (!r.ok) { setError(r.error); return false; }
    setError(null); setNotice(done); await load(); return true;
  }

  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Dispatch']} titlePlain="Dispatch" titleEm="board"
        subtitle={b ? `Operating day ${b.date} (${tz}). ETAs are estimates: straight-line distance × ${b.assumptions.roadFactor} at ${b.assumptions.averageSpeedKmh} km/h plus ${b.assumptions.serviceMinutes} min a stop; no live traffic. As of ${fmtTime(b.asOf, tz)}.` : 'Runs, stops and what needs a decision.'}
        actions={<>
          <Input type="date" aria-label="Day" value={date ?? (b ? b.date : todayIn(tz))} onChange={e => { const n = new URLSearchParams(params); n.set('date', e.target.value); setParams(n); }} style={{ width: 170 }} />
          <Button variant="outline" onClick={() => void load()}><Icon name="refresh" size={14} /><span>Refresh</span></Button>
          <Button variant="outline" onClick={() => navigate('/tracking/dispatch/stops/new')}><Icon name="plus" size={14} /><span>New stop</span></Button>
          <Button variant="outline" onClick={() => navigate('/tracking/route-planner')}><Icon name="map" size={14} /><span>Route planner</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {notice && <Banner variant="success">{notice}</Banner>}
      {!b && !error && <SectionLoading label="Loading the board…" />}
      {b && <>
        {b.runs.length === 0 && <Banner variant="info">No runs for this day. Create trips in the route planner or Trips, then add stops.</Banner>}
        <div className="ops-stack" style={{ gap: 16 }}>
          {b.runs.map(r => <RunCard key={r.trip.id} r={r} tz={tz} date={b.date} act={act} onOpen={() => navigate(`/tracking/dispatch/${r.trip.id}/preview`)} />)}
        </div>
        <div className="ops-grid-2">
          <SectionCard title={`Unassigned stops (${b.unassigned.length})`}>
            {b.unassigned.length === 0 ? <p className="ops-sub">Nothing waiting to be assigned.</p> : (
              <ul className="ops-list">{b.unassigned.map(s => <QueueRow key={s.id} s={s} tz={tz} runs={b.runs} act={act} />)}</ul>)}
          </SectionCard>
          <SectionCard title={`Failed deliveries (${b.failed.length})`}>
            {b.failed.length === 0 ? <p className="ops-sub">No failed deliveries.</p> : (
              <ul className="ops-list">{b.failed.map(s => <FailedRow key={s.id} s={s} tz={tz} act={act} />)}</ul>)}
          </SectionCard>
        </div>
      </>}
    </div>
  );
}

function RunCard({ r, tz, date, act, onOpen }: { r: Run; tz: string; date: string; act: (p: string, b: unknown, d: string) => Promise<boolean>; onOpen: () => void }) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [evError, setEvError] = useState<string | null>(null);
  const eta = (id: string) => r.eta.stops.find(x => x.id === id);
  const open = r.stops.filter(s => !DONE.includes(s.status));
  const fixed = r.stops.filter(s => DONE.includes(s.status));
  const link = linkState(r.driverLink, r.trip.published_revision);
  const behind = r.driverLink && r.driverLink.revision < r.trip.published_revision;
  const move = (i: number, d: -1 | 1) => setOrder(o => { const n = [...(o ?? open.map(s => s.id))]; const j = i + d; if (j < 0 || j >= n.length) return n; [n[i], n[j]] = [n[j], n[i]]; setEv(null); return n; });

  async function evaluate() {
    setEvError(null);
    const res = await postWithDetails<Evaluation>(`/v1/tracking/dispatch/trips/${r.trip.id}/evaluate`, { order: [...fixed.map(s => s.id), ...(order ?? [])] });
    if (res.ok) setEv(res.data); else setEvError(res.error);
  }

  return (
    <SectionCard title={`${r.trip.vehicle_name ?? 'Vehicle'}${r.trip.plate_number ? ` (${r.trip.plate_number})` : ''}`} action={<Link to={`/tracking/shipments/${r.trip.id}`}>Trip</Link>}>
      <div className="ops-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="ops-row">{r.trip.driver_name ? <><PersonAvatar userId={r.trip.driver_id ?? undefined} kind="drivers" name={r.trip.driver_name} size={24} /><strong>{r.trip.driver_name}</strong></> : <Badge variant="warning">No driver</Badge>}
          <span className="ops-sub">{r.counts.delivered}/{r.counts.total} delivered · {r.counts.remaining} to do{r.counts.failed ? ` · ${r.counts.failed} failed` : ''}</span></span>
        <span className="ops-sub">{r.position ? `${r.position.state === 'stale' ? 'Last known position' : 'Position'} ${fmtDateTime(r.position.recorded_at, tz)}` : 'No position ever reported'} · ETAs from: {r.eta.anchor.label}</span>
      </div>
      {r.stops.length === 0 && <p className="ops-sub">No stops on this run yet. Assign stops from the unassigned queue below.</p>}
      <div className="ops-row" style={{ marginBottom: 8 }}>
        <Badge variant={link.tone}>{link.text}</Badge>
        {r.unpublishedChanges && <Badge variant="warning">Plan changed since the driver&apos;s itinerary was published</Badge>}
        {behind && <Badge variant="warning">Driver&apos;s link is for revision {r.driverLink!.revision}</Badge>}
        {r.capacityProblem && <Badge variant="error">{r.capacityProblem}</Badge>}
        {r.trip.payload_capacity_kg == null && <Badge variant="gray">Load not checked: rated payload not recorded</Badge>}
        <span className="ops-sub">Finish {r.eta.finishAt ? fmtTime(r.eta.finishAt, tz, date) : 'unknown'}{r.eta.returnAt ? ` · back at depot ${fmtTime(r.eta.returnAt, tz, date)}` : ' · return not estimated (no depot location)'}{r.eta.totalKm != null ? ` · ${r.eta.totalKm} km left` : ''}</span>
      </div>
      <ol className="ops-list" aria-label="Stops">
        {[...fixed, ...(order ? order.map(id => open.find(s => s.id === id)!) : open)].map(s => {
          const e = eta(s.id); const isOpen = !DONE.includes(s.status); const i = (order ?? open.map(x => x.id)).indexOf(s.id);
          return (
            <li key={s.id} style={{ alignItems: 'flex-start' }}>
              <span className="ops-stack">
                <strong>{s.sequence}. {s.address}</strong>
                <span className="ops-sub">{s.window_start || s.window_end ? `Window ${fmtTime(s.window_start, tz, date)}–${fmtTime(s.window_end, tz, date)}` : 'No promised window'}
                  {[s.parcels != null && `${s.parcels} parcels`, s.weight_kg != null && `${s.weight_kg} kg`, ...s.handling, s.pod_required !== 'none' && `POD: ${s.pod_required.replace(/_/g, ' ')}`].filter(Boolean).map(x => ` · ${x}`).join('')}</span>
                {s.instructions && <span className="ops-sub">“{s.instructions}”</span>}
              </span>
              <span className="ops-stack" style={{ alignItems: 'flex-end' }}>
                {isOpen ? (e?.etaAt ? <>
                  <span>ETA {fmtTime(e.etaAt, tz, date)} <span className="ops-sub">(estimate)</span></span>
                  {e.lateMinutes ? <Badge variant="error">Forecast {e.lateMinutes} min after the window closes</Badge> : e.earlyMinutes ? <span className="ops-sub">Waits {e.earlyMinutes} min for the window</span> : null}
                </> : <span className="ops-sub">ETA unknown: {e?.unknownReason ?? 'not estimated'}</span>)
                  : <Badge variant={s.status === 'delivered' ? 'success' : s.status === 'failed' ? 'error' : 'gray'}>{s.status}</Badge>}
                {order && isOpen && <span className="ops-row">
                  <Button size="sm" variant="ghost" aria-label={`Move ${s.address} earlier`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="arrowUp" size={14} /></Button>
                  <Button size="sm" variant="ghost" aria-label={`Move ${s.address} later`} disabled={i === (order?.length ?? 0) - 1} onClick={() => move(i, 1)}><Icon name="arrowDown" size={14} /></Button>
                </span>}
              </span>
            </li>
          );
        })}
      </ol>
      {ev && (
        <div className="ops-panel" style={{ marginTop: 10 }}>
          <strong>Effect of the new order (nothing saved yet)</strong>
          <ul className="ops-list">
            <li><span>Missed windows</span><span>{ev.before.missedWindows} → {ev.after.missedWindows}</span></li>
            <li><span>Distance left</span><span>{ev.before.totalKm ?? '?'} km → {ev.after.totalKm ?? '?'} km</span></li>
            <li><span>Finish</span><span>{ev.before.finishAt ? fmtTime(ev.before.finishAt, tz, date) : '?'} → {ev.after.finishAt ? fmtTime(ev.after.finishAt, tz, date) : '?'}</span></li>
            {ev.after.returnAt && <li><span>Back at depot</span><span>{ev.before.returnAt ? fmtTime(ev.before.returnAt, tz, date) : '?'} → {fmtTime(ev.after.returnAt, tz, date)}</span></li>}
            <li><span>Fuel</span><span className="ops-sub">{ev.fuel.afterLitres != null ? `${ev.fuel.beforeLitres} L → ${ev.fuel.afterLitres} L${ev.fuel.afterCost != null ? ` (${ev.fuel.beforeCost} → ${ev.fuel.afterCost} ${ev.fuel.currency ?? ''})` : ''}. ` : ''}{ev.fuel.basis}</span></li>
            {ev.changes.filter(c => c.beforeEta !== c.afterEta).map(c => <li key={c.stopId}><span>{c.address}</span><span className="ops-sub">{c.beforeEta ? fmtTime(c.beforeEta, tz, date) : '?'} → {c.afterEta ? fmtTime(c.afterEta, tz, date) : '?'}{c.afterLate ? ` · ${c.afterLate} min late` : c.beforeLate ? ' · now on time' : ''}</span></li>)}
          </ul>
          <span className="ops-sub">{ev.after.method}</span>
        </div>
      )}
      {evError && <Banner variant="error">{evError}</Banner>}
      <div className="ops-row" style={{ marginTop: 10 }}>
        {!order && open.length > 1 && <Button variant="outline" size="sm" onClick={() => { setOrder(open.map(s => s.id)); setEv(null); }}><Icon name="arrowUpDown" size={14} /> Reorder stops</Button>}
        {order && <>
          <Button variant="outline" size="sm" onClick={evaluate}>Evaluate</Button>
          <Button size="sm" disabled={!ev} onClick={async () => { if (await act(`/v1/tracking/dispatch/trips/${r.trip.id}/order`, { expected_plan_version: ev!.planVersion, order: [...fixed.map(s => s.id), ...order] }, 'New order saved. Publish it to update the driver.')) { setOrder(null); setEv(null); } }}>Commit order</Button>
          <Button variant="ghost" size="sm" onClick={() => { setOrder(null); setEv(null); }}>Discard</Button>
        </>}
        {!order && r.stops.length > 0 && (r.unpublishedChanges || !r.trip.published_revision) && <Button size="sm" onClick={() => act(`/v1/tracking/dispatch/trips/${r.trip.id}/publish`, { expected_plan_version: r.trip.plan_version }, 'Itinerary published. Send the driver the link.')}><Icon name="send" size={14} /> Publish to driver</Button>}
        {!order && r.trip.published_revision > 0 && <Button variant="outline" size="sm" onClick={() => act(`/v1/tracking/dispatch/trips/${r.trip.id}/send-link`, {}, r.trip.has_driver_phone ? 'Link sent (see the status above for what the provider reported).' : 'Link created; the driver has no phone on file, so it was not sent.')}>{r.driverLink?.send_status === 'failed' ? 'Retry sending link' : 'Send driver link'}</Button>}
        {r.trip.published_revision > 0 && <Button variant="ghost" size="sm" onClick={onOpen}>Preview driver view</Button>}
      </div>
    </SectionCard>
  );
}

function QueueRow({ s, tz, runs, act }: { s: Stop; tz: string; runs: Run[]; act: (p: string, b: unknown, d: string) => Promise<boolean> }) {
  const [trip, setTrip] = useState<string | null>(null);
  const run = runs.find(r => r.trip.id === trip);
  return (
    <li>
      <span className="ops-stack"><strong>{s.address}</strong><span className="ops-sub">{s.window_start || s.window_end ? `${fmtDateTime(s.window_start, tz)}–${fmtTime(s.window_end, tz)}` : 'No window'}{s.weight_kg != null ? ` · ${s.weight_kg} kg` : ''}{s.latitude == null ? ' · no coordinates (no ETA possible)' : ''}</span></span>
      <span className="ops-row">
        <SingleSelectFilter label="Run" value={trip} onChange={setTrip} options={runs.filter(r => ['PLANNED', 'IN_PROGRESS'].includes(r.trip.status)).map(r => ({ value: r.trip.id, label: `${r.trip.vehicle_name ?? 'Vehicle'}${r.trip.driver_name ? ` · ${r.trip.driver_name}` : ''}` }))} />
        <Button size="sm" disabled={!run} onClick={() => run && act(`/v1/tracking/dispatch/stops/${s.id}/assign`, { trip_id: run.trip.id, expected_plan_version: run.trip.plan_version }, 'Stop assigned. Review the run and publish when ready.')}>Assign</Button>
      </span>
    </li>
  );
}

function FailedRow({ s, tz, act }: { s: Stop; tz: string; act: (p: string, b: unknown, d: string) => Promise<boolean> }) {
  const [resched, setResched] = useState(false);
  const [ws, setWs] = useState(''); const [we, setWe] = useState('');
  const f = s.lastFailure;
  return (
    <li style={{ alignItems: 'flex-start' }}>
      <span className="ops-stack"><strong>{s.address}</strong>
        <span className="ops-sub">{f ? `Attempt ${f.attempt_no} failed ${fmtDateTime(f.recorded_at, tz)}: ${FAILURE_REASON_LABELS[f.failure_reason as keyof typeof FAILURE_REASON_LABELS] ?? f.failure_reason}${f.notes ? ` (“${f.notes}”)` : ''}` : 'Failed'}</span>
        {resched && <span className="ops-row"><Input type="datetime-local" aria-label="New window start" value={ws} onChange={e => setWs(e.target.value)} /><Input type="datetime-local" aria-label="New window end" value={we} onChange={e => setWe(e.target.value)} />
          <Button size="sm" disabled={!ws || !we} onClick={() => act(`/v1/tracking/dispatch/stops/${s.id}/recover`, { action: 'reschedule', window_start: zonedToIso(ws, tz), window_end: zonedToIso(we, tz) }, 'Rescheduled into the unassigned queue.')}>Save</Button></span>}
      </span>
      <span className="ops-row">
        <Button size="sm" variant="outline" onClick={() => act(`/v1/tracking/dispatch/stops/${s.id}/recover`, { action: 'reattempt' }, 'Back on the run for another attempt. Publish to update the driver.')}>Reattempt</Button>
        <Button size="sm" variant="outline" onClick={() => setResched(v => !v)}>Reschedule</Button>
        <Button size="sm" variant="ghost" onClick={() => act(`/v1/tracking/dispatch/stops/${s.id}/recover`, { action: 'return_to_depot' }, 'Marked for return to the depot.')}>Return to depot</Button>
      </span>
    </li>
  );
}

export default TrackingDispatch;
