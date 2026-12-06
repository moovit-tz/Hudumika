import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../components/ui/dropdown-menu.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { formatDate } from '../../lib/tenantLocale.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiFilterPills,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_JOB_CARDS, DEMO_VEHICLES } from './demoData.js';

interface JobCard {
  id: string; work_id: string; vehicle_id: string; reported_fault: string;
  status: string; bay_number: string | null; technician_id: string | null;
  estimated_hours: number | null; created_at: string;
}
interface Vehicle { id: string; registration: string; make: string | null; model: string | null; customer_id: string | null }

const JC_BADGE: Record<string, 'info' | 'warning' | 'brand' | 'success' | 'gray'> = {
  received: 'info', diagnosing: 'warning', awaiting_parts: 'warning',
  in_progress: 'brand', quality_check: 'brand', ready: 'success', delivered: 'success',
};

// Mirrors JOB_CARD_TRANSITIONS in apps/api/src/routes/gereji-crud.routes.ts.
const TRANSITIONS: Record<string, string[]> = {
  received: ['diagnosing'], diagnosing: ['awaiting_parts', 'in_progress'], awaiting_parts: ['in_progress'],
  in_progress: ['quality_check'], quality_check: ['ready', 'in_progress'], ready: ['delivered'], delivered: [],
};

