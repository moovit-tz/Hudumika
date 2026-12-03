import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from '../lib/router.js';
import { validateContainerNumber } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Card } from '../components/ui/card.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { PageLoading } from '../components/ui/spinner.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { IsometricContainerIllustration } from '../components/container/IsometricContainerIllustration.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { CarrierTileSelector } from '../components/container/CarrierTileSelector.js';
import { detectShippingLine } from '../components/container/shippingLines.js';
import { apiFetch } from '../lib/api.js';
import { formatAmount } from '../lib/currency.js';
import { showAlert } from '../lib/alert.js';
import { useCargoAppName } from '../hooks/useCargoAppName.js';
import { useAuth } from '../hooks/useAuth.js';
import { MGMT_ROLES } from '../lib/permissions.js';
import './DemurrageContainerWizardPage.css';

interface RateTier {
  from_day: number;
  to_day: number;
  daily_rate: number;
}

interface TariffRow {
  id: string;
  carrier_name: string;
  container_size: string;
  free_days: number;
  rate_tiers: string | RateTier[];
  currency: string;
  active: boolean;
  effective_from: string;
}

interface ShipmentRow {
  id: string;
  ref_number?: string;
  bl_number?: string | null;
  customer_name?: string | null;
  vessel?: string | null;
  origin_port?: string | null;
  dest_port?: string | null;
}

interface ContainerSizeOption {
  code: string;
  label: string;
  dims: string;
  lengthM: number;
  heightM: number;
  widthM: number;
  tareKg: number;
  maxGrossKg: number;
}

const CONTAINER_SIZES: ContainerSizeOption[] = [
  { code: '20GP', label: '20ft Standard Dry', dims: '6.06m · 33.2 m³', lengthM: 6.06, heightM: 2.59, widthM: 2.44, tareKg: 2230, maxGrossKg: 30480 },
  { code: '40GP', label: '40ft Standard Dry', dims: '12.19m · 67.7 m³', lengthM: 12.19, heightM: 2.59, widthM: 2.44, tareKg: 3750, maxGrossKg: 32500 },
  { code: '40HC', label: '40ft High Cube', dims: '12.19m · 76.4 m³', lengthM: 12.19, heightM: 2.89, widthM: 2.44, tareKg: 3900, maxGrossKg: 32500 },
  { code: '20RF', label: '20ft Reefer', dims: '6.06m · 28.3 m³', lengthM: 6.06, heightM: 2.59, widthM: 2.44, tareKg: 2980, maxGrossKg: 30480 },
  { code: '40RF', label: '40ft HC Reefer', dims: '12.19m · 59.3 m³', lengthM: 12.19, heightM: 2.89, widthM: 2.44, tareKg: 4600, maxGrossKg: 34000 },
  { code: '20OT', label: '20ft Open Top', dims: '6.06m · 32.5 m³', lengthM: 6.06, heightM: 2.59, widthM: 2.44, tareKg: 2350, maxGrossKg: 30480 },
  { code: '40OT', label: '40ft Open Top', dims: '12.19m · 66.5 m³', lengthM: 12.19, heightM: 2.59, widthM: 2.44, tareKg: 3950, maxGrossKg: 32500 },
];

const FREE_DAY_PRESETS = [5, 7, 10, 14, 21];

const STEPS = ['Container', 'Shipment', 'Schedule'];

function utcDaysBetween(startIso: string, end: Date): number {
  const s = new Date(startIso);
  if (!Number.isFinite(s.getTime())) return 0;
  const diff = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) -
    Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  return Math.max(0, Math.floor(diff / 86400000));
}

function estimateTierCost(demurrageDays: number, tiers: RateTier[]): number {
  if (demurrageDays <= 0 || tiers.length === 0) return 0;
  const sorted = [...tiers].sort((a, b) => a.from_day - b.from_day);
  let total = 0;
  for (let d = 1; d <= demurrageDays; d++) {
    const tier = sorted.find(t => d >= t.from_day && d <= t.to_day) ?? sorted[sorted.length - 1];
    total += Number(tier?.daily_rate || 0);
  }
  return total;
}

function daysAgoIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export const DemurrageContainerWizardPage: React.FC = () => {
  const appName = useCargoAppName();
  const navigate = useNavigate();
  const { id } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const initialBl = (searchParams.get('bl') || '').trim();
  const isEdit = Boolean(id);
  const { user } = useAuth();
  const canManageTariffs = user != null && MGMT_ROLES.includes(user.role);

  const backUrl = `/cargotracker/demurrage?view=containers${initialBl ? `&bl=${encodeURIComponent(initialBl)}` : ''}`;

  const [step, setStep] = useState(0);
  const [highestStep, setHighestStep] = useState(isEdit ? 2 : 0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [carrierManuallyChosen, setCarrierManuallyChosen] = useState(false);
  const [shipmentQuery, setShipmentQuery] = useState('');

  const [tariffs, setTariffs] = useState<TariffRow[]>([]);
  const [shipments, setShipments] = useState<ShipmentRow[]>([]);

  const [form, setForm] = useState({
    container_number: '',
    seal_number: '',
    container_size: '40HC',
    carrier_name: '',
    shipment_id: '',
    discharge_date: '',
    free_days: 7,
  });

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.allSettled([
      apiFetch<TariffRow[]>('/v1/demurrage'),
      apiFetch<any>('/v1/shipments'),
      isEdit ? apiFetch<any[]>('/v1/demurrage/containers') : Promise.resolve([]),
    ]).then(([tariffRes, shipmentRes, containerRes]) => {
      if (!active) return;

      const loadedTariffs: TariffRow[] = tariffRes.status === 'fulfilled' && Array.isArray(tariffRes.value)
        ? tariffRes.value
        : [];
      setTariffs(loadedTariffs);

      const rawShipments = shipmentRes.status === 'fulfilled'
        ? (shipmentRes.value?.data ?? shipmentRes.value ?? [])
        : [];
      const loadedShipments: ShipmentRow[] = Array.isArray(rawShipments) ? rawShipments : [];
      setShipments(loadedShipments);

      if (isEdit && containerRes.status === 'fulfilled' && Array.isArray(containerRes.value)) {
        const existing = containerRes.value.find((c: any) => c.id === id);
        if (!existing) {
          setError('Tracked container record was not found.');
        } else {
          setForm({
            container_number: existing.container_number || '',
            seal_number: existing.seal_number || '',
            container_size: existing.container_size || '40HC',
            carrier_name: existing.carrier_name || '',
            shipment_id: existing.shipment_id || '',
            discharge_date: existing.discharge_date ? String(existing.discharge_date).slice(0, 10) : '',
            free_days: Number(existing.free_days ?? 7),
          });
          if (existing.carrier_name) setCarrierManuallyChosen(true);
        }
      } else if (!isEdit && initialBl) {
        const cleanBl = initialBl.toLowerCase();
        const matchedShipment = loadedShipments.find(
          s => (s.bl_number || '').trim().toLowerCase() === cleanBl ||
               (s.ref_number || '').trim().toLowerCase() === cleanBl
        );
        const detectedFromBl = detectShippingLine(initialBl);
        setForm(prev => ({
          ...prev,
          shipment_id: matchedShipment?.id ?? prev.shipment_id,
          carrier_name: prev.carrier_name || (detectedFromBl?.shortName ?? ''),
        }));
      }

      setLoading(false);
    });

    return () => { active = false; };
  }, [id, isEdit, initialBl]);

  const selectedSizeSpec = useMemo(
    () => CONTAINER_SIZES.find(s => s.code === form.container_size) ?? CONTAINER_SIZES[2],
    [form.container_size]
  );

  const selectedShipment = useMemo(
    () => shipments.find(s => s.id === form.shipment_id) ?? null,
    [shipments, form.shipment_id]
  );

  const isoCheck = useMemo(() => {
    const clean = form.container_number.trim();
    if (clean.length < 4) return null;
    return validateContainerNumber(clean);
  }, [form.container_number]);

  const activeTariffsForSize = useMemo(
    () => tariffs.filter(t => t.active && t.container_size === form.container_size),
    [tariffs, form.container_size]
  );

  const tariffScheduleNames = useMemo(
    () => [...new Set(activeTariffsForSize.map(t => t.carrier_name))],
    [activeTariffsForSize]
  );

  // Match active tariff for (carrier_name, container_size, discharge_date)
  const matchedTariff = useMemo(() => {
    if (!form.carrier_name.trim()) return null;
    const target = form.carrier_name.trim().toLowerCase();
    const candidates = activeTariffsForSize.filter(t => t.carrier_name.trim().toLowerCase() === target);
    if (candidates.length === 0) return null;
    if (!form.discharge_date) return candidates[0];
    const effective = candidates
      .filter(t => String(t.effective_from).slice(0, 10) <= form.discharge_date)
      .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
    return effective[0] ?? null;
  }, [activeTariffsForSize, form.carrier_name, form.discharge_date]);

  const parsedMatchedTiers = useMemo<RateTier[]>(() => {
    if (!matchedTariff) return [];
    try {
      const raw = typeof matchedTariff.rate_tiers === 'string'
        ? JSON.parse(matchedTariff.rate_tiers)
        : matchedTariff.rate_tiers;
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }, [matchedTariff]);

  const handleContainerNumberChange = (raw: string) => {
    const clean = raw.toUpperCase().replace(/\s+/g, '');
    const detected = clean.length >= 4 ? detectShippingLine(clean) : null;

    setForm(prev => {
      let nextCarrier = prev.carrier_name;
      if (!carrierManuallyChosen && detected) {
        // Match exact tariff schedule casing if one exists for this line
        const matchingSchedule = tariffScheduleNames.find(name => {
          const line = detectShippingLine(name);
          return line?.id === detected.id || name.toLowerCase() === detected.shortName.toLowerCase();
        });
        nextCarrier = matchingSchedule ?? detected.shortName;
      }
      return { ...prev, container_number: clean, carrier_name: nextCarrier };
    });
  };

  const handleShipmentSelect = (shipment: ShipmentRow) => {
    const blLine = shipment.bl_number ? detectShippingLine(shipment.bl_number) : null;
    setForm(prev => ({
      ...prev,
      shipment_id: shipment.id,
      carrier_name: !carrierManuallyChosen && !prev.carrier_name && blLine ? blLine.shortName : prev.carrier_name,
    }));
  };

  const filteredShipments = useMemo(() => {
    const q = shipmentQuery.trim().toLowerCase();
    const list = shipments.filter(s => {
      if (!q) return true;
      const hay = [s.ref_number, s.bl_number, s.customer_name, s.vessel, s.origin_port, s.dest_port]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    // Pin currently selected or URL-matched B/L shipment to the top
    return [...list].sort((a, b) => {
      const aPin = a.id === form.shipment_id || (initialBl && (a.bl_number || '').toLowerCase() === initialBl.toLowerCase()) ? -1 : 0;
      const bPin = b.id === form.shipment_id || (initialBl && (b.bl_number || '').toLowerCase() === initialBl.toLowerCase()) ? -1 : 0;
      return aPin - bPin;
    }).slice(0, 60);
  }, [shipments, shipmentQuery, form.shipment_id, initialBl]);

  // Live demurrage preview numbers
  const previewCalc = useMemo(() => {
    if (!form.discharge_date) {
      return { totalDays: 0, demurrageDays: 0, freeDeadline: null as string | null, estimatedCost: 0 };
    }
    const totalDays = utcDaysBetween(form.discharge_date, new Date());
    const freeDays = Math.max(0, Number(form.free_days) || 0);
    const demurrageDays = Math.max(0, totalDays - freeDays);
    const d = new Date(form.discharge_date);
    if (Number.isFinite(d.getTime())) d.setUTCDate(d.getUTCDate() + freeDays);
    const freeDeadline = Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
    const estimatedCost = matchedTariff ? estimateTierCost(demurrageDays, parsedMatchedTiers) : 0;
    return { totalDays, demurrageDays, freeDeadline, estimatedCost };
  }, [form.discharge_date, form.free_days, matchedTariff, parsedMatchedTiers]);

  const missingTariffBlocker = Boolean(
    form.discharge_date && previewCalc.demurrageDays > 0 && !matchedTariff
  );

  const goToStep = (target: number) => {
    setError(null);
    setStep(target);
    setHighestStep(prev => Math.max(prev, target));
  };

  const handleNext = () => {
    setError(null);
    if (step === 0) {
      if (!form.container_number.trim()) {
        setError('Enter the container number before continuing.');
        return;
      }
      goToStep(1);
      return;
    }
    if (step === 1) {
      if (!isEdit && !form.shipment_id) {
        setError('Select the shipment (Bill of Lading) this container belongs to.');
        return;
      }
      // If a matching tariff exists and free_days is still default 7, sync to tariff free_days
      if (matchedTariff && form.free_days === 7 && matchedTariff.free_days !== 7) {
        setForm(prev => ({ ...prev, free_days: matchedTariff.free_days }));
      }
      goToStep(2);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!form.container_number.trim()) {
      setError('Container number is required.');
      setStep(0);
      return;
    }
    if (!isEdit && !form.shipment_id) {
      setError('Select the shipment (Bill of Lading) this container belongs to.');
      setStep(1);
      return;
    }
    if (form.discharge_date && new Date(form.discharge_date) > new Date()) {
      setError('Discharge date cannot be in the future for active demurrage calculation. Leave it blank if the vessel has not discharged yet.');
      return;
    }

    setSaving(true);
    try {
      if (isEdit && id) {
        await apiFetch(`/v1/demurrage/containers/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            container_number: form.container_number.trim(),
            seal_number: form.seal_number.trim() || null,
            container_size: form.container_size,
            carrier_name: form.carrier_name.trim() || null,
            discharge_date: form.discharge_date || null,
            free_days: Number(form.free_days) || 0,
            shipment_id: form.shipment_id || null,
          }),
        });
        showAlert(`Updated ${form.container_number.trim()}.`, { variant: 'success' });
      } else {
        await apiFetch('/v1/demurrage/containers', {
          method: 'POST',
          body: JSON.stringify({
            shipment_id: form.shipment_id,
            container_number: form.container_number.trim(),
            seal_number: form.seal_number.trim() || undefined,
            container_size: form.container_size,
            carrier_name: form.carrier_name.trim() || undefined,
            discharge_date: form.discharge_date || undefined,
            free_days: Number(form.free_days) || 0,
          }),
        });
        showAlert(`Now tracking ${form.container_number.trim()} for demurrage.`, { variant: 'success' });
      }
      navigate(backUrl);
    } catch (err: any) {
      setError(err?.message || 'Could not save container tracking record.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <PageLoading />;

  return (
    <div style={{ padding: '0 0 24px', flex: 1, overflowY: 'auto' }}>
      <PageHeader
        crumbs={[
          { label: appName, to: '/cargotracker' },
          { label: 'Demurrage & Detention', to: backUrl },
          isEdit ? `Edit ${form.container_number || 'Container'}` : 'Add Container',
        ]}
        titlePlain={isEdit ? 'Edit tracked' : 'Track'}
        titleEm="container"
        variant="create"
        subtitle={initialBl ? `Bill of lading · ${initialBl}` : "Link a container to its shipment to track free time and demurrage."}
        backTo={backUrl}
        backLabel="Back to Demurrage"
      />

      <div className="dcw-layout">
        {/* ── Left / Main Wizard Card ── */}
        <Card className="dcw-main-card">
          <Tabs value={String(step)} onValueChange={value => goToStep(Number(value))}>
            <TabsList aria-label="Tracking steps" className="dcw-steps">
              {STEPS.map((title, index) => (
                <TabsTrigger key={title} value={String(index)} disabled={index > highestStep || saving}>
                  <span aria-hidden="true">{index + 1}.</span> {title}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={String(step)} className="dcw-body">
            {error && (
              <Banner variant="error" onDismiss={() => setError(null)}>
                {error}
              </Banner>
            )}

            {/* ══ STEP 1: CONTAINER NUMBER, SEAL & VISUAL SIZE TILES ══ */}
            {step === 0 && (
              <>
                <div className="dcw-field-grid">
                  <div>
                    <label className="dcw-label" htmlFor="dcw-container-number">
                      Container number<span className="dcw-req">*</span>
                    </label>
                    <div style={{ marginTop: 6 }}>
                      <Input
                        id="dcw-container-number"
                        required
                        aria-describedby="dcw-number-feedback"
                        value={form.container_number}
                        onChange={e => handleContainerNumberChange(e.target.value)}
                        placeholder="e.g. CSQU3054383"
                        className="font-mono font-bold tracking-wider"
                        autoFocus
                      />
                    </div>
                    {isoCheck && (
                      <div
                        id="dcw-number-feedback"
                        className="dcw-check-status"
                        style={{ color: isoCheck.valid ? 'var(--green)' : 'var(--gold)' }}
                      >
                        <Icon
                          name={isoCheck.valid ? 'checkCircle' : 'alertCircle'}
                          size={13}
                          color={isoCheck.valid ? 'var(--green)' : 'var(--gold)'}
                        />
                        <span>
                          {isoCheck.valid
                            ? 'Valid ISO 6346 container number & check digit'
                            : isoCheck.reason || `Expected check digit ${isoCheck.expectedCheckDigit}`}
                        </span>
                      </div>
                    )}
                    {!isoCheck && (
                      <div id="dcw-number-feedback" className="dcw-hint" style={{ marginTop: 6 }}>
                        Enter the four-letter prefix and seven digits.
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="dcw-label" htmlFor="dcw-seal-number">
                      Seal number (optional)
                    </label>
                    <div style={{ marginTop: 6 }}>
                      <Input
                        id="dcw-seal-number"
                        value={form.seal_number}
                        onChange={e => setForm(prev => ({ ...prev, seal_number: e.target.value.toUpperCase() }))}
                        placeholder="e.g. SL-884120"
                        className="font-mono"
                      />
                    </div>
                    <div className="dcw-hint" style={{ marginTop: 6 }}>
                      Recorded on the container tracking sheet for gate-out verification.
                    </div>
                  </div>
                </div>

                <div className="dcw-section">
                  <div className="dcw-section-head">
                    <span className="dcw-label">
                      Size and type<span className="dcw-req">*</span>
                    </span>
                    <span className="dcw-hint">Used to match the carrier tariff</span>
                  </div>

                  <div className="dcw-size-grid" role="radiogroup" aria-label="Container size">
                    {CONTAINER_SIZES.map(sz => {
                      const isSelected = form.container_size === sz.code;
                      return (
                        <button
                          key={sz.code}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => setForm(prev => ({ ...prev, container_size: sz.code }))}
                          className={`dcw-size-tile ${isSelected ? 'is-selected' : ''}`}
                          data-ui-native-button=""
                        >
                          <span className="dcw-size-code-row">
                            <span className="dcw-size-code">{sz.code}</span>
                            {isSelected && (
                              <span className="dcw-tile-check" aria-hidden="true">
                                <Icon name="check" size={11} color="#fff" strokeWidth={3} />
                              </span>
                            )}
                          </span>
                          <span className="dcw-size-name">{sz.label}</span>
                          <span className="dcw-size-dim">{sz.dims}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* ══ STEP 2: VISUAL CARRIER LOGO GRID & INLINE SHIPMENT PICKER ══ */}
            {step === 1 && (
              <>
                <div className="dcw-section">
                  <div className="dcw-section-head">
                    <span className="dcw-label">Shipping Line / Carrier</span>
                    <span className="dcw-hint">
                      Click a shipping line card — badges show schedules with active {form.container_size} tariffs
                    </span>
                  </div>

                  <CarrierTileSelector
                    value={form.carrier_name}
                    containerNumber={form.container_number}
                    blNumber={selectedShipment?.bl_number || initialBl}
                    tariffSchedules={tariffScheduleNames}
                    onChange={(name) => {
                      setCarrierManuallyChosen(Boolean(name));
                      setForm(prev => ({ ...prev, carrier_name: name }));
                    }}
                  />
                </div>

                <div className="dcw-section">
                  <div className="dcw-section-head">
                    <label className="dcw-label" htmlFor="dcw-shipment-search">
                      Linked Shipment (Bill of Lading){!isEdit && <span className="dcw-req">*</span>}
                    </label>
                    {selectedShipment && (
                      <Badge variant="brand">
                        Selected: {selectedShipment.ref_number || selectedShipment.bl_number}
                      </Badge>
                    )}
                  </div>

                  <div className="dcw-search-wrap">
                    <Icon name="search" size={14} color="var(--ink3)" className="dcw-search-icon" />
                    <Input
                      id="dcw-shipment-search"
                      value={shipmentQuery}
                      onChange={e => setShipmentQuery(e.target.value)}
                      placeholder="Search shipments by B/L number, reference, customer or vessel…"
                      className="dcw-search-input"
                    />
                    {shipmentQuery && (
                      <button
                        type="button"
                        className="dcw-search-clear"
                        aria-label="Clear shipment filter"
                        onClick={() => setShipmentQuery('')}
                        data-ui-native-button=""
                      >
                        <Icon name="x" size={13} />
                      </button>
                    )}
                  </div>

                  {filteredShipments.length === 0 ? (
                    <Banner variant="warning" icon="package">
                      {shipments.length === 0
                        ? 'No shipments exist in this workspace yet. Create a shipment first to link demurrage containers.'
                        : `No shipments matched “${shipmentQuery}”.`}
                    </Banner>
                  ) : (
                    <div className="dcw-shipment-list" role="radiogroup" aria-label="Shipments">
                      {filteredShipments.map(s => {
                        const isSelected = form.shipment_id === s.id;
                        const blLine = s.bl_number ? detectShippingLine(s.bl_number) : null;
                        const metaParts = [
                          s.customer_name,
                          s.origin_port && s.dest_port ? `${s.origin_port} → ${s.dest_port}` : (s.origin_port || s.dest_port),
                          s.vessel,
                        ].filter(Boolean);

                        return (
                          <button
                            key={s.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => handleShipmentSelect(s)}
                            className={`dcw-shipment-card ${isSelected ? 'is-selected' : ''}`}
                            data-ui-native-button=""
                          >
                            <div className="dcw-shipment-main">
                              <div className="dcw-shipment-top">
                                <span className="dcw-shipment-ref">{s.ref_number || s.id.slice(0, 8)}</span>
                                {s.bl_number && (
                                  <span className="dcw-shipment-bl">
                                    {blLine && <CarrierLogo carrier={blLine} size={18} variant="mark" />}
                                    <span>B/L: {s.bl_number}</span>
                                  </span>
                                )}
                                {initialBl && s.bl_number && s.bl_number.toLowerCase() === initialBl.toLowerCase() && (
                                  <Badge variant="info">Current B/L</Badge>
                                )}
                              </div>
                              {metaParts.length > 0 && (
                                <div className="dcw-shipment-sub">{metaParts.join(' · ')}</div>
                              )}
                            </div>

                            {isSelected && (
                              <span className="dcw-tile-check" aria-hidden="true">
                                <Icon name="check" size={11} color="#fff" strokeWidth={3} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* ══ STEP 3: DISCHARGE DATE, FREE DAYS & TARIFF PREVIEW ══ */}
            {step === 2 && (
              <>
                <div className="dcw-field-grid">
                  <div>
                    <span className="dcw-label">Discharge Date</span>
                    <div style={{ marginTop: 6 }}>
                      <DatePicker
                        date={parseDateOnly(form.discharge_date)}
                        onChange={d => setForm(prev => ({ ...prev, discharge_date: toDateOnlyString(d) }))}
                        placeholder="Pick vessel discharge date"
                        aria-label="Discharge Date"
                      />
                    </div>
                    <div className="dcw-pill-row">
                      {[
                        { label: 'Today', iso: daysAgoIso(0) },
                        { label: 'Yesterday', iso: daysAgoIso(1) },
                        { label: '7 days ago', iso: daysAgoIso(7) },
                        { label: '14 days ago', iso: daysAgoIso(14) },
                      ].map(p => (
                        <Button size="sm" variant="outline"
                          key={p.label}
                          type="button"
                          onClick={() => setForm(prev => ({ ...prev, discharge_date: p.iso }))}
                          aria-pressed={form.discharge_date === p.iso}

                        >
                          {p.label}
                        </Button>
                      ))}
                      {form.discharge_date && (
                        <Button size="sm" variant="outline"
                          type="button"
                          onClick={() => setForm(prev => ({ ...prev, discharge_date: '' }))}


                        >
                          Clear
                        </Button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="dcw-label" htmlFor="dcw-free-days">
                      Free days
                    </label>
                    <div style={{ marginTop: 6 }}>
                      <Input
                        id="dcw-free-days"
                        type="number"
                        min={0}
                        max={3650}
                        value={form.free_days}
                        onChange={e => setForm(prev => ({ ...prev, free_days: Math.max(0, Number(e.target.value) || 0) }))}
                      />
                    </div>
                    <div className="dcw-pill-row">
                      {FREE_DAY_PRESETS.map(days => (
                        <Button size="sm" variant="outline"
                          key={days}
                          type="button"
                          onClick={() => setForm(prev => ({ ...prev, free_days: days }))}
                          aria-pressed={form.free_days === days}

                        >
                          {days}d
                        </Button>
                      ))}
                      {matchedTariff && Number(form.free_days) !== matchedTariff.free_days && (
                        <Button size="sm" variant="outline"
                          type="button"
                          onClick={() => setForm(prev => ({ ...prev, free_days: matchedTariff.free_days }))}


                        >
                          Tariff ({matchedTariff.free_days}d)
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="dcw-calc-card">
                  <div className="dcw-section-head">
                    <span className="dcw-label">Estimated charges</span>
                    {matchedTariff ? (
                      <Badge variant="success">
                        Matched tariff: {matchedTariff.carrier_name} · {matchedTariff.container_size} ({matchedTariff.currency})
                      </Badge>
                    ) : (
                      <Badge variant="gray">No matching {form.container_size} tariff</Badge>
                    )}
                  </div>

                  <div className="dcw-calc-grid">
                    <div className="dcw-calc-stat">
                      <div className="dcw-calc-stat-label">Elapsed Days</div>
                      <div className="dcw-calc-stat-val">
                        {form.discharge_date ? `${previewCalc.totalDays}d` : '—'}
                      </div>
                    </div>
                    <div className="dcw-calc-stat">
                      <div className="dcw-calc-stat-label">Free Window Ends</div>
                      <div className="dcw-calc-stat-val" style={{ fontSize: 14 }}>
                        {previewCalc.freeDeadline || '—'}
                      </div>
                    </div>
                    <div className="dcw-calc-stat">
                      <div className="dcw-calc-stat-label">Demurrage Days</div>
                      <div
                        className="dcw-calc-stat-val"
                        style={{ color: previewCalc.demurrageDays > 0 ? 'var(--red)' : 'var(--green)' }}
                      >
                        {form.discharge_date ? `${previewCalc.demurrageDays}d` : '0d'}
                      </div>
                    </div>
                    <div className="dcw-calc-stat">
                      <div className="dcw-calc-stat-label">Accrued Estimate</div>
                      <div
                        className="dcw-calc-stat-val"
                        style={{ color: previewCalc.estimatedCost > 0 ? 'var(--red)' : 'var(--ink)' }}
                      >
                        {!form.discharge_date
                          ? '—'
                          : previewCalc.demurrageDays === 0
                            ? formatAmount(0, matchedTariff?.currency || 'USD')
                            : matchedTariff
                              ? formatAmount(previewCalc.estimatedCost, matchedTariff.currency)
                              : 'Tariff needed'}
                      </div>
                    </div>
                  </div>

                  {matchedTariff && parsedMatchedTiers.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {parsedMatchedTiers.map((tier, idx) => (
                        <span
                          key={idx}
                          style={{
                            padding: '3px 8px',
                            borderRadius: 'var(--r-sm)',
                            border: '1px solid var(--border)',
                            background: 'var(--white)',
                            fontSize: 11,
                            color: 'var(--ink2)',
                          }}
                        >
                          Day {tier.from_day}–{tier.to_day}: {formatAmount(tier.daily_rate, matchedTariff.currency)}/day
                        </span>
                      ))}
                    </div>
                  )}

                  {missingTariffBlocker && (
                    <Banner
                      variant="warning"
                      icon="alertTriangle"
                      action={
                        canManageTariffs ? (
                          <Link
                            to="/cargotracker/demurrage/tariffs/new"
                            style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 12 }}
                          >
                            Add tariff schedule
                          </Link>
                        ) : undefined
                      }
                    >
                      This container already has <strong>{previewCalc.demurrageDays} chargeable demurrage days</strong>, so an active tariff for{' '}
                      <strong>{form.carrier_name || 'the selected carrier'}</strong> ({form.container_size}) effective on or before{' '}
                      <strong>{form.discharge_date}</strong> is required before charges can be recorded.
                    </Banner>
                  )}
                </div>
              </>
            )}
            </TabsContent>
          </Tabs>

          <div className="dcw-footer">
            <div>
              {step > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => goToStep(step - 1)}
                  disabled={saving}
                >
                  <Icon name="chevronLeft" size={14} />
                  Back
                </Button>
              )}
            </div>

            <div className="dcw-footer-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate(backUrl)}
                disabled={saving}
              >
                Cancel
              </Button>

              {step < 2 ? (
                <Button type="button" onClick={handleNext}>
                  Continue
                  <Icon name="chevronRight" size={14} />
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={handleSubmit}
                  loading={saving}
                  disabled={missingTariffBlocker}
                  loadingText={isEdit ? 'Saving…' : 'Starting…'}
                >
                  <Icon name="check" size={14} />
                  {isEdit ? 'Save changes' : 'Start tracking'}
                </Button>
              )}
            </div>
          </div>
        </Card>

        {/* ── Right Sticky Container summary ── */}
        <aside className="dcw-preview-rail">
          <SectionCard title="Container summary" collapsible={false}>
            <div className="dcw-preview-stage">
              <IsometricContainerIllustration
                containerNumber={form.container_number}
                carrierName={form.carrier_name}
                isoCode={selectedSizeSpec.code}
                length={selectedSizeSpec.lengthM}
                height={selectedSizeSpec.heightM}
                width={selectedSizeSpec.widthM}
                tareWeightKg={selectedSizeSpec.tareKg}
                maxGrossWeightKg={selectedSizeSpec.maxGrossKg}
              />
            </div>

            <div className="dcw-spec-list">
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Container #</span>
                <span className="dcw-spec-val" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                  {form.container_number || 'Pending input'}
                </span>
              </div>
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Box Size</span>
                <span className="dcw-spec-val">
                  {selectedSizeSpec.code} · {selectedSizeSpec.label}
                </span>
              </div>
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Shipping Line</span>
                <span className="dcw-spec-val">
                  {form.carrier_name || detectShippingLine(form.container_number) ? (
                    <CarrierLogo
                      carrier={form.carrier_name || undefined}
                      containerNumber={form.container_number}
                      size="xs"
                      variant="badge"
                    />
                  ) : (
                    <span style={{ color: 'var(--ink3)', fontWeight: 500 }}>Not selected</span>
                  )}
                </span>
              </div>
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Shipment (B/L)</span>
                <span className="dcw-spec-val" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
                  {selectedShipment
                    ? (selectedShipment.bl_number || selectedShipment.ref_number || 'Linked')
                    : <span style={{ color: 'var(--ink3)', fontWeight: 500, fontFamily: 'var(--font)' }}>Not linked</span>}
                </span>
              </div>
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Discharge Date</span>
                <span className="dcw-spec-val">
                  {form.discharge_date || <span style={{ color: 'var(--ink3)', fontWeight: 500 }}>Not set</span>}
                </span>
              </div>
              <div className="dcw-spec-row">
                <span className="dcw-spec-key">Free Time</span>
                <span className="dcw-spec-val">{form.free_days} days</span>
              </div>
            </div>
          </SectionCard>
        </aside>
      </div>
    </div>
  );
};
