import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../components/ui/dropdown-menu.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiFilterPills,
  GerejiKpiGrid,
  GerejiProgressBar,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_ANGA_AOG_CASES, DEMO_ANGA_CUSTOMERS } from './demoData.js';

interface Sla { pausedMs: number; elapsedMs: number; remainingMs: number; breached: boolean }
interface AogCase {
  id: string; customer_id: string | null; aircraft_reg: string | null; criticality: string;
  current_milestone: string; opened_at: string; target_resolution_at: string | null; sla: Sla | null;
}
interface Customer { id: string; name: string }

const MILESTONES = ['REQUEST_RECEIVED', 'PART_LOCATED', 'QUOTE_ISSUED', 'CUSTOMER_APPROVED', 'PO_PLACED', 'COLLECTED', 'IN_FLIGHT', 'LANDED', 'CUSTOMS_CLEARED', 'DELIVERED'];
const PAUSE_REASONS = ['AWAITING_CUSTOMER', 'PUBLIC_HOLIDAY', 'CARRIER_DELAY', 'CUSTOMS_QUERY'] as const;
const CRITICALITY_BADGE: Record<string, 'gray' | 'warning' | 'error'> = { low: 'gray', medium: 'gray', high: 'warning', critical: 'error' };

function formatDuration(ms: number): string {
  const sign = ms < 0 ? '-' : '';
  const abs = Math.abs(ms);
  const hours = Math.floor(abs / 3600_000);
  const mins = Math.floor((abs % 3600_000) / 60_000);
  return `${sign}${hours}h ${mins}m`;
}

