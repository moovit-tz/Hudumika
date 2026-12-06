import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../components/ui/dropdown-menu.js';
import { EntityPicker, type PickerItem } from '../../components/EntityPicker.js';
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
import {
  DEMO_INSURANCE_CLAIMS,
  DEMO_INSURANCE_POLICIES,
  DEMO_VEHICLES,
} from './demoData.js';

interface Policy {
  id: string; policy_number: string; holder_name: string; coverage_start: string; coverage_end: string;
  sum_insured: number; premium_amount: number; currency: string; status: string; created_at: string;
  vehicle_reg?: string; insurer?: string;
}
interface Claim {
  id: string; policy_id: string; claim_number: string; incident_date: string; description: string;
  claim_amount: number; approved_amount: number | null; status: string; created_at: string;
}
interface Vehicle { id: string; registration: string; make: string | null; customer_id: string | null }

const POLICY_BADGE: Record<string, 'gray' | 'success' | 'warning' | 'error' | 'brand'> = {
  draft: 'gray', active: 'success', lapsed: 'warning', cancelled: 'error', expired: 'error', claimed: 'brand',
};
const CLAIM_BADGE: Record<string, 'info' | 'warning' | 'success' | 'error' | 'gray'> = {
  reported: 'info', investigating: 'warning', approved: 'success', denied: 'error', settled: 'gray', closed: 'gray',
};
const CLAIM_TRANSITIONS: Record<string, string[]> = {
  reported: ['investigating', 'denied'], investigating: ['approved', 'denied'],
  approved: ['settled'], denied: ['closed'], settled: ['closed'], closed: [],
};

