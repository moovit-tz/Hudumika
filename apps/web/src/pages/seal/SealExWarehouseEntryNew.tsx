import React, { useEffect, useState } from 'react';
import { useNavigate } from '../../lib/router.js';
import { SEAL_DECLARATION_PROCEDURE_LABELS } from '@hudumika/types';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { Combobox } from '../../components/ui/combobox.js';
import { DatePicker, toDateOnlyString } from '../../components/ui/date-picker.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealField, SealFormGrid, SealFormActions, SealNote } from './SealKit.js';

interface Lot { id: string; description: string; hsCode: string | null; ownerName?: string; qtyOnHand: number; uom: string }
interface DutyLineItem { code: string; label: string; base: number; ratePct: number; amount: number }
interface DutyQuote { hsCode: string; hsCodeDescription: string; cifValueLocal: number; lineItems: DutyLineItem[]; totalDuty: number; totalTax: number; totalPayableLocal: number }
const PROCEDURES = Object.keys(SEAL_DECLARATION_PROCEDURE_LABELS);
const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Draft an ex-warehouse entry. The duty estimate updates as values are entered. */
export function SealExWarehouseEntryNew() {
  const navigate = useNavigate();
  const [lots, setLots] = useState<Lot[]>([]);
  const [saving, setSaving] = useState(false);
  const [lotId, setLotId] = useState('');
  const [procedure, setProcedure] = useState(PROCEDURES[0]);
  const [date, setDate] = useState<Date | undefined>(new Date());
  const [hsCode, setHsCode] = useState('');
  const [origin, setOrigin] = useState('');
  const [invoice, setInvoice] = useState('');
  const [freight, setFreight] = useState('');
  const [insurance, setInsurance] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [fxRate, setFxRate] = useState('');
  const [quote, setQuote] = useState<DutyQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);

  useEffect(() => { apiFetch<Lot[]>('/v1/seal/lots-for-declaration?customs_status=FOREIGN_DUTY_SUSPENDED').then(setLots).catch(() => setLots([])); }, []);
  useEffect(() => { const lot = lots.find(l => l.id === lotId); if (lot?.hsCode && !hsCode) setHsCode(lot.hsCode); }, [lotId, lots]); // eslint-disable-line react-hooks/exhaustive-deps

  const canQuote = !!(hsCode.trim() && Number(invoice) > 0 && currency.trim() && Number(fxRate) > 0);
  useEffect(() => {
    if (!canQuote) { setQuote(null); setQuoteError(''); return; }
    const t = setTimeout(() => {
      setQuoting(true);
      apiFetch<DutyQuote>('/v1/seal/duty-quote', { method: 'POST', body: JSON.stringify({ hsCode: hsCode.trim(), invoiceValue: Number(invoice), freight: Number(freight) || 0, insurance: Number(insurance) || 0, currency: currency.trim().toUpperCase(), fxRate: Number(fxRate) }) })
        .then(r => { setQuote(r); setQuoteError(''); }).catch(err => { setQuote(null); setQuoteError(err.message || 'No saved tariff rate for this HS code.'); }).finally(() => setQuoting(false));
    }, 400);
    return () => clearTimeout(t);
  }, [hsCode, invoice, freight, insurance, currency, fxRate]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = !!(lotId && date && quote && !quoting);
  const lot = lots.find(l => l.id === lotId);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    try {
      const r = await apiFetch<{ id: string }>('/v1/seal/customs-entries', { method: 'POST', body: JSON.stringify({
        lotId, procedureCode: procedure, declarationDate: toDateOnlyString(date!), hsCode: hsCode.trim(), countryOfOrigin: origin.trim().toUpperCase() || null,
        invoiceValue: Number(invoice), freight: Number(freight) || 0, insurance: Number(insurance) || 0, currency: currency.trim().toUpperCase(), fxRate: Number(fxRate),
      }) });
      navigate(`/seal/ex-warehouse/${r.id}`);
    } catch (err: any) { showAlert(err.message || 'The entry could not be created.'); } finally { setSaving(false); }
  }

  return (
    <SealPage>
      <PageHeader variant="create" backTo="/seal/ex-warehouse" backLabel="Bonded releases" crumbs={['SEAL', { label: 'Bonded releases', to: '/seal/ex-warehouse' }, 'New entry']}
        titlePlain="New ex-warehouse" titleEm="entry" subtitle="Choose the goods leaving bond and enter their values. The duty estimate on the right uses your saved tariff rates." />
      <form onSubmit={submit}>
        <SealDetail
          main={<>
            <SealSection title="Goods and procedure">
              <SealFormGrid columns={2}>
                <SealField label="Lot under bond" required wide hint={lot ? `${lot.qtyOnHand.toLocaleString()} ${lot.uom} on hand${lot.ownerName ? ` · ${lot.ownerName}` : ''}` : undefined}>
                  <Combobox options={lots.map(l => ({ value: l.id, label: l.description, sublabel: [l.ownerName, l.hsCode ? `HS ${l.hsCode}` : null].filter(Boolean).join(' · ') }))} value={lotId} onChange={setLotId}
                    placeholder="Search goods under bond" emptyText="No goods under bond." aria-label="Lot under bond" />
                </SealField>
                <SealField label="Procedure" htmlFor="ex-proc">
                  <Select value={procedure} onValueChange={setProcedure}><SelectTrigger id="ex-proc" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{PROCEDURES.map(p => <SelectItem key={p} value={p}>{SEAL_DECLARATION_PROCEDURE_LABELS[p]}</SelectItem>)}</SelectContent></Select>
                </SealField>
                <SealField label="Entry date" required><DatePicker date={date} onChange={setDate} triggerClassName="w-full" aria-label="Entry date" /></SealField>
                <SealField label="HS code" htmlFor="ex-hs" required><Input id="ex-hs" value={hsCode} onChange={e => setHsCode(e.target.value)} placeholder="7214.20.00" /></SealField>
                <SealField label="Country of origin" htmlFor="ex-origin" hint="Two-letter code."><Input id="ex-origin" value={origin} maxLength={2} onChange={e => setOrigin(e.target.value.toUpperCase())} placeholder="CN" /></SealField>
              </SealFormGrid>
            </SealSection>
            <SealSection title="Value">
              <SealFormGrid columns={3}>
                <SealField label="Invoice value" htmlFor="ex-inv" required><Input id="ex-inv" type="number" min="0" step="any" value={invoice} onChange={e => setInvoice(e.target.value)} /></SealField>
                <SealField label="Freight" htmlFor="ex-fr"><Input id="ex-fr" type="number" min="0" step="any" value={freight} onChange={e => setFreight(e.target.value)} /></SealField>
                <SealField label="Insurance" htmlFor="ex-ins"><Input id="ex-ins" type="number" min="0" step="any" value={insurance} onChange={e => setInsurance(e.target.value)} /></SealField>
                <SealField label="Currency" htmlFor="ex-cur" required><Input id="ex-cur" value={currency} maxLength={3} onChange={e => setCurrency(e.target.value.toUpperCase())} /></SealField>
                <SealField label={`Exchange rate (1 ${currency || 'unit'} in local currency)`} htmlFor="ex-fx" required hint="Use the customs rate for the entry date."><Input id="ex-fx" type="number" min="0" step="any" value={fxRate} onChange={e => setFxRate(e.target.value)} /></SealField>
              </SealFormGrid>
              <SealFormActions>
                <Button type="button" variant="outline" onClick={() => navigate('/seal/ex-warehouse')}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={!ready}>Create entry</Button>
              </SealFormActions>
            </SealSection>
          </>}
          side={<SealSideCard title="Duty estimate">
            {quoting ? <SectionLoading label="Working it out…" /> : quoteError ? <SealNote tone="error">{quoteError}</SealNote> : !quote ? (
              <p className="sk-sub">Enter the HS code, invoice value and exchange rate to see the estimate.</p>
            ) : (
              <div className="sk-stack sk-gap">
                <span className="sk-sub">{quote.hsCodeDescription}</span>
                <div className="sidebar-total-row"><span>Customs value (CIF)</span><strong>{num(quote.cifValueLocal)}</strong></div>
                {quote.lineItems.map(li => <div key={li.code} className="sidebar-total-row"><span>{li.label} · {li.ratePct}%</span><strong>{num(li.amount)}</strong></div>)}
                <div className="sidebar-total-row is-primary"><span>Total payable</span><strong>{num(quote.totalPayableLocal)}</strong></div>
                <SealNote>An estimate from your saved tariff rates. Customs makes the final assessment.</SealNote>
              </div>
            )}
          </SealSideCard>} />
      </form>
    </SealPage>
  );
}