export function GerejiAngaAog() {
  const [rows, setRows] = useState<AogCase[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [critFilter, setCritFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pauseDialog, setPauseDialog] = useState<string | null>(null);
  const [pauseReason, setPauseReason] = useState<string>(PAUSE_REASONS[0]);

  const [customerId, setCustomerId] = useState('');
  const [aircraftReg, setAircraftReg] = useState('');
  const [criticality, setCriticality] = useState('high');
  const [targetHours, setTargetHours] = useState('24');
  const [notes, setNotes] = useState('');

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/anga/aog-cases').catch(() => ({ cases: [] })),
      apiFetch('/v1/gereji/anga/customers').catch(() => ({ customers: [] })),
    ]).then(([a, c]) => {
      const liveCases: AogCase[] = a.cases ?? [];
      const liveCust: Customer[] = c.customers ?? [];
      if (liveCases.length > 0) {
        setIsDemo(false);
        setRows(liveCases);
        setCustomers(liveCust);
      } else {
        setIsDemo(true);
        setRows(DEMO_ANGA_AOG_CASES);
        setCustomers(liveCust.length > 0 ? liveCust : DEMO_ANGA_CUSTOMERS);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
    const interval = setInterval(reload, 30_000);
    return () => clearInterval(interval);
  }, [reload]);

  function resetForm() { setCustomerId(''); setAircraftReg(''); setCriticality('high'); setTargetHours('24'); setNotes(''); }

  async function create() {
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/aog-cases', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: customerId || undefined, aircraft_reg: aircraftReg.trim() || undefined, criticality,
          target_resolution_at: targetHours ? new Date(Date.now() + Number(targetHours) * 3600_000).toISOString() : undefined,
          notes: notes.trim() || undefined,
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to open AOG case.'); }
    finally { setSaving(false); }
  }

  async function advance(id: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => {
        if (r.id !== id) return r;
        const idx = MILESTONES.indexOf(r.current_milestone);
        if (idx < 0 || idx >= MILESTONES.length - 1) return r;
        return { ...r, current_milestone: MILESTONES[idx + 1] };
      }));
      showAlert('Demo AOG case advanced to next milestone.', { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/aog-cases/${id}/advance`, { method: 'POST' });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function pause(id: string) {
    if (isDemo) {
      setPauseDialog(null);
      showAlert(`Demo SLA clock paused (${pauseReason.replace(/_/g, ' ')}).`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/aog-cases/${id}/pause`, { method: 'POST', body: JSON.stringify({ reason: pauseReason }) });
      setPauseDialog(null);
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function resume(id: string) {
    if (isDemo) {
      showAlert('Demo SLA clock resumed.', { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/aog-cases/${id}/resume`, { method: 'POST' });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const filtered = rows.filter((r) => {
    if (critFilter === 'active') return r.current_milestone !== 'DELIVERED';
    if (critFilter === 'breached') return Boolean(r.sla?.breached && r.current_milestone !== 'DELIVERED');
    if (critFilter !== 'all') return r.criticality === critFilter;
    return true;
  });

  const activeCases = rows.filter((r) => r.current_milestone !== 'DELIVERED');
  const breachedCount = activeCases.filter((r) => r.sla?.breached).length;
  const criticalCount = activeCases.filter((r) => r.criticality === 'critical').length;
  const deliveredCount = rows.filter((r) => r.current_milestone === 'DELIVERED').length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="AOG"
        titleEm="desk"
        subtitle="Aircraft-on-Ground rapid dispatch — 10-step milestone chain and pause-aware SLA clocks."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> Open AOG Case</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="AOG dispatch cases" />

      <GerejiKpiGrid
        items={[
          { label: 'Active AOG Cases', value: activeCases.length, icon: 'alertTriangle', tone: 'teal', sub: 'Live 30s SLA polling', delta: `${criticalCount} critical`, deltaTone: criticalCount > 0 ? 'neg' : 'pos' },
          { label: 'SLA Breached', value: breachedCount, icon: 'clock', tone: 'red', sub: 'Past target resolution', delta: breachedCount > 0 ? 'Escalate' : 'On track', deltaTone: breachedCount > 0 ? 'neg' : 'pos' },
          { label: 'Delivered (Cycle)', value: deliveredCount, icon: 'checkCircle', tone: 'green', sub: '10/10 milestones complete', delta: 'Closed cleanly', deltaTone: 'pos' },
          { label: 'Operators Covered', value: customers.length, icon: 'users', tone: 'blue', sub: 'Active AOG retainers', delta: '24/7 Desk', deltaTone: 'neutral' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={critFilter}
          onChange={setCritFilter}
          options={[
            { value: 'all', label: 'All Cases', count: rows.length },
            { value: 'active', label: 'Active', count: activeCases.length },
            { value: 'critical', label: 'Critical', count: rows.filter((r) => r.criticality === 'critical').length },
            { value: 'breached', label: 'SLA Breached', count: breachedCount },
          ]}
        />
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="alertTriangle"
              title="No matching AOG cases"
              description="Open an AOG case to track milestones from request intake through customs clearance and delivery."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> Open AOG Case</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Tail & Operator', 'Criticality', 'Milestone Progress (10 Steps)', 'SLA Countdown', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => {
                    const cust = customers.find((x) => x.id === c.customer_id);
                    const stepIdx = MILESTONES.indexOf(c.current_milestone);
                    const stepNum = stepIdx >= 0 ? stepIdx + 1 : 1;
                    const isTerminal = c.current_milestone === 'DELIVERED';
                    return (
                      <tr key={c.id}>
                        <td style={TD}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {cust && <CompanyAvatar name={cust.name} size={28} />}
                            <div>
                              <span className="g-plate">{c.aircraft_reg ?? 'TBD'}</span>
                              <div className="g-subtext">{cust ? cust.name : 'Unassigned operator'}</div>
                            </div>
                          </div>
                        </td>
                        <td style={TD}>
                          <Badge variant={CRITICALITY_BADGE[c.criticality] ?? 'gray'}>{c.criticality}</Badge>
                        </td>
                        <td style={{ ...TD, minWidth: 240 }}>
                          <GerejiProgressBar
                            label={c.current_milestone.replace(/_/g, ' ')}
                            valueText={`Step ${stepNum} / ${MILESTONES.length}`}
                            percent={(stepNum / MILESTONES.length) * 100}
                            color={isTerminal ? 'var(--green)' : c.sla?.breached ? 'var(--red)' : 'var(--teal)'}
                          />
                        </td>
                        <td style={TD}>
                          {isTerminal ? (
                            <Badge variant="success">Delivered</Badge>
                          ) : c.sla ? (
                            <Badge variant={c.sla.breached ? 'error' : 'info'}>
                              <span className="g-mono">
                                {c.sla.breached ? `Breached ${formatDuration(Math.abs(c.sla.remainingMs))}` : `${formatDuration(c.sla.remainingMs)} left`}
                              </span>
                            </Badge>
                          ) : <span style={{ color: 'var(--ink3)' }}>No SLA</span>}
                        </td>
                        <td style={{ ...TD, textAlign: 'right' }}>
                          {!isTerminal && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="Case actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => advance(c.id)}>Advance to {MILESTONES[stepIdx + 1]?.replace(/_/g, ' ')}</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setPauseDialog(c.id)}>Pause SLA clock</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => resume(c.id)}>Resume SLA clock</DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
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
          <DialogHeader><DialogTitle>Open AOG case</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Customer / Operator</label>
                <Select value={customerId} onValueChange={setCustomerId}>
                  <SelectTrigger aria-label="Customer"><SelectValue placeholder="Select operator" /></SelectTrigger>
                  <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Aircraft Registration</label>
                  <Input value={aircraftReg} onChange={(e) => setAircraftReg(e.target.value)} placeholder="e.g. 5H-TCF" aria-label="Aircraft Registration" />
                </div>
                <div>
                  <label style={LABEL}>Criticality</label>
                  <Select value={criticality} onValueChange={setCriticality}>
                    <SelectTrigger aria-label="Criticality"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="critical">Critical</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label style={LABEL}>Target Resolution (Hours from now)</label>
                <Input type="number" min={1} value={targetHours} onChange={(e) => setTargetHours(e.target.value)} aria-label="Target Hours" />
              </div>
              <div>
                <label style={LABEL}>Notes</label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Part needed, station, flight impact..." aria-label="Notes" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Opening...' : 'Open AOG Case'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(pauseDialog)} onOpenChange={(v) => { if (!v) setPauseDialog(null); }}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>Pause SLA clock</DialogTitle></DialogHeader>
          <DialogBody>
            <label style={LABEL}>Pause Reason</label>
            <Select value={pauseReason} onValueChange={setPauseReason}>
              <SelectTrigger aria-label="Pause reason"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAUSE_REASONS.map((r) => <SelectItem key={r} value={r}>{r.replace(/_/g, ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPauseDialog(null)}>Cancel</Button>
            <Button onClick={() => pauseDialog && pause(pauseDialog)}>Pause clock</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