export function GerejiInsurance() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('policies');
  const [showNewPolicy, setShowNewPolicy] = useState(false);
  const [showNewClaim, setShowNewClaim] = useState(false);
  const [saving, setSaving] = useState(false);

  const [vehicleId, setVehicleId] = useState('');
  const [customer, setCustomer] = useState<PickerItem | null>(null);
  const [policyNumber, setPolicyNumber] = useState('');
  const [holderName, setHolderName] = useState('');
  const [coverageStart, setCoverageStart] = useState('');
  const [coverageEnd, setCoverageEnd] = useState('');
  const [sumInsured, setSumInsured] = useState('');
  const [premium, setPremium] = useState('');

  const [claimPolicyId, setClaimPolicyId] = useState('');
  const [incidentDate, setIncidentDate] = useState('');
  const [claimDesc, setClaimDesc] = useState('');
  const [claimAmount, setClaimAmount] = useState('');

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/insurance/policies').catch(() => ({ policies: [] })),
      apiFetch('/v1/gereji/insurance/claims').catch(() => ({ claims: [] })),
      apiFetch('/v1/gereji/vehicles').catch(() => ({ vehicles: [] })),
    ]).then(([p, c, v]) => {
      const livePol: Policy[] = p.policies ?? [];
      const liveClm: Claim[] = c.claims ?? [];
      const liveVeh: Vehicle[] = v.vehicles ?? [];
      if (livePol.length > 0 || liveClm.length > 0) {
        setIsDemo(false);
        setPolicies(livePol);
        setClaims(liveClm);
        setVehicles(liveVeh);
      } else {
        setIsDemo(true);
        setPolicies(DEMO_INSURANCE_POLICIES);
        setClaims(DEMO_INSURANCE_CLAIMS);
        setVehicles(liveVeh.length > 0 ? liveVeh : DEMO_VEHICLES);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  async function searchCustomers(query: string): Promise<PickerItem[]> {
    const qs = query.trim() ? `?search=${encodeURIComponent(query.trim())}&active=true` : '?active=true';
    const res = await apiFetch(`/v1/customers${qs}`).catch(() => ({ data: [] }));
    const list: any[] = Array.isArray(res) ? res : (res.data ?? []);
    return list.slice(0, 25).map((c) => ({ id: c.id, label: c.name, sublabel: c.email || c.phone || undefined, avatarUserId: c.id, avatarKind: 'customers' as const, avatarType: 'company' as const }));
  }

  function resetPolicyForm() {
    setVehicleId(''); setCustomer(null); setPolicyNumber(''); setHolderName('');
    setCoverageStart(''); setCoverageEnd(''); setSumInsured(''); setPremium('');
  }
  function resetClaimForm() { setClaimPolicyId(''); setIncidentDate(''); setClaimDesc(''); setClaimAmount(''); }

  async function createPolicy() {
    if (!vehicleId) { showAlert('Select a vehicle.'); return; }
    if (!customer) { showAlert('Select the policy holder (customer).'); return; }
    if (!policyNumber.trim() || !holderName.trim() || !coverageStart || !coverageEnd) { showAlert('Fill in the policy number, holder name and coverage dates.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/insurance/policies', {
        method: 'POST',
        body: JSON.stringify({
          vehicle_id: vehicleId, customer_id: customer.id, policy_number: policyNumber.trim(),
          holder_name: holderName.trim(), coverage_start: coverageStart, coverage_end: coverageEnd,
          sum_insured: Number(sumInsured) || 0, premium_amount: Number(premium) || 0,
        }),
      });
      setShowNewPolicy(false);
      resetPolicyForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create policy.'); }
    finally { setSaving(false); }
  }

  async function createClaim() {
    if (!claimPolicyId) { showAlert('Select a policy.'); return; }
    if (!incidentDate) { showAlert('Enter the incident date.'); return; }
    if (!claimDesc.trim()) { showAlert('Describe the incident.'); return; }
    if (!claimAmount || Number(claimAmount) <= 0) { showAlert('Enter a valid claim amount.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/insurance/claims', {
        method: 'POST',
        body: JSON.stringify({ policy_id: claimPolicyId, incident_date: incidentDate, description: claimDesc.trim(), claim_amount: Number(claimAmount) }),
      });
      setShowNewClaim(false);
      resetClaimForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create claim.'); }
    finally { setSaving(false); }
  }

  async function reviewClaim(id: string, status: string, approvedAmount?: number) {
    if (isDemo) {
      setClaims((prev) => prev.map((c) => (c.id === id ? { ...c, status, approved_amount: approvedAmount ?? c.approved_amount } : c)));
      showAlert(`Demo insurance claim updated to ${status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/insurance/claims/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(approvedAmount !== undefined ? { approved_amount: approvedAmount } : {}) }),
      });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const activePolicies = policies.filter((p) => ['active', 'claimed'].includes(p.status)).length;
  const totalSumInsured = policies.reduce((s, p) => s + Number(p.sum_insured || 0), 0);
  const openClaims = claims.filter((c) => !['settled', 'closed', 'denied'].includes(c.status)).length;
  const settledValue = claims.filter((c) => ['approved', 'settled'].includes(c.status)).reduce((s, c) => s + Number(c.approved_amount ?? c.claim_amount ?? 0), 0);

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'After-Sales']}
        titlePlain="Motor"
        titleEm="insurance"
        subtitle="Comprehensive fleet policies, accident claim adjudication, premiums and insurer settlements."
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="outline" onClick={() => setShowNewClaim(true)}><Icon name="plus" size={14} /> New Claim</Button>
            <Button onClick={() => setShowNewPolicy(true)}><Icon name="plus" size={14} /> New Policy</Button>
          </div>
        }
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="motor insurance policies & claims" />

      <GerejiKpiGrid
        items={[
          { label: 'Active Policies', value: activePolicies, icon: 'shield', tone: 'teal', sub: `${policies.length} total on file`, delta: `${policies.filter((p) => p.status === 'lapsed').length} lapsed`, deltaTone: policies.some((p) => p.status === 'lapsed') ? 'warn' : 'pos' },
          { label: 'Total Sum Insured', value: fmtTzs(totalSumInsured), icon: 'invoice', tone: 'blue', sub: 'Fleet insured value', delta: 'Comprehensive', deltaTone: 'neutral' },
          { label: 'Open Accident Claims', value: openClaims, icon: 'alertTriangle', tone: 'gold', sub: `${claims.length} total claims`, delta: openClaims > 0 ? 'In progress' : 'Clear', deltaTone: openClaims > 0 ? 'warn' : 'pos' },
          { label: 'Approved / Settled', value: fmtTzs(settledValue), icon: 'checkCircle', tone: 'green', sub: 'Insurer repair payouts', delta: 'FinOps linked', deltaTone: 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'policies', label: 'Motor Policies', count: policies.length },
            { value: 'claims', label: 'Insurance Claims', count: claims.length },
          ]}
        />
      </div>

      {loading ? <SectionLoading /> : activeTab === 'policies' ? (
        <SectionCard title="Motor Insurance Policies">
          {policies.length === 0 ? (
            <GerejiEmptyState
              icon="shield"
              title="No motor policies yet"
              description="Record a comprehensive or third-party motor policy linked to a customer vehicle."
              action={<Button size="sm" onClick={() => setShowNewPolicy(true)}><Icon name="plus" size={14} /> New Policy</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Policy #', 'Policy Holder', 'Coverage Period', 'Sum Insured', 'Premium', 'Status'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {policies.map((p) => (
                    <tr key={p.id}>
                      <td style={TD}>
                        <div style={{ fontWeight: 600 }} className="g-mono">{p.policy_number}</div>
                        {(p.vehicle_reg || p.insurer) && (
                          <div className="g-subtext">{[p.vehicle_reg, p.insurer].filter(Boolean).join(' · ')}</div>
                        )}
                      </td>
                      <td style={TD}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <CompanyAvatar name={p.holder_name} size={24} />
                          <span style={{ fontWeight: 500 }}>{p.holder_name}</span>
                        </div>
                      </td>
                      <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(p.coverage_start)} – {formatDate(p.coverage_end)}</td>
                      <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{fmtTzs(p.sum_insured, p.currency)}</td>
                      <td style={TD} className="g-mono">{fmtTzs(p.premium_amount, p.currency)}</td>
                      <td style={TD}><Badge variant={POLICY_BADGE[p.status] ?? 'gray'}>{p.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : (
        <SectionCard title="Accident & Repair Claims" action={<Button variant="outline" size="sm" onClick={() => setShowNewClaim(true)}><Icon name="plus" size={14} /> New Claim</Button>}>
          {claims.length === 0 ? (
            <GerejiEmptyState
              icon="fileText"
              title="No insurance claims filed"
              description="Open a claim against an active policy to track assessor inspection, approval and settlement."
              action={<Button size="sm" onClick={() => setShowNewClaim(true)}><Icon name="plus" size={14} /> New Claim</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Claim #', 'Policy', 'Incident Date', 'Description', 'Claimed', 'Approved', 'Status', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {claims.map((c) => {
                    const pol = policies.find((p) => p.id === c.policy_id);
                    const next = CLAIM_TRANSITIONS[c.status] ?? [];
                    return (
                      <tr key={c.id}>
                        <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{c.claim_number}</td>
                        <td style={TD}>
                          <div className="g-mono" style={{ fontSize: 12, fontWeight: 600 }}>{pol ? pol.policy_number : c.policy_id.slice(0, 8)}</div>
                          {pol && <div className="g-subtext">{pol.holder_name}</div>}
                        </td>
                        <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(c.incident_date)}</td>
                        <td style={{ ...TD, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.description}</td>
                        <td style={TD} className="g-mono">{fmtTzs(c.claim_amount)}</td>
                        <td style={{ ...TD, fontWeight: 600, color: c.approved_amount != null ? 'var(--green)' : 'var(--ink3)' }} className="g-mono">
                          {c.approved_amount != null ? fmtTzs(c.approved_amount) : '—'}
                        </td>
                        <td style={TD}><Badge variant={CLAIM_BADGE[c.status] ?? 'gray'}>{c.status}</Badge></td>
                        <td style={{ ...TD, textAlign: 'right' }}>
                          {next.length > 0 && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {next.map((s) => (
                                  <DropdownMenuItem key={s} onClick={() => reviewClaim(c.id, s, s === 'approved' ? c.claim_amount : undefined)}>
                                    Move to {s}
                                  </DropdownMenuItem>
                                ))}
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

      <Dialog open={showNewPolicy} onOpenChange={(v) => { setShowNewPolicy(v); if (!v) resetPolicyForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New motor insurance policy</DialogTitle></DialogHeader>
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
              <EntityPicker
                label="Policy Holder (Customer)" value={customer}
                onChange={(item) => { setCustomer(item); if (item && !holderName) setHolderName(item.label); }}
                search={searchCustomers} entityType="customer" placeholder="Search customers..."
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Policy Number</label>
                  <Input value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} placeholder="e.g. JUB-MOT-2026-001" aria-label="Policy Number" />
                </div>
                <div>
                  <label style={LABEL}>Holder Name</label>
                  <Input value={holderName} onChange={(e) => setHolderName(e.target.value)} aria-label="Holder Name" />
                </div>
                <div>
                  <label style={LABEL}>Coverage Start</label>
                  <DatePicker date={parseDateOnly(coverageStart) ?? null} onChange={(d) => setCoverageStart(toDateOnlyString(d))} placeholder="Start date" aria-label="Coverage Start" />
                </div>
                <div>
                  <label style={LABEL}>Coverage End</label>
                  <DatePicker date={parseDateOnly(coverageEnd) ?? null} onChange={(d) => setCoverageEnd(toDateOnlyString(d))} placeholder="End date" aria-label="Coverage End" />
                </div>
                <div>
                  <label style={LABEL}>Sum Insured</label>
                  <Input type="number" min={0} value={sumInsured} onChange={(e) => setSumInsured(e.target.value)} aria-label="Sum Insured" />
                </div>
                <div>
                  <label style={LABEL}>Premium</label>
                  <Input type="number" min={0} value={premium} onChange={(e) => setPremium(e.target.value)} aria-label="Premium" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNewPolicy(false)}>Cancel</Button>
            <Button onClick={createPolicy} disabled={saving}>{saving ? 'Creating...' : 'Create policy'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showNewClaim} onOpenChange={(v) => { setShowNewClaim(v); if (!v) resetClaimForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New insurance claim</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Policy</label>
                <Select value={claimPolicyId} onValueChange={setClaimPolicyId}>
                  <SelectTrigger aria-label="Policy"><SelectValue placeholder="Select policy" /></SelectTrigger>
                  <SelectContent>
                    {policies.map((p) => <SelectItem key={p.id} value={p.id}>{p.policy_number} — {p.holder_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Incident Date</label>
                  <DatePicker date={parseDateOnly(incidentDate) ?? null} onChange={(d) => setIncidentDate(toDateOnlyString(d))} placeholder="Incident date" aria-label="Incident Date" />
                </div>
                <div>
                  <label style={LABEL}>Claim Amount</label>
                  <Input type="number" min={0} value={claimAmount} onChange={(e) => setClaimAmount(e.target.value)} aria-label="Claim Amount" />
                </div>
              </div>
              <div>
                <label style={LABEL}>Incident Description</label>
                <Input value={claimDesc} onChange={(e) => setClaimDesc(e.target.value)} placeholder="Describe the damage or incident..." aria-label="Incident Description" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNewClaim(false)}>Cancel</Button>
            <Button onClick={createClaim} disabled={saving}>{saving ? 'Filing...' : 'File claim'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
