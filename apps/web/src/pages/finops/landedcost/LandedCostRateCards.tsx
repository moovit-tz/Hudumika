import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '../../../lib/router.js';
import { PageHeader } from '../../../components/PageHeader.js';
import { SectionCard } from '../../../components/SectionCard.js';
import { Icon } from '../../../components/Icon.js';
import { Badge } from '../../../components/ui/badge.js';
import { Banner } from '../../../components/ui/alert.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Label } from '../../../components/ui/label.js';
import { Checkbox } from '../../../components/ui/checkbox.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select.js';
import { apiFetch } from '../../../lib/api.js';
import { showAlert } from '../../../lib/alert.js';
import { CONFIDENCE, LC_API, fmtDate, type Confidence } from './landedCostApi.js';
import './LandedCost.css';

const crumbs = [{ label: 'FinOps', to: '/finance' }, { label: 'Landed cost', to: '/finance/landed-cost' }];
const UNIT_LABEL: Record<string, string> = {
  per_awb: 'per AWB', per_bl: 'per B/L', per_kg: 'per kg', per_cbm: 'per CBM', per_mt: 'per tonne', per_container: 'per container', per_consignment: 'per consignment', pct: '%',
};
const BASIS_LABEL: Record<string, string> = { CIF: 'of CIF', FOB: 'of FOB', CUSTOMS_TAXES: 'of customs taxes', DISBURSED: 'of amounts paid out' };

interface Item { id: string; code: string; label: string; charge_group: string; unit: string; pct_basis: string | null; rate: number; rate_40ft: number | null; currency: string; minimum: number | null; vat_applies: boolean; modes: string[]; dg_only: boolean; include: string; confidence: Confidence; source: string | null; assumption_note: string | null }
interface Card { id: string; provider_kind: string; provider_name: string; version: number; status: string; effective_from: string; source_document: string | null; billing_fx_rate: number | null; stale: boolean; items: Item[] }

