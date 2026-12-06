import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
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
  fmtTzs,
} from './shared.js';
import { DEMO_ESTIMATES, DEMO_VEHICLES } from './demoData.js';

interface Estimate {
  id: string; estimate_number: string; vehicle_id: string; customer_id: string | null;
  status: string; labour_total: number; parts_total: number; tax_total: number;
  grand_total: number; currency: string; notes: string | null; job_card_id: string | null;
  created_at: string; lines?: EstimateLine[];
}
interface EstimateLine {
  id: string; line_type: string; description: string; quantity: number;
  unit_price: number; total: number; part_number: string | null;
}
interface Vehicle { id: string; registration: string; make: string | null; model: string | null }
interface DraftLine { line_type: string; description: string; quantity: number; unit_price: number; part_number: string }

const EST_BADGE: Record<string, 'gray' | 'info' | 'success' | 'error' | 'warning' | 'brand'> = {
  draft: 'gray', sent: 'info', approved: 'success', rejected: 'error', expired: 'warning', converted: 'brand',
};
const LINE_TYPES = ['labour', 'part', 'sublet', 'misc'] as const;

export function GerejiEstimates() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Estimate[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [expandedLines, setExpandedLines] = useState<EstimateLine[]>([]);

  const [vehicleId, setVehicleId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ line_type: 'labour', description: '', quantity: 1, unit_price: 0, part_number: '' }]);

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/estimates').catch(() => ({ estimates: [] })),
      apiFetch('/v1/gereji/vehicles').catch(() => ({ vehicles: [] })),
    ]).then(([e, v]) => {
      const liveEst: Estimate[] = e.estimates ?? [];
      const liveVeh: Vehicle[] = v.vehicles ?? [];
      if (liveEst.length > 0) {
        setIsDemo(false);
        setRows(liveEst);
        setVehicles(liveVeh);
      } else {
        setIsDemo(true);
        setRows(DEMO_ESTIMATES);
        setVehicles(liveVeh.length > 0 ? liveVeh : DEMO_VEHICLES);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetForm() { setVehicleId(''); setNotes(''); setLines([{ line_type: 'labour', description: '', quantity: 1, unit_price: 0, part_number: '' }]); }

  async function handleCreate() {
    if (!vehicleId) { showAlert('Select a vehicle.'); return; }
    if (lines.some((l) => !l.description.trim())) { showAlert('Every line needs a description.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/estimates', {
        method: 'POST',
        body: JSON.stringify({ vehicle_id: vehicleId, notes: notes || undefined, lines: lines.map((l, i) => ({ ...l, sort_order: i })) }),
      });
      setShowNew(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create estimate.'); }
    finally { setSaving(false); }
  }

  async function transition(id: string, status: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      showAlert(`Demo estimate marked as ${status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/estimates/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function convert(id: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'converted', job_card_id: 'demo-jc-new' } : r)));
      showAlert('Demo estimate converted to Job Card.', { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/estimates/${id}/convert`, { method: 'POST' });
      showAlert('Job card created — view it in the Job Cards page.', { variant: 'success' });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function handleExpand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setExpandedLines(found?.lines ?? []);
      return;
    }
    try {
      const d = await apiFetch(`/v1/gereji/estimates/${id}`);
      setExpandedLines(d.lines ?? []);
    } catch { setExpandedLines([]); }
  }

  function updateLine(idx: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  const labourTotal = lines.reduce((s, l) => s + (l.line_type === 'labour' ? l.quantity * l.unit_price : 0), 0);
  const partsTotal = lines.reduce((s, l) => s + (l.line_type !== 'labour' ? l.quantity * l.unit_price : 0), 0);
  const tax = (labourTotal + partsTotal) * 0.18;
  const grand = labourTotal + partsTotal + tax;

  const filtered = rows.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (q.trim()) {
      const veh = vehicles.find((v) => v.id === r.vehicle_id);
      const hay = [r.estimate_number, veh?.registration, veh?.make, r.notes].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const totalQuoted = rows.reduce((s, r) => s + Number(r.grand_total || 0), 0);
  const approvedValue = rows.filter((r) => ['approved', 'converted'].includes(r.status)).reduce((s, r) => s + Number(r.grand_total || 0), 0);
  const awaitingCount = rows.filter((r) => r.status === 'sent').length;
  const conversionRate = rows.length ? Math.round((rows.filter((r) => ['approved', 'converted'].includes(r.status)).length / rows.length) * 100) : 0;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'Sales']}
        titlePlain="Repair"
        titleEm="estimates"
        subtitle="Quoted repairs awaiting customer sign-off — labour, parts, 18% VAT and one-click job card conversion."
        actions={<Button onClick={() => setShowNew(true)}><Icon name="plus" size={14} /> New Estimate</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="repair estimates" />

      <GerejiKpiGrid
        items={[
          { label: 'Total Quoted', value: fmtTzs(totalQuoted), icon: 'fileText', tone: 'teal', sub: `${rows.length} estimates`, delta: 'Incl. 18% VAT', deltaTone: 'neutral' },
          { label: 'Approved & Converted', value: fmtTzs(approvedValue), icon: 'checkCircle', tone: 'green', sub: 'Ready for workshop billing', delta: `${conversionRate}% win rate`, deltaTone: 'pos' },
          { label: 'Awaiting Approval', value: awaitingCount, icon: 'clock', tone: 'gold', sub: 'Sent to customer', delta: awaitingCount > 0 ? 'Pending' : 'Clear', deltaTone: awaitingCount > 0 ? 'warn' : 'pos' },
          { label: 'Converted to Jobs', value: rows.filter((r) => r.status === 'converted').length, icon: 'clipboard', tone: 'blue', sub: 'Active in Job Cards', delta: 'FinOps synced', deltaTone: 'neutral' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All', count: rows.length },
            { value: 'draft', label: 'Draft', count: rows.filter((r) => r.status === 'draft').length },
            { value: 'sent', label: 'Sent', count: awaitingCount },
            { value: 'approved', label: 'Approved', count: rows.filter((r) => r.status === 'approved').length },
            { value: 'converted', label: 'Converted', count: rows.filter((r) => r.status === 'converted').length },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search estimate #, plate..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="fileText"
              title="No matching estimates"
              description="Create a repair estimate with labour and spare part lines to quote your customer."
              action={<Button size="sm" onClick={() => setShowNew(true)}><Icon name="plus" size={14} /> New Estimate</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Estimate #', 'Vehicle', 'Labour / Parts', 'Status', 'Grand Total', 'Created', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const veh = vehicles.find((v) => v.id === r.vehicle_id);
                    return (
                      <React.Fragment key={r.id}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => handleExpand(r.id)}>
                          <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{r.estimate_number}</td>
                          <td style={TD}>
                            <span className="g-plate">{veh ? veh.registration : r.vehicle_id.slice(0, 8)}</span>
                            {veh?.make && <div className="g-subtext">{veh.make} {veh.model ?? ''}</div>}
                          </td>
                          <td style={{ ...TD, fontSize: 12, color: 'var(--ink3)' }} className="g-mono">
                            L: {Number(r.labour_total).toLocaleString()} · P: {Number(r.parts_total).toLocaleString()}
                          </td>
                          <td style={TD}><Badge variant={EST_BADGE[r.status] ?? 'gray'}>{r.status}</Badge></td>
                          <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{fmtTzs(r.grand_total, r.currency)}</td>
                          <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.created_at)}</td>
                          <td style={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {r.status === 'draft' && <DropdownMenuItem onClick={() => transition(r.id, 'sent')}>Send to customer</DropdownMenuItem>}
                                {r.status === 'sent' && <DropdownMenuItem onClick={() => transition(r.id, 'approved')}>Approve</DropdownMenuItem>}
                                {r.status === 'sent' && <DropdownMenuItem onClick={() => transition(r.id, 'rejected')}>Reject</DropdownMenuItem>}
                                {r.status === 'approved' && !r.job_card_id && <DropdownMenuItem onClick={() => convert(r.id)}>Convert to Job Card</DropdownMenuItem>}
                                {r.job_card_id && <DropdownMenuItem onClick={() => navigate('/gereji/job-cards')}>View Job Card</DropdownMenuItem>}
                                {r.job_card_id && <DropdownMenuItem onClick={() => navigate('/finops/journal')}>View costs in FinOps</DropdownMenuItem>}
                                {['rejected', 'expired'].includes(r.status) && <DropdownMenuItem onClick={() => transition(r.id, 'draft')}>Revert to draft</DropdownMenuItem>}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </td>
                        </tr>
                        {expanded === r.id && (
                          <tr>
                            <td colSpan={7} style={{ padding: 0 }}>
                              <div className="g-expand-box">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                    Line Items Breakdown
                                  </span>
                                  {r.notes && <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{r.notes}</span>}
                                </div>
                                {expandedLines.length === 0 ? (
                                  <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No line items recorded.</div>
                                ) : (
                                  <table className="g-table" style={{ background: 'var(--card, #fff)', borderRadius: 'var(--r-sm)', overflow: 'hidden', border: '1px solid var(--border)' }}>
                                    <thead>
                                      <tr>
                                        {['Type', 'Description', 'Part #', 'Qty', 'Unit Price', 'Total'].map((h) => (
                                          <th key={h} style={{ ...TH, fontSize: 10.5, padding: '8px 12px' }}>{h}</th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {expandedLines.map((l) => (
                                        <tr key={l.id}>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)' }}><Badge variant={l.line_type === 'labour' ? 'brand' : 'gray'}>{l.line_type}</Badge></td>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', color: 'var(--ink)' }}>{l.description}</td>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', color: 'var(--ink3)' }} className="g-mono">{l.part_number ?? '—'}</td>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', color: 'var(--ink3)' }} className="g-mono">{l.quantity}</td>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', color: 'var(--ink3)' }} className="g-mono">{Number(l.unit_price).toLocaleString()}</td>
                                          <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', fontWeight: 600 }} className="g-mono">{Number(l.total).toLocaleString()}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={showNew} onOpenChange={(v) => { if (!v) { setShowNew(false); resetForm(); } }}>
        <DialogContent size="lg">
          <DialogHeader><DialogTitle>New Repair Estimate</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Vehicle</label>
                <Select value={vehicleId} onValueChange={setVehicleId}>
                  <SelectTrigger aria-label="Vehicle"><SelectValue placeholder="Select vehicle" /></SelectTrigger>
                  <SelectContent>
                    {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.registration} {v.make ? `— ${v.make} ${v.model ?? ''}` : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ ...LABEL, marginBottom: 0 }}>Line Items</label>
                  <Button variant="ghost" size="sm" onClick={() => setLines((prev) => [...prev, { line_type: 'part', description: '', quantity: 1, unit_price: 0, part_number: '' }])}>
                    <Icon name="plus" size={12} /> Add Line
                  </Button>
                </div>
                {lines.map((l, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 70px 110px 32px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
                    <Select value={l.line_type} onValueChange={(v) => updateLine(idx, { line_type: v })}>
                      <SelectTrigger aria-label="Line type"><SelectValue /></SelectTrigger>
                      <SelectContent>{LINE_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input value={l.description} onChange={(e) => updateLine(idx, { description: e.target.value })} placeholder="Description" aria-label="Description" />
                    <Input type="number" min={1} value={l.quantity} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) || 1 })} aria-label="Qty" />
                    <Input type="number" min={0} value={l.unit_price} onChange={(e) => updateLine(idx, { unit_price: Number(e.target.value) || 0 })} placeholder="Price" aria-label="Unit price" />
                    {lines.length > 1 ? (
                      <Button variant="ghost" size="icon" aria-label="Remove line" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}><Icon name="x" size={14} /></Button>
                    ) : <span />}
                  </div>
                ))}
              </div>
              <div style={{ padding: '12px 16px', background: 'var(--card-sunken, var(--bg))', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>Labour: <strong className="g-mono">{labourTotal.toLocaleString()}</strong> · Parts: <strong className="g-mono">{partsTotal.toLocaleString()}</strong> · VAT 18%: <strong className="g-mono">{Math.round(tax).toLocaleString()}</strong></span>
                <span style={{ fontWeight: 700, color: 'var(--teal)' }} className="g-mono">Total: {Math.round(grand).toLocaleString()} TZS</span>
              </div>
              <div>
                <label style={LABEL}>Notes</label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Optional notes for the customer..." aria-label="Notes" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowNew(false); resetForm(); }}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving}>{saving ? 'Saving...' : 'Create Estimate'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
