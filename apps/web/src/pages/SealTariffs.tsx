import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Combobox } from '../components/ui/combobox.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { Switch } from '../components/ui/switch.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealToolbar } from './seal/SealKit.js';

interface Band { from_day: number; to_day: number; daily_rate: number; daily_rate_40?: number }
type Method = 'flat_per_lot' | 'per_cbm' | 'per_container';
type Trigger = 'gate_in' | 'gate_out' | 'lift' | 'examination' | 'dg_container' | 'manual';
interface Charge { code: string; name: string; trigger: Trigger; unit: 'per_container' | 'per_consignment'; rate20: number; rate40: number | null; currency: string }
interface Tariff {
  id: string; compartmentId: string; compartmentName: string; ownerId: string; ownerName: string; name: string;
  billingMethod: Method; freeDays: number; rateBands: Band[]; handlingFeeFlat: number; liftFee: number;
  currency: string; effectiveFrom: string; effectiveTo: string | null; version: number; active: boolean;
  contractRef: string | null; paymentTermsDays: number | null; minContainersPerMonth: number | null; noticeDaysBeforeEta: number | null; notes: string | null;
  charges: Charge[];
}
interface ChargeRow { code: string; name: string; trigger: Trigger; unit: 'per_container' | 'per_consignment'; rate20: string; rate40: string; currency: string }

const TRIGGERS: { value: Trigger; label: string }[] = [
  { value: 'gate_in', label: 'At gate-in' }, { value: 'gate_out', label: 'At gate-out' }, { value: 'lift', label: 'Each lift' },
  { value: 'examination', label: 'Customs examination' }, { value: 'dg_container', label: 'Dangerous goods box' }, { value: 'manual', label: 'Added by clerk' },
];
const codeOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'charge';
interface Customer { id: string; name: string; category?: string }
interface Compartment { id: string; name: string; code: string; storage_fee_currency?: string }
interface BandRow { upTo: string; rate: string; rate40: string }

const today = () => new Date().toISOString().slice(0, 10);
const day = (v: string | null) => (v ? new Date(v).toISOString().slice(0, 10) : null);

/** Bands typed as "up to day N at rate R"; the last row has no end. */
function toBands(rows: BandRow[]): Band[] {
  const out: Band[] = [];
  let from = 1;
  rows.forEach((r, i) => {
    const last = i === rows.length - 1;
    const to = last ? 9999 : Math.floor(Number(r.upTo));
    out.push({ from_day: from, to_day: to, daily_rate: Number(r.rate) || 0, ...(r.rate40 !== '' ? { daily_rate_40: Number(r.rate40) || 0 } : {}) });
    from = to + 1;
  });
  return out;
}

function describeBands(t: Tariff) {
  const unit = t.billingMethod === 'per_cbm' ? '/m³/day' : t.billingMethod === 'per_container' ? '/box/day' : '/lot/day';
  return t.rateBands.map(b => {
    const days = b.to_day >= 9999 ? `day ${b.from_day}+` : `days ${b.from_day}–${b.to_day}`;
    const rate = t.billingMethod === 'per_container' ? `${b.daily_rate.toLocaleString()} (20 ft) / ${(b.daily_rate_40 ?? b.daily_rate).toLocaleString()} (40 ft)` : b.daily_rate.toLocaleString();
    return `${days}: ${rate} ${t.currency}${unit}`;
  }).join(' · ');
}

const emptyForm = {
  ownerId: '', compartmentId: '', name: '', billingMethod: 'per_container' as Method, freeDays: '21', handlingFeeFlat: '0', liftFee: '0', currency: 'USD', effectiveFrom: today(),
  contractRef: '', paymentTermsDays: '', minContainersPerMonth: '', noticeDaysBeforeEta: '', notes: '',
};
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