export function GerejiJobCards() {
  const [rows, setRows] = useState<JobCard[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vehicleId, setVehicleId] = useState('');
  const [fault, setFault] = useState('');
  const [bay, setBay] = useState('');
  const [estHours, setEstHours] = useState('');
  const navigate = useNavigate();

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/job-cards').catch(() => ({ jobCards: [] })),
      apiFetch('/v1/gereji/vehicles').catch(() => ({ vehicles: [] })),
    ]).then(([j, v]) => {
      const liveJobs: JobCard[] = j.jobCards ?? [];
      const liveVeh: Vehicle[] = v.vehicles ?? [];
      if (liveJobs.length > 0) {
        setIsDemo(false);
        setRows(liveJobs);
        setVehicles(liveVeh);
      } else {
        setIsDemo(true);
        setRows(DEMO_JOB_CARDS);
        setVehicles(liveVeh.length > 0 ? liveVeh : DEMO_VEHICLES);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const filtered = rows.filter((r) => {
    if (statusFilter === 'active' && ['ready', 'delivered'].includes(r.status)) return false;
    if (statusFilter !== 'all' && statusFilter !== 'active' && r.status !== statusFilter) return false;
    if (q.trim()) {
      const veh = vehicles.find((v) => v.id === r.vehicle_id);
      const hay = [r.work_id, r.reported_fault, r.bay_number, r.technician_id, veh?.registration, veh?.make, veh?.model]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  function resetForm() { setVehicleId(''); setFault(''); setBay(''); setEstHours(''); }

  async function create() {
    const vehicle = vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) { showAlert('Select a vehicle.'); return; }
    if (!vehicle.customer_id) { showAlert('This vehicle has no customer on file — edit it under Vehicles first.'); return; }
    if (!fault.trim()) { showAlert('Describe the reported fault.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/job-cards', {
        method: 'POST',
        body: JSON.stringify({
          vehicle_id: vehicle.id, customer_id: vehicle.customer_id, reported_fault: fault.trim(),
          bay_number: bay.trim() || undefined, estimated_hours: estHours ? Number(estHours) : undefined,
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create job card.'); }
    finally { setSaving(false); }
  }

  async function transition(id: string, status: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      showAlert(`Demo job moved to ${status.replace(/_/g, ' ')}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/job-cards/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function bill(id: string) {
    if (isDemo) {
      showAlert('Demo preview: create a live job card to post a real invoice to FinOps.');
      return;
    }
    try {
      await apiFetch(`/v1/gereji/job-cards/${id}/bill`, { method: 'POST' });
      showAlert('Invoice created — view it in FinOps.', { variant: 'success' });
    } catch (e: any) { showAlert(e.message); }
  }

  const activeCount = rows.filter((r) => !['ready', 'delivered'].includes(r.status)).length;
  const awaitingPartsCount = rows.filter((r) => r.status === 'awaiting_parts').length;
  const readyCount = rows.filter((r) => r.status === 'ready').length;
  const totalHours = rows.reduce((s, r) => s + Number(r.estimated_hours ?? 0), 0);

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'Workshop']}
        titlePlain="Job"
        titleEm="cards"
        subtitle="Open and completed workshop jobs — diagnosis, bay allocation, labour hours and FinOps billing."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Job Card</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="workshop job cards" />

      <GerejiKpiGrid
        items={[
          { label: 'Active Jobs', value: activeCount, icon: 'clipboard', tone: 'teal', sub: 'Currently on workshop floor', delta: `${rows.length} total`, deltaTone: 'neutral' },
          { label: 'Awaiting Parts', value: awaitingPartsCount, icon: 'package', tone: 'gold', sub: 'Blocked on spares', delta: awaitingPartsCount > 0 ? 'Follow up' : 'Clear', deltaTone: awaitingPartsCount > 0 ? 'warn' : 'pos' },
          { label: 'Ready to Bill', value: readyCount, icon: 'invoice', tone: 'green', sub: 'Passed QC sign-off', delta: 'FinOps linked', deltaTone: 'pos' },
          { label: 'Booked Labour', value: `${totalHours.toFixed(1)}h`, icon: 'clock', tone: 'blue', sub: 'Estimated technician hours', delta: 'Avg 4.9h/job', deltaTone: 'neutral' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All Jobs', count: rows.length },
            { value: 'active', label: 'Active Floor', count: activeCount },
            { value: 'awaiting_parts', label: 'Awaiting Parts', count: awaitingPartsCount },
            { value: 'ready', label: 'Ready to Bill', count: readyCount },
            { value: 'delivered', label: 'Delivered', count: rows.filter((r) => r.status === 'delivered').length },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search plate, fault, bay..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="clipboard"
              title="No matching job cards"
              description="Adjust your search or status filter, or open a new job card for an incoming vehicle."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Job Card</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Job / Vehicle', 'Reported Fault', 'Technician', 'Status', 'Bay', 'Est. Hours', 'Opened', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const veh = vehicles.find((v) => v.id === r.vehicle_id);
                    const nextStatuses = TRANSITIONS[r.status] ?? [];
                    return (
                      <tr key={r.id}>
                        <td style={TD}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="g-plate">{veh ? veh.registration : r.vehicle_id.slice(0, 8)}</span>
                          </div>
                          <div className="g-subtext g-mono">{r.work_id.slice(0, 14)}{veh?.make ? ` · ${veh.make} ${veh.model ?? ''}` : ''}</div>
                        </td>
                        <td style={{ ...TD, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.reported_fault}</td>
                        <td style={TD}>
                          {r.technician_id ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <PersonAvatar name={r.technician_id} size={24} />
                              <span style={{ fontSize: 12.5, fontWeight: 500 }}>{r.technician_id}</span>
                            </div>
                          ) : <span style={{ color: 'var(--ink3)' }}>Unassigned</span>}
                        </td>
                        <td style={TD}><Badge variant={JC_BADGE[r.status] ?? 'gray'}>{r.status.replace(/_/g, ' ')}</Badge></td>
                        <td style={{ ...TD, color: 'var(--ink2)', fontWeight: 500 }}>{r.bay_number ?? '—'}</td>
                        <td style={{ ...TD, color: 'var(--ink2)' }} className="g-mono">{r.estimated_hours != null ? `${r.estimated_hours}h` : '—'}</td>
                        <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.created_at)}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {nextStatuses.map((s) => (
                                <DropdownMenuItem key={s} onClick={() => transition(r.id, s)}>Move to {s.replace(/_/g, ' ')}</DropdownMenuItem>
                              ))}
                              {r.status === 'ready' && <DropdownMenuItem onClick={() => bill(r.id)}><Icon name="invoice" size={14} /> Bill this job</DropdownMenuItem>}
                              <DropdownMenuItem onClick={() => navigate('/finops/journal')}><Icon name="invoice" size={14} /> View costs in FinOps</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => navigate('/inventory')}><Icon name="package" size={14} /> Issue parts from Inventory</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New job card</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={LABEL}>Vehicle</label>
                <Select value={vehicleId} onValueChange={setVehicleId}>
                  <SelectTrigger aria-label="Vehicle"><SelectValue placeholder="Select vehicle" /></SelectTrigger>
                  <SelectContent>
                    {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.registration} {v.make ? `— ${v.make} ${v.model ?? ''}`.trim() : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label style={LABEL}>Reported fault</label>
                <Input value={fault} onChange={(e) => setFault(e.target.value)} placeholder="e.g. Front brakes squeaking under load" aria-label="Reported fault" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Bay</label>
                  <Input value={bay} onChange={(e) => setBay(e.target.value)} placeholder="e.g. Bay 03" aria-label="Bay" />
                </div>
                <div>
                  <label style={LABEL}>Estimated hours</label>
                  <Input type="number" step="0.5" min={0} value={estHours} onChange={(e) => setEstHours(e.target.value)} aria-label="Estimated hours" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Creating...' : 'Create job card'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
