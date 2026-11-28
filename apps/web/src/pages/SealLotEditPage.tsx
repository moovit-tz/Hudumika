import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { SealLot, SealLotUpdate, SealCatalogProduct } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Combobox } from '../components/ui/combobox.js';
import { SwitchRow } from '../components/ui/list-item-row.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealNote } from './seal/SealKit.js';

type Draft = {
  description: string; productId: string; hsCode: string; countryOfOrigin: string; marksAndNumbers: string;
  batch: string; serial: string; expiryDate: string; expiresOn: string; volumeCbm: string; grossWeightKg: string;
  destinationLabel: string; isDangerousGoods: boolean; unNumber: string; imdgClass: string; requiresReefer: boolean; reeferSetpointC: string;
};
const LABELS: Record<keyof Draft, string> = {
  description: 'Description', productId: 'Catalogue item', hsCode: 'HS code', countryOfOrigin: 'Country of origin', marksAndNumbers: 'Marks and numbers',
  batch: 'Batch', serial: 'Serial number', expiryDate: 'Product expiry', expiresOn: 'Storage limit', volumeCbm: 'Volume (m³)', grossWeightKg: 'Gross weight (kg)',
  destinationLabel: 'Destination', isDangerousGoods: 'Dangerous goods', unNumber: 'UN number', imdgClass: 'IMDG class', requiresReefer: 'Refrigerated', reeferSetpointC: 'Set point (°C)',
};
const STEPS = ['Details', 'Storage and handling', 'Review'];
const asDate = (v: string | null) => v ? new Date(v).toISOString().slice(0, 10) : '';
function fromLot(l: SealLot): Draft {
  return {
    description: l.description, productId: l.productId ?? '', hsCode: l.hsCode ?? '', countryOfOrigin: l.countryOfOrigin ?? '', marksAndNumbers: l.marksAndNumbers ?? '',
    batch: l.batch ?? '', serial: l.serial ?? '', expiryDate: asDate(l.expiryDate), expiresOn: asDate(l.expiresOn), volumeCbm: l.volumeCbm == null ? '' : String(l.volumeCbm),
    grossWeightKg: l.grossWeightKg == null ? '' : String(l.grossWeightKg), destinationLabel: l.destinationLabel ?? '', isDangerousGoods: l.isDangerousGoods,
    unNumber: l.unNumber ?? '', imdgClass: l.imdgClass ?? '', requiresReefer: l.requiresReefer, reeferSetpointC: l.reeferSetpointC == null ? '' : String(l.reeferSetpointC),
  };
}

