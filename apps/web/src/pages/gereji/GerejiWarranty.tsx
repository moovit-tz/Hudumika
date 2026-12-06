import { useEffect, useState, useCallback } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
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
import { DEMO_VEHICLES, DEMO_WARRANTY_CLAIMS } from './demoData.js';

interface Claim {
  id: string; claim_number: string; vehicle_id: string; job_card_id: string | null;
  claim_type: string; status: string; description: string;
  claimed_amount: number; approved_amount: number | null; currency: string;
  supplier_name: string | null; warranty_start: string | null; warranty_end: string | null;
  created_at: string;
}
interface Vehicle { id: string; registration: string; make: string | null; model: string | null }

const WC_BADGE: Record<string, 'info' | 'warning' | 'success' | 'brand' | 'error' | 'gray'> = {
  submitted: 'info', under_review: 'warning', approved: 'success',
  partially_approved: 'brand', rejected: 'error', settled: 'gray',
};

export function GerejiWarranty() {
  const [rows, setRows] = useState<Claim[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);

  const [vehicleId, setVehicleId] = useState('');
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [claimType, setClaimType] = useState('both');
  const [supplierName, setSupplierName] = useState('');
  const [wStart, setWStart] = useState('');
  const [wEnd, setWEnd] = useState('');

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/warranty').catch(() => ({ claims: [] })),
      apiFetch('/v1/gereji/vehicles').catch(() => ({ vehicles: [] })),
    ]).then(([w, v]) => {
      const liveClaims: Claim[] = w.claims ?? [];
      const liveVeh: Vehicle[] = v.vehicles ?? [];
      if (liveClaims.length > 0) {
        setIsDemo(false);
        setRows(liveClaims);
        setVehicles(liveVeh);
      } else {
        setIsDemo(true);
        setRows(DEMO_WARRANTY_CLAIMS);
        setVehicles(liveVeh.length > 0 ? liveVeh : DEMO_VEHICLES);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetForm() { setVehicleId(''); setDesc(''); setAmount(''); setClaimType('both'); setSupplierName(''); setWStart(''); setWEnd(''); }

  async function handleCreate() {
    if (!vehicleId) { showAlert('Select a vehicle.'); return; }
    if (!desc.trim()) { showAlert('Description is required.'); return; }
    if (!amount || Number(amount) <= 0) { showAlert('Enter a valid claimed amount.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/warranty', {
        method: 'POST',
        body: JSON.stringify({
          vehicle_id: vehicleId,
          description: desc.trim(),
          claimed_amount: Number(amount),
          claim_type: claimType,
          supplier_name: supplierName || undefined,
          warranty_start: wStart || undefined,
          warranty_end: wEnd || undefined,
        }),
      });
      setShowNew(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create claim.'); }
    finally { setSaving(false); }
  }

  async function review(id: string, status: string, approvedAmount?: number) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status, approved_amount: approvedAmount ?? r.approved_amount } : r)));
      showAlert(`Demo warranty claim moved to ${status.replace(/_/g, ' ')}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/warranty/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(approvedAmount !== undefined ? { approved_amount: approvedAmount } : {}) }),
      });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const filtered = rows.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (q.trim()) {
      const veh = vehicles.find((v) => v.id === r.vehicle_id);
      const hay = [r.claim_number, r.description, r.supplier_name, veh?.registration].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const totalClaimed = rows.reduce((s, r) => s + Number(r.claimed_amount || 0), 0);
  const totalApproved = rows.reduce((s, r) => s + Number(r.approved_amount || 0), 0);
  const openCount = rows.filter((r) => !['settled', 'rejected'].includes(r.status)).length;
  const recoveryPct = totalClaimed > 0 ? Math.round((totalApproved / totalClaimed) * 100) : 0;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'After-Sales']}
        titlePlain="Warranty"
        titleEm="claims"
        subtitle="Parts and labour warranty tracking — supplier claims, approvals and recovery accounting."
        actions={<Button onClick={() => setShowNew(true)}><Icon name="plus" size={14} /> New Claim</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="warranty claims" />

      <GerejiKpiGrid
        items={[
          { label: 'Active Claims', value: openCount, icon: 'shield', tone: 'teal', sub: `${rows.length} total filed`, delta: 'Tracked', deltaTone: 'neutral' },
          { label: 'Total Claimed', value: fmtTzs(totalClaimed), icon: 'fileText', tone: 'blue', sub: 'OEM parts & labour', delta: 'Current cycle', deltaTone: 'neutral' },
          { label: 'Approved Recovery', value: fmtTzs(totalApproved), icon: 'checkCircle', tone: 'green', sub: 'Confirmed supplier credits', delta: `${recoveryPct}% recovery`, deltaTone: 'pos' },
          { label: 'Pending Review', value: rows.filter((r) => ['submitted', 'under_review'].includes(r.status)).length, icon: 'clock', tone: 'gold', sub: 'Awaiting adjudication', delta: 'Action needed', deltaTone: 'warn' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All Claims', count: rows.length },
            { value: 'submitted', label: 'Submitted', count: rows.filter((r) => r.status === 'submitted').length },
            { value: 'under_review', label: 'Under Review', count: rows.filter((r) => r.status === 'under_review').length },
            { value: 'approved', label: 'Approved', count: rows.filter((r) => r.status === 'approved').length },
            { value: 'settled', label: 'Settled', count: rows.filter((r) => r.status === 'settled').length },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search claim #, supplier, plate..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="shield"
              title="No matching warranty claims"
              description="File a new parts or labour warranty claim to track supplier approval and recovery."
              action={<Button size="sm" onClick={() => setShowNew(true)}><Icon name="plus" size={14} /> New Claim</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Claim #', 'Vehicle', 'Supplier & Issue', 'Type', 'Status', 'Claimed', 'Approved', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const veh = vehicles.find((v) => v.id === r.vehicle_id);
                    return (
                      <tr key={r.id}>
                        <td style={{ ...TD, fontWeight: 600 }} className="g-mono">
                          {r.claim_number}
                          <div className="g-subtext">{formatDate(r.created_at)}</div>
                        </td>
                        <td style={TD}>
                          <span className="g-plate">{veh ? veh.registration : r.vehicle_id.slice(0, 8)}</span>
                          {veh?.make && <div className="g-subtext">{veh.make} {veh.model ?? ''}</div>}
                        </td>
                        <td style={{ ...TD, maxWidth: 280 }}>
                          {r.supplier_name && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                              <CompanyAvatar name={r.supplier_name} size={20} />
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{r.supplier_name}</span>
                            </div>
                          )}
                          <div style={{ fontSize: 12.5, color: 'var(--ink2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.description}</div>
                        </td>
                        <td style={TD}><Badge variant="gray">{r.claim_type}</Badge></td>
                        <td style={TD}><Badge variant={WC_BADGE[r.status] ?? 'gray'}>{r.status.replace(/_/g, ' ')}</Badge></td>
                        <td style={TD} className="g-mono">{fmtTzs(r.claimed_amount, r.currency)}</td>
                        <td style={{ ...TD, fontWeight: 600, color: r.approved_amount != null ? 'var(--green)' : 'var(--ink3)' }} className="g-mono">
                          {r.approved_amount != null ? fmtTzs(r.approved_amount, r.currency) : '—'}
                        </td>
                        <td style={{ ...TD, textAlign: 'right' }}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {r.status === 'submitted' && <DropdownMenuItem onClick={() => review(r.id, 'under_review')}>Start review</DropdownMenuItem>}
                              {r.status === 'under_review' && <DropdownMenuItem onClick={() => review(r.id, 'approved', r.claimed_amount)}>Approve (full)</DropdownMenuItem>}
                              {r.status === 'under_review' && <DropdownMenuItem onClick={() => review(r.id, 'partially_approved', Math.round(r.claimed_amount * 0.5))}>Partially approve (50%)</DropdownMenuItem>}
                              {r.status === 'under_review' && <DropdownMenuItem onClick={() => review(r.id, 'rejected')}>Reject</DropdownMenuItem>}
                              {['approved', 'partially_approved'].includes(r.status) && <DropdownMenuItem onClick={() => review(r.id, 'settled')}>Mark settled</DropdownMenuItem>}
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

      <Dialog open={showNew} onOpenChange={(v) => { if (!v) { setShowNew(false); resetForm(); } }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New Warranty Claim</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Vehicle</label>
                <Select value={vehicleId} onValueChange={setVehicleId}>
                  <SelectTrigger aria-label="Vehicle"><SelectValue placeholder="Select vehicle" /></SelectTrigger>
                  <SelectContent>
                    {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.registration} {v.make ? `— ${v.make}` : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label style={LABEL}>Description</label>
                <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Describe the warranty issue..." rows={3} aria-label="Description" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Claimed Amount</label>
                  <Input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" aria-label="Claimed Amount" />
                </div>
                <div>
                  <label style={LABEL}>Claim Type</label>
                  <Select value={claimType} onValueChange={setClaimType}>
                    <SelectTrigger aria-label="Claim Type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="parts">Parts</SelectItem>
                      <SelectItem value="labour">Labour</SelectItem>
                      <SelectItem value="both">Parts &amp; Labour</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label style={LABEL}>Supplier / OEM</label>
                <Input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="e.g. Toyota Tanzania Genuine Parts" aria-label="Supplier" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Warranty Start</label>
                  <DatePicker date={parseDateOnly(wStart) ?? null} onChange={(d) => setWStart(toDateOnlyString(d))} placeholder="Start date" aria-label="Warranty Start" />
                </div>
                <div>
                  <label style={LABEL}>Warranty End</label>
                  <DatePicker date={parseDateOnly(wEnd) ?? null} onChange={(d) => setWEnd(toDateOnlyString(d))} placeholder="End date" aria-label="Warranty End" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowNew(false); resetForm(); }}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving}>{saving ? 'Submitting...' : 'Submit Claim'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
