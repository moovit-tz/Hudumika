import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { sealFacilityInfo, SEAL_FACILITY_FUNCTION_INFO } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { facilityFunctions } from '../lib/sealCapabilities.js';
import { SealFacilityProfileFields, defaultFacilityProfile, facilityProfilePayload, facilityProfileProblem, type FacilityProfile } from './seal/SealFacilityProfileFields.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealToolbar } from './seal/SealKit.js';

interface Compartment {
  id: string; code: string; name: string; warehouse_type: string; functions?: string[]; jurisdiction: string; default_storage_days: number;
  active: boolean; licence_number?: string | null; logo_url?: string | null; approved_capacity_teu?: number | null;
}
const GROUPS = ['Bonded warehouses', 'Customs container facilities', 'Container yards', 'General warehouses and yards'];

/** Every warehouse, yard and depot in the workspace, with its licence type and what it is set up to do. */
export function SealCompartments() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Compartment[]>([]);
  const [lotCounts, setLotCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [licence, setLicence] = useState('');
  const [profile, setProfile] = useState<FacilityProfile>(defaultFacilityProfile('standard_warehouse'));
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([apiFetch<Compartment[]>('/v1/seal/compartments'), apiFetch<any[]>('/v1/seal/compartments/summary').catch(() => [])])
      .then(([comps, summary]) => {
        setRows(comps || []); setError(null);
        window.dispatchEvent(new Event('seal-warehouses-updated'));
        setLotCounts(Object.fromEntries((summary || []).filter(r => r.compartment_id).map(r => [r.compartment_id, parseInt(r.lot_count ?? '0')])));
      }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    const problem = facilityProfileProblem(profile);
    if (problem) { showAlert(problem); return; }
    setSaving(true);
    try {
      const r = await apiFetch<{ id: string }>('/v1/seal/compartments', { method: 'POST', body: JSON.stringify({ code: code.trim(), name: name.trim(), ...facilityProfilePayload(profile), licenceNumber: licence.trim() || null, defaultStorageDays: 180 }) });
      setCode(''); setName(''); setLicence(''); setShowNew(false);
      window.dispatchEvent(new Event('seal-warehouses-updated'));
      navigate(`/seal/compartments/${r.id}`);
    } catch (err: any) { showAlert(err.message || 'The facility could not be created.'); } finally { setSaving(false); }
  }
  async function act(c: Compartment, what: 'duplicate' | 'toggle' | 'delete') {
    try {
      if (what === 'duplicate') { const r = await apiFetch<any>(`/v1/seal/compartments/${c.id}/duplicate`, { method: 'POST' }); showAlert(`Copied as ${r.code}.`, { variant: 'success' }); }
      if (what === 'toggle') await apiFetch(`/v1/seal/compartments/${c.id}/toggle-status`, { method: 'POST' });
      if (what === 'delete') {
        if (!await showConfirm(`Delete ${c.name}? This cannot be undone. A facility that holds stock or has history cannot be deleted; suspend it instead.`, { title: 'Delete facility', confirmLabel: 'Delete', variant: 'danger' })) return;
        await apiFetch(`/v1/seal/compartments/${c.id}`, { method: 'DELETE' });
        showAlert(`${c.name} deleted.`, { variant: 'success' });
      }
      load();
    } catch (err: any) { showAlert(err.message || 'That did not work.'); }
  }

  const q = search.toLowerCase();
  const filtered = rows.filter(c => (!group || sealFacilityInfo(c.warehouse_type).group === group) && (!q || `${c.name} ${c.code} ${sealFacilityInfo(c.warehouse_type).label}`.toLowerCase().includes(q)));
  const columns: TableColumn<Compartment>[] = [
    { key: 'name', header: 'Facility', sortable: true, sortValue: c => c.name, render: c => (
      <span className="sk-row"><CompanyAvatar name={c.name} logoUrl={c.logo_url} size={32} /><span className="sk-stack"><Link className="sk-link" to={`/seal/compartments/${c.id}`} onClick={e => e.stopPropagation()}>{c.name}</Link><span className="sk-sub sk-mono">{c.code} · {c.jurisdiction}</span></span></span>
    ) },
    { key: 'type', header: 'Type', sortable: true, sortValue: c => sealFacilityInfo(c.warehouse_type).label, render: c => { const i = sealFacilityInfo(c.warehouse_type); return <span className="sk-stack"><span>{i.short}</span><span className="sk-sub">{i.customsControlled ? 'Customs-controlled' : 'Not bonded'}</span></span>; } },
    { key: 'does', header: 'Set up for', hideAt: 'md', render: c => <span className="sk-sub sk-clamp">{facilityFunctions(c).map(f => SEAL_FACILITY_FUNCTION_INFO[f].label).join(' · ')}</span> },
    { key: 'lots', header: 'Lots', align: 'right', hideAt: 'sm', sortable: true, sortValue: c => lotCounts[c.id] ?? 0, render: c => <span className="sk-qty">{(lotCounts[c.id] ?? 0).toLocaleString()}</span> },
    { key: 'status', header: 'Status', render: c => <Badge variant={c.active ? 'success' : 'gray'}>{c.active ? 'Active' : 'Suspended'}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Setup', 'Facilities']} titlePlain="Warehouses and" titleEm="yards"
        subtitle="Every facility, its licence type, and what it is set up to do. The type decides which operations SEAL allows there."
        actions={<>
          <Button variant="outline" asChild><Link to="/seal/compliance"><Icon name="shield" size={14} /><span>Licences and deadlines</span></Link></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New facility</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <form onSubmit={create} className="sk-page">
          <SealSection title="New facility" description="Name it, then choose what kind of facility it is. You can add licences, locations and rates afterwards.">
            <SealFormGrid columns={3}>
              <SealField label="Name" htmlFor="nf-name" required><Input id="nf-name" value={name} onChange={e => setName(e.target.value)} placeholder="Dar es Salaam ICD" /></SealField>
              <SealField label="Code" htmlFor="nf-code" required hint="Short and unique."><Input id="nf-code" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="ICD-DSM-01" /></SealField>
              <SealField label="Main licence number" htmlFor="nf-lic" hint="Optional. Add every licence later."><Input id="nf-lic" value={licence} onChange={e => setLicence(e.target.value)} /></SealField>
            </SealFormGrid>
            <SealFacilityProfileFields value={profile} onChange={setProfile} />
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!code.trim() || !name.trim()}>Create facility</Button></SealFormActions>
          </SealSection>
        </form>
      )}
      <MetricsRow cards={[
        { title: 'Facilities', value: String(rows.filter(c => c.active).length), icon: 'warehouse', emphasis: 'primary', comparisonLabel: `${rows.filter(c => !c.active).length} suspended` },
        { title: 'Customs-controlled', value: String(rows.filter(c => c.active && sealFacilityInfo(c.warehouse_type).customsControlled).length), icon: 'shield', onClick: () => setGroup('Bonded warehouses') },
        { title: 'Handle containers', value: String(rows.filter(c => c.active && facilityFunctions(c).some(f => ['laden_containers', 'empty_containers'].includes(f))).length), icon: 'container' },
        { title: 'Lots stored', value: Object.values(lotCounts).reduce((a, b) => a + b, 0).toLocaleString(), icon: 'package' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Kind" value={group} onChange={setGroup} options={GROUPS.map(g => ({ value: g, label: g }))} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search name, code or type" activeFilterCount={group ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="name"
          empty={!loading && rows.length === 0} emptyIcon="warehouse" emptyTitle="No facilities yet" emptyMessage="Add your first warehouse, ICD, CFS, depot or yard." emptyAction={{ label: 'New facility', onClick: () => setShowNew(true) }}
          filteredEmpty={!loading && rows.length > 0 && filtered.length === 0} filteredEmptyMessage="No facilities match."
          onRowClick={c => navigate(`/seal/compartments/${c.id}`)}
          rowActions={c => [
            { label: 'Open', icon: 'arrowRight', onClick: () => navigate(`/seal/compartments/${c.id}`) },
            { label: 'Edit setup', icon: 'edit', onClick: () => navigate(`/seal/compartments/${c.id}/edit`) },
            { label: 'Duplicate', icon: 'copy', onClick: () => act(c, 'duplicate') },
            { label: c.active ? 'Suspend' : 'Reactivate', icon: c.active ? 'pause' : 'play', onClick: () => act(c, 'toggle'), separator: true },
            { label: 'Delete', icon: 'trash', variant: 'danger', onClick: () => act(c, 'delete') },
          ]} />
      </SealSection>
    </SealPage>
  );
}
