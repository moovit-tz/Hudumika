import { useState } from 'react';
import { useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { Input } from '../components/ui/input.js';
import { Label } from '../components/ui/label.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { apiFetch } from '../lib/api.js';
import { zonedToIso } from '../lib/facility-time.js';
import './tracking/ops.css';

/** Add a delivery or pickup to the unassigned queue (assign it to a run from the board). */
export function TrackingDispatchStopNew() {
  const navigate = useNavigate();
  const tz = 'Africa/Dar_es_Salaam';
  const [f, setF] = useState({ kind: 'drop', address: '', latitude: '', longitude: '', window_start: '', window_end: '', contact_name: '', contact_phone: '', instructions: '', handling: '', pod_required: 'none', parcels: '', weight_kg: '', reference: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const n = (v: string) => (v.trim() === '' ? null : Number(v));
  async function save() {
    setError(null); setBusy(true);
    try {
      await apiFetch('/v1/tracking/dispatch/stops', { method: 'POST', body: JSON.stringify({
        kind: f.kind, address: f.address.trim(), latitude: n(f.latitude), longitude: n(f.longitude),
        window_start: f.window_start ? zonedToIso(f.window_start, tz) : null, window_end: f.window_end ? zonedToIso(f.window_end, tz) : null,
        contact_name: f.contact_name.trim() || null, contact_phone: f.contact_phone.trim() || null, instructions: f.instructions.trim() || null,
        handling: f.handling.split(',').map(x => x.trim()).filter(Boolean), pod_required: f.pod_required, parcels: n(f.parcels), weight_kg: n(f.weight_kg), reference: f.reference.trim() || null }) });
      navigate('/tracking/dispatch');
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }
  const field = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => <div className="ops-stack"><Label htmlFor={`ns-${k}`}>{label}</Label><Input id={`ns-${k}`} value={f[k]} onChange={set(k)} {...extra} /></div>;
  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Dispatch', 'New stop']} titlePlain="New" titleEm="stop" subtitle={`Goes to the unassigned queue. Times are ${tz}. Without coordinates no ETA can be estimated.`} />
      {error && <Banner variant="error">{error}</Banner>}
      <div className="ops-panel" style={{ display: 'grid', gap: 12, maxWidth: 720 }}>
        <SingleSelectFilter label="Type" value={f.kind} onChange={v => setF({ ...f, kind: v ?? 'drop' })} options={[{ value: 'drop', label: 'Delivery' }, { value: 'pickup', label: 'Pickup' }]} />
        {field('address', 'Address')}
        <div className="ops-row">{field('latitude', 'Latitude', { inputMode: 'decimal' })}{field('longitude', 'Longitude', { inputMode: 'decimal' })}</div>
        <div className="ops-row">{field('window_start', 'Promised from', { type: 'datetime-local' })}{field('window_end', 'Promised by', { type: 'datetime-local' })}</div>
        <div className="ops-row">{field('contact_name', 'Contact')}{field('contact_phone', 'Contact phone')}</div>
        {field('instructions', 'Delivery instructions')}
        {field('handling', 'Handling (comma separated, e.g. fragile, keep cold)')}
        <SingleSelectFilter label="Proof of delivery" value={f.pod_required} onChange={v => setF({ ...f, pod_required: v ?? 'none' })} options={[{ value: 'none', label: 'None' }, { value: 'signature', label: 'Signature' }, { value: 'photo', label: 'Photo' }, { value: 'signature_and_photo', label: 'Signature and photo' }]} />
        <div className="ops-row">{field('parcels', 'Parcels', { inputMode: 'numeric' })}{field('weight_kg', 'Weight (kg)', { inputMode: 'decimal' })}{field('reference', 'Reference')}</div>
        <div className="ops-row"><Button disabled={busy || f.address.trim().length < 3} onClick={save}>Add to queue</Button><Button variant="ghost" onClick={() => navigate('/tracking/dispatch')}>Cancel</Button></div>
      </div>
    </div>
  );
}

export default TrackingDispatchStopNew;