/** Correct a lot's descriptive details. Every save records who, why and what changed. */
export function SealLotEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [lot, setLot] = useState<SealLot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [products, setProducts] = useState<SealCatalogProduct[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const [step, setStep] = useState(0);
  const [version, setVersion] = useState(0);
  const backTo = `/seal/lots/${id}`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([apiFetch<SealLot>(`/v1/seal/lots/${id}`), apiFetch<SealCatalogProduct[]>('/v1/seal/catalog-products').catch(e => { if (active) setCatalogError(e.message); return []; })])
      .then(([data, catalog]) => { if (active) { setLot(data); setDraft(fromLot(data)); setProducts(catalog); setError(null); setStep(0); } })
      .catch(e => { if (active) { setLot(null); setDraft(null); setError(e.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, version]);

  const update = <K extends keyof Draft>(field: K, value: Draft[K]) => setDraft(d => d ? { ...d, [field]: value } : d);
  function validate() {
    if (!draft) return false;
    if (!draft.description.trim()) { setError('Enter a description.'); return false; }
    if (draft.countryOfOrigin && !/^[A-Z]{2}$/.test(draft.countryOfOrigin)) { setError('Use the two-letter country code, for example CN or AE.'); return false; }
    if (step >= 1) {
      for (const f of ['volumeCbm', 'grossWeightKg', 'reeferSetpointC'] as const) if (draft[f] && !Number.isFinite(Number(draft[f]))) { setError(`Enter a number for ${LABELS[f].toLowerCase()}.`); return false; }
      if (draft.volumeCbm && Number(draft.volumeCbm) <= 0) { setError('Volume must be more than zero.'); return false; }
      if (draft.grossWeightKg && Number(draft.grossWeightKg) < 0) { setError('Gross weight cannot be negative.'); return false; }
      if (draft.isDangerousGoods && (!draft.unNumber.trim() || !draft.imdgClass.trim())) { setError('Dangerous goods need a UN number and IMDG class.'); return false; }
      if (draft.requiresReefer && !draft.reeferSetpointC.trim()) { setError('Refrigerated goods need a set point.'); return false; }
    }
    setError(null);
    return true;
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !lot || !validate()) return;
    if (step < 2) { setStep(s => s + 1); return; }
    if (!reason.trim()) { setError('Say why these details are being corrected.'); return; }
    const text = (v: string) => v.trim() || null;
    const num = (v: string) => v.trim() === '' ? null : Number(v);
    const payload: SealLotUpdate = {
      expectedUpdatedAt: lot.updatedAt, reason: reason.trim(), description: draft.description.trim(), productId: text(draft.productId),
      hsCode: text(draft.hsCode), countryOfOrigin: text(draft.countryOfOrigin), marksAndNumbers: text(draft.marksAndNumbers), batch: text(draft.batch), serial: text(draft.serial),
      expiryDate: text(draft.expiryDate), expiresOn: text(draft.expiresOn), volumeCbm: num(draft.volumeCbm), grossWeightKg: num(draft.grossWeightKg), destinationLabel: text(draft.destinationLabel),
      isDangerousGoods: draft.isDangerousGoods, unNumber: text(draft.unNumber), imdgClass: text(draft.imdgClass), requiresReefer: draft.requiresReefer, reeferSetpointC: num(draft.reeferSetpointC),
    };
    setSaving(true);
    try { await apiFetch(`/v1/seal/lots/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }); navigate(backTo); }
    catch (err) { setError(err instanceof Error ? err.message : 'The lot could not be saved.'); }
    finally { setSaving(false); }
  }

  const field = (f: keyof Draft, type: 'text' | 'number' = 'text', wide = false) => (
    <SealField key={f} label={LABELS[f]} htmlFor={`lot-${f}`} wide={wide}>
      <Input id={`lot-${f}`} type={type} step={type === 'number' ? 'any' : undefined} value={String(draft?.[f] ?? '')}
        onChange={e => update(f, (f === 'countryOfOrigin' ? e.target.value.toUpperCase() : e.target.value) as Draft[typeof f])} />
    </SealField>
  );
  const initial = lot ? fromLot(lot) : null;
  const changes = draft && initial ? (Object.keys(LABELS) as (keyof Draft)[]).filter(k => draft[k] !== initial[k]) : [];
  const show = (v: unknown) => v === true ? 'Yes' : v === false ? 'No' : String(v ?? '') || 'Not set';

  return (
    <SealPage>
      <PageHeader variant="create" backTo={backTo} backLabel="Back to lot" crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Lots', to: '/seal/lots' }, { label: 'Lot', to: backTo }, 'Correct details']}
        titlePlain="Correct lot" titleEm="details" subtitle={lot?.description} />
      {error && <Banner variant="error"><span>{error}</span><Button variant="outline" size="sm" disabled={saving} onClick={() => setVersion(v => v + 1)}>Reload latest</Button></Banner>}
      {catalogError && <Banner variant="warning">Catalogue items could not be loaded: {catalogError}</Banner>}
      {loading ? <SectionLoading label="Loading lot…" /> : draft && lot && (
        <form onSubmit={submit}>
          <SealSection title={STEPS[step]} description={`Step ${step + 1} of ${STEPS.length}`}
            actions={<ol className="sk-steps" aria-label="Steps">{STEPS.map((s, i) => <li key={s} data-state={i < step ? 'done' : i === step ? 'current' : 'todo'} aria-current={i === step ? 'step' : undefined}>{s}</li>)}</ol>}>
            {step === 0 && (
              <SealFormGrid columns={2}>
                {field('description', 'text', true)}
                <SealField label="Catalogue item">
                  <Combobox value={draft.productId} onChange={v => update('productId', v)} aria-label="Catalogue item"
                    options={[...products.map(p => ({ value: p.id, label: p.name, sublabel: p.code })), ...(draft.productId && !products.some(p => p.id === draft.productId) ? [{ value: draft.productId, label: 'Current linked item' }] : [])]}
                    placeholder="Not linked" emptyText="No catalogue items." />
                </SealField>
                {field('batch')}{field('serial')}{field('hsCode')}{field('countryOfOrigin')}{field('marksAndNumbers')}{field('destinationLabel')}
              </SealFormGrid>
            )}
            {step === 1 && (
              <div className="sk-form">
                <SealFormGrid columns={2}>
                  {field('volumeCbm', 'number')}{field('grossWeightKg', 'number')}
                  {(['expiryDate', 'expiresOn'] as const).map(f => (
                    <SealField key={f} label={LABELS[f]} hint={f === 'expiresOn' ? 'Usually set from the facility’s bonded or uncleared-cargo period.' : undefined}>
                      <div className="sk-row"><DatePicker date={parseDateOnly(draft[f])} onChange={d => update(f, d ? toDateOnlyString(d) : '')} placeholder="Not set" triggerClassName="w-full" aria-label={LABELS[f]} />
                        {draft[f] && <Button type="button" variant="ghost" size="sm" onClick={() => update(f, '')}>Clear</Button>}</div>
                    </SealField>
                  ))}
                </SealFormGrid>
                <SwitchRow title="Dangerous goods" description="Checked against the goods sharing the same location." checked={draft.isDangerousGoods} onCheckedChange={v => update('isDangerousGoods', v)} />
                {draft.isDangerousGoods && <SealFormGrid columns={2}>{field('unNumber')}{field('imdgClass')}</SealFormGrid>}
                <SwitchRow title="Refrigerated" checked={draft.requiresReefer} onCheckedChange={v => update('requiresReefer', v)} />
                {draft.requiresReefer && <SealFormGrid columns={2}>{field('reeferSetpointC', 'number')}</SealFormGrid>}
                <SealNote>Changing the volume affects storage not yet billed. Invoices already created keep their amounts.</SealNote>
              </div>
            )}
            {step === 2 && (
              <div className="sk-form">
                {changes.length ? (
                  <div className="sk-scroll"><table className="settings-table sk-diff">
                    <thead><tr><th>Detail</th><th>Before</th><th>After</th></tr></thead>
                    <tbody>{changes.map(k => <tr key={k}><td>{LABELS[k]}</td><td className="sk-muted">{show(initial?.[k])}</td><td><strong>{show(draft[k])}</strong></td></tr>)}</tbody>
                  </table></div>
                ) : <SealNote tone="warning">Nothing has changed yet.</SealNote>}
                <SealField label="Reason for the correction" htmlFor="lot-reason" required>
                  <Textarea id="lot-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} placeholder="What was wrong and where the correct detail comes from" />
                </SealField>
                <SealNote>Quantity, owner, location and customs status are changed through their own warehouse and customs actions, not here.</SealNote>
              </div>
            )}
            <SealFormActions>
              <Button type="button" variant="outline" disabled={saving} onClick={() => step > 0 ? (setStep(s => s - 1), setError(null)) : navigate(backTo)}>{step > 0 ? 'Back' : 'Cancel'}</Button>
              <Button type="submit" loading={saving} disabled={step === 2 && (!reason.trim() || !changes.length)}>{step === 2 ? 'Save correction' : 'Next'}</Button>
            </SealFormActions>
          </SealSection>
        </form>
      )}
    </SealPage>
  );
}
