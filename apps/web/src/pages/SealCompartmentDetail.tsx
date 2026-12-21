import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from '../lib/router.js';
import { sealFacilityInfo, SEAL_FACILITY_FUNCTION_INFO, CUSTOMS_STATUS_LABELS, type CustomsStatus } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '../components/ui/dropdown-menu.js';
import { SearchToolbar } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { getSealCapabilities, facilityFunctions } from '../lib/sealCapabilities.js';
import { SealFacilityLicences } from './seal/SealFacilityLicences.js';
import { SealEmptyStockReport } from './seal/SealEmptyStockReport.js';
import { SealPage, SealSection, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, SealQty, sealMoney } from './seal/SealKit.js';

interface Compartment {
  id: string; code: string; name: string; warehouse_type: string; jurisdiction: string; default_storage_days: number; guarantee_id: string | null;
  storage_fee_per_day: string; storage_fee_currency: string; handling_fee_flat: string; storage_fee_per_cbm_per_day: string; billing_method: 'flat_per_lot' | 'per_cbm';
  free_days?: number; lift_fee?: string; active: boolean; licence_number?: string | null; customs_office_code?: string | null; logo_url?: string | null;
  functions?: string[]; custody_scope?: string; warehousing_period_days?: number; rewarehouse_period_days?: number; temporary_storage_days?: number; approved_capacity_teu?: number | null;
}
interface Zone { id: string; code: string; name: string; zone_type: string }
interface Location { id: string; zone_id: string; code: string; location_type: string }
interface Lot { id: string; description: string; qty_on_hand: string | number; uom: string; customs_status: CustomsStatus; current_location_id: string | null; expires_on: string | null; hs_code: string | null }
const ZONE_TYPES: Record<string, string> = { receiving: 'Receiving', bulk: 'Bulk storage', pick: 'Pick area', vas: 'Value-added services', quarantine: 'Quarantine', outbound: 'Outbound staging', yard: 'Yard', sort_lane: 'Sort lane' };

