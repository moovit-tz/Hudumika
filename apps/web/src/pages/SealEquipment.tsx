import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { Combobox } from '../components/ui/combobox.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealFacts, SealEmpty, SealToolbar, sealDate } from './seal/SealKit.js';

interface Equipment {
  id: string; compartmentId: string; equipmentType: string; assetTag: string; name: string;
  status: 'operational' | 'under_maintenance' | 'out_of_service' | 'retired'; condition: 'good' | 'fair' | 'poor';
  lastServiceDate: string | null; nextServiceDueDate: string | null; notes: string | null; compartmentName?: string;
  daysUntilServiceDue: number | null; alert: 'out_of_service' | 'overdue' | 'due_soon' | null;
}
interface MaintenanceRecord { id: string; maintenanceType: string; performedAt: string; performedByUserId: string | null; performedByName?: string | null; description: string | null; cost: number | null; nextDueDate: string | null }

const TYPES = ['forklift', 'pallet_jack', 'reach_truck', 'scanner', 'racking', 'conveyor', 'reefer_unit', 'generator', 'hvac', 'scale', 'reachstacker', 'empty_handler', 'straddle_carrier', 'terminal_tractor', 'gantry_crane', 'other'];
const typeLabel = (t: string) => { const s = t.replace(/_/g, ' '); return s[0].toUpperCase() + s.slice(1); };
const STATUS: Record<Equipment['status'], { label: string; tone: 'success' | 'warning' | 'error' | 'gray' }> = {
  operational: { label: 'Working', tone: 'success' }, under_maintenance: { label: 'In maintenance', tone: 'warning' }, out_of_service: { label: 'Out of service', tone: 'error' }, retired: { label: 'Retired', tone: 'gray' },
};
const CONDITION: Record<Equipment['condition'], { label: string; tone: 'success' | 'warning' | 'error' }> = { good: { label: 'Good', tone: 'success' }, fair: { label: 'Fair', tone: 'warning' }, poor: { label: 'Poor', tone: 'error' } };
const WORK = [['inspection', 'Inspection'], ['service', 'Service'], ['repair', 'Repair'], ['calibration', 'Calibration']];

function ServiceDue({ e }: { e: Equipment }) {
  if (e.alert === 'overdue') return <Badge variant="error">Overdue{e.daysUntilServiceDue != null ? ` by ${Math.abs(e.daysUntilServiceDue)} d` : ''}</Badge>;
  if (e.alert === 'due_soon') return <Badge variant="warning">In {e.daysUntilServiceDue} d</Badge>;
  return e.nextServiceDueDate ? <span>{sealDate(e.nextServiceDueDate)}</span> : <span className="sk-muted">Not scheduled</span>;
}

