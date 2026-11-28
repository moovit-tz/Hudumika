import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Combobox } from '../components/ui/combobox.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { FeaturedIcon } from '../components/ui/featured-icon.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter } from '../components/ui/dialog.js';
import { Icon } from '../components/Icon.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { detectShippingLine } from '../components/container/shippingLines.js';
import { apiFetch } from '../lib/api.js';
import { useSessionDraft, clearSessionDrafts } from '../hooks/useSessionDraft.js';
import { showAlert } from '../lib/alert.js';
import { freightModeLabel } from '../lib/freightModes.js';
import { useCargoAppName } from '../hooks/useCargoAppName.js';
import './FreightQuoteGenerator.css';

interface Customer { id: string; name: string }
type MainTransportMode = 'SEA' | 'ROAD' | 'AIR';

interface RateRow {
  id: string; carrier_id: string; carrier_name: string | null; scac_or_iata?: string | null; mode: string;
  origin_port: string; destination_port: string; currency: string;
  cost_rate?: string | number; sell_rate?: string | number;
  buy_rate?: string | number; transit_days?: number | null; contract_reference?: string | null; valid_to?: string | null;
}

/**
 * One priced option. `sell` comes from a rate card (what the customer pays);
 * `cost` from the rate card's cost or a carrier contract's buy rate. Nothing
 * here is estimated: an option with no sell price cannot be booked.
 */
interface QuoteOption {
  id: string;
  carrier_id: string;
  carrier_name: string;
  scac_or_iata?: string | null;
  mode: string;
  origin_port: string;
  destination_port: string;
  currency: string;
  sell: number | null;
  cost: number | null;
  transit_days: number | null;
  contract_reference: string | null;
  valid_to: string | null;
}

const SEA_MODES = ['FCL_20', 'FCL_40', 'FCL_40HC', 'LCL'];

const CARGO_TYPES = [
  'Electronics & Consumer Devices',
  'General Merchandise & Retail FMCG',
  'Automotive Vehicles & Spare Parts',
  'Industrial Machinery & Heavy Equipment',
  'Textiles, Garments & Apparel',
  'Building & Construction Materials',
  'Pharmaceuticals & Medical Supplies',
  'Perishable Agricultural Goods',
  'Chemicals & Dangerous Goods (DG)',
];

const INCOTERMS = [
  { code: 'FOB', label: 'FOB — Free on Board' },
  { code: 'CIF', label: 'CIF — Cost, Insurance & Freight' },
  { code: 'CFR', label: 'CFR — Cost and Freight' },
  { code: 'EXW', label: 'EXW — Ex Works' },
  { code: 'DDP', label: 'DDP — Delivered Duty Paid' },
  { code: 'FCA', label: 'FCA — Free Carrier' },
  { code: 'DAP', label: 'DAP — Delivered at Place' },
];

