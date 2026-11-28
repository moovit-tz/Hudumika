import React, { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { FileUploader } from '../components/ui/file-uploader.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { SealFacilityProfileFields, defaultFacilityProfile, facilityProfileFromRow, facilityProfilePayload, facilityProfileProblem, type FacilityProfile } from './seal/SealFacilityProfileFields.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealField, SealFormGrid, SealFormActions, SealNote } from './seal/SealKit.js';

interface Compartment {
  id: string; code: string; name: string; warehouse_type: string; jurisdiction: string; default_storage_days: number;
  storage_fee_per_day: string; storage_fee_currency: string; handling_fee_flat: string; free_days?: number; lift_fee?: string;
  storage_fee_per_cbm_per_day: string; billing_method: 'flat_per_lot' | 'per_cbm'; customs_office_code?: string | null; logo_url?: string | null;
}

/** Change a facility's name, type and functions, customs details and its own storage rates. */
export function SealCompartmentEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [jurisdiction, setJurisdiction] = useState('TZ');
  const [customsOffice, setCustomsOffice] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [profile, setProfile] = useState<FacilityProfile>(defaultFacilityProfile('cfs'));
  const [rates, setRates] = useState({ method: 'flat_per_lot' as 'flat_per_lot' | 'per_cbm', perDay: '0', perCbm: '0', currency: 'TZS', handling: '0', freeDays: '0', lift: '0' });

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<any>(`/v1/seal/compartments/${id}`).then(res => {
      const c: Compartment = res.compartment;
      setCode(c.code || ''); setName(c.name || ''); setJurisdiction(c.jurisdiction || 'TZ'); setCustomsOffice(c.customs_office_code || ''); setLogoUrl(c.logo_url || '');
      setProfile(facilityProfileFromRow(c));
      setRates({ method: c.billing_method || 'flat_per_lot', perDay: c.storage_fee_per_day || '0', perCbm: c.storage_fee_per_cbm_per_day || '0', currency: c.storage_fee_currency || 'TZS', handling: c.handling_fee_flat || '0', freeDays: String(c.free_days ?? 0), lift: c.lift_fee || '0' });
      setError(null);
    }).catch(e => setError(e.message || 'The facility could not be loaded.')).finally(() => setLoading(false));
  }, [id]);

  function onLogo(files: File[]) {
    const file = files[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { showAlert('Use an image under 3 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') setLogoUrl(reader.result); };
    reader.readAsDataURL(file);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !code.trim() || !name.trim()) return;
    const problem = facilityProfileProblem(profile);
    if (problem) { showAlert(problem); return; }
    setSaving(true);
    try {
      await apiFetch(`/v1/seal/compartments/${id}`, { method: 'PATCH', body: JSON.stringify({
        code: code.trim(), name: name.trim(), ...facilityProfilePayload(profile), customsOfficeCode: customsOffice.trim() || null, jurisdiction, logoUrl: logoUrl.trim() || null,
        billingMethod: rates.method, storageFeePerDay: Number(rates.perDay) || 0, storageFeePerCbmPerDay: Number(rates.perCbm) || 0, storageFeeCurrency: rates.currency,
        handlingFeeFlat: Number(rates.handling) || 0, freeDays: Math.max(0, Math.min(365, Math.floor(Number(rates.freeDays) || 0))), liftFee: Number(rates.lift) || 0,
      }) });
      window.dispatchEvent(new Event('seal-warehouses-updated'));
      showAlert('Facility saved.', { variant: 'success' });
      navigate(`/seal/compartments/${id}`);
    } catch (err: any) { showAlert(err.message || 'The facility could not be saved.'); } finally { setSaving(false); }
  }

  const back = `/seal/compartments/${id}`;
  return (
    <SealPage>
      <PageHeader variant="create" backTo={back} backLabel="Back to facility" crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Facilities', to: '/seal/compartments' }, { label: code || 'Facility', to: back }, 'Edit setup']}
        titlePlain="Facility" titleEm="setup" subtitle={name} />
      {error && <Banner variant="error">{error}</Banner>}
      {loading ? <SectionLoading label="Loading facility…" /> : (
        <form onSubmit={submit}>
          <SealDetail
            main={<>
              <SealSection title="Name and place">
                <SealFormGrid columns={2}>
                  <SealField label="Name" htmlFor="ce-name" required><Input id="ce-name" value={name} onChange={e => setName(e.target.value)} /></SealField>
                  <SealField label="Code" htmlFor="ce-code" required><Input id="ce-code" value={code} onChange={e => setCode(e.target.value.toUpperCase())} /></SealField>
                  <SealField label="Country" htmlFor="ce-jur" hint="Two-letter code, for example TZ or KE."><Input id="ce-jur" value={jurisdiction} maxLength={3} onChange={e => setJurisdiction(e.target.value.toUpperCase())} /></SealField>
                  <SealField label="Customs office code" htmlFor="ce-office" hint="The customs station that supervises this facility."><Input id="ce-office" value={customsOffice} onChange={e => setCustomsOffice(e.target.value.toUpperCase())} placeholder="TZDAR01" /></SealField>
                </SealFormGrid>
              </SealSection>
              <SealSection title="Type and functions" description="Decides which operations SEAL allows at this facility.">
                <SealFacilityProfileFields value={profile} onChange={setProfile} />
              </SealSection>
              <SealSection title="Facility rates" description="What customers without a contract tariff pay. Contract tariffs are set under Billing → Customer rates.">
                <SealFormGrid columns={3}>
                  <SealField label="Storage charged" htmlFor="ce-method">
                    <Select value={rates.method} onValueChange={v => setRates({ ...rates, method: v as typeof rates.method })}><SelectTrigger id="ce-method" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="flat_per_lot">Per lot per day</SelectItem><SelectItem value="per_cbm">Per m³ per day</SelectItem></SelectContent></Select>
                  </SealField>
                  {rates.method === 'flat_per_lot'
                    ? <SealField label="Rate per lot per day" htmlFor="ce-rate"><Input id="ce-rate" type="number" min="0" step="any" value={rates.perDay} onChange={e => setRates({ ...rates, perDay: e.target.value })} /></SealField>
                    : <SealField label="Rate per m³ per day" htmlFor="ce-rate"><Input id="ce-rate" type="number" min="0" step="any" value={rates.perCbm} onChange={e => setRates({ ...rates, perCbm: e.target.value })} /></SealField>}
                  <SealField label="Currency" htmlFor="ce-cur"><Input id="ce-cur" value={rates.currency} maxLength={3} onChange={e => setRates({ ...rates, currency: e.target.value.toUpperCase() })} /></SealField>
                  <SealField label="Free days" htmlFor="ce-free"><Input id="ce-free" type="number" min="0" max="365" value={rates.freeDays} onChange={e => setRates({ ...rates, freeDays: e.target.value })} /></SealField>
                  <SealField label="One-off handling fee" htmlFor="ce-handle"><Input id="ce-handle" type="number" min="0" step="any" value={rates.handling} onChange={e => setRates({ ...rates, handling: e.target.value })} /></SealField>
                  <SealField label="Fee per container lift" htmlFor="ce-lift"><Input id="ce-lift" type="number" min="0" step="any" value={rates.lift} onChange={e => setRates({ ...rates, lift: e.target.value })} /></SealField>
                </SealFormGrid>
                <SealFormActions>
                  <Button type="button" variant="outline" onClick={() => navigate(back)}>Cancel</Button>
                  <Button type="submit" loading={saving}>Save facility</Button>
                </SealFormActions>
              </SealSection>
            </>}
            side={<>
              <SealSideCard title="Logo">
                <div className="sk-stack sk-gap">
                  <div className="sk-row"><CompanyAvatar name={name || 'Facility'} logoUrl={logoUrl || null} size={56} /><span className="sk-sub">Shown on documents and the facility list.</span></div>
                  <FileUploader onUpload={onLogo} accept="image/png,image/jpeg,image/svg+xml,image/webp" multiple={false} maxSize={3 * 1024 * 1024} />
                  <SealField label="Or an image link" htmlFor="ce-logo"><Input id="ce-logo" type="url" value={logoUrl.startsWith('data:') ? '' : logoUrl} onChange={e => setLogoUrl(e.target.value)} placeholder="https://" /></SealField>
                  {logoUrl && <Button type="button" variant="ghost" size="sm" onClick={() => setLogoUrl('')}>Remove logo</Button>}
                </div>
              </SealSideCard>
              <SealSideCard title="Licences">
                <SealNote>Licences are kept on the facility page, one per authority, each with its expiry. <Link className="sk-link" to={back}>Open the facility</Link></SealNote>
              </SealSideCard>
            </>} />
        </form>
      )}
    </SealPage>
  );
}