/** Where every charge's rate comes from. A change is a new version; old versions stay for estimates already issued. */
export function LandedCostRateCards() {
  const navigate = useNavigate();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ cardId: string; items: Item[]; effective_from: string; source_document: string; billing_fx_rate: string } | null>(null);
  const [showRetired, setShowRetired] = useState(false);
  const load = useCallback(() => { apiFetch(`${LC_API}/rate-cards`).then((r: any) => setCards(r.data)).catch(e => setError(e instanceof Error ? e.message : 'Could not load rate cards.')); }, []);
  useEffect(load, [load]);

  async function save() {
    if (!editing) return;
    try {
      await apiFetch(`${LC_API}/rate-cards/${editing.cardId}/revise`, { method: 'POST', body: JSON.stringify({
        effective_from: editing.effective_from, source_document: editing.source_document,
        billing_fx_rate: editing.billing_fx_rate === '' ? null : Number(editing.billing_fx_rate),
        items: editing.items.map(i => ({ code: i.code, label: i.label, charge_group: i.charge_group, unit: i.unit, pct_basis: i.pct_basis, rate: Number(i.rate), rate_40ft: i.rate_40ft == null || (i.rate_40ft as any) === '' ? null : Number(i.rate_40ft), currency: i.currency, minimum: i.minimum, vat_applies: i.vat_applies, modes: i.modes, dg_only: i.dg_only, include: i.include, confidence: i.confidence, source: i.source, assumption_note: i.assumption_note })),
      }) });
      showAlert('Saved as a new version. Estimates already made keep the rates they used.', { variant: 'success', title: 'Rate card updated' });
      setEditing(null); load();
    } catch (e) { showAlert(e instanceof Error ? e.message : 'Could not save.', { variant: 'error' }); }
  }
  const setItem = (k: number, patch: Partial<Item>) => setEditing(ed => ed && { ...ed, items: ed.items.map((i, j) => (j === k ? { ...i, ...patch } : i)) });
  const shown = (cards ?? []).filter(c => showRetired || c.status === 'active');

  return (
    <div className="lc-page">
      <PageHeader crumbs={[...crumbs, 'Rate cards']} titlePlain="Rate" titleEm="cards" onBack={() => navigate('/finance/landed-cost')}
        subtitle="The rates every estimate is priced from: TPA, ICD, shipping line, Swissport, courier, TBS and your own fees. Work rates back from a provider's invoice rather than copying its totals."
        actions={<Button size="sm" variant="outline" onClick={() => navigate('/finance/landed-cost/rate-cards/derive')}><Icon name="calculator" size={14} />Work rates out from an invoice</Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      <label className="lc-check"><Checkbox checked={showRetired} onCheckedChange={v => setShowRetired(!!v)} aria-label="Show retired versions" />Show retired versions</label>
      {!cards && !error && <div className="lc-skeleton" aria-busy="true" />}
      <div className="lc-cards">
        {shown.map(c => {
          const ed = editing?.cardId === c.id ? editing : null;
          const items = ed ? ed.items : c.items;
          return (
            <SectionCard key={c.id} title={`${c.provider_name} · v${c.version}`} collapsible>
              <div className="lc-card-meta">
                <Badge variant={c.status === 'active' ? 'success' : 'gray'}>{c.status === 'active' ? 'In use' : c.status}</Badge>
                {c.stale && <Badge variant="warning">Over 6 months old</Badge>}
                <span>From {fmtDate(c.effective_from)}</span>
                {c.source_document && <span>{c.source_document}</span>}
                {c.billing_fx_rate && <span>Bills at TZS {c.billing_fx_rate.toLocaleString('en-US')} per USD</span>}
              </div>
              {ed && (
                <div className="lc-grid" style={{ marginBottom: 12 }}>
                  <div className="lc-field"><Label htmlFor={`ef-${c.id}`}>Effective from</Label><Input id={`ef-${c.id}`} type="date" value={ed.effective_from} onChange={e => setEditing({ ...ed, effective_from: e.target.value })} /></div>
                  <div className="lc-field"><Label htmlFor={`sd-${c.id}`}>Source document</Label><Input id={`sd-${c.id}`} value={ed.source_document} placeholder="Provider invoice no. or tariff book" onChange={e => setEditing({ ...ed, source_document: e.target.value })} /></div>
                  {c.provider_kind === 'SWISSPORT' && <div className="lc-field"><Label htmlFor={`bf-${c.id}`}>Billing rate (TZS per USD)</Label><Input id={`bf-${c.id}`} inputMode="decimal" value={ed.billing_fx_rate} onChange={e => setEditing({ ...ed, billing_fx_rate: e.target.value.replace(/[^\d.]/g, '') })} /></div>}
                </div>
              )}
              <div className="lc-table-wrap">
                <table className="lc-table">
                  <thead><tr><th scope="col">Charge</th><th scope="col" className="r">Rate</th><th scope="col" className="r">40ft</th><th scope="col">Unit</th><th scope="col">VAT</th><th scope="col">Status</th></tr></thead>
                  <tbody>{items.map((i, k) => (
                    <tr key={i.code}>
                      <td><div className="lc-cell"><span>{i.label}</span><span className="lc-sub">{i.code}{i.modes.length < 4 ? ` · ${i.modes.join(', ')}` : ''}{i.include === 'if_applicable' ? ' · only when switched on' : ''}{i.dg_only ? ' · dangerous goods' : ''}</span>{i.assumption_note && <span className="lc-sub">{i.assumption_note}</span>}</div></td>
                      <td className="r">{ed ? <Input aria-label={`Rate for ${i.label}`} inputMode="decimal" value={String(i.rate)} onChange={e => setItem(k, { rate: e.target.value.replace(/[^\d.]/g, '') as any })} /> : <span className="lc-num">{i.unit === 'pct' ? `${i.rate}%` : `${i.currency} ${i.rate}`}</span>}</td>
                      <td className="r">{i.unit === 'per_container' ? (ed ? <Input aria-label={`40ft rate for ${i.label}`} inputMode="decimal" value={i.rate_40ft == null ? '' : String(i.rate_40ft)} onChange={e => setItem(k, { rate_40ft: e.target.value.replace(/[^\d.]/g, '') as any })} /> : <span className="lc-num">{i.rate_40ft ?? i.rate}</span>) : '—'}</td>
                      <td>{UNIT_LABEL[i.unit] ?? i.unit}{i.unit === 'pct' && i.pct_basis ? ` ${BASIS_LABEL[i.pct_basis] ?? i.pct_basis}` : ''}</td>
                      <td>{ed ? <Checkbox checked={i.vat_applies} onCheckedChange={v => setItem(k, { vat_applies: !!v })} aria-label={`VAT on ${i.label}`} /> : i.vat_applies ? 'Yes' : 'No'}</td>
                      <td>{ed
                        ? <Select value={i.confidence} onValueChange={v => setItem(k, { confidence: v as Confidence })}><SelectTrigger aria-label={`How sure is the ${i.label} rate`}><SelectValue /></SelectTrigger>
                            <SelectContent>{(Object.keys(CONFIDENCE) as Confidence[]).map(x => <SelectItem key={x} value={x}>{CONFIDENCE[x].label}</SelectItem>)}</SelectContent></Select>
                        : <Badge variant={CONFIDENCE[i.confidence].variant}>{CONFIDENCE[i.confidence].label}</Badge>}</td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
              {c.status === 'active' && (
                <div className="lc-actions" style={{ marginTop: 12 }}>
                  {ed
                    ? <><Button size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button size="sm" disabled={!ed.source_document.trim()} onClick={() => void save()}>Save as new version</Button></>
                    : <Button size="sm" variant="outline" onClick={() => setEditing({ cardId: c.id, items: c.items.map(i => ({ ...i })), effective_from: new Date().toISOString().slice(0, 10), source_document: '', billing_fx_rate: c.billing_fx_rate == null ? '' : String(c.billing_fx_rate) })}><Icon name="edit" size={14} />Update rates</Button>}
                </div>
              )}
            </SectionCard>
          );
        })}
      </div>
    </div>
  );
}

interface DeriveLine { code: string; label: string; unit: 'per_awb' | 'per_kg'; amount_tzs: string; vat_applies: boolean }
const SWISSPORT_LINES: DeriveLine[] = [
  { code: 'SP_0008', label: '0008 Documentation', unit: 'per_awb', amount_tzs: '', vat_applies: true },
  { code: 'SP_0035', label: '0035 Notification', unit: 'per_awb', amount_tzs: '', vat_applies: true },
  { code: 'SP_0036', label: '0036 Handling', unit: 'per_awb', amount_tzs: '', vat_applies: true },
  { code: 'SP_0045', label: '0045 Equipment', unit: 'per_kg', amount_tzs: '', vat_applies: true },
  { code: 'SP_0048', label: '0048 Security surcharge', unit: 'per_kg', amount_tzs: '', vat_applies: true },
  { code: 'SP_0529', label: '0529 TANCIS data entry', unit: 'per_awb', amount_tzs: '', vat_applies: true },
  { code: 'SP_0017', label: '0017 General cargo storage', unit: 'per_kg', amount_tzs: '', vat_applies: true },
  { code: 'SP_0012', label: '0012 Airport authority (TAA)', unit: 'per_kg', amount_tzs: '', vat_applies: false },
];

/** Routed page: per-unit rates worked back from one provider invoice, run back against it. */
export function LandedCostDeriveRates() {
  const navigate = useNavigate();
  const [lines, setLines] = useState<DeriveLine[]>(SWISSPORT_LINES);
  const [meta, setMeta] = useState({ billing_fx: '2750', awbs: '1', kg: '' });
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const setLine = (k: number, p: Partial<DeriveLine>) => setLines(ls => ls.map((l, j) => (j === k ? { ...l, ...p } : l)));
  async function run() {
    setError('');
    try {
      setResult(await apiFetch(`${LC_API}/rate-cards/derive`, { method: 'POST', body: JSON.stringify({
        billing_fx: Number(meta.billing_fx), awbs: Number(meta.awbs || 1), kg: Number(meta.kg || 0),
        lines: lines.filter(l => l.amount_tzs !== '').map(l => ({ ...l, amount_tzs: Number(l.amount_tzs) })),
      }) }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not work the rates out.'); }
  }
  return (
    <div className="lc-page">
      <PageHeader crumbs={[...crumbs, { label: 'Rate cards', to: '/finance/landed-cost/rate-cards' }, 'From an invoice']} titlePlain="Rates from an" titleEm="invoice"
        onBack={() => navigate('/finance/landed-cost/rate-cards')}
        subtitle="Enter one provider invoice's lines, its weight and the rate it bills at. Each rate is amount ÷ units ÷ billing rate, then run back against the invoice so you can see the gap before updating the card." />
      <SectionCard title="The invoice" collapsible={false}>
        <div className="lc-grid">
          <div className="lc-field"><Label htmlFor="dv-fx">Billing rate (TZS per USD)</Label><Input id="dv-fx" inputMode="decimal" value={meta.billing_fx} onChange={e => setMeta(m => ({ ...m, billing_fx: e.target.value.replace(/[^\d.]/g, '') }))} /></div>
          <div className="lc-field"><Label htmlFor="dv-awb">Air waybills on the invoice</Label><Input id="dv-awb" inputMode="numeric" value={meta.awbs} onChange={e => setMeta(m => ({ ...m, awbs: e.target.value.replace(/\D/g, '') }))} /></div>
          <div className="lc-field"><Label htmlFor="dv-kg">Chargeable weight (kg)</Label><Input id="dv-kg" inputMode="decimal" value={meta.kg} onChange={e => setMeta(m => ({ ...m, kg: e.target.value.replace(/[^\d.]/g, '') }))} /></div>
        </div>
        <div className="lc-table-wrap" style={{ marginTop: 14 }}>
          <table className="lc-table">
            <thead><tr><th scope="col">Line</th><th scope="col">Charged</th><th scope="col">Amount (TZS)</th><th scope="col">VAT</th></tr></thead>
            <tbody>{lines.map((l, k) => (
              <tr key={l.code}>
                <td>{l.label}</td>
                <td><Select value={l.unit} onValueChange={v => setLine(k, { unit: v as DeriveLine['unit'] })}><SelectTrigger aria-label={`How ${l.label} is charged`}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="per_awb">Per AWB</SelectItem><SelectItem value="per_kg">Per kg</SelectItem></SelectContent></Select></td>
                <td><Input aria-label={`Amount for ${l.label}`} inputMode="decimal" value={l.amount_tzs} placeholder="Leave blank if not on it" onChange={e => setLine(k, { amount_tzs: e.target.value.replace(/[^\d.]/g, '') })} /></td>
                <td><Checkbox checked={l.vat_applies} onCheckedChange={v => setLine(k, { vat_applies: !!v })} aria-label={`VAT on ${l.label}`} /></td>
              </tr>))}
            </tbody>
          </table>
        </div>
        {error && <Banner variant="error">{error}</Banner>}
        <div className="lc-actions" style={{ marginTop: 12 }}><Button size="sm" disabled={!meta.kg || !meta.billing_fx} onClick={() => void run()}>Work out the rates</Button></div>
      </SectionCard>
      {result && (
        <SectionCard title="Rates and back-test" collapsible={false}>
          <div className="lc-table-wrap">
            <table className="lc-table">
              <thead><tr><th scope="col">Line</th><th scope="col" className="r">Units</th><th scope="col" className="r">Rate (USD)</th><th scope="col" className="r">Recalculated (TZS)</th><th scope="col" className="r">Gap (TZS)</th></tr></thead>
              <tbody>{result.lines.map((l: any) => (
                <tr key={l.code}><td>{l.label}</td><td className="r lc-num">{l.units}</td><td className="r lc-num">{l.rate_usd}</td><td className="r lc-num">{l.recalculated_tzs.toLocaleString('en-US')}</td><td className="r lc-num">{l.diff_tzs.toFixed(2)}</td></tr>))}
              </tbody>
            </table>
          </div>
          <p className="lc-sub">Taxable total on the invoice: TZS {result.invoice_taxable_tzs.toLocaleString('en-US')}. Recalculated: TZS {result.recalculated_taxable_tzs.toLocaleString('en-US')}. Gap: TZS {result.gap_tzs.toFixed(2)}.</p>
          <p className="lc-sub">If the gap is small, open Rate cards, choose “Update rates” on the provider's card and enter these rates with this invoice as the source.</p>
        </SectionCard>
      )}
    </div>
  );
}
