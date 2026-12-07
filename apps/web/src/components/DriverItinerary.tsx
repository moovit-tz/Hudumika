import { useState } from 'react';
import { FAILURE_REASONS, FAILURE_REASON_LABELS, type DriverItineraryView, type DriverStopView } from '@hudumika/types';
import { Button } from './ui/button.js';
import { Badge } from './ui/badge.js';
import { Input } from './ui/input.js';
import { SingleSelectFilter } from './ui/filter-dropdown.js';
import { fmtDateTime, fmtTime } from '../lib/facility-time.js';

const POD: Record<string, string> = { none: 'No proof needed', signature: 'Signature (name of the person signing)', photo: 'Photo', signature_and_photo: 'Signature and photo' };
const STATUS: Record<string, [string, 'gray' | 'info' | 'success' | 'error' | 'warning']> = {
  pending: ['To do', 'gray'], arrived: ['Arrived', 'info'], delivered: ['Delivered', 'success'], failed: ['Failed', 'error'], returned: ['Returned to depot', 'warning'],
  cancelled: ['Cancelled', 'gray'], reassigned: ['Moved off your run', 'warning'],
};

/**
 * One itinerary as a driver sees it. The dispatcher's preview renders this same component from the
 * same model with readOnly, so it shows no buttons and cannot record anything for the driver.
 */
export function DriverItinerary({ view, onAction, onAcknowledge, busy }: {
  view: DriverItineraryView;
  onAction?: (stop: DriverStopView, action: 'arrive' | 'deliver' | 'fail', extra: { receivedByName?: string; evidenceUrl?: string; failureReason?: string; notes?: string }) => void;
  onAcknowledge?: () => void;
  busy?: string | null;
}) {
  const tz = view.timezone;
  return (
    <div className="ops-stack" style={{ gap: 12 }}>
      <div className="ops-panel ops-stack" style={{ gap: 6 }}>
        <strong>{view.vehicle ?? 'Vehicle not recorded'}{view.driverName ? ` · ${view.driverName}` : ''}</strong>
        <span className="ops-sub">Itinerary revision {view.revision}, published {fmtDateTime(view.publishedAt, tz)} · times in {tz}</span>
        {!view.isLatest && <Badge variant="warning">A newer itinerary (revision {view.latestRevision}) has been published. Ask your dispatcher for the new link.</Badge>}
        {!view.readOnly && (view.acknowledgedAt
          ? <Badge variant="success">You confirmed this itinerary at {fmtDateTime(view.acknowledgedAt, tz)}</Badge>
          : <Button onClick={onAcknowledge} disabled={busy === 'ack'}>I have read this itinerary</Button>)}
        {view.readOnly && <span className="ops-sub">Preview of what the driver sees. Read-only: it cannot record arrival, delivery or acknowledgement.</span>}
      </div>
      <ol className="ops-stack" style={{ gap: 10, listStyle: 'none', padding: 0, margin: 0 }} aria-label="Stops">
        {view.stops.map(s => <StopCard key={s.id} s={s} tz={tz} next={s.id === view.nextStopId} onAction={onAction} busy={busy} readOnly={view.readOnly} />)}
      </ol>
    </div>
  );
}

function StopCard({ s, tz, next, onAction, busy, readOnly }: { s: DriverStopView; tz: string; next: boolean; onAction?: Parameters<typeof DriverItinerary>[0]['onAction']; busy?: string | null; readOnly: boolean }) {
  const [mode, setMode] = useState<'none' | 'deliver' | 'fail'>('none');
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const st = STATUS[s.status] ?? [s.status, 'gray'];
  return (
    <li className="ops-panel ops-stack" style={{ gap: 6, borderColor: next ? 'var(--teal)' : undefined }} aria-current={next ? 'step' : undefined}>
      <div className="ops-row" style={{ justifyContent: 'space-between' }}>
        <strong>{s.sequence}. {s.kind === 'pickup' ? 'Pick up' : 'Deliver'}{next ? ' (next)' : ''}</strong>
        <Badge variant={st[1]}>{st[0]}</Badge>
      </div>
      <span>{s.address}</span>
      {(s.windowStart || s.windowEnd) && <span className="ops-sub">Promised window {fmtTime(s.windowStart, tz)}–{fmtTime(s.windowEnd, tz)}</span>}
      {s.contactName && <span className="ops-sub">Contact {s.contactName}{s.contactPhone ? ` · ${s.contactPhone}` : ''}</span>}
      {s.instructions && <span className="ops-note">{s.instructions}</span>}
      <span className="ops-sub">{[s.parcels != null && `${s.parcels} parcel${s.parcels === 1 ? '' : 's'}`, s.weightKg != null && `${s.weightKg} kg`, ...s.handling, POD[s.podRequired]].filter(Boolean).join(' · ')}</span>
      {s.reference && <span className="ops-sub ops-mono">{s.reference}</span>}
      {!readOnly && s.allowedActions.length > 0 && (
        <div className="ops-stack" style={{ gap: 8 }}>
          {mode === 'none' && <div className="ops-row">
            {s.allowedActions.includes('arrive') && <Button variant="outline" disabled={busy === s.id} onClick={() => onAction?.(s, 'arrive', {})}>Arrived</Button>}
            {s.allowedActions.includes('deliver') && <Button onClick={() => setMode('deliver')}>Delivered</Button>}
            {s.allowedActions.includes('fail') && <Button variant="outline" onClick={() => setMode('fail')}>Could not deliver</Button>}
          </div>}
          {mode === 'deliver' && <>
            {(s.podRequired === 'signature' || s.podRequired === 'signature_and_photo') && <Input aria-label="Name of the person who signed" placeholder="Name of the person who signed" value={name} onChange={e => setName(e.target.value)} />}
            {(s.podRequired === 'photo' || s.podRequired === 'signature_and_photo') && <Input aria-label="Photo link" placeholder="Photo link" value={photo} onChange={e => setPhoto(e.target.value)} />}
            <div className="ops-row"><Button disabled={busy === s.id} onClick={() => onAction?.(s, 'deliver', { receivedByName: name.trim() || undefined, evidenceUrl: photo.trim() || undefined })}>Confirm delivered</Button><Button variant="ghost" onClick={() => setMode('none')}>Back</Button></div>
          </>}
          {mode === 'fail' && <>
            <SingleSelectFilter label="Reason" value={reason} onChange={setReason} options={FAILURE_REASONS.map(r => ({ value: r, label: FAILURE_REASON_LABELS[r] }))} />
            <Input aria-label="Notes" placeholder="What happened (optional)" value={notes} onChange={e => setNotes(e.target.value)} />
            <div className="ops-row"><Button variant="destructive" disabled={!reason || busy === s.id} onClick={() => onAction?.(s, 'fail', { failureReason: reason!, notes: notes.trim() || undefined })}>Record failed attempt</Button><Button variant="ghost" onClick={() => setMode('none')}>Back</Button></div>
          </>}
        </div>
      )}
    </li>
  );
}
