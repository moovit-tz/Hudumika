import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealToolbar } from './seal/SealKit.js';

interface YardSlot { id: string; compartmentId: string; code: string; capacityTeu: number; active: boolean; occupiedCount: number; occupiedTeu?: number; block?: string | null; rowNo?: number | null; maxTier?: number | null }
const used = (s: YardSlot) => s.occupiedTeu ?? s.occupiedCount;
function fill(s: YardSlot): { label: string; tone: 'success' | 'warning' | 'error' | 'gray' } {
  if (!s.active) return { label: 'Closed', tone: 'gray' };
  const u = used(s);
  if (u === 0) return { label: 'Empty', tone: 'success' };
  if (u >= s.capacityTeu) return { label: 'Full', tone: 'error' };
  return { label: 'Part full', tone: 'warning' };
}

/** Container spaces in the yard, block by block, and how full each one is (in TEU). */
export function SealYardSlots() {
  const [compartmentId] = useSealCompartmentId();
  const [compartments, setCompartments] = useState<{ id: string; name: string }[]>([]);
  const [slots, setSlots] = useState<YardSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<'map' | 'table'>('map');
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [n, setN] = useState({ facility: compartmentId ?? '', code: '', block: '', row: '', capacity: '2', tiers: '1' });

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<YardSlot[]>(`/v1/seal/yard-slots${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setSlots(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => { apiFetch<any[]>('/v1/seal/compartments').then(r => { setCompartments(r); if (r.length === 1) setN(x => ({ ...x, facility: r[0].id })); }).catch(() => setCompartments([])); }, []);
  useEffect(() => { if (compartmentId) setN(x => ({ ...x, facility: compartmentId })); }, [compartmentId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!n.facility || !n.code.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/v1/seal/yard-slots', { method: 'POST', body: JSON.stringify({ compartmentId: n.facility, code: n.code.trim(), capacityTeu: Number(n.capacity) || 1, block: n.block.trim() || undefined, rowNo: n.row ? Number(n.row) : undefined, maxTier: Number(n.tiers) || 1 }) });
      setN(x => ({ ...x, code: '' })); load();
      showAlert(`Space ${n.code.trim()} added.`, { variant: 'success' });
    } catch (err: any) { showAlert(err.message || 'The space could not be added.'); } finally { setSaving(false); }
  }

  const blocks = useMemo(() => {
    const m = new Map<string, YardSlot[]>();
    for (const s of slots) { const k = s.block || 'No block'; m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [slots]);
  const capacity = slots.filter(s => s.active).reduce((t, s) => t + s.capacityTeu, 0);
  const inUse = slots.reduce((t, s) => t + used(s), 0);
  const columns: TableColumn<YardSlot>[] = [
    { key: 'code', header: 'Space', sortable: true, sortValue: s => s.code, render: s => <span className="sk-mono sk-strong">{s.code}</span> },
    { key: 'block', header: 'Block and row', render: s => [s.block, s.rowNo != null ? `row ${s.rowNo}` : null].filter(Boolean).join(' · ') || <span className="sk-muted">—</span> },
    { key: 'tiers', header: 'Tiers', align: 'right', hideAt: 'sm', render: s => s.maxTier ?? 1 },
    { key: 'teu', header: 'TEU used', align: 'right', sortable: true, sortValue: s => used(s) / (s.capacityTeu || 1), render: s => <span className="sk-qty">{used(s)} / {s.capacityTeu}</span> },
    { key: 'boxes', header: 'Containers', align: 'right', hideAt: 'sm', render: s => s.occupiedCount },
    { key: 'state', header: 'State', render: s => <Badge variant={fill(s).tone}>{fill(s).label}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Yard & terminal', 'Yard spaces']} titlePlain="Yard" titleEm="spaces" subtitle="Where containers stand. Capacity is counted in TEU: a 20 ft box is 1, a 40 or 45 ft box is 2."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>Add space</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="Add a yard space" description="Add spaces one at a time. Keep the form open to add a row quickly.">
          <form onSubmit={create} className="sk-form">
            <SealFormGrid columns={3}>
              <SealField label="Facility" htmlFor="ys-fac" required>
                <Select value={n.facility} onValueChange={v => setN({ ...n, facility: v })}><SelectTrigger id="ys-fac" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                  <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="Code" htmlFor="ys-code" required><Input id="ys-code" value={n.code} onChange={e => setN({ ...n, code: e.target.value.toUpperCase() })} placeholder="A-01" /></SealField>
              <SealField label="Block" htmlFor="ys-block"><Input id="ys-block" value={n.block} onChange={e => setN({ ...n, block: e.target.value.toUpperCase() })} placeholder="A" /></SealField>
              <SealField label="Row" htmlFor="ys-row"><Input id="ys-row" type="number" min="1" value={n.row} onChange={e => setN({ ...n, row: e.target.value })} /></SealField>
              <SealField label="Capacity (TEU)" htmlFor="ys-cap" hint="Ground slots × tiers, in TEU."><Input id="ys-cap" type="number" min="1" value={n.capacity} onChange={e => setN({ ...n, capacity: e.target.value })} /></SealField>
              <SealField label="Stacking tiers" htmlFor="ys-tier"><Input id="ys-tier" type="number" min="1" max="9" value={n.tiers} onChange={e => setN({ ...n, tiers: e.target.value })} /></SealField>
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Done</Button><Button type="submit" loading={saving} disabled={!n.facility || !n.code.trim()}>Add space</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <MetricsRow cards={[
        { title: 'Spaces', value: String(slots.length), icon: 'grid' },
        { title: 'TEU in use', value: `${inUse} of ${capacity}`, icon: 'container', emphasis: 'primary', progress: capacity ? Math.round((inUse / capacity) * 100) : 0, progressLabel: capacity ? `${Math.round((inUse / capacity) * 100)}% full` : undefined },
        { title: 'Full spaces', value: String(slots.filter(s => s.active && used(s) >= s.capacityTeu).length), icon: 'alertTriangle' },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar end={<ToggleGroup type="single" value={layout} onValueChange={v => v && setLayout(v as 'map' | 'table')} aria-label="Layout">
            <ToggleGroupItem value="map" aria-label="Map"><Icon name="grid" size={14} /></ToggleGroupItem>
            <ToggleGroupItem value="table" aria-label="Table"><Icon name="list" size={14} /></ToggleGroupItem>
          </ToggleGroup>}>
            <span className="sk-sub">{blocks.length} block{blocks.length === 1 ? '' : 's'}</span>
          </SealToolbar>
        </div>
        {loading ? <SectionLoading label="Loading yard…" /> : slots.length === 0 ? (
          <SealEmpty icon="grid" title="No yard spaces yet" message="Add the spaces where containers stand, with their block, row and capacity." action={<Button onClick={() => setShowNew(true)}><Icon name="plus" size={14} /><span>Add space</span></Button>} />
        ) : layout === 'table' ? <DataTable columns={columns} rows={slots} idKey="id" pageSize={50} defaultSortKey="code" /> : (
          <div className="sk-section-body">
            {blocks.map(([block, list]) => (
              <section key={block} className="sk-yard-block" aria-label={`Block ${block}`}>
                <h3 className="sk-subhead">{block === 'No block' ? block : `Block ${block}`} <span className="sk-sub">· {list.reduce((t, s) => t + used(s), 0)} of {list.reduce((t, s) => t + s.capacityTeu, 0)} TEU</span></h3>
                <ul className="sk-yard-grid">
                  {list.map(s => {
                    const f = fill(s);
                    return (
                      <li key={s.id} className="sk-yard-slot" data-state={f.tone} title={`${s.code}: ${used(s)} of ${s.capacityTeu} TEU, ${s.occupiedCount} containers`}>
                        <span className="sk-mono sk-strong">{s.code}</span>
                        <span className="sk-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (used(s) / (s.capacityTeu || 1)) * 100)}%` }} /></span>
                        <span className="sk-sub">{used(s)}/{s.capacityTeu} TEU{s.maxTier && s.maxTier > 1 ? ` · ${s.maxTier} high` : ''}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </SealSection>
    </SealPage>
  );
}