const num = (v: unknown): number | null => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n; };
const money = (n: number, cur: string) => `${cur} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const asList = (r: any): RateRow[] => (Array.isArray(r) ? r : r?.data ?? []);

export function FreightQuoteGeneratorPage() {
  const appName = useCargoAppName();
  const navigate = useNavigate();

  const [transportMode, setTransportMode] = useState<MainTransportMode>('SEA');
  const [subMode, setSubMode] = useState('FCL_20');

  // Kept in the session so a reload does not lose what was typed.
  const [form, setForm] = useSessionDraft('freight-quote:form-v2', {
    customer_id: '',
    origin_port: '',
    destination_port: '',
    dimensions: '',
    weight_kg: '',
    pickup_date: '',
    cargo_type: '',
    cargo_value_usd: '',
    incoterms: '',
  });

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [knownRates, setKnownRates] = useState<RateRow[]>([]);
  // Only a rate the FX service returned is used; no built-in fallback figure.
  const [usdToTzs, setUsdToTzs] = useState<number | null>(null);
  const [currencyView, setCurrencyView] = useState<'NATIVE' | 'TZS'>('NATIVE');

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [quotes, setQuotes] = useState<QuoteOption[] | null>(null);
  const [searchedLane, setSearchedLane] = useState<{ origin: string; destination: string; mode: string } | null>(null);
  const [bookingInProgress, setBookingInProgress] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/v1/customers').then(res => setCustomers(Array.isArray(res) ? res : res.data || [])).catch(() => {});
    apiFetch('/v1/fx-rates/latest?base=USD&quote=TZS').then((res: any) => {
      if (res?.rate && typeof res.rate === 'number') setUsdToTzs(res.rate);
    }).catch(() => {});
    // Lanes already priced, so the port fields can suggest the exact codes the rates use.
    Promise.all([
      apiFetch('/v1/freight-booking/rate-cards').then(asList).catch(() => []),
      apiFetch('/v1/freight-booking/rate-contracts').then(asList).catch(() => []),
    ]).then(([cards, contracts]) => setKnownRates([...cards, ...contracts]));
  }, []);

  const modeRates = knownRates.filter(r => r.mode === subMode);
  const suggest = (field: 'origin_port' | 'destination_port') => {
    const typed = form[field].trim().toLowerCase();
    const pool = (field === 'origin_port' ? modeRates.map(r => r.origin_port) : modeRates
      .filter(r => !form.origin_port.trim() || r.origin_port === form.origin_port.trim()).map(r => r.destination_port));
    return [...new Set(pool)].filter(p => p && p.toLowerCase() !== typed && (!typed || p.toLowerCase().includes(typed))).slice(0, 6);
  };

  const handleModeChange = (mode: MainTransportMode) => {
    setTransportMode(mode);
    setSubMode(mode === 'SEA' ? 'FCL_20' : mode);
    setQuotes(null);
  };
  const modeKeys = (mode: MainTransportMode) => (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleModeChange(mode); }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handleDocumentSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanning(true);
    setScanMessage('Reading the document…');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => { const res = reader.result as string; const idx = res.indexOf(','); resolve(idx >= 0 ? res.slice(idx + 1) : res); };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      // The extracted fields become a real quote, so a made-up sample
      // document (returned when no OCR key is set) must never fill it.
      const scan: any = await apiFetch('/v1/ocr/scan', {
        method: 'POST',
        body: JSON.stringify({ image_base64: base64, media_type: file.type || 'image/jpeg', allow_simulated: false }),
      });
      const ocrRes: any = scan?.result ?? null;
      if (ocrRes && (ocrRes.overview || ocrRes.financial || ocrRes.parties)) {
        const origin = ocrRes.overview?.origin_port || ocrRes.overview?.loading_port;
        const dest = ocrRes.overview?.dest_port || ocrRes.overview?.discharge_port;
        const weight = ocrRes.overview?.gross_weight_kg;
        const val = ocrRes.financial?.invoice_value_usd;
        const terms = ocrRes.financial?.incoterms;
        setForm(prev => ({
          ...prev,
          origin_port: origin || prev.origin_port,
          destination_port: dest || prev.destination_port,
          weight_kg: weight ? String(weight).replace(/[^0-9.]/g, '') : prev.weight_kg,
          cargo_value_usd: val ? String(val).replace(/[^0-9.]/g, '') : prev.cargo_value_usd,
          incoterms: terms && INCOTERMS.some(t => t.code === terms) ? terms : prev.incoterms,
        }));
        setScanMessage('Read. Check the fields it filled before pricing.');
        setTimeout(() => { setUploadModalOpen(false); setScanMessage(null); }, 1400);
      } else {
        setScanMessage('The document was read, but no shipment fields were found. Enter them by hand.');
      }
    } catch (err: any) {
      setScanMessage(err?.message || 'The document could not be read. Enter the details by hand.');
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleGenerateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    const origin = form.origin_port.trim(), destination = form.destination_port.trim();
    if (!origin || !destination) { showAlert('Enter both the origin and the destination.'); return; }
    setGenerating(true);
    setQuotes(null);
    try {
      const lane = `mode=${encodeURIComponent(subMode)}&origin_port=${encodeURIComponent(origin)}&destination_port=${encodeURIComponent(destination)}`;
      const [cards, contracts] = await Promise.all([
        apiFetch(`/v1/freight-booking/rate-cards?${lane}`).then(asList),
        apiFetch(`/v1/freight-booking/rate-shopping?${lane}`).then(asList),
      ]);
      const options: QuoteOption[] = cards.map(c => {
        const contract = contracts.find(k => k.carrier_id === c.carrier_id && k.currency === c.currency);
        return {
          id: `card-${c.id}`, carrier_id: c.carrier_id, carrier_name: c.carrier_name || 'Carrier', scac_or_iata: contract?.scac_or_iata,
          mode: subMode, origin_port: origin, destination_port: destination, currency: c.currency,
          sell: num(c.sell_rate), cost: num(c.cost_rate) ?? num(contract?.buy_rate),
          transit_days: contract?.transit_days ?? null, contract_reference: contract?.contract_reference ?? null, valid_to: contract?.valid_to ?? null,
        };
      });
      // Contracts with no rate card still show the carrier's buy rate, so you
      // can see the cost, but they need a sell price before they can be booked.
      for (const k of contracts) {
        if (options.some(o => o.carrier_id === k.carrier_id && o.currency === k.currency)) continue;
        options.push({
          id: `contract-${k.id}`, carrier_id: k.carrier_id, carrier_name: k.carrier_name || 'Carrier', scac_or_iata: k.scac_or_iata,
          mode: subMode, origin_port: origin, destination_port: destination, currency: k.currency,
          sell: null, cost: num(k.buy_rate), transit_days: k.transit_days ?? null, contract_reference: k.contract_reference ?? null, valid_to: k.valid_to ?? null,
        });
      }
      options.sort((a, b) => (a.sell === null ? 1 : 0) - (b.sell === null ? 1 : 0) || a.currency.localeCompare(b.currency) || (a.sell ?? a.cost ?? 0) - (b.sell ?? b.cost ?? 0));
      setQuotes(options);
      setSearchedLane({ origin, destination, mode: subMode });
    } catch (err: any) {
      showAlert(err?.message || 'Rates could not be loaded.');
    } finally {
      setGenerating(false);
    }
  };

  const handleBookQuote = async (q: QuoteOption) => {
    if (q.sell === null) return;
    if (!form.customer_id) { showAlert('Choose the customer this booking is for.'); return; }
    setBookingInProgress(q.id);
    try {
      const booking = await apiFetch('/v1/freight-booking/bookings', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: form.customer_id,
          mode: q.mode,
          origin_port: q.origin_port,
          destination_port: q.destination_port,
          cargo_desc: [form.cargo_type, form.cargo_value_usd ? `declared value USD ${form.cargo_value_usd}` : null, form.weight_kg ? `${form.weight_kg} kg` : null, form.dimensions || null].filter(Boolean).join(' · ') || undefined,
          quantity: 1,
          requested_ship_date: form.pickup_date || undefined,
        }),
      });
      if (booking?.id) {
        await apiFetch(`/v1/freight-booking/bookings/${booking.id}/quote`, {
          method: 'PATCH',
          body: JSON.stringify({ carrier_id: q.carrier_id, quoted_cost: q.cost ?? undefined, quoted_sell: q.sell, currency: q.currency }),
        });
        clearSessionDrafts('freight-quote:');
        navigate('/cargotracker/bookings', { state: { newBookingId: booking.id } });
      }
    } catch (err: any) {
      showAlert(err?.message || 'The booking could not be created.');
    } finally {
      setBookingInProgress(null);
    }
  };

  const handleExportToLandedCost = (q: QuoteOption) => {
    navigate(`/clearos/customs-tools?freight=${q.sell}&origin=${encodeURIComponent(q.origin_port)}&value=${encodeURIComponent(form.cargo_value_usd)}`);
  };

  const bookable = useMemo(() => (quotes ?? []).filter(q => q.sell !== null), [quotes]);
  const cheapestId = bookable[0]?.id;
  const showTzs = usdToTzs !== null && (quotes ?? []).some(q => q.currency === 'USD');

  const modeCard = (mode: MainTransportMode, icon: 'ship' | 'truck' | 'plane', name: string, blurb: string, extra?: React.ReactNode) => (
    <div className="fq-mode-card" data-active={transportMode === mode ? 'true' : 'false'} onClick={() => handleModeChange(mode)} onKeyDown={modeKeys(mode)}
      role="radio" aria-checked={transportMode === mode} tabIndex={0}>
      <div className="fq-mode-head">
        <FeaturedIcon variant={transportMode === mode ? 'brand' : 'gray'} size="md" shape="squircle"><Icon name={icon} size={20} /></FeaturedIcon>
        <div className="fq-mode-text">
          <div className="fq-mode-name">{name}</div>
          <div className="fq-mode-blurb">{blurb}</div>
        </div>
      </div>
      {transportMode === mode && extra}
    </div>
  );

  const portField = (field: 'origin_port' | 'destination_port', id: string, label: string, placeholder: string) => {
    const options = suggest(field);
    return (
      <div className="fq-field">
        <label className="fq-label" htmlFor={id}>{label}</label>
        <div className="fq-input-box">
          <span className="fq-input-icon"><Icon name="mapPin" size={16} /></span>
          <Input id={id} value={form[field]} onChange={e => setForm(p => ({ ...p, [field]: e.target.value }))} placeholder={placeholder} className="fq-input-with-icon" required autoComplete="off" />
        </div>
        {options.length > 0 && (
          <div className="fq-port-suggest" aria-label={`Priced ${label.toLowerCase()}s`}>
            {options.map(p => <button key={p} type="button" className="fq-port-chip" onClick={() => setForm(prev => ({ ...prev, [field]: p }))} data-ui-native-button="">{p}</button>)}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fq-page-container">
      <PageHeader
        crumbs={[{ label: appName, to: '/cargotracker' }, 'Generate quote']}
        titlePlain="Freight quote"
        titleEm="generator"
        subtitle="Price a shipment from your own rate cards and carrier contracts, then book it."
        actions={<Button variant="outline" size="sm" onClick={() => setUploadModalOpen(true)}><Icon name="upload" size={14} /><span>Fill from a document</span></Button>}
      />

      <div className="fq-workstation-grid">
        <div className="fq-sidebar-col">
          <SectionCard padded>
            <div className="fq-card-header"><h3 className="fq-card-title" id="fq-mode-label">Transport mode</h3></div>
            <div className="fq-mode-options" role="radiogroup" aria-labelledby="fq-mode-label">
              {modeCard('SEA', 'ship', 'Sea freight', 'Full or shared containers', (
                <div className="fq-submode-select-wrap" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                  <label className="fq-sublabel" htmlFor="fq-submode">Container or load</label>
                  <Select value={subMode} onValueChange={v => { setSubMode(v); setQuotes(null); }}>
                    <SelectTrigger id="fq-submode" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{SEA_MODES.map(m => <SelectItem key={m} value={m}>{freightModeLabel(m)}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              ))}
              {modeCard('ROAD', 'truck', 'Road freight', 'Inland and cross-border trucking')}
              {modeCard('AIR', 'plane', 'Air freight', 'Priced per kilogram')}
            </div>
          </SectionCard>
        </div>

        <div className="fq-main-col">
          <SectionCard padded>
            <form onSubmit={handleGenerateQuote} className="fq-form">
              <div className="fq-card-header">
                <h3 className="fq-card-title">Shipment details</h3>
              </div>

              <div className="fq-form-grid">
                {portField('origin_port', 'fq-origin', 'Origin', 'Port or code, e.g. CNSHA')}
                {portField('destination_port', 'fq-dest', 'Destination', 'Port or code, e.g. TZDAR')}

                <div className="fq-field">
                  <label className="fq-label" htmlFor="fq-dims">Dimensions (L × W × H)</label>
                  <div className="fq-input-box">
                    <span className="fq-input-icon"><Icon name="box2" size={16} /></span>
                    <Input id="fq-dims" value={form.dimensions} onChange={e => setForm(p => ({ ...p, dimensions: e.target.value }))} placeholder="200 × 100 × 150 cm" className="fq-input-with-icon" />
                  </div>
                </div>

                <div className="fq-field">
                  <label className="fq-label" htmlFor="fq-weight">Weight (kg)</label>
                  <div className="fq-input-box">
                    <span className="fq-input-icon"><Icon name="sliders" size={16} /></span>
                    <Input id="fq-weight" type="number" min="0" value={form.weight_kg} onChange={e => setForm(p => ({ ...p, weight_kg: e.target.value }))} className="fq-input-with-icon" />
                  </div>
                </div>

                <div className="fq-field">
                  <span className="fq-label" id="fq-pickup-label">Pickup date</span>
                  <DatePicker date={parseDateOnly(form.pickup_date)} onChange={d => setForm(p => ({ ...p, pickup_date: d ? toDateOnlyString(d) : '' }))}
                    placeholder="Not set" aria-label="Pickup date" triggerClassName="w-full" />
                </div>

                <div className="fq-field">
                  <label className="fq-label" htmlFor="fq-cargo">Cargo type</label>
                  <Select value={form.cargo_type || undefined} onValueChange={v => setForm(p => ({ ...p, cargo_type: v }))}>
                    <SelectTrigger id="fq-cargo" className="w-full"><SelectValue placeholder="Choose a category" /></SelectTrigger>
                    <SelectContent>{CARGO_TYPES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>

                <div className="fq-field">
                  <label className="fq-label" htmlFor="fq-value">Cargo value (USD)</label>
                  <div className="fq-input-box">
                    <span className="fq-input-icon"><Icon name="dollarSign" size={16} /></span>
                    <Input id="fq-value" type="number" min="0" value={form.cargo_value_usd} onChange={e => setForm(p => ({ ...p, cargo_value_usd: e.target.value }))} className="fq-input-with-icon" />
                  </div>
                </div>

                <div className="fq-field">
                  <label className="fq-label" htmlFor="fq-inco">Incoterms</label>
                  <Select value={form.incoterms || undefined} onValueChange={v => setForm(p => ({ ...p, incoterms: v }))}>
                    <SelectTrigger id="fq-inco" className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent>{INCOTERMS.map(inc => <SelectItem key={inc.code} value={inc.code}>{inc.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>

              <div className="fq-field">
                <span className="fq-label" id="fq-customer-label">Customer <span className="fq-label-hint">needed to book</span></span>
                <Combobox options={customers.map(c => ({ value: c.id, label: c.name }))} value={form.customer_id}
                  onChange={v => setForm(p => ({ ...p, customer_id: v }))} placeholder={customers.length ? 'Choose a customer' : 'No customers yet'} aria-labelledby="fq-customer-label" disabled={!customers.length} />
              </div>

              <p className="fq-note">
                Prices come from your <a className="fq-link" href="/cargotracker/rate-cards" onClick={e => { e.preventDefault(); navigate('/cargotracker/rate-cards'); }}>rate cards</a> (what the customer pays)
                and <a className="fq-link" href="/cargotracker/contracts" onClick={e => { e.preventDefault(); navigate('/cargotracker/contracts'); }}>carrier contracts</a> (your cost) for this exact lane and mode.
              </p>

              <div className="fq-form-actions">
                <Button type="submit" variant="default" size="sm" loading={generating} loadingText="Finding rates…">
                  <Icon name="search" size={14} /><span>Find rates</span>
                </Button>
              </div>
            </form>
          </SectionCard>

          {quotes && searchedLane && (
            <SectionCard padded>
              <div className="fq-results-section">
                <div className="fq-results-header">
                  <div>
                    <h3 className="fq-card-title">Rates for this lane</h3>
                    <p className="fq-results-sub">
                      {freightModeLabel(searchedLane.mode)} · {searchedLane.origin} → {searchedLane.destination} · {bookable.length} bookable{quotes.length > bookable.length ? `, ${quotes.length - bookable.length} without a sell price` : ''}
                    </p>
                  </div>
                  {showTzs && (
                    <Tabs value={currencyView} onValueChange={v => setCurrencyView(v as 'NATIVE' | 'TZS')}>
                      <TabsList aria-label="Currency shown">
                        <TabsTrigger value="NATIVE">Rate currency</TabsTrigger>
                        <TabsTrigger value="TZS">TZS</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                </div>

                {quotes.length === 0 ? (
                  <div className="ds-empty-state">
                    <div className="ds-empty-state-icon"><Icon name="tag" size={24} /></div>
                    <h3>No rates for this lane</h3>
                    <p>Nothing is priced for {freightModeLabel(searchedLane.mode)} from {searchedLane.origin} to {searchedLane.destination}. Ports must match the rates exactly, so try a suggested code, or add the lane.</p>
                    <div className="fq-empty-actions">
                      <Button variant="outline" size="sm" onClick={() => navigate('/cargotracker/contracts')}>Add a carrier contract</Button>
                      <Button size="sm" onClick={() => navigate('/cargotracker/rate-cards')}>Add a rate card</Button>
                    </div>
                  </div>
                ) : (
                  <div className="fq-results-grid">
                    {quotes.map(q => {
                      const tzs = (n: number) => `TZS ${Math.round(n * (usdToTzs ?? 0)).toLocaleString()}`;
                      const inTzs = currencyView === 'TZS' && q.currency === 'USD' && usdToTzs !== null;
                      const price = q.sell === null ? null : inTzs ? tzs(q.sell) : money(q.sell, q.currency);
                      const margin = q.sell !== null && q.cost !== null ? q.sell - q.cost : null;
                      return (
                        <div key={q.id} className="fq-quote-card" data-featured={q.id === cheapestId ? 'true' : 'false'}>
                          <div>
                            <div className="fq-qc-head">
                              <div className="fq-qc-carrier">
                                <CarrierLogo carrier={detectShippingLine(q.carrier_name) ?? detectShippingLine(q.scac_or_iata ?? undefined) ?? q.carrier_name} size={28} />
                                <div className="fq-qc-carrier-text">
                                  <div className="fq-carrier-name">{q.carrier_name}</div>
                                  <div className="fq-qc-sub">{q.contract_reference ? `Contract ${q.contract_reference}` : q.scac_or_iata ?? 'No contract on file'}</div>
                                </div>
                              </div>
                              {q.sell === null ? <Badge variant="warning">No sell price</Badge> : q.id === cheapestId ? <Badge variant="success">Lowest price</Badge> : null}
                            </div>

                            <div className="fq-qc-meta">
                              <div><div className="fq-meta-item-label">Transit</div><div className="fq-meta-item-val">{q.transit_days != null ? `${q.transit_days} days` : '—'}</div></div>
                              <div><div className="fq-meta-item-label">Contract valid to</div><div className="fq-meta-item-val">{q.valid_to ? new Date(q.valid_to).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—'}</div></div>
                              <div><div className="fq-meta-item-label">Your cost</div><div className="fq-meta-item-val">{q.cost !== null ? money(q.cost, q.currency) : '—'}</div></div>
                              <div><div className="fq-meta-item-label">Margin</div><div className="fq-meta-item-val">{margin !== null ? money(margin, q.currency) : '—'}</div></div>
                            </div>
                          </div>

                          <div>
                            <div className="fq-qc-price-block">
                              <div>
                                <div className="fq-qc-total-label">Customer price</div>
                                {q.sell !== null && q.currency === 'USD' && usdToTzs !== null && <div className="fq-qc-total-sub">{inTzs ? `≈ ${money(q.sell, 'USD')}` : `≈ ${tzs(q.sell)}`}</div>}
                              </div>
                              <div className="fq-qc-total-price">{price ?? '—'}</div>
                            </div>
                            <div className="fq-qc-actions">
                              {q.sell === null ? (
                                <Button variant="outline" size="sm" onClick={() => navigate('/cargotracker/rate-cards')}><Icon name="plus" size={13} /><span>Set a sell price</span></Button>
                              ) : <>
                                {q.currency === 'USD' && <Button variant="outline" size="sm" onClick={() => handleExportToLandedCost(q)}><Icon name="package" size={13} /><span>Landed cost</span></Button>}
                                <Button size="sm" onClick={() => handleBookQuote(q)} loading={bookingInProgress === q.id} loadingText="Booking…" disabled={!!bookingInProgress && bookingInProgress !== q.id}>
                                  <Icon name="ship" size={13} /><span>Book</span>
                                </Button>
                              </>}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </SectionCard>
          )}
        </div>
      </div>

      <Dialog open={uploadModalOpen} onOpenChange={setUploadModalOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Fill from a document</DialogTitle>
            <DialogDescription>Upload a commercial invoice, bill of lading, packing list or air waybill. The ports, weight, value and Incoterm it finds are copied into the form for you to check.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <input type="file" ref={fileInputRef} onChange={handleDocumentSelected} accept="image/*,application/pdf" hidden aria-label="Choose a document" />
            <button type="button" className="fq-dropzone" onClick={() => fileInputRef.current?.click()} disabled={scanning} data-ui-native-button="">
              <FeaturedIcon variant="brand" size="xl" shape="circle"><Icon name="upload" size={24} /></FeaturedIcon>
              <span className="fq-dropzone-title">{scanning ? 'Reading the document…' : 'Choose a file'}</span>
              <span className="fq-dropzone-sub">PDF, PNG, JPG or WebP, up to 10 MB</span>
              {scanMessage && <span className="fq-dropzone-msg" role="status">{scanMessage}</span>}
            </button>
          </DialogBody>
          <DialogFooter><Button variant="outline" size="sm" onClick={() => setUploadModalOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default FreightQuoteGeneratorPage;
