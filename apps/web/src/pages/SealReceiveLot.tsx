import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CUSTOMS_STATUS_LABELS, sealFacilityInfo, sealNonWarehousableReason, type CustomsStatus, type SealCatalogProduct } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { SwitchRow } from '../components/ui/list-item-row.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { getSealCapabilities, facilityFunctions } from '../lib/sealCapabilities.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealNote } from './seal/SealKit.js';

interface Compartment {
  id: string; code: string; name: string; warehouse_type: string; functions?: string[];
  custody_scope?: string; keeper_owner_id?: string | null; warehousing_period_days?: number; temporary_storage_days?: number;
}
interface Location { id: string; code: string }
interface Customer { id: string; name: string; category?: string }

/** Receive goods into a facility as a new lot, with its starting location and customs state. */
export function SealReceiveLot() {
  const navigate = useNavigate();
  const [scope] = useSealCompartmentId();
  const [compartments, setCompartments] = useState<Compartment[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<SealCatalogProduct[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [compartmentId, setCompartmentId] = useState(scope ?? '');
  const [ownerId, setOwnerId] = useState('');
  const [productId, setProductId] = useState('');
  const [description, setDescription] = useState('');
  const [batch, setBatch] = useState('');
  const [hsCode, setHsCode] = useState('');
  const [origin, setOrigin] = useState('');
  const [customsStatus, setCustomsStatus] = useState<CustomsStatus>('FOREIGN_DUTY_SUSPENDED');
  const [entryReference, setEntryReference] = useState('');
  const [locationId, setLocationId] = useState('');
  const [qty, setQty] = useState('');
  const [uom, setUom] = useState('PCS');
  const [volumeCbm, setVolumeCbm] = useState('');
  const [grossWeightKg, setGrossWeightKg] = useState('');
  const [customsValue, setCustomsValue] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [dutyAtRisk, setDutyAtRisk] = useState('');
  const [taxAtRisk, setTaxAtRisk] = useState('');
  const [bondOverrideReason, setBondOverrideReason] = useState('');
  const [warehousedOn, setWarehousedOn] = useState<Date | undefined>(new Date());
  const [expiresOn, setExpiresOn] = useState<Date | undefined>(undefined);
  const [isDangerousGoods, setIsDangerousGoods] = useState(false);
  const [unNumber, setUnNumber] = useState('');
  const [imdgClass, setImdgClass] = useState('');
  const [requiresReefer, setRequiresReefer] = useState(false);
  const [reeferSetpointC, setReeferSetpointC] = useState('');
  const [destinationLabel, setDestinationLabel] = useState('');

  useEffect(() => {
    apiFetch<SealCatalogProduct[]>('/v1/seal/catalog-products').then(setProducts).catch(() => setProducts([]));
    apiFetch<Compartment[]>('/v1/seal/compartments').then(all => {
      // Only facilities that store goods: an ECD or container yard holds boxes, not lots.
      const rows = all.filter(c => getSealCapabilities(c).goods);
      setCompartments(rows);
      if (rows.length === 1) setCompartmentId(rows[0].id);
    }).catch(e => setLoadError(e.message));
    apiFetch<any>('/v1/customers').then(r => setCustomers(Array.isArray(r) ? r : r.data || r.customers || [])).catch(e => setLoadError(e.message));
  }, []);

  const facility = compartments.find(c => c.id === compartmentId);
  const info = facility ? sealFacilityInfo(facility.warehouse_type) : null;
  const fns = facility ? facilityFunctions(facility) : [];
  const customsFacility = !!info?.customsControlled;
  const bonded = fns.includes('bonded_storage');
  const foreign = customsStatus !== 'DOMESTIC';

  useEffect(() => {
    if (!compartmentId) { setLocations([]); return; }
    apiFetch<Location[]>(`/v1/seal/locations?compartment_id=${compartmentId}`).then(setLocations).catch(() => setLocations([]));
  }, [compartmentId]);
  useEffect(() => {
    if (!facility) return;
    setCustomsStatus(customsFacility ? 'FOREIGN_DUTY_SUSPENDED' : 'DOMESTIC');
    if (facility.custody_scope === 'own_goods' && facility.keeper_owner_id) setOwnerId(facility.keeper_owner_id);
  }, [facility?.id]);

  const hsProblem = foreign && bonded ? sealNonWarehousableReason(hsCode) : null;
  const dgProblem = isDangerousGoods && facility && !fns.includes('dangerous_goods') ? `${facility.name} is not set up for dangerous goods.` : null;
  const ownerProblem = facility?.custody_scope === 'own_goods' && facility.keeper_owner_id && ownerId && ownerId !== facility.keeper_owner_id ? `${facility.name} only holds the warehouse keeper’s own goods.` : null;
  const ready = !!(compartmentId && ownerId && description.trim() && Number(qty) > 0 && uom.trim()) && !hsProblem && !dgProblem && !ownerProblem;
  const limitDays = !foreign ? null : bonded ? facility?.warehousing_period_days ?? 180 : facility?.temporary_storage_days ?? 21;
  const owner = customers.find(c => c.id === ownerId);
  const productOptions = useMemo(() => products.map(p => ({ value: p.id, label: p.name, sublabel: p.code })), [products]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    try {
      const lot = await apiFetch<{ id: string }>('/v1/seal/lots', {
        method: 'POST',
        body: JSON.stringify({
          compartmentId, ownerId, description: description.trim(), productId: productId || undefined, batch: batch || undefined,
          hsCode: hsCode.trim() || null, countryOfOrigin: origin.trim().toUpperCase() || null, customsStatus, entryReference: entryReference.trim() || null,
          locationId: locationId || null, qty: Number(qty), uom: uom.trim(),
          customsValue: customsValue ? Number(customsValue) : null, currency: customsValue ? currency : null,
          dutyAtRisk: dutyAtRisk ? Number(dutyAtRisk) : null, taxAtRisk: taxAtRisk ? Number(taxAtRisk) : null, bondOverrideReason: bondOverrideReason.trim() || null,
          warehousedOn: warehousedOn ? toDateOnlyString(warehousedOn) : null, expiresOn: expiresOn ? toDateOnlyString(expiresOn) : null,
          isDangerousGoods, unNumber: unNumber.trim() || null, imdgClass: imdgClass.trim() || null,
          requiresReefer, reeferSetpointC: reeferSetpointC ? Number(reeferSetpointC) : null,
          volumeCbm: volumeCbm ? Number(volumeCbm) : null, grossWeightKg: grossWeightKg ? Number(grossWeightKg) : null, destinationLabel: destinationLabel.trim() || null,
        }, (_k, v) => v === null ? undefined : v),
      });
      navigate(`/seal/lots/${lot.id}`);
    } catch (err: any) { showAlert(err.message || 'The goods could not be received.'); } finally { setSaving(false); }
  }

  return (
    <SealPage>
      <PageHeader variant="create" backTo="/seal/lots" backLabel="Lots" crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Lots', to: '/seal/lots' }, 'Receive stock']}
        titlePlain="Receive" titleEm="stock" subtitle="Record goods coming into a facility as a new lot, with where they are stored." />
      {loadError && <Banner variant="error">{loadError}</Banner>}
      <form onSubmit={submit}>
        <SealDetail
          main={<>
            <SealSection title="Where and whose">
              <SealFormGrid columns={2}>
                <SealField label="Facility" htmlFor="rl-facility" required hint={info?.hint}>
                  <Select value={compartmentId} onValueChange={v => { setCompartmentId(v); setLocationId(''); }}>
                    <SelectTrigger id="rl-facility" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                    <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name} · {sealFacilityInfo(c.warehouse_type).short}</SelectItem>)}</SelectContent>
                  </Select>
                </SealField>
                <SealField label="Owner" required error={ownerProblem}>
                  <Combobox options={customers.map(c => ({ value: c.id, label: c.name, sublabel: c.category }))} value={ownerId} onChange={setOwnerId} placeholder="Search customers" emptyText="No matching customers." aria-label="Owner" />
                </SealField>
                <SealField label="Storage location" hint={compartmentId && !locations.length ? 'This facility has no locations yet. Leave blank and put away later.' : 'Leave blank to put away later.'}>
                  <Combobox options={locations.map(l => ({ value: l.id, label: l.code }))} value={locationId} onChange={setLocationId} disabled={!compartmentId} placeholder={compartmentId ? 'Choose a location' : 'Choose a facility first'} emptyText="No locations." aria-label="Storage location" />
                </SealField>
                <SealField label="Received on"><DatePicker date={warehousedOn} onChange={setWarehousedOn} triggerClassName="w-full" aria-label="Received on" /></SealField>
                {facility?.warehouse_type === 'sorting_centre' && (
                  <SealField label="Destination" htmlFor="rl-dest" hint="Where the parcel goes next: a city, hub or route." wide><Input id="rl-dest" value={destinationLabel} onChange={e => setDestinationLabel(e.target.value)} placeholder="Arusha hub · route 12" /></SealField>
                )}
              </SealFormGrid>
            </SealSection>

            <SealSection title="Goods">
              <SealFormGrid columns={2}>
                <SealField label="Catalogue item" hint="Optional. Fills the description and unit.">
                  <Combobox value={productId} options={productOptions} aria-label="Catalogue item" placeholder="Not linked" emptyText="No catalogue items."
                    onChange={v => { setProductId(v); const p = products.find(x => x.id === v); if (p) { setDescription(p.name); if (p.unit) setUom(p.unit); } }} />
                </SealField>
                <SealField label="Batch" htmlFor="rl-batch"><Input id="rl-batch" value={batch} onChange={e => setBatch(e.target.value)} /></SealField>
                <SealField label="Description" htmlFor="rl-desc" required wide><Input id="rl-desc" value={description} onChange={e => setDescription(e.target.value)} placeholder="Steel reinforcement bars, 12 mm" /></SealField>
                <SealField label="HS code" htmlFor="rl-hs" error={hsProblem}><Input id="rl-hs" value={hsCode} onChange={e => setHsCode(e.target.value)} placeholder="7214.20" /></SealField>
                <SealField label="Country of origin" htmlFor="rl-origin" hint="Two-letter code."><Input id="rl-origin" value={origin} maxLength={2} onChange={e => setOrigin(e.target.value.toUpperCase())} placeholder="CN" /></SealField>
              </SealFormGrid>
            </SealSection>

            <SealSection title="Quantity and measures">
              <SealFormGrid columns={4}>
                <SealField label="Quantity" htmlFor="rl-qty" required><Input id="rl-qty" type="number" min="0" step="any" value={qty} onChange={e => setQty(e.target.value)} /></SealField>
                <SealField label="Unit" htmlFor="rl-uom" required><Input id="rl-uom" value={uom} onChange={e => setUom(e.target.value.toUpperCase())} /></SealField>
                <SealField label="Volume (m³)" htmlFor="rl-cbm" hint="Needed if storage is billed by volume."><Input id="rl-cbm" type="number" min="0" step="any" value={volumeCbm} onChange={e => setVolumeCbm(e.target.value)} /></SealField>
                <SealField label="Gross weight (kg)" htmlFor="rl-kg"><Input id="rl-kg" type="number" min="0" step="any" value={grossWeightKg} onChange={e => setGrossWeightKg(e.target.value)} /></SealField>
              </SealFormGrid>
            </SealSection>

            {customsFacility && (
              <SealSection title="Customs" description={bonded ? 'Goods held duty-suspended under bond.' : 'Uncleared cargo waiting for its customs entry.'}>
                <SealFormGrid columns={2}>
                  <SealField label="Status on arrival" htmlFor="rl-status">
                    <Select value={customsStatus} onValueChange={v => setCustomsStatus(v as CustomsStatus)}>
                      <SelectTrigger id="rl-status" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{(['FOREIGN_DUTY_SUSPENDED', 'DOMESTIC'] as CustomsStatus[]).map(s => <SelectItem key={s} value={s}>{CUSTOMS_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
                    </Select>
                  </SealField>
                  {foreign && <SealField label={bonded ? 'Warehousing entry' : 'Manifest or entry reference'} htmlFor="rl-entry"><Input id="rl-entry" value={entryReference} onChange={e => setEntryReference(e.target.value)} placeholder="WH-2026-000412" /></SealField>}
                  <SealField label="Customs value" htmlFor="rl-value"><Input id="rl-value" type="number" min="0" step="any" value={customsValue} onChange={e => setCustomsValue(e.target.value)} /></SealField>
                  <SealField label="Currency" htmlFor="rl-cur"><Input id="rl-cur" value={currency} maxLength={3} onChange={e => setCurrency(e.target.value.toUpperCase())} /></SealField>
                  {foreign && <>
                    <SealField label="Duty at stake" htmlFor="rl-duty" hint="Your estimate. Counted against the bond."><Input id="rl-duty" type="number" min="0" step="any" value={dutyAtRisk} onChange={e => setDutyAtRisk(e.target.value)} /></SealField>
                    <SealField label="Tax at stake" htmlFor="rl-tax" hint="Your estimate."><Input id="rl-tax" type="number" min="0" step="any" value={taxAtRisk} onChange={e => setTaxAtRisk(e.target.value)} /></SealField>
                    <SealField label={`Limit date (${limitDays} days if blank)`} hint={bonded ? '6 months under EACCMA s.57 unless the facility uses another period.' : 'After this, uncleared cargo goes to the customs warehouse.'}>
                      <DatePicker date={expiresOn} onChange={setExpiresOn} triggerClassName="w-full" placeholder="Use the facility’s period" aria-label="Limit date" />
                    </SealField>
                    {(dutyAtRisk || taxAtRisk) && <SealField label="Bond override reason" htmlFor="rl-override" hint="Only used if this would exceed the bond’s headroom."><Input id="rl-override" value={bondOverrideReason} onChange={e => setBondOverrideReason(e.target.value)} /></SealField>}
                  </>}
                </SealFormGrid>
              </SealSection>
            )}

            <SealSection title="Handling">
              <SwitchRow title="Dangerous goods" description="Placement is checked against other dangerous goods at the same location." checked={isDangerousGoods} onCheckedChange={setIsDangerousGoods} />
              {dgProblem && <SealNote tone="error">{dgProblem}</SealNote>}
              {isDangerousGoods && !dgProblem && (
                <SealFormGrid columns={2}>
                  <SealField label="UN number" htmlFor="rl-un"><Input id="rl-un" value={unNumber} onChange={e => setUnNumber(e.target.value)} placeholder="UN1993" /></SealField>
                  <SealField label="IMDG class" htmlFor="rl-imdg"><Input id="rl-imdg" value={imdgClass} onChange={e => setImdgClass(e.target.value)} placeholder="3" /></SealField>
                </SealFormGrid>
              )}
              <SwitchRow title="Refrigerated" description="Temperature readings are logged on the lot." checked={requiresReefer} onCheckedChange={setRequiresReefer} />
              {requiresReefer && <SealFormGrid columns={4}><SealField label="Set point (°C)" htmlFor="rl-sp"><Input id="rl-sp" type="number" step="any" value={reeferSetpointC} onChange={e => setReeferSetpointC(e.target.value)} placeholder="-18" /></SealField></SealFormGrid>}
              <SealFormActions>
                <Button type="button" variant="outline" onClick={() => navigate('/seal/lots')}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={!ready}>Receive stock</Button>
              </SealFormActions>
            </SealSection>
          </>}
          side={<SealSideCard title="Summary">
            <SealFacts columns={1} items={[
              { label: 'Facility', value: facility?.name, sub: info?.label },
              { label: 'Owner', value: owner ? <span className="sk-row"><PersonAvatar userId={owner.id} kind="customers" name={owner.name} size={22} />{owner.name}</span> : null },
              { label: 'Goods', value: description || null, sub: hsCode ? `HS ${hsCode}` : undefined },
              { label: 'Quantity', value: Number(qty) > 0 ? `${Number(qty).toLocaleString()} ${uom}` : null },
              { label: 'Customs', value: customsFacility ? CUSTOMS_STATUS_LABELS[customsStatus] : 'Local or duty-paid goods' },
              { label: 'Limit', value: foreign ? (expiresOn ? expiresOn.toLocaleDateString(undefined, { dateStyle: 'medium' }) : `${limitDays} days from receipt`) : 'None', hidden: !customsFacility },
            ]} />
          </SealSideCard>} />
      </form>
    </SealPage>
  );
}