/** One facility: what kind it is and what it may do, its zones, the stock it holds, its licences and its rates. */
export function SealCompartmentDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<{ compartment: Compartment; zones: Zone[]; locations: Location[]; lots: Lot[]; stats: { zoneCount: number; locationCount: number; lotCount: number; totalCapacityUnits: number } } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('overview');
  const [showZone, setShowZone] = useState(false);
  const [zone, setZone] = useState({ code: '', name: '', type: 'bulk' });
  const [savingZone, setSavingZone] = useState(false);
  const [lotSearch, setLotSearch] = useState('');

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<any>(`/v1/seal/compartments/${id}`).then(r => { setData(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [id]);
  useEffect(load, [load]);

  if (loading && !data) return <SealPage><PageLoading /></SealPage>;
  if (!data) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }]} titlePlain="Facility" titleEm="details" backTo="/seal/compartments" />
      <Banner variant="error"><span>{error ?? 'This facility was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const { compartment: c, zones, locations, lots, stats } = data;
  const info = sealFacilityInfo(c.warehouse_type);
  const fns = facilityFunctions(c);
  const caps = getSealCapabilities(c);
  const words = c.name.trim().split(/\s+/);
  const titleEm = words.length > 1 ? words.pop()! : c.name;
  const locCode = (lid: string | null) => locations.find(l => l.id === lid)?.code ?? null;

  async function act(what: 'duplicate' | 'toggle' | 'delete') {
    try {
      if (what === 'duplicate') { const r = await apiFetch<any>(`/v1/seal/compartments/${c.id}/duplicate`, { method: 'POST' }); showAlert(`Copied as ${r.code}.`, { variant: 'success' }); window.dispatchEvent(new Event('seal-warehouses-updated')); navigate(`/seal/compartments/${r.id}`); return; }
      if (what === 'toggle') { await apiFetch(`/v1/seal/compartments/${c.id}/toggle-status`, { method: 'POST' }); window.dispatchEvent(new Event('seal-warehouses-updated')); load(); return; }
      if (!await showConfirm(`Delete ${c.name}? This cannot be undone.`, { title: 'Delete facility', confirmLabel: 'Delete', variant: 'danger' })) return;
      await apiFetch(`/v1/seal/compartments/${c.id}`, { method: 'DELETE' });
      window.dispatchEvent(new Event('seal-warehouses-updated'));
      navigate('/seal/compartments');
    } catch (err: any) { showAlert(err.message || 'That did not work.'); }
  }
  async function addZone(e: React.FormEvent) {
    e.preventDefault();
    if (!zone.code.trim() || !zone.name.trim()) return;
    setSavingZone(true);
    try { await apiFetch('/v1/seal/zones', { method: 'POST', body: JSON.stringify({ compartmentId: c.id, code: zone.code.trim(), name: zone.name.trim(), zoneType: zone.type }) }); setZone({ code: '', name: '', type: 'bulk' }); setShowZone(false); load(); }
    catch (err: any) { showAlert(err.message || 'The zone could not be added.'); } finally { setSavingZone(false); }
  }

  const q = lotSearch.toLowerCase();
  const lotRows = lots.filter(l => Number(l.qty_on_hand) > 0 && (!q || `${l.description} ${l.hs_code ?? ''}`.toLowerCase().includes(q)));
  const lotCols: TableColumn<Lot>[] = [
    { key: 'desc', header: 'Lot', sortable: true, sortValue: l => l.description, render: l => <span className="sk-stack"><Link className="sk-link" to={`/seal/lots/${l.id}`}>{l.description}</Link>{l.hs_code && <span className="sk-sub sk-mono">HS {l.hs_code}</span>}</span> },
    { key: 'loc', header: 'Location', hideAt: 'sm', render: l => locCode(l.current_location_id) ? <span className="sk-mono">{locCode(l.current_location_id)}</span> : <Badge variant="warning">Putaway needed</Badge> },
    { key: 'qty', header: 'On hand', align: 'right', sortable: true, sortValue: l => Number(l.qty_on_hand), render: l => <SealQty value={l.qty_on_hand} uom={l.uom} strong /> },
    ...(info.customsControlled ? [{ key: 'status', header: 'Customs', hideAt: 'md' as const, render: (l: Lot) => <Badge variant={CUSTOMS_STATUS_VARIANT[l.customs_status] ?? 'gray'}>{CUSTOMS_STATUS_LABELS[l.customs_status] ?? l.customs_status}</Badge> }] : []),
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Facilities', to: '/seal/compartments' }, c.code]} titlePlain={words.join(' ')} titleEm={titleEm}
        backTo="/seal/compartments" backLabel="Facilities" subtitle={<>{info.label} · {c.code} · {c.jurisdiction}{!c.active ? ' · suspended' : ''}</>}
        actions={<>
          {!c.active && <Badge variant="gray">Suspended</Badge>}
          <Button variant="outline" onClick={() => navigate(`/seal/compartments/${c.id}/edit`)}><Icon name="edit" size={14} /><span>Edit setup</span></Button>
          {caps.goods && <Button variant="outline" onClick={() => navigate(`/seal/compartments/${c.id}/layout`)}><Icon name="warehouse" size={14} /><span>Layout</span></Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="More facility actions"><Icon name="moreHorizontal" size={15} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {caps.goods && <DropdownMenuItem onClick={() => navigate(`/seal/compartments/${c.id}/heat-grid`)}><Icon name="grid" size={14} /><span>Zone heat grid</span></DropdownMenuItem>}
              {c.warehouse_type === 'sorting_centre' && <DropdownMenuItem onClick={() => navigate(`/seal/compartments/${c.id}/sorting-dashboard`)}><Icon name="arrowUpDown" size={14} /><span>Sorting dashboard</span></DropdownMenuItem>}
              <DropdownMenuItem onClick={() => act('duplicate')}><Icon name="copy" size={14} /><span>Duplicate</span></DropdownMenuItem>
              <DropdownMenuItem onClick={() => act('toggle')}><Icon name={c.active ? 'pause' : 'play'} size={14} /><span>{c.active ? 'Suspend' : 'Reactivate'}</span></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={() => act('delete')}><Icon name="trash" size={14} /><span>Delete</span></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>} />

      <MetricsRow cards={[
        { title: 'Lots on hand', value: String(lotRows.length), icon: 'package', emphasis: 'primary', onClick: () => setTab('stock') },
        { title: 'Zones', value: String(stats.zoneCount), icon: 'layers', comparisonLabel: `${stats.locationCount} locations` },
        { title: 'Storage units', value: stats.totalCapacityUnits.toLocaleString(), icon: 'warehouse', comparisonLabel: 'Locations × stacking tiers' },
        ...(caps.containers ? [{ title: 'Approved capacity', value: c.approved_capacity_teu ? `${c.approved_capacity_teu} TEU` : 'Not set', icon: 'container' as const, onClick: () => navigate('/seal/yard-slots') }] : []),
      ]} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="stock"><span>Stock</span><Badge variant="gray">{lotRows.length}</Badge></TabsTrigger>
          <TabsTrigger value="licences">Licences</TabsTrigger>
          {caps.emptyDepot && <TabsTrigger value="empties">Empty stock</TabsTrigger>}
          <TabsTrigger value="rates">Rates</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="sk-page">
          <div className="sk-grid-2">
            <SealSection title="What this facility is" actions={<Button variant="ghost" size="sm" onClick={() => navigate(`/seal/compartments/${c.id}/edit`)}>Change</Button>}>
              <div className="sk-row"><CompanyAvatar name={c.name} logoUrl={c.logo_url} size={40} /><span className="sk-stack"><strong>{info.label}</strong><span className="sk-sub">{info.hint}</span></span></div>
              <SealFacts columns={2} items={[
                { label: 'Customs', value: info.customsControlled ? 'Under customs control' : 'Not customs-controlled' },
                { label: 'Whose goods', value: c.custody_scope === 'own_goods' ? 'Keeper’s own goods only' : 'Any customer' },
                { label: 'Customs office', value: c.customs_office_code, hidden: !info.customsControlled },
                { label: 'Usually licensed by', value: info.licences.join(' + ') },
              ]} />
              <div className="sk-chip-list" aria-label="Set up for">{fns.map(f => <Badge key={f} variant="brand">{SEAL_FACILITY_FUNCTION_INFO[f].label}</Badge>)}</div>
            </SealSection>
            <SealSection title="Time limits" description="Applied automatically to goods received here.">
              <SealFacts columns={2} items={[
                { label: 'Bonded period', value: fns.includes('bonded_storage') ? `${c.warehousing_period_days ?? 180} days` : null, sub: fns.includes('bonded_storage') ? `+ ${c.rewarehouse_period_days ?? 90} days re-warehousing` : undefined, hidden: !fns.includes('bonded_storage') },
                { label: 'Uncleared cargo', value: info.customsControlled ? `${c.temporary_storage_days ?? 21} days` : null, hidden: !info.customsControlled },
                { label: 'Approved capacity', value: c.approved_capacity_teu ? `${c.approved_capacity_teu} TEU` : 'No limit set', hidden: !caps.containers },
                { label: 'Storage limit for local goods', value: info.customsControlled ? null : 'None', hidden: info.customsControlled },
              ]} />
              <Link className="sk-link" to="/seal/compliance">Licences and deadlines</Link>
            </SealSection>
          </div>
          <SealSection title={`Zones (${zones.length})`} description="Areas of the facility and the storage locations in each."
            actions={<Button variant={showZone ? 'outline' : 'default'} onClick={() => setShowZone(v => !v)} aria-expanded={showZone}><Icon name={showZone ? 'close' : 'plus'} size={14} /><span>{showZone ? 'Close' : 'Add zone'}</span></Button>}>
            {showZone && (
              <form onSubmit={addZone} className="sk-form sk-box-panel">
                <SealFormGrid columns={3}>
                  <SealField label="Code" htmlFor="z-code" required><Input id="z-code" value={zone.code} onChange={e => setZone({ ...zone, code: e.target.value.toUpperCase() })} placeholder="Z-BULK-01" /></SealField>
                  <SealField label="Name" htmlFor="z-name" required><Input id="z-name" value={zone.name} onChange={e => setZone({ ...zone, name: e.target.value })} placeholder="Bulk storage" /></SealField>
                  <SealField label="Type" htmlFor="z-type">
                    <Select value={zone.type} onValueChange={v => setZone({ ...zone, type: v })}><SelectTrigger id="z-type" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(ZONE_TYPES).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
                  </SealField>
                </SealFormGrid>
                <SealFormActions><Button type="button" variant="outline" onClick={() => setShowZone(false)}>Cancel</Button><Button type="submit" loading={savingZone} disabled={!zone.code.trim() || !zone.name.trim()}>Add zone</Button></SealFormActions>
              </form>
            )}
            {zones.length === 0 && !showZone ? <SealEmpty icon="layers" title="No zones yet" message="Add zones such as receiving, bulk storage and quarantine, then put locations in them from the layout." compact /> : (
              <ul className="sk-zone-grid">
                {zones.map(z => {
                  const n = locations.filter(l => l.zone_id === z.id).length;
                  return <li key={z.id} className="sk-zone"><span className="sk-stack"><strong>{z.name}</strong><span className="sk-sub sk-mono">{z.code} · {n} location{n === 1 ? '' : 's'}</span></span><Badge variant="gray">{ZONE_TYPES[z.zone_type] ?? z.zone_type}</Badge></li>;
                })}
              </ul>
            )}
          </SealSection>
        </TabsContent>

        <TabsContent value="stock">
          <SealSection flush>
            <div className="sk-section-body"><SearchToolbar search={lotSearch} onSearch={setLotSearch} placeholder="Search lots" actions={caps.goods ? <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive stock</span></Button> : undefined} /></div>
            <DataTable columns={lotCols} rows={lotRows} idKey="id" pageSize={25} defaultSortKey="desc"
              empty={lotRows.length === 0 && !lotSearch} emptyIcon="package" emptyTitle="No stock here" emptyMessage={caps.goods ? 'Receive stock or destuff a container into this facility.' : 'This facility holds containers, not goods.'}
              filteredEmpty={lotRows.length === 0 && !!lotSearch} filteredEmptyMessage="No lots match." onRowClick={l => navigate(`/seal/lots/${l.id}`)} />
          </SealSection>
        </TabsContent>

        <TabsContent value="licences"><SealFacilityLicences compartmentId={c.id} warehouseType={c.warehouse_type} /></TabsContent>
        {caps.emptyDepot && <TabsContent value="empties"><SealEmptyStockReport compartmentId={c.id} /></TabsContent>}

        <TabsContent value="rates">
          <SealSection title="Facility rates" description="What customers without a contract tariff pay." actions={<Button variant="outline" onClick={() => navigate(`/seal/compartments/${c.id}/edit`)}><Icon name="edit" size={14} /><span>Change rates</span></Button>}>
            <SealFacts columns={3} items={[
              { label: 'Storage charged', value: c.billing_method === 'per_cbm' ? 'Per m³ per day' : 'Per lot per day' },
              { label: 'Daily rate', value: c.billing_method === 'per_cbm' ? `${sealMoney(c.storage_fee_per_cbm_per_day, c.storage_fee_currency)} per m³` : sealMoney(c.storage_fee_per_day, c.storage_fee_currency) },
              { label: 'Free days', value: String(c.free_days ?? 0) },
              { label: 'One-off handling fee', value: sealMoney(c.handling_fee_flat, c.storage_fee_currency) },
              { label: 'Fee per container lift', value: sealMoney(c.lift_fee ?? 0, c.storage_fee_currency), hidden: !caps.containers },
            ]} />
            <Link className="sk-link" to="/seal/tariffs">Customer contract tariffs</Link>
          </SealSection>
        </TabsContent>
      </Tabs>
    </SealPage>
  );
}