/** Forklifts, reachstackers, scales and the rest: condition, service dates and maintenance history. */
export function SealEquipment() {
  const [compartmentId] = useSealCompartmentId();
  const [items, setItems] = useState<Equipment[]>([]);
  const [compartments, setCompartments] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [n, setN] = useState({ type: 'forklift', tag: '', name: '', facility: compartmentId ?? '' });
  const [selected, setSelected] = useState<Equipment | null>(null);
  const [records, setRecords] = useState<MaintenanceRecord[] | null>(null);
  const [log, setLog] = useState({ type: 'inspection', desc: '', cost: '', by: '', next: undefined as Date | undefined });

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Equipment[]>(`/v1/seal/equipment${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setItems(r); setError(null); setSelected(s => s ? r.find(x => x.id === s.id) ?? null : null); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => {
    apiFetch<any[]>('/v1/seal/compartments').then(r => { setCompartments(r); if (r.length === 1) setN(x => ({ ...x, facility: r[0].id })); }).catch(() => setCompartments([]));
    apiFetch<any>('/v1/hr/staff').then(r => setStaff(Array.isArray(r) ? r : r.data || r.staff || [])).catch(() => setStaff([]));
  }, []);
  useEffect(() => { if (compartmentId) setN(x => ({ ...x, facility: compartmentId })); }, [compartmentId]);
  useEffect(() => {
    if (!selected) { setRecords(null); return; }
    setRecords(null);
    apiFetch<MaintenanceRecord[]>(`/v1/seal/equipment/${selected.id}/maintenance`).then(setRecords).catch(() => setRecords([]));
  }, [selected?.id]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!n.facility || !n.tag.trim() || !n.name.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/v1/seal/equipment', { method: 'POST', body: JSON.stringify({ compartmentId: n.facility, equipmentType: n.type, assetTag: n.tag.trim(), name: n.name.trim() }) });
      setN(x => ({ ...x, tag: '', name: '' })); setShowNew(false); load();
    } catch (err: any) { showAlert(err.message || 'The equipment could not be added.'); } finally { setSaving(false); }
  }
  async function logWork(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await apiFetch(`/v1/seal/equipment/${selected.id}/maintenance`, { method: 'POST', body: JSON.stringify({
        maintenanceType: log.type, description: log.desc.trim() || null, cost: log.cost ? Number(log.cost) : null,
        nextDueDate: log.next ? toDateOnlyString(log.next) : null, performedByUserId: log.by || undefined, resultingStatus: 'operational',
      }) });
      setLog({ type: 'inspection', desc: '', cost: '', by: '', next: undefined });
      showAlert('Maintenance recorded.', { variant: 'success' });
      load();
      apiFetch<MaintenanceRecord[]>(`/v1/seal/equipment/${selected.id}/maintenance`).then(setRecords).catch(() => {});
    } catch (err: any) { showAlert(err.message || 'The maintenance could not be recorded.'); } finally { setSaving(false); }
  }

  const q = search.toLowerCase();
  const filtered = items.filter(e => (!statusFilter || (statusFilter === 'attention' ? !!e.alert : e.status === statusFilter)) && (!q || `${e.name} ${e.assetTag} ${e.equipmentType}`.toLowerCase().includes(q)));
  const columns: TableColumn<Equipment>[] = [
    { key: 'name', header: 'Equipment', sortable: true, sortValue: e => e.name, render: e => <span className="sk-stack"><strong>{e.name}</strong><span className="sk-sub sk-mono">{e.assetTag}</span></span> },
    { key: 'type', header: 'Type', hideAt: 'sm', render: e => typeLabel(e.equipmentType) },
    { key: 'fac', header: 'Facility', hideAt: 'md', render: e => e.compartmentName ?? <span className="sk-muted">—</span> },
    { key: 'status', header: 'Status', render: e => <Badge variant={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge> },
    { key: 'cond', header: 'Condition', hideAt: 'md', render: e => <Badge variant={CONDITION[e.condition].tone}>{CONDITION[e.condition].label}</Badge> },
    { key: 'due', header: 'Next service', sortable: true, sortValue: e => e.daysUntilServiceDue ?? 99999, render: e => <ServiceDue e={e} /> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Operations', 'Equipment']} titlePlain="Yard and warehouse" titleEm="equipment" subtitle="Condition, service dates and maintenance history for every machine and fixture."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>Add equipment</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="Add equipment">
          <form onSubmit={create} className="sk-form">
            <SealFormGrid columns={4}>
              <SealField label="Facility" htmlFor="eq-fac" required>
                <Select value={n.facility} onValueChange={v => setN({ ...n, facility: v })}><SelectTrigger id="eq-fac" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                  <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="Type" htmlFor="eq-type">
                <Select value={n.type} onValueChange={v => setN({ ...n, type: v })}><SelectTrigger id="eq-type" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{TYPES.map(t => <SelectItem key={t} value={t}>{typeLabel(t)}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="Asset tag" htmlFor="eq-tag" required><Input id="eq-tag" value={n.tag} onChange={e => setN({ ...n, tag: e.target.value })} placeholder="FLT-001" /></SealField>
              <SealField label="Name" htmlFor="eq-name" required><Input id="eq-name" value={n.name} onChange={e => setN({ ...n, name: e.target.value })} placeholder="Toyota 2.5 t diesel forklift" /></SealField>
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!n.facility || !n.tag.trim() || !n.name.trim()}>Add equipment</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <MetricsRow cards={[
        { title: 'Equipment', value: String(items.length), icon: 'tool', onClick: () => setStatusFilter(null) },
        { title: 'Working', value: String(items.filter(e => e.status === 'operational').length), icon: 'checkCircle', emphasis: 'primary', onClick: () => setStatusFilter('operational') },
        { title: 'Needs attention', value: String(items.filter(e => e.alert).length), icon: 'alertTriangle', comparisonLabel: 'Out of service or service due', onClick: () => setStatusFilter('attention') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: 'attention', label: 'Needs attention' }, ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))]} /></SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search name, tag or type" activeFilterCount={statusFilter ? 1 : 0} />
        </div>
        <DataTable columns={columns} rows={filtered} idKey="id" loading={loading} pageSize={25} defaultSortKey="due"
          empty={!loading && items.length === 0} emptyIcon="tool" emptyTitle="No equipment yet" emptyMessage="Add forklifts, reachstackers, scales and other equipment to track their servicing." emptyAction={{ label: 'Add equipment', onClick: () => setShowNew(true) }}
          filteredEmpty={!loading && items.length > 0 && filtered.length === 0} filteredEmptyMessage="No equipment matches."
          onRowClick={e => setSelected(s => s?.id === e.id ? null : e)} />
      </SealSection>
      {selected && (
        <SealSection id="eq-detail" title={selected.name} description={`${typeLabel(selected.equipmentType)} · ${selected.assetTag}${selected.compartmentName ? ` · ${selected.compartmentName}` : ''}`}
          actions={<Button variant="ghost" size="icon" aria-label="Close" onClick={() => setSelected(null)}><Icon name="close" size={16} /></Button>}>
          <SealFacts columns={4} items={[
            { label: 'Status', value: <Badge variant={STATUS[selected.status].tone}>{STATUS[selected.status].label}</Badge> },
            { label: 'Condition', value: <Badge variant={CONDITION[selected.condition].tone}>{CONDITION[selected.condition].label}</Badge> },
            { label: 'Last service', value: selected.lastServiceDate ? sealDate(selected.lastServiceDate) : null },
            { label: 'Next service', value: <ServiceDue e={selected} /> },
          ]} />
          <div className="sk-grid-2">
            <div className="sk-stack sk-gap">
              <h3 className="sk-subhead">History</h3>
              {records === null ? <SectionLoading label="Loading history…" /> : records.length === 0 ? <SealEmpty icon="clipboardList" title="No maintenance yet" compact /> : (
                <ol className="detail-timeline sk-timeline-flush">
                  {records.map(r => (
                    <li key={r.id} className="detail-timeline-item">
                      <span className="detail-timeline-dot" />
                      <div className="detail-timeline-content">
                        <div className="detail-timeline-title">{typeLabel(r.maintenanceType)}{r.cost != null ? ` · ${r.cost.toLocaleString()}` : ''}</div>
                        <div className="detail-timeline-meta sk-row-wrap">{sealDate(r.performedAt)}{r.performedByName && <><span>·</span><PersonAvatar userId={r.performedByUserId ?? undefined} name={r.performedByName} size={16} /><span>{r.performedByName}</span></>}</div>
                        {r.description && <div className="detail-timeline-meta">{r.description}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <form onSubmit={logWork} className="sk-form">
              <h3 className="sk-subhead">Record maintenance</h3>
              <SealFormGrid columns={2}>
                <SealField label="Work done" htmlFor="mt-type">
                  <Select value={log.type} onValueChange={v => setLog({ ...log, type: v })}><SelectTrigger id="mt-type" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{WORK.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
                </SealField>
                <SealField label="Done by"><Combobox options={staff.map(s => ({ value: s.id, label: s.name }))} value={log.by} onChange={v => setLog({ ...log, by: v })} placeholder="Not recorded" emptyText="No matching staff." aria-label="Done by" /></SealField>
                <SealField label="Details" htmlFor="mt-desc" wide><Input id="mt-desc" value={log.desc} onChange={e => setLog({ ...log, desc: e.target.value })} /></SealField>
                <SealField label="Cost" htmlFor="mt-cost"><Input id="mt-cost" type="number" min="0" step="any" value={log.cost} onChange={e => setLog({ ...log, cost: e.target.value })} /></SealField>
                <SealField label="Next service"><DatePicker date={log.next} onChange={d => setLog({ ...log, next: d })} triggerClassName="w-full" placeholder="No date" aria-label="Next service" /></SealField>
              </SealFormGrid>
              <SealFormActions><Button type="submit" loading={saving}>Record maintenance</Button></SealFormActions>
            </form>
          </div>
        </SealSection>
      )}
    </SealPage>
  );
}
