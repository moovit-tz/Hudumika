import { SealDoorPanel } from './seal/SealDoorPanel.js';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '../components/ui/tooltip.js';
import { Icon } from '../components/Icon.js';
import { SealWarehouse3D } from '../components/SealWarehouse3D.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, SealQty } from './seal/SealKit.js';

interface TierLot { id: string; description: string; qtyOnHand: number; uom: string }
interface Tier { tier: number; lotCount: number; capacityUnits: number; occupancyPct: number; lots: TierLot[] }
interface LayoutLocation {
  id: string; code: string; locationType: string; gridRow: number | null; gridCol: number | null; maxStackTiers: number; capacityUnits: number; lotCount: number;
  totalSlots: number; occupancyPct: number; flagged: boolean; tiers: Tier[]; lengthM: number | null; widthM: number | null; heightM: number | null;
  volumeCbm: number | null; lotVolumeCbm: number; volumeOccupancyPct: number | null;
}
interface Floor { floorLevel: number; label: string; totalSlots: number; occupiedSlots: number; occupancyPct: number; volumeCapacityCbm: number; volumeUsedCbm: number; placedCount: number; unplacedCount: number; locations: LayoutLocation[] }
interface Layout { compartment: { id: string; code: string; name: string }; overallOccupancyPct: number; totalSlots: number; occupiedSlots: number; remainingSlots: number; volumeCapacityCbm: number; volumeUsedCbm: number; lotCount: number; floors: Floor[] }
interface Zone { id: string; code: string; name: string; zone_type: string }

const ZONE_TYPES: Record<string, string> = { receiving: 'Receiving', bulk: 'Bulk storage', pick: 'Pick area', vas: 'Value-added services', quarantine: 'Quarantine', outbound: 'Outbound staging', yard: 'Yard', sort_lane: 'Sort lane' };
const LOCATION_TYPES: Record<string, string> = { rack: 'Rack', floor: 'Floor area', yard_slot: 'Yard space', tank: 'Tank', dock: 'Dock', staging: 'Staging' };
const band = (pct: number) => pct >= 86 ? 'high' : pct >= 61 ? 'mid' : 'low';
const vol = (cbm: number) => cbm >= 10_000 ? `${(cbm / 1000).toFixed(1)}k m³` : `${cbm.toLocaleString(undefined, { maximumFractionDigits: 1 })} m³`;
const blankLoc = { zoneId: '', code: '', type: 'rack', floor: 0, row: '', col: '', tiers: '1', capacity: '10', length: '', width: '', height: '' };