export function SealTariffs() {
  const [compartmentId] = useSealCompartmentId();
  const [tariffs, setTariffs] = useState<Tariff[] | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [compartments, setCompartments] = useState<Compartment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<'new' | Tariff | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [bands, setBands] = useState<BandRow[]>([{ upTo: '', rate: '', rate40: '' }]);
  const [charges, setCharges] = useState<ChargeRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [showOld, setShowOld] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (compartmentId) p.set('compartment_id', compartmentId);
    if (showOld) p.set('include_inactive', '1');
    apiFetch(`/v1/seal/tariffs?${p}`).then(setTariffs).catch((e: Error) => setError(e.message));
  }, [compartmentId, showOld]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    apiFetch('/v1/customers').then((r: any) => setCustomers(Array.isArray(r) ? r : r.data || r.customers || [])).catch(() => setCustomers([]));
    apiFetch('/v1/seal/compartments').then((rows: Compartment[]) => setCompartments(rows)).catch(() => setCompartments([]));
  }, []);

  function startNew() {
    setForm({ ...emptyForm, compartmentId: compartmentId ?? (compartments.length === 1 ? compartments[0].id : '') });
    setBands([{ upTo: '', rate: '', rate40: '' }]);
    setCharges([]);
    setEditing('new');
  }
  function startRevise(t: Tariff) {
    setForm({ ownerId: t.ownerId, compartmentId: t.compartmentId, name: t.name, billingMethod: t.billingMethod, freeDays: String(t.freeDays),
      handlingFeeFlat: String(t.handlingFeeFlat), liftFee: String(t.liftFee), currency: t.currency, effectiveFrom: today(),
      contractRef: t.contractRef ?? '', paymentTermsDays: t.paymentTermsDays?.toString() ?? '', minContainersPerMonth: t.minContainersPerMonth?.toString() ?? '',
      noticeDaysBeforeEta: t.noticeDaysBeforeEta?.toString() ?? '', notes: t.notes ?? '' });
    setBands(t.rateBands.map(b => ({ upTo: b.to_day >= 9999 ? '' : String(b.to_day), rate: String(b.daily_rate), rate40: b.daily_rate_40 != null ? String(b.daily_rate_40) : '' })));
    setCharges(t.charges.map(c => ({ ...c, rate20: String(c.rate20), rate40: c.rate40 != null ? String(c.rate40) : '' })));
    setEditing(t);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const body = {
      name: form.name.trim(), billingMethod: form.billingMethod, freeDays: Math.floor(Number(form.freeDays) || 0),
      rateBands: toBands(bands), handlingFeeFlat: Number(form.handlingFeeFlat) || 0, liftFee: Number(form.liftFee) || 0,
      currency: form.currency.trim().toUpperCase(), effectiveFrom: form.effectiveFrom,
      contractRef: form.contractRef.trim() || null, paymentTermsDays: numOrNull(form.paymentTermsDays),
      minContainersPerMonth: numOrNull(form.minContainersPerMonth), noticeDaysBeforeEta: numOrNull(form.noticeDaysBeforeEta), notes: form.notes.trim() || null,
      charges: charges.filter(c => c.name.trim()).map(c => ({
        code: c.code || codeOf(c.name), name: c.name.trim(), trigger: c.trigger, unit: c.unit,
        rate20: Number(c.rate20) || 0, rate40: c.rate40.trim() === '' ? null : Number(c.rate40), currency: (c.currency || form.currency).trim().toUpperCase(),
      })),
    };
    try {
      if (editing === 'new') await apiFetch('/v1/seal/tariffs', { method: 'POST', body: JSON.stringify({ ...body, ownerId: form.ownerId, compartmentId: form.compartmentId }) });
      else if (editing) await apiFetch(`/v1/seal/tariffs/${editing.id}/revise`, { method: 'POST', body: JSON.stringify(body) });
      setEditing(null);
      load();
    } catch (err: any) {
      showAlert(err.message || 'The tariff could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function deactivate(t: Tariff) {
    if (!await showConfirm(`Deactivate ${t.name} for ${t.ownerName}? New charges fall back to the facility's own rate.`, { title: 'Deactivate tariff', confirmLabel: 'Deactivate', variant: 'danger' })) return;
    try {
      await apiFetch(`/v1/seal/tariffs/${t.id}/deactivate`, { method: 'POST', body: '{}' });
      load();
    } catch (err: any) { showAlert(err.message); }
  }

  const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));
  const bandsValid = bands.every((b, i) => Number(b.rate) >= 0 && b.rate !== '' && (i === bands.length - 1 || Number(b.upTo) >= (i === 0 ? 1 : Number(bands[i - 1].upTo) + 1)));

  const unitLabel = form.billingMethod === 'per_cbm' ? 'm³' : form.billingMethod === 'per_container' ? 'box' : 'lot';
  const visible = (tariffs ?? []);
  const inForce = visible.filter(t => t.active && !(t.effectiveTo && t.effectiveTo < today()));
  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Billing', 'Customer rates']} titlePlain="Customer" titleEm="rates"
        subtitle="Contract tariffs: storage after free days in day bands, and the charges in the tariff book. Customers without a tariff pay the facility's own rate."
        actions={<Button onClick={startNew}><Icon name="plus" size={14} /><span>New tariff</span></Button>} />
      {error && <Banner variant="error">{error}</Banner>}

      {editing && (
        <form onSubmit={save} className="sk-page">
          <SealSection title={editing === 'new' ? 'New tariff' : `Revise ${editing.name}`}
            description={editing === 'new' ? 'Who it is for, how storage is charged and when it starts.' : `Saves version ${editing.version + 1}. Invoices already issued keep version ${editing.version}; the old version ends the day before the new one starts.`}>
            <SealFormGrid columns={3}>
              {editing === 'new' && <>
                <SealField label="Customer" required><Combobox options={customers.map(c => ({ value: c.id, label: c.name, sublabel: c.category }))} value={form.ownerId} onChange={set('ownerId')} placeholder="Search customers" emptyText="No matching customers." aria-label="Customer" /></SealField>
                <SealField label="Facility" htmlFor="tf-fac" required>
                  <Select value={form.compartmentId} onValueChange={set('compartmentId')}><SelectTrigger id="tf-fac" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                    <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
                </SealField>
              </>}
              <SealField label="Tariff name" htmlFor="tf-name" required><Input id="tf-name" value={form.name} onChange={e => set('name')(e.target.value)} placeholder="2027 annual contract" /></SealField>
              <SealField label="Storage charged" htmlFor="tf-method">
                <Select value={form.billingMethod} onValueChange={v => set('billingMethod')(v)}><SelectTrigger id="tf-method" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="per_container">Per container per day (20 / 40 ft)</SelectItem><SelectItem value="flat_per_lot">Per lot per day</SelectItem><SelectItem value="per_cbm">Per m³ per day</SelectItem></SelectContent></Select>
              </SealField>
              <SealField label="Free days" htmlFor="tf-free"><Input id="tf-free" type="number" min="0" max="365" value={form.freeDays} onChange={e => set('freeDays')(e.target.value)} /></SealField>
              <SealField label="Currency" htmlFor="tf-cur"><Input id="tf-cur" value={form.currency} maxLength={3} onChange={e => set('currency')(e.target.value.toUpperCase())} /></SealField>
              <SealField label="Starts on" required><DatePicker date={parseDateOnly(form.effectiveFrom)} onChange={d => set('effectiveFrom')(d ? toDateOnlyString(d) : today())} triggerClassName="w-full" aria-label="Starts on" /></SealField>
              <SealField label="One-off handling fee" htmlFor="tf-handle"><Input id="tf-handle" type="number" min="0" step="any" value={form.handlingFeeFlat} onChange={e => set('handlingFeeFlat')(e.target.value)} /></SealField>
              <SealField label="Fee per container lift" htmlFor="tf-lift"><Input id="tf-lift" type="number" min="0" step="any" value={form.liftFee} onChange={e => set('liftFee')(e.target.value)} /></SealField>
            </SealFormGrid>
          </SealSection>

          <SealSection title="Storage after the free days" description={`Daily rate in ${form.currency || 'the tariff currency'} per ${unitLabel}. The last band runs with no end.`}>
            <div className="sk-bands">
              {bands.map((b, i) => {
                const from = i === 0 ? 1 : (Number(bands[i - 1].upTo) || 0) + 1;
                const last = i === bands.length - 1;
                const upd = (patch: Partial<BandRow>) => setBands(rows => rows.map((r, j) => j === i ? { ...r, ...patch } : r));
                return (
                  <div key={i} className="sk-band">
                    <span className="sk-band-range">Day {from}{last ? ' onwards' : ' to'}</span>
                    {!last ? <Input type="number" min={from} value={b.upTo} onChange={e => upd({ upTo: e.target.value })} aria-label={`Band ${i + 1} last day`} className="sk-band-num" /> : <span />}
                    <Input type="number" min="0" step="any" value={b.rate} onChange={e => upd({ rate: e.target.value })} aria-label={`Band ${i + 1} rate${form.billingMethod === 'per_container' ? ', 20 ft' : ''}`} placeholder={form.billingMethod === 'per_container' ? '20 ft' : 'Rate'} className="sk-band-num" />
                    {form.billingMethod === 'per_container' ? <Input type="number" min="0" step="any" value={b.rate40} onChange={e => upd({ rate40: e.target.value })} aria-label={`Band ${i + 1} rate, 40 ft`} placeholder="40 ft" className="sk-band-num" /> : <span />}
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove band ${i + 1}`} disabled={bands.length === 1} onClick={() => setBands(rows => rows.filter((_, j) => j !== i))}><Icon name="close" size={14} /></Button>
                  </div>
                );
              })}
            </div>
            <div><Button type="button" variant="outline" onClick={() => setBands(rows => [...rows.slice(0, -1), { ...rows[rows.length - 1], upTo: rows[rows.length - 1].upTo || String((Number(rows[rows.length - 2]?.upTo) || 0) + 10) }, { upTo: '', rate: '', rate40: '' }])}><Icon name="plus" size={14} /><span>Add a band</span></Button></div>
          </SealSection>

          <SealSection title="Tariff book charges" description="Handling, port transfer, verification, removal and other charges, each applied at the event that triggers it.">
            {charges.length === 0 && <p className="sk-sub">No charges yet.</p>}
            {charges.map((c, i) => {
              const upd = (patch: Partial<ChargeRow>) => setCharges(rows => rows.map((r, j) => j === i ? { ...r, ...patch } : r));
              return (
                <div key={i} className="sk-charge">
                  <SealField label="Charge" htmlFor={`ch-n-${i}`}><Input id={`ch-n-${i}`} value={c.name} onChange={e => upd({ name: e.target.value, code: c.code && c.code !== codeOf(c.name) ? c.code : codeOf(e.target.value) })} placeholder="ICD handling" /></SealField>
                  <SealField label="When" htmlFor={`ch-w-${i}`}>
                    <Select value={c.trigger} onValueChange={v => upd({ trigger: v as Trigger })}><SelectTrigger id={`ch-w-${i}`} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{TRIGGERS.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent></Select>
                  </SealField>
                  <SealField label="Per" htmlFor={`ch-u-${i}`}>
                    <Select value={c.unit} onValueChange={v => upd({ unit: v as ChargeRow['unit'] })}><SelectTrigger id={`ch-u-${i}`} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="per_container">Container</SelectItem><SelectItem value="per_consignment">Shipment</SelectItem></SelectContent></Select>
                  </SealField>
                  <SealField label="20 ft" htmlFor={`ch-20-${i}`}><Input id={`ch-20-${i}`} type="number" min="0" step="any" value={c.rate20} onChange={e => upd({ rate20: e.target.value })} /></SealField>
                  <SealField label="40 ft" htmlFor={`ch-40-${i}`}><Input id={`ch-40-${i}`} type="number" min="0" step="any" value={c.rate40} onChange={e => upd({ rate40: e.target.value })} placeholder="Same" /></SealField>
                  <SealField label="Currency" htmlFor={`ch-c-${i}`}><Input id={`ch-c-${i}`} value={c.currency} maxLength={3} onChange={e => upd({ currency: e.target.value.toUpperCase() })} /></SealField>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove charge ${i + 1}`} onClick={() => setCharges(rows => rows.filter((_, j) => j !== i))}><Icon name="close" size={14} /></Button>
                </div>
              );
            })}
            <div><Button type="button" variant="outline" onClick={() => setCharges(rows => [...rows, { code: '', name: '', trigger: 'gate_in', unit: 'per_container', rate20: '', rate40: '', currency: form.currency }])}><Icon name="plus" size={14} /><span>Add a charge</span></Button></div>
          </SealSection>

          <SealSection title="Contract terms" description="Optional.">
            <SealFormGrid columns={4}>
              <SealField label="Contract reference" htmlFor="tf-ref"><Input id="tf-ref" value={form.contractRef} onChange={e => set('contractRef')(e.target.value)} /></SealField>
              <SealField label="Payment terms (days)" htmlFor="tf-pay"><Input id="tf-pay" type="number" min="0" value={form.paymentTermsDays} onChange={e => set('paymentTermsDays')(e.target.value)} /></SealField>
              <SealField label="Minimum containers a month" htmlFor="tf-min"><Input id="tf-min" type="number" min="0" value={form.minContainersPerMonth} onChange={e => set('minContainersPerMonth')(e.target.value)} /></SealField>
              <SealField label="Documents due (days before arrival)" htmlFor="tf-notice"><Input id="tf-notice" type="number" min="0" value={form.noticeDaysBeforeEta} onChange={e => set('noticeDaysBeforeEta')(e.target.value)} /></SealField>
            </SealFormGrid>
            <SealFormActions>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" loading={saving} disabled={!bandsValid || !form.name.trim() || (editing === 'new' && (!form.ownerId || !form.compartmentId))}>{editing === 'new' ? 'Create tariff' : 'Save new version'}</Button>
            </SealFormActions>
          </SealSection>
        </form>
      )}

      <MetricsRow cards={[
        { title: 'Tariffs in force', value: String(inForce.length), icon: 'tag', emphasis: 'primary' },
        { title: 'Customers on a tariff', value: String(new Set(inForce.map(t => t.ownerId)).size), icon: 'users' },
        { title: 'Ending in 30 days', value: String(inForce.filter(t => t.effectiveTo && new Date(t.effectiveTo).getTime() - Date.now() < 30 * 86400000).length), icon: 'clock' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar end={<label className="sk-row sk-check"><Switch checked={showOld} onCheckedChange={setShowOld} aria-label="Show ended and inactive tariffs" /><span>Show ended and inactive</span></label>}>
            <span className="sk-sub">{tariffs ? `${tariffs.length} tariff${tariffs.length === 1 ? '' : 's'}` : ''}</span>
          </SealToolbar>
        </div>
        {!tariffs ? <SectionLoading label="Loading tariffs…" /> : tariffs.length === 0 ? (
          <SealEmpty icon="tag" title="No customer tariffs yet" message="Every customer pays the facility's own rate until you add a contract tariff." action={<Button onClick={startNew}><Icon name="plus" size={14} /><span>New tariff</span></Button>} />
        ) : (
          <ul className="sk-section-body sk-tariff-list">
            {tariffs.map(t => {
              const ended = t.effectiveTo && t.effectiveTo < today();
              return (
                <li key={t.id} className="sk-move">
                  <div className="sk-row sk-between sk-top">
                    <span className="sk-row"><CompanyAvatar id={t.ownerId} name={t.ownerName} size={32} /><span className="sk-stack"><strong>{t.ownerName}</strong><span className="sk-sub">{t.name} · version {t.version} · {t.compartmentName}</span></span></span>
                    {!t.active ? <Badge variant="gray">Inactive</Badge> : ended ? <Badge variant="gray">Ended</Badge> : <Badge variant="success">In force</Badge>}
                  </div>
                  <dl className="sk-mini-facts sk-mini-facts-4">
                    <div><dt>Free days</dt><dd>{t.freeDays}</dd></div>
                    <div><dt>Storage</dt><dd>{describeBands(t)}</dd></div>
                    <div><dt>Lift</dt><dd>{t.liftFee > 0 ? `${t.liftFee.toLocaleString()} ${t.currency}` : '—'}</dd></div>
                    <div><dt>Terms</dt><dd>{[t.paymentTermsDays != null && `Pay in ${t.paymentTermsDays} days`, t.minContainersPerMonth != null && `Min ${t.minContainersPerMonth} boxes a month`].filter(Boolean).join(' · ') || '—'}</dd></div>
                  </dl>
                  {t.charges.length > 0 && (
                    <ul className="sk-list sk-list-boxed">
                      {t.charges.map(c => <li key={c.code}><span className="sk-stack"><span>{c.name}</span><span className="sk-sub">{TRIGGERS.find(x => x.value === c.trigger)?.label} · per {c.unit === 'per_container' ? 'container' : 'shipment'}</span></span><strong className="sk-qty">{c.rate20.toLocaleString()}{c.rate40 != null ? ` / ${c.rate40.toLocaleString()}` : ''} {c.currency}</strong></li>)}
                    </ul>
                  )}
                  <div className="sk-row sk-between">
                    <span className="sk-sub">{t.contractRef ? `${t.contractRef} · ` : ''}From {day(t.effectiveFrom)}{t.effectiveTo ? ` to ${day(t.effectiveTo)}` : ', no end date'}</span>
                    {t.active && !ended && <span className="sk-row-wrap"><Button size="sm" variant="outline" onClick={() => startRevise(t)}>Revise</Button><Button size="sm" variant="ghost" onClick={() => deactivate(t)}>Deactivate</Button></span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SealSection>
    </SealPage>
  );
}
