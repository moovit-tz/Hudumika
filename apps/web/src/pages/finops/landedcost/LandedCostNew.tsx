import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from '../../../lib/router.js';
import { PageHeader } from '../../../components/PageHeader.js';
import { SectionCard } from '../../../components/SectionCard.js';
import { Icon } from '../../../components/Icon.js';
import { WizardShell, WizardStepCaption, WizardNavRow, type WizardStepItem } from '../../../components/CalcWizardShell.js';
import { Banner } from '../../../components/ui/alert.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Textarea } from '../../../components/ui/textarea.js';
import { Label } from '../../../components/ui/label.js';
import { Checkbox } from '../../../components/ui/checkbox.js';
import { Combobox } from '../../../components/ui/combobox.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select.js';
import { apiFetch } from '../../../lib/api.js';
import { showAlert } from '../../../lib/alert.js';
import { LC_API, MODE_LABEL, blankForm, blankItem, fromInput, toPayload, type EstimateForm, type ItemForm, type LcMode } from './landedCostApi.js';
import { LandedCostResults, CheckList } from './LandedCostResults.js';
import './LandedCost.css';

const STEPS: WizardStepItem[] = [
  { label: 'Client and shipment', shortLabel: 'Client', desc: 'Who, how it travels, Incoterm', icon: 'users' },
  { label: 'Invoice lines', shortLabel: 'Lines', desc: 'HS codes, quantities, prices, duty', icon: 'fileText' },
  { label: 'Freight and cargo', shortLabel: 'Cargo', desc: 'Freight, insurance, weight, containers', icon: 'package' },
  { label: 'Results', shortLabel: 'Results', desc: 'Breakdown, checks, save', icon: 'calculator' },
];
const crumbs = [{ label: 'FinOps', to: '/finance' }, { label: 'Landed cost', to: '/finance/landed-cost' }];
const decimal = (v: string) => v.replace(/[^\d.]/g, '');

interface Preview { lines: any[]; items: any[]; totals: any; warnings: string[]; sensitivity: any[]; checks: any[]; fx_rate: number; fx_source: string; tax_rule_set: string }

/**
 * New estimate, or a revision of one (/finance/landed-cost/:id/revise). A
 * routed 4-step wizard, never a modal. ClearOS's calculator opens this with
 * location.state.prefill.
 */