/** The physical plan of a warehouse: floors, racks placed on a grid, how full each is, and a 3D view of the stacks. */
export function SealWarehouseLayout() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<Layout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [floorLevel, setFloorLevel] = useState(0);
  const [view, setView] = useState<'plan' | '3d'>('plan');
  const [selected, setSelected] = useState<LayoutLocation | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [zone, setZone] = useState({ code: '', name: '', type: 'bulk' });
  const [loc, setLoc] = useState(blankLoc);
  const [edit, setEdit] = useState<typeof blankLoc | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<Layout>(`/v1/seal/compartments/${id}/warehouse-layout`).then(d => {
      setData(d); setError(null);
      setFloorLevel(cur => d.floors.some(f => f.floorLevel === cur) ? cur : d.floors[0]?.floorLevel ?? 0);
      setSelected(s => s ? d.floors.flatMap(f => f.locations).find(l => l.id === s.id) ?? null : null);
    }).catch(e => setError(e.message || 'The layout could not be loaded.')).finally(() => setLoading(false));
  }, [id]);
  const loadZones = useCallback(() => {
    if (!id) return;
    apiFetch<Zone[]>(`/v1/seal/zones?compartment_id=${id}`).then(r => { setZones(r ?? []); setLoc(x => ({ ...x, zoneId: x.zoneId || r?.[0]?.id || '' })); }).catch(() => setZones([]));
  }, [id]);
  useEffect(() => { load(); loadZones(); }, [load, loadZones]);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try { await fn(); if (ok) showAlert(ok, { variant: 'success' }); return true; } catch (err: any) { showAlert(err.message || 'That did not work.'); return false; } finally { setBusy(null); }
  }
  async function addZone(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !zone.code.trim() || !zone.name.trim()) return;
    setBusy('zone');
    try {
      const z = await apiFetch<Zone>('/v1/seal/zones', { method: 'POST', body: JSON.stringify({ compartmentId: id, code: zone.code.trim(), name: zone.name.trim(), zoneType: zone.type }) });
      setZones(prev => [...prev, z]); setLoc(x => ({ ...x, zoneId: z.id })); setZone({ code: '', name: '', type: 'bulk' });
    } catch (err: any) { showAlert(err.message || 'The zone could not be added.'); } finally { setBusy(null); }
  }
  async function addLocation(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !loc.zoneId || !loc.code.trim()) return;
    const done = await run('loc', () => apiFetch('/v1/seal/locations', { method: 'POST', body: JSON.stringify({
      compartmentId: id, zoneId: loc.zoneId, code: loc.code.trim(), locationType: loc.type, floorLevel: loc.floor,
      gridRow: loc.row ? Number(loc.row) : null, gridCol: loc.col ? Number(loc.col) : null, maxStackTiers: Number(loc.tiers) || 1, capacityUnits: Number(loc.capacity) || 1,
      lengthM: loc.length ? Number(loc.length) : null, widthM: loc.width ? Number(loc.width) : null, heightM: loc.height ? Number(loc.height) : null,
    }) }), `${loc.code.trim()} added.`);
    if (done) { setFloorLevel(loc.floor); setLoc(x => ({ ...blankLoc, zoneId: x.zoneId, floor: x.floor, type: x.type, tiers: x.tiers, capacity: x.capacity })); load(); }
  }
  async function saveEdit() {
    if (!selected || !edit) return;
    const done = await run('edit', () => apiFetch(`/v1/seal/locations/${selected.id}`, { method: 'PATCH', body: JSON.stringify({
      floorLevel: edit.floor, gridRow: edit.row ? Number(edit.row) : null, gridCol: edit.col ? Number(edit.col) : null, maxStackTiers: Number(edit.tiers) || 1, capacityUnits: Number(edit.capacity) || 1,
      lengthM: edit.length ? Number(edit.length) : null, widthM: edit.width ? Number(edit.width) : null, heightM: edit.height ? Number(edit.height) : null,
    }) }), `${selected.code} saved.`);
    if (done) { setEdit(null); setFloorLevel(edit.floor); load(); }
  }
  async function remove() {
    if (!selected) return;
    if (!await showConfirm(`Delete ${selected.code}? Lots stored there must be moved first.`, { title: 'Delete location', confirmLabel: 'Delete', variant: 'danger' })) return;
    if (await run('delete', () => apiFetch(`/v1/seal/locations/${selected.id}`, { method: 'DELETE' }), `${selected.code} deleted.`)) { setSelected(null); setEdit(null); load(); }
  }
  async function starter() {
    if (!await showConfirm('Add a starter grid of 12 racks to this facility? You can rename, move or delete them afterwards.', { title: 'Add starter grid', confirmLabel: 'Add racks' })) return;
    if (await run('starter', () => apiFetch(`/v1/seal/compartments/${id}/populate-layout`, { method: 'POST' }), 'Starter racks added.')) load();
  }

  if (loading && !data) return <SealPage><PageLoading /></SealPage>;
  if (!data) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }]} titlePlain="Warehouse" titleEm="layout" backTo="/seal/compartments" />
      <Banner variant="error"><span>{error ?? 'No layout.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const floor = data.floors.find(f => f.floorLevel === floorLevel) ?? data.floors[0];
  const placed = floor?.locations.filter(l => l.gridRow != null && l.gridCol != null) ?? [];
  const unplaced = floor?.locations.filter(l => l.gridRow == null || l.gridCol == null) ?? [];
  const cols = Math.max(4, ...placed.map(l => l.gridCol ?? 0));
  const volPct = data.volumeCapacityCbm > 0 ? Math.round((data.volumeUsedCbm / data.volumeCapacityCbm) * 100) : null;
  const locFields = (v: typeof blankLoc, set: (x: typeof blankLoc) => void, prefix: string) => (<>
    <SealField label="Floor" htmlFor={`${prefix}-floor`} hint="0 is the ground floor."><Input id={`${prefix}-floor`} type="number" min="0" value={v.floor} onChange={e => set({ ...v, floor: Number(e.target.value) || 0 })} /></SealField>
    <SealField label="Grid row" htmlFor={`${prefix}-row`}><Input id={`${prefix}-row`} type="number" min="1" value={v.row} onChange={e => set({ ...v, row: e.target.value })} /></SealField>
    <SealField label="Grid column" htmlFor={`${prefix}-col`}><Input id={`${prefix}-col`} type="number" min="1" value={v.col} onChange={e => set({ ...v, col: e.target.value })} /></SealField>
    <SealField label="Stacking tiers" htmlFor={`${prefix}-tiers`}><Input id={`${prefix}-tiers`} type="number" min="1" value={v.tiers} onChange={e => set({ ...v, tiers: e.target.value })} /></SealField>
    <SealField label="Units per tier" htmlFor={`${prefix}-cap`}><Input id={`${prefix}-cap`} type="number" min="1" value={v.capacity} onChange={e => set({ ...v, capacity: e.target.value })} /></SealField>
    <SealField label="Length (m)" htmlFor={`${prefix}-l`}><Input id={`${prefix}-l`} type="number" min="0" step="any" value={v.length} onChange={e => set({ ...v, length: e.target.value })} /></SealField>
    <SealField label="Width (m)" htmlFor={`${prefix}-w`}><Input id={`${prefix}-w`} type="number" min="0" step="any" value={v.width} onChange={e => set({ ...v, width: e.target.value })} /></SealField>
    <SealField label="Height (m)" htmlFor={`${prefix}-h`}><Input id={`${prefix}-h`} type="number" min="0" step="any" value={v.height} onChange={e => set({ ...v, height: e.target.value })} /></SealField>
  </>);
  const startEdit = (l: LayoutLocation) => setEdit({ ...blankLoc, floor: floorLevel, row: l.gridRow != null ? String(l.gridRow) : '', col: l.gridCol != null ? String(l.gridCol) : '', tiers: String(l.maxStackTiers), capacity: String(l.capacityUnits), length: l.lengthM != null ? String(l.lengthM) : '', width: l.widthM != null ? String(l.widthM) : '', height: l.heightM != null ? String(l.heightM) : '' });

  return (
    <TooltipProvider delayDuration={150}>
      <SealPage>
        <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }, { label: data.compartment.code, to: `/seal/compartments/${data.compartment.id}` }, 'Layout']}
          titlePlain="Warehouse" titleEm="layout" backTo={`/seal/compartments/${data.compartment.id}`} backLabel={data.compartment.name}
          subtitle={`${data.compartment.name}: floors, racks and how full each one is.`}
          actions={<>
            <ToggleGroup type="single" value={view} onValueChange={v => v && setView(v as 'plan' | '3d')} aria-label="View">
              <ToggleGroupItem value="plan">Plan</ToggleGroupItem><ToggleGroupItem value="3d">3D</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={() => navigate(`/seal/compartments/${data.compartment.id}/heat-grid`)}><Icon name="grid" size={14} /><span>Heat grid</span></Button>
            <Button onClick={() => setShowAdd(v => !v)} aria-expanded={showAdd}><Icon name="plus" size={14} /><span>Add location</span></Button>
          </>} />
        {error && <Banner variant="error">{error}</Banner>}

        {showAdd && (
          <SealSection title="Add a location" description="Every location belongs to a zone. Give it a grid row and column to place it on the plan.">
            {zones.length === 0 ? (
              <form onSubmit={addZone} className="sk-form">
                <SealNote>This facility has no zones yet. Add one first.</SealNote>
                <SealFormGrid columns={3}>
                  <SealField label="Zone code" htmlFor="lz-code" required><Input id="lz-code" value={zone.code} onChange={e => setZone({ ...zone, code: e.target.value.toUpperCase() })} placeholder="Z-BULK-01" /></SealField>
                  <SealField label="Zone name" htmlFor="lz-name" required><Input id="lz-name" value={zone.name} onChange={e => setZone({ ...zone, name: e.target.value })} placeholder="Bulk storage" /></SealField>
                  <SealField label="Type" htmlFor="lz-type"><Select value={zone.type} onValueChange={v => setZone({ ...zone, type: v })}><SelectTrigger id="lz-type" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(ZONE_TYPES).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></SealField>
                </SealFormGrid>
                <SealFormActions><Button type="submit" loading={busy === 'zone'} disabled={!zone.code.trim() || !zone.name.trim()}>Add zone</Button></SealFormActions>
              </form>
            ) : (
              <form onSubmit={addLocation} className="sk-form">
                <SealFormGrid columns={4}>
                  <SealField label="Zone" htmlFor="ll-zone" required><Select value={loc.zoneId} onValueChange={v => setLoc({ ...loc, zoneId: v })}><SelectTrigger id="ll-zone" className="w-full"><SelectValue placeholder="Choose zone" /></SelectTrigger><SelectContent>{zones.map(z => <SelectItem key={z.id} value={z.id}>{z.name}</SelectItem>)}</SelectContent></Select></SealField>
                  <SealField label="Code" htmlFor="ll-code" required><Input id="ll-code" value={loc.code} onChange={e => setLoc({ ...loc, code: e.target.value.toUpperCase() })} placeholder="R-A-01" /></SealField>
                  <SealField label="Type" htmlFor="ll-type"><Select value={loc.type} onValueChange={v => setLoc({ ...loc, type: v })}><SelectTrigger id="ll-type" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(LOCATION_TYPES).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></SealField>
                  {locFields(loc, setLoc, 'll')}
                </SealFormGrid>
                <SealFormActions><Button type="button" variant="outline" onClick={() => setShowAdd(false)}>Done</Button><Button type="submit" loading={busy === 'loc'} disabled={!loc.zoneId || !loc.code.trim()}>Add location</Button></SealFormActions>
              </form>
            )}
          </SealSection>
        )}

        <MetricsRow cards={[
          { title: 'Occupancy', value: `${data.overallOccupancyPct}%`, icon: 'pieChart', emphasis: 'primary', progress: data.overallOccupancyPct },
          { title: 'Slots in use', value: `${data.occupiedSlots} of ${data.totalSlots}`, icon: 'layers', comparisonLabel: `${data.remainingSlots} free` },
          { title: 'Lots stored', value: data.lotCount.toLocaleString(), icon: 'package' },
          ...(volPct !== null ? [{ title: 'Volume used', value: `${volPct}%`, icon: 'container' as const, comparisonLabel: `${vol(data.volumeUsedCbm)} of ${vol(data.volumeCapacityCbm)}` }] : []),
        ]} />

        {view === '3d' ? (
          <SealSection title="3D view" description="Stacks by floor. Drag to turn the view.">
            <SealWarehouse3D floors={data.floors} />
          </SealSection>
        ) : data.floors.length === 0 || data.totalSlots === 0 ? (
          <SealSection><SealEmpty icon="warehouse" title="No locations yet" message="Add racks and floor areas yourself, or start from a grid of 12 racks."
            action={<div className="sk-row-wrap"><Button onClick={() => setShowAdd(true)}><Icon name="plus" size={14} /><span>Add location</span></Button><Button variant="outline" loading={busy === 'starter'} onClick={starter}>Add starter grid</Button></div>} /></SealSection>
        ) : (
          <SealDetail
            main={<SealSection flush>
              <div className="sk-section-body">
                <Tabs value={String(floor?.floorLevel ?? 0)} onValueChange={v => setFloorLevel(Number(v))}>
                  <TabsList>{data.floors.map(f => <TabsTrigger key={f.floorLevel} value={String(f.floorLevel)}><span>{f.label}</span><Badge variant={f.occupancyPct >= 86 ? 'error' : f.occupancyPct >= 61 ? 'warning' : 'success'}>{f.occupancyPct}%</Badge></TabsTrigger>)}</TabsList>
                </Tabs>
                <ul className="sk-legend" aria-label="Key"><li data-band="low">Up to 60% full</li><li data-band="mid">61 to 85%</li><li data-band="high">86% or more</li><li data-band="flag"><Icon name="alertTriangle" size={12} /> On hold</li></ul>
              </div>
              {placed.length === 0 ? <SealEmpty icon="grid" title="Nothing placed on this floor" message="Give locations a grid row and column to see them on the plan." compact /> : (
                <div className="sk-section-body sk-scroll">
                  <div className="sk-plan" style={{ gridTemplateColumns: `repeat(${cols}, minmax(110px, 1fr))` }}>
                    {placed.map(l => (
                      <Tooltip key={l.id}>
                        <TooltipTrigger asChild>
                          <button type="button" className="sk-heat-cell sk-plan-cell" data-band={band(l.occupancyPct)} data-selected={selected?.id === l.id ? 'true' : undefined}
                            style={{ gridRow: l.gridRow!, gridColumn: l.gridCol! }} onClick={() => { setSelected(l); setEdit(null); }}
                            aria-label={`${l.code}, ${l.occupancyPct}% full, ${l.lotCount} lots, ${l.maxStackTiers} tiers${l.flagged ? ', on hold' : ''}`} aria-pressed={selected?.id === l.id}>
                            {l.flagged && <Icon name="alertTriangle" size={12} className="sk-heat-flag" />}
                            <span className="sk-mono sk-strong">{l.code}</span>
                            <span className="sk-heat-pct">{l.occupancyPct}%</span>
                            <span className="sk-sub">{l.lotCount} lot{l.lotCount === 1 ? '' : 's'} · {l.maxStackTiers} high</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{l.code} · {LOCATION_TYPES[l.locationType] ?? l.locationType} · {l.lotCount} of {l.totalSlots} slots{l.volumeCbm ? ` · ${vol(l.volumeCbm)}` : ''}</TooltipContent>
                      </Tooltip>
                    ))}
                  </div>
                </div>
              )}
              {unplaced.length > 0 && <div className="sk-section-body"><SealNote>{unplaced.length} location{unplaced.length === 1 ? ' has' : 's have'} no grid position on this floor: {unplaced.map(l => l.code).join(', ')}. Select one from the heat grid, or edit it to place it.</SealNote></div>}
            </SealSection>}
            side={selected ? (
              <SealSideCard title={selected.code} actions={<Button variant="ghost" size="icon" aria-label="Close" onClick={() => { setSelected(null); setEdit(null); }}><Icon name="close" size={14} /></Button>}>
                {edit ? (
                  <div className="sk-form">
                    <SealFormGrid columns={2}>{locFields(edit, x => setEdit(x), 'le')}</SealFormGrid>
                    <SealFormActions><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy === 'edit'} onClick={saveEdit}>Save</Button></SealFormActions>
                  </div>
                ) : (
                  <div className="sk-stack sk-gap">
                    <SealFacts columns={2} items={[
                      { label: 'Full', value: `${selected.occupancyPct}%` },
                      { label: 'Position', value: `Row ${selected.gridRow}, column ${selected.gridCol}` },
                      { label: 'Tiers', value: String(selected.maxStackTiers) },
                      { label: 'Size', value: selected.lengthM ? `${selected.lengthM} × ${selected.widthM} × ${selected.heightM} m` : null },
                      { label: 'Volume', value: selected.volumeCbm ? vol(selected.volumeCbm) : null },
                    ]} />
                    <div className="sk-row-wrap"><Button variant="outline" size="sm" onClick={() => startEdit(selected)}><Icon name="edit" size={14} /><span>Edit</span></Button><Button variant="ghost" size="sm" loading={busy === 'delete'} onClick={remove}><Icon name="trash" size={14} /><span>Delete</span></Button></div>
                    {selected.locationType === 'dock' && id && <><h3 className="sk-subhead">Dock door</h3><SealDoorPanel compartmentId={id} doorId={selected.id} canEdit /></>}
                    {selected.locationType !== 'dock' && <h3 className="sk-subhead">By tier</h3>}
                    <ol className="sk-tiers">
                      {selected.tiers.map(t => (
                        <li key={t.tier}>
                          <span className="sk-row sk-between"><strong>Tier {t.tier}</strong><span className="sk-sub">{t.lots.length ? `${t.lots.length} item${t.lots.length === 1 ? '' : 's'}` : 'Empty'}</span></span>
                          {t.lots.map(x => <span key={x.id} className="sk-row sk-between sk-tier-lot"><Link className="sk-link" to={`/seal/lots/${x.id}`}>{x.description}</Link><SealQty value={x.qtyOnHand} uom={x.uom} /></span>)}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </SealSideCard>
            ) : (
              <SealSideCard title={floor?.label ?? 'Floor'}>
                <SealFacts columns={1} items={[
                  { label: 'Slots in use', value: floor ? `${floor.occupiedSlots} of ${floor.totalSlots}` : null },
                  { label: 'Placed on the plan', value: floor ? `${floor.placedCount} of ${floor.placedCount + floor.unplacedCount}` : null },
                  { label: 'Volume', value: floor && floor.volumeCapacityCbm > 0 ? `${vol(floor.volumeUsedCbm)} of ${vol(floor.volumeCapacityCbm)}` : null },
                ]} />
                <p className="sk-sub">Select a location on the plan to see what is stored on each tier, or a dock door to see its bookings.</p>
                {(() => {
                  // Listed here too, so doors work even when their position on the plan isn't drawn yet.
                  const doors = (data?.floors ?? []).flatMap(f => f.locations).filter(l => l.locationType === 'dock');
                  return doors.length === 0
                    ? <p className="sk-sub">No dock doors yet: add a location of type Dock to schedule trucks against it.</p>
                    : <><h3 className="sk-subhead">Dock doors</h3><ul className="sk-list">{doors.map(d => (
                        <li key={d.id}><span className="sk-mono">{d.code}</span>{d.gridRow == null && <span className="sk-sub">Not placed on the plan</span>}
                          <Button variant="ghost" size="sm" onClick={() => { setSelected(d); setEdit(null); }}>Bookings</Button></li>))}</ul></>;
                })()}
              </SealSideCard>
            )} />
        )}
      </SealPage>
    </TooltipProvider>
  );
}