export function LandedCostNew() {
  const { id: reviseId } = useParams();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { prefill?: Partial<EstimateForm> } };
  const [f, setF] = useState<EstimateForm>(() => ({ ...blankForm(), ...(location.state?.prefill ?? {}) }));
  const [step, setStep] = useState(1);
  const [customers, setCustomers] = useState<{ value: string; label: string }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revisionOf, setRevisionOf] = useState<{ number: string; version: number } | null>(null);

  useEffect(() => {
    apiFetch('/v1/customers?limit=500').then((r: any) => {
      const rows = Array.isArray(r) ? r : (r?.data ?? []);
      setCustomers(rows.map((c: any) => ({ value: c.id, label: c.name })));
    }).catch(() => setCustomers([]));
  }, []);
  useEffect(() => {
    if (!reviseId) return;
    apiFetch(`${LC_API}/estimates/${reviseId}`).then((e: any) => { setF(fromInput(e.input)); setRevisionOf({ number: e.estimate_number, version: e.version }); })
      .catch(err => setError(err instanceof Error ? err.message : 'Could not load the estimate.'));
  }, [reviseId]);

  const set = <K extends keyof EstimateForm>(k: K, v: EstimateForm[K]) => setF(p => ({ ...p, [k]: v }));
  const setFact = (k: keyof EstimateForm['facts'], v: any) => setF(p => ({ ...p, facts: { ...p.facts, [k]: v } }));
  const setItem = (i: number, patch: Partial<ItemForm>) => setF(p => ({ ...p, items: p.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) }));
  const air = f.mode === 'AIR' || f.mode === 'COURIER';

  function validate(s: number): string | null {
    if (s === 1 && !f.customer_id && !f.client_name.trim()) return 'Choose the customer, or type the client name.';
    if (s === 2) {
      const lines = f.items.filter(i => i.description.trim() || i.hs_code.trim());
      if (!lines.length) return 'Add at least one invoice line.';
      const bad = lines.findIndex(i => !i.description.trim() || i.hs_code.replace(/\D/g, '').length < 4 || !(Number(i.qty) > 0) || i.unit_price === '');
      if (bad >= 0) return `Line ${bad + 1} needs a description, an HS code, a quantity and a unit price.`;
    }
    if (s === 3 && f.mode === 'FCL' && Number(f.containers20 || 0) + Number(f.containers40 || 0) === 0) return 'Enter at least one container.';
    return null;
  }

  async function calculate() {
    for (const s of [1, 2, 3]) { const v = validate(s); if (v) { setError(v); setStep(s); return; } }
    setError(null); setBusy(true);
    try { setPreview(await apiFetch(`${LC_API}/calculate`, { method: 'POST', body: JSON.stringify(toPayload(f)) })); setStep(4); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not calculate.'); }
    finally { setBusy(false); }
  }

  async function save() {
    setBusy(true); setError(null);
    try {
      const url = reviseId ? `${LC_API}/estimates/${reviseId}/revise` : `${LC_API}/estimates`;
      const r = await apiFetch(url, { method: 'POST', body: JSON.stringify(toPayload(f)) });
      showAlert(`Saved as ${r.estimate_number}${r.version > 1 ? ` version ${r.version}` : ''}.`, { variant: 'success', title: 'Estimate saved' });
      navigate(`/finance/landed-cost/${r.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  }

  const go = (s: number) => {
    if (s > step) { const v = validate(step); if (v) { setError(v); return; } }
    setError(null);
    if (s === 4) { void calculate(); return; }
    setStep(s);
  };

  return (
    <div className="lc-page">
      <PageHeader crumbs={[...crumbs, reviseId ? 'Revise' : 'New estimate']} titlePlain={reviseId ? 'Revise' : 'New landed cost'} titleEm={reviseId ? 'estimate' : 'estimate'}
        onBack={() => navigate(reviseId ? `/finance/landed-cost/${reviseId}` : '/finance/landed-cost')}
        subtitle={revisionOf ? `A new version of ${revisionOf.number} (now v${revisionOf.version}). The current version is kept, marked superseded.` : 'Every charge is a rate from your rate cards times its basis, so you can see where each figure comes from.'} />
      <WizardShell steps={STEPS} step={step} setStep={go}>
        <div className="calc-wiz-card">
          <WizardStepCaption steps={STEPS} index={step - 1} />
          {step === 1 && <StepClient f={f} set={set} setFact={setFact} customers={customers} />}
          {step === 2 && <StepLines f={f} set={set} setItem={setItem} />}
          {step === 3 && <StepCargo f={f} set={set} setFact={setFact} air={air} />}
          {step === 4 && preview && (
            <div className="lc-results">
              {preview.checks.length > 0 && <SectionCard title="Document checks" collapsible={false}><CheckList checks={preview.checks} /></SectionCard>}
              <LandedCostResults lines={preview.lines} totals={preview.totals} items={preview.items} sensitivity={preview.sensitivity} fxRate={preview.fx_rate} />
              <p className="lc-sub">Exchange rate: {preview.fx_source}. Tax rules: {preview.tax_rule_set}.</p>
              {preview.warnings.map((w, i) => <Banner key={i} variant="warning">{w}</Banner>)}
            </div>
          )}
          {step < 4
            ? <WizardNavRow step={step} totalSteps={4} setStep={go} error={error} busy={busy} onContinue={step === 3 ? () => void calculate() : undefined} continueLabel={step === 3 ? (busy ? 'Calculating…' : 'Calculate') : undefined} />
            : (
              <div className="lc-actions" style={{ marginTop: 24, justifyContent: 'space-between' }}>
                <Button variant="outline" onClick={() => setStep(3)} disabled={busy}><Icon name="arrowLeft" size={14} />Back</Button>
                {error && <Banner variant="error">{error}</Banner>}
                <Button onClick={() => void save()} disabled={busy}><Icon name="check" size={14} />{busy ? 'Saving…' : reviseId ? 'Save new version' : 'Save estimate'}</Button>
              </div>
            )}
        </div>
      </WizardShell>
    </div>
  );
}

type SetFn = <K extends keyof EstimateForm>(k: K, v: EstimateForm[K]) => void;

function Field({ id, label, children, wide }: { id: string; label: string; children: React.ReactNode; wide?: boolean }) {
  return <div className={`lc-field${wide ? ' lc-field--wide' : ''}`}><Label htmlFor={id}>{label}</Label>{children}</div>;
}

function StepClient({ f, set, setFact, customers }: { f: EstimateForm; set: SetFn; setFact: (k: keyof EstimateForm['facts'], v: any) => void; customers: { value: string; label: string }[] }) {
  return (
    <>
      <div className="lc-section-title">Client</div>
      <div className="lc-grid">
        <div className="lc-field"><Label id="lc-customer-label">Customer</Label>
          <Combobox aria-labelledby="lc-customer-label" options={customers} value={f.customer_id} placeholder="Choose a customer" searchPlaceholder="Search customers"
            onChange={v => { set('customer_id', v); const c = customers.find(x => x.value === v); if (c) set('client_name', c.label); }} /></div>
        <Field id="lc-client" label="Client name (if not a customer yet)"><Input id="lc-client" value={f.client_name} onChange={e => set('client_name', e.target.value)} /></Field>
        <Field id="lc-consignee" label="Consignee (importer of record)"><Input id="lc-consignee" value={f.consignee_name} onChange={e => set('consignee_name', e.target.value)} /></Field>
        <Field id="lc-tin" label="Consignee TIN"><Input id="lc-tin" value={f.consignee_tin} onChange={e => set('consignee_tin', e.target.value)} /></Field>
      </div>
      <div className="lc-section-title">Shipment</div>
      <div className="lc-grid">
        <div className="lc-field"><Label htmlFor="lc-mode">Mode</Label>
          <Select value={f.mode} onValueChange={v => set('mode', v as LcMode)}><SelectTrigger id="lc-mode" aria-label="Mode"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(MODE_LABEL) as LcMode[]).map(m => <SelectItem key={m} value={m}>{MODE_LABEL[m]}</SelectItem>)}</SelectContent></Select></div>
        <Field id="lc-incoterm" label="Incoterm"><Input id="lc-incoterm" value={f.incoterm} maxLength={8} placeholder="FOB, CFR, CIF, EXW…" onChange={e => set('incoterm', e.target.value.toUpperCase())} /></Field>
        <Field id="lc-origin" label="Origin"><Input id="lc-origin" value={f.origin} placeholder="Durban, South Africa" onChange={e => set('origin', e.target.value)} /></Field>
        <Field id="lc-dest" label="Destination"><Input id="lc-dest" value={f.destination} onChange={e => set('destination', e.target.value)} /></Field>
        <Field id="lc-doc" label={f.mode === 'AIR' || f.mode === 'COURIER' ? 'AWB number' : 'B/L number'}><Input id="lc-doc" value={f.transport_doc_no} onChange={e => set('transport_doc_no', e.target.value)} /></Field>
        <Field id="lc-date" label="Declaration date"><Input id="lc-date" type="date" value={f.declaration_date} onChange={e => set('declaration_date', e.target.value)} /></Field>
      </div>
      <p className="lc-sub">The declaration date picks the tax rules in force (CPF is 0.6% before 1 Jul 2026 and 1% from then). Leave it blank for today's rules.</p>
      <div className="lc-section-title">What the documents say</div>
      <div className="lc-grid">
        <Field id="lc-f1" label="Consignee on the commercial invoice"><Input id="lc-f1" value={f.facts.invoice_consignee} onChange={e => setFact('invoice_consignee', e.target.value)} /></Field>
        <Field id="lc-f2" label="Consignee on the B/L or AWB"><Input id="lc-f2" value={f.facts.transport_doc_consignee} onChange={e => setFact('transport_doc_consignee', e.target.value)} /></Field>
        <Field id="lc-f3" label="Supplier"><Input id="lc-f3" value={f.facts.supplier_name} onChange={e => setFact('supplier_name', e.target.value)} /></Field>
        <Field id="lc-f4" label="Bank account name to pay"><Input id="lc-f4" value={f.facts.payee_bank_account_name} onChange={e => setFact('payee_bank_account_name', e.target.value)} /></Field>
      </div>
      <div className="lc-checks">
        <label className="lc-check"><Checkbox checked={f.facts.supplier_invoice_type === 'proforma'} onCheckedChange={v => setFact('supplier_invoice_type', v ? 'proforma' : 'commercial')} aria-label="Only a supplier proforma so far" />Only a supplier proforma so far (no final commercial invoice)</label>
        <label className="lc-check"><Checkbox checked={f.confidential} onCheckedChange={v => set('confidential', !!v)} aria-label="Confidential pricing" />Confidential supplier pricing (hidden from sales staff, never shared by link)</label>
      </div>
    </>
  );
}

function StepLines({ f, set, setItem }: { f: EstimateForm; set: SetFn; setItem: (i: number, p: Partial<ItemForm>) => void }) {
  const [hits, setHits] = useState<{ i: number; rows: { code: string; description: string; import_duty_rate?: number }[] } | null>(null);
  const timer = useRef<number | null>(null);
  function searchHs(i: number, q: string) {
    if (timer.current) window.clearTimeout(timer.current);
    if (q.trim().length < 3) { setHits(null); return; }
    timer.current = window.setTimeout(() => {
      apiFetch(`/v1/customs/hs-search?q=${encodeURIComponent(q.trim())}&limit=6`).then((r: any) => {
        const rows = (Array.isArray(r) ? r : r?.results ?? r?.data ?? []).map((x: any) => ({ code: x.hs_code ?? x.code, description: x.description, import_duty_rate: x.import_duty_rate == null ? undefined : Number(x.import_duty_rate) }));
        setHits({ i, rows });
      }).catch(() => setHits(null));
    }, 300);
  }
  const fobTotal = useMemo(() => f.items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0), [f.items]);
  return (
    <>
      <div className="lc-grid">
        <Field id="lc-cur" label="Invoice currency"><Input id="lc-cur" value={f.invoice_currency} maxLength={3} onChange={e => set('invoice_currency', e.target.value.toUpperCase())} /></Field>
        {f.invoice_currency !== 'USD' && <Field id="lc-cur-rate" label={`USD per 1 ${f.invoice_currency || 'unit'}`}><Input id="lc-cur-rate" inputMode="decimal" value={f.invoice_to_usd} onChange={e => set('invoice_to_usd', decimal(e.target.value))} /></Field>}
      </div>
      <div className="lc-items" style={{ marginTop: 16 }}>
        {f.items.map((it, i) => (
          <div key={i} className="lc-item">
            <div className="lc-item-head"><span className="lc-title">Line {i + 1}</span>
              {f.items.length > 1 && <Button variant="ghost" size="xs" aria-label={`Remove line ${i + 1}`} onClick={() => set('items', f.items.filter((_, k) => k !== i))}><Icon name="trash" size={14} />Remove</Button>}</div>
            <div className="lc-item-row">
              <Field id={`lc-d-${i}`} label="Description" wide><Input id={`lc-d-${i}`} value={it.description} onChange={e => { setItem(i, { description: e.target.value }); if (!it.hs_code) searchHs(i, e.target.value); }} /></Field>
            </div>
            <div className="lc-item-row">
              <Field id={`lc-hs-${i}`} label="HS code"><Input id={`lc-hs-${i}`} value={it.hs_code} onChange={e => { setItem(i, { hs_code: e.target.value }); searchHs(i, e.target.value); }} /></Field>
              <Field id={`lc-q-${i}`} label="Quantity"><Input id={`lc-q-${i}`} inputMode="decimal" value={it.qty} onChange={e => setItem(i, { qty: decimal(e.target.value) })} /></Field>
              <Field id={`lc-p-${i}`} label={`Unit price (${f.invoice_currency || 'USD'})`}><Input id={`lc-p-${i}`} inputMode="decimal" value={it.unit_price} onChange={e => setItem(i, { unit_price: decimal(e.target.value) })} /></Field>
              <Field id={`lc-r-${i}`} label="Duty %"><Input id={`lc-r-${i}`} inputMode="decimal" placeholder="Tariff rate" value={it.duty_rate} onChange={e => setItem(i, { duty_rate: decimal(e.target.value) })} /></Field>
            </div>
            {hits?.i === i && hits.rows.length > 0 && (
              <div className="lc-hs-hits" role="list" aria-label="Matching HS codes">
                {hits.rows.map(h => <button type="button" role="listitem" key={h.code} className="lc-hs-hit" data-ui-native-button=""
                  onClick={() => { setItem(i, { hs_code: h.code, duty_rate: it.duty_rate || (h.import_duty_rate != null ? String(h.import_duty_rate) : '') }); setHits(null); }}>
                  <span className="lc-num">{h.code}</span> — {h.description}{h.import_duty_rate != null ? ` · ${h.import_duty_rate}%` : ''}</button>)}
              </div>
            )}
            <div className="lc-checks">
              <label className="lc-check"><Checkbox checked={it.duty_rate_status === 'confirmed'} onCheckedChange={v => setItem(i, { duty_rate_status: v ? 'confirmed' : 'unconfirmed' })} aria-label={`Line ${i + 1} duty rate confirmed in TANCIS`} />Duty rate confirmed against TANCIS</label>
              <label className="lc-check"><Checkbox checked={it.origin_certificate} onCheckedChange={v => setItem(i, { origin_certificate: !!v })} aria-label={`Line ${i + 1} has a certificate of origin`} />Certificate of origin held (SADC or EAC)</label>
            </div>
          </div>
        ))}
      </div>
      <div className="lc-actions" style={{ marginTop: 12, justifyContent: 'space-between' }}>
        <Button variant="outline" size="sm" onClick={() => set('items', [...f.items, blankItem()])}><Icon name="plus" size={14} />Add line</Button>
        <span className="lc-sub">Invoice total: <span className="lc-num">{f.invoice_currency || 'USD'} {fobTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></span>
      </div>
      <p className="lc-sub">Leave Duty % blank to use the tariff rate for the HS code. Until you tick "confirmed", the rate counts as an estimate and the final invoice stays blocked.</p>
    </>
  );
}

function StepCargo({ f, set, setFact, air }: { f: EstimateForm; set: SetFn; setFact: (k: keyof EstimateForm['facts'], v: any) => void; air: boolean }) {
  const toggles: { code: string; label: string; modes: LcMode[]; defaultOn: boolean }[] = [
    { code: 'TBS_INSPECTION', label: 'TBS destination inspection (TZS 150,000 per B/L)', modes: ['FCL', 'LCL', 'AIR', 'COURIER'], defaultOn: false },
    { code: 'AG_TRANSPORT_CONTAINER', label: 'Transport within Dar es Salaam', modes: ['FCL'], defaultOn: true },
    { code: 'AG_TRANSPORT_CONSIGNMENT', label: 'Transport to Dar es Salaam', modes: ['LCL', 'AIR', 'COURIER'], defaultOn: true },
    { code: 'AG_DISBURSEMENT', label: '5% disbursement fee', modes: ['FCL', 'LCL', 'AIR', 'COURIER'], defaultOn: true },
    { code: 'AG_AGENCY_CONSIGNMENT', label: 'Agency fee (switch off for door-to-door courier)', modes: ['COURIER'], defaultOn: true },
  ];
  const isOn = (t: (typeof toggles)[number]) => f.include[t.code] ?? t.defaultOn;
  return (
    <>
      <div className="lc-section-title">Freight and insurance (USD)</div>
      <div className="lc-grid">
        <div className="lc-field"><Label htmlFor="lc-fb">Freight</Label>
          <Select value={f.freight_basis} onValueChange={v => set('freight_basis', v as EstimateForm['freight_basis'])}><SelectTrigger id="lc-fb" aria-label="Freight basis"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="amount">Amount</SelectItem><SelectItem value="per_kg">Per kg chargeable</SelectItem><SelectItem value="per_container">Per container</SelectItem><SelectItem value="none">Not included (already in the invoice)</SelectItem></SelectContent></Select></div>
        {f.freight_basis !== 'none' && <Field id="lc-fv" label={f.freight_basis === 'amount' ? 'Freight (USD)' : 'Rate (USD)'}><Input id="lc-fv" inputMode="decimal" value={f.freight_value} onChange={e => set('freight_value', decimal(e.target.value))} /></Field>}
        <div className="lc-field"><Label htmlFor="lc-ib">Insurance</Label>
          <Select value={f.insurance_basis} onValueChange={v => set('insurance_basis', v as EstimateForm['insurance_basis'])}><SelectTrigger id="lc-ib" aria-label="Insurance basis"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="pct_of_fob">% of FOB</SelectItem><SelectItem value="pct_of_cfr">% of FOB + freight</SelectItem><SelectItem value="amount">Amount</SelectItem><SelectItem value="none">Not included</SelectItem></SelectContent></Select></div>
        {f.insurance_basis !== 'none' && <Field id="lc-iv" label={f.insurance_basis === 'amount' ? 'Insurance (USD)' : 'Rate (%)'}><Input id="lc-iv" inputMode="decimal" value={f.insurance_value} onChange={e => set('insurance_value', decimal(e.target.value))} /></Field>}
      </div>
      <div className="lc-section-title">{air ? 'Weight' : 'Containers and cargo'}</div>
      <div className="lc-grid">
        {f.mode === 'FCL' && <>
          <Field id="lc-c20" label="20ft containers"><Input id="lc-c20" inputMode="numeric" value={f.containers20} onChange={e => set('containers20', e.target.value.replace(/\D/g, ''))} /></Field>
          <Field id="lc-c40" label="40ft containers"><Input id="lc-c40" inputMode="numeric" value={f.containers40} onChange={e => set('containers40', e.target.value.replace(/\D/g, ''))} /></Field>
        </>}
        {!air && <Field id="lc-bl" label="Bills of lading"><Input id="lc-bl" inputMode="numeric" value={f.bills} onChange={e => set('bills', e.target.value.replace(/\D/g, ''))} /></Field>}
        {air && <Field id="lc-awb" label="Air waybills"><Input id="lc-awb" inputMode="numeric" value={f.awbs} onChange={e => set('awbs', e.target.value.replace(/\D/g, ''))} /></Field>}
        <Field id="lc-kg" label="Gross weight (kg)"><Input id="lc-kg" inputMode="decimal" value={f.gross_kg} onChange={e => set('gross_kg', decimal(e.target.value))} /></Field>
        <Field id="lc-cbm" label="Volume (CBM)"><Input id="lc-cbm" inputMode="decimal" value={f.cbm} onChange={e => set('cbm', decimal(e.target.value))} /></Field>
        {air && <Field id="lc-ckg" label="Chargeable weight (kg), if known"><Input id="lc-ckg" inputMode="decimal" placeholder="Greater of gross and CBM × 166.67" value={f.chargeable_kg} onChange={e => set('chargeable_kg', decimal(e.target.value))} /></Field>}
      </div>
      <div className="lc-section-title">Switches</div>
      <div className="lc-checks">
        {air && <label className="lc-check"><Checkbox checked={f.facts.weight_is_estimate} onCheckedChange={v => setFact('weight_is_estimate', !!v)} aria-label="Weight is an estimate" />The weight is an estimate (no AWB yet)</label>}
        <label className="lc-check"><Checkbox checked={f.dg} onCheckedChange={v => set('dg', !!v)} aria-label="Dangerous goods" />Dangerous goods (lithium batteries, chemicals…)</label>
        <label className="lc-check"><Checkbox checked={f.tbs_penalty} onCheckedChange={v => set('tbs_penalty', !!v)} aria-label="TBS penalty" />No certificate of conformity: add the TBS penalty (15% of CIF)</label>
        <label className="lc-check"><Checkbox checked={f.facts.invoice_includes_freight} onCheckedChange={v => setFact('invoice_includes_freight', !!v)} aria-label="Supplier invoice includes freight" />The supplier's invoice already includes freight</label>
        {toggles.filter(t => t.modes.includes(f.mode)).map(t => (
          <label key={t.code} className="lc-check"><Checkbox checked={isOn(t)} onCheckedChange={v => set('include', { ...f.include, [t.code]: !!v })} aria-label={t.label} />{t.label}</label>
        ))}
      </div>
      <div className="lc-section-title">Rates and tax settings</div>
      <div className="lc-grid">
        <Field id="lc-fx" label="Exchange rate (TZS per USD)"><Input id="lc-fx" inputMode="decimal" placeholder="Live rate" value={f.fx_rate} onChange={e => set('fx_rate', decimal(e.target.value))} /></Field>
        <Field id="lc-fxs" label="Rate source"><Input id="lc-fxs" placeholder="BOT selling rate, TRA rate…" value={f.fx_source} onChange={e => set('fx_source', e.target.value)} /></Field>
        <div className="lc-field"><Label htmlFor="lc-cpf">CPF charged on</Label>
          <Select value={f.cpf_basis} onValueChange={v => set('cpf_basis', v as 'FOB' | 'CIF')}><SelectTrigger id="lc-cpf" aria-label="CPF basis"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="FOB">FOB</SelectItem><SelectItem value="CIF">CIF</SelectItem></SelectContent></Select></div>
      </div>
      <div className="lc-checks">
        <label className="lc-check"><Checkbox checked={f.vat_base_includes_cpf} onCheckedChange={v => set('vat_base_includes_cpf', !!v)} aria-label="VAT base includes CPF" />Import VAT base includes CPF</label>
      </div>
      <Field id="lc-notes" label="Notes" wide><Textarea id="lc-notes" rows={2} value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
    </>
  );
}
