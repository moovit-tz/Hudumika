import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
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
import { DEMO_ANGA_SUPPLIERS } from './demoData.js';

interface Supplier {
  id: string; name: string; contact_email: string | null; contact_phone: string | null;
  approval_status: string; approval_scope: string | null; certifications?: Certification[];
}
interface Certification { id: string; type: string; reference: string | null; expiry: string | null }

const APPROVAL_BADGE: Record<string, 'gray' | 'success' | 'warning' | 'error'> = {
  pending: 'gray', approved: 'success', suspended: 'warning', rejected: 'error',
};
const TRANSITIONS: Record<string, string[]> = {
  pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved', 'rejected'], rejected: [],
};

export function GerejiAngaSuppliers() {
  const [rows, setRows] = useState<Supplier[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [certs, setCerts] = useState<Certification[]>([]);
  const [certType, setCertType] = useState('');
  const [certRef, setCertRef] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  const reload = useCallback(() => {
    apiFetch('/v1/gereji/anga/suppliers')
      .then((d) => {
        const live: Supplier[] = d.suppliers ?? [];
        if (live.length > 0) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_ANGA_SUPPLIERS);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_ANGA_SUPPLIERS);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const filtered = rows.filter((r) => {
    if (statusFilter !== 'all' && r.approval_status !== statusFilter) return false;
    if (q.trim()) {
      const hay = [r.name, r.contact_email, r.approval_scope].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  function resetForm() { setName(''); setEmail(''); setPhone(''); }

  async function create() {
    if (!name.trim()) { showAlert('Enter the supplier name.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), contact_email: email.trim() || undefined, contact_phone: phone.trim() || undefined }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create supplier.'); }
    finally { setSaving(false); }
  }

  async function setApproval(id: string, approval_status: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, approval_status } : r)));
      showAlert(`Demo vendor status updated to ${approval_status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/suppliers/${id}/approval`, { method: 'PATCH', body: JSON.stringify({ approval_status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function expand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    setCertType(''); setCertRef('');
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setCerts(found?.certifications ?? []);
      return;
    }
    const d = await apiFetch(`/v1/gereji/anga/suppliers/${id}/certifications`).catch(() => ({ certifications: [] }));
    setCerts(d.certifications ?? []);
  }

  async function addCert(supplierId: string) {
    if (!certType.trim()) { showAlert('Enter the certification type.'); return; }
    if (isDemo) {
      setCerts((prev) => [...prev, { id: `demo-sc-${Date.now()}`, type: certType.trim(), reference: certRef.trim() || null, expiry: null }]);
      setCertType(''); setCertRef('');
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/suppliers/${supplierId}/certifications`, { method: 'POST', body: JSON.stringify({ type: certType.trim(), reference: certRef.trim() || undefined }) });
      const d = await apiFetch(`/v1/gereji/anga/suppliers/${supplierId}/certifications`);
      setCerts(d.certifications ?? []);
      setCertType(''); setCertRef('');
    } catch (e: any) { showAlert(e.message || 'Failed to add certification.'); }
  }

  const approvedCount = rows.filter((r) => r.approval_status === 'approved').length;
  const pendingCount = rows.filter((r) => r.approval_status === 'pending').length;
  const suspendedCount = rows.filter((r) => r.approval_status === 'suspended').length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Approved"
        titleEm="vendors"
        subtitle="Approved Vendor List (AVL) — quality audit state machine and ASA-100 / EASA / AS9120 certifications."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Supplier</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="approved aviation vendors" />

      <GerejiKpiGrid
        items={[
          { label: 'Total Vendors', value: rows.length, icon: 'truck', tone: 'teal', sub: 'Synced to Hudumika parties', delta: 'AVL', deltaTone: 'neutral' },
          { label: 'Approved', value: approvedCount, icon: 'checkCircle', tone: 'green', sub: 'Cleared for PO issuance', delta: `${rows.length ? Math.round((approvedCount / rows.length) * 100) : 0}%`, deltaTone: 'pos' },
          { label: 'Pending Audit', value: pendingCount, icon: 'clock', tone: 'gold', sub: 'Awaiting QA review', delta: pendingCount > 0 ? 'Review' : 'Clear', deltaTone: pendingCount > 0 ? 'warn' : 'pos' },
          { label: 'Suspended', value: suspendedCount, icon: 'alertTriangle', tone: 'red', sub: 'Blocked from sourcing', delta: suspendedCount > 0 ? 'Hold' : 'Clean', deltaTone: suspendedCount > 0 ? 'neg' : 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All Vendors', count: rows.length },
            { value: 'approved', label: 'Approved', count: approvedCount },
            { value: 'pending', label: 'Pending', count: pendingCount },
            { value: 'suspended', label: 'Suspended', count: suspendedCount },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search vendor, scope..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="truck"
              title="No matching suppliers"
              description="Register an aviation parts distributor or MRO to manage AVL approval and certifications."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Supplier</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Supplier', 'Contact', 'Approval Scope', 'AVL Status', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s) => {
                    const next = TRANSITIONS[s.approval_status] ?? [];
                    return (
                      <React.Fragment key={s.id}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => expand(s.id)}>
                          <td style={TD}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <CompanyAvatar name={s.name} size={28} />
                              <span style={{ fontWeight: 600 }}>{s.name}</span>
                            </div>
                          </td>
                          <td style={TD}>
                            <div style={{ fontSize: 12.5 }}>{s.contact_email ?? '—'}</div>
                            <div className="g-subtext">{s.contact_phone ?? ''}</div>
                          </td>
                          <td style={{ ...TD, color: 'var(--ink2)' }}>{s.approval_scope ?? 'General spares'}</td>
                          <td style={TD}><Badge variant={APPROVAL_BADGE[s.approval_status] ?? 'gray'}>{s.approval_status}</Badge></td>
                          <td style={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            {next.length > 0 && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {next.map((st) => <DropdownMenuItem key={st} onClick={() => setApproval(s.id, st)}>Set {st}</DropdownMenuItem>)}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </td>
                        </tr>
                        {expanded === s.id && (
                          <tr>
                            <td colSpan={5} style={{ padding: 0 }}>
                              <div className="g-expand-box">
                                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                  Quality Certifications
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                                  {certs.length === 0 ? (
                                    <span style={{ fontSize: 13, color: 'var(--ink3)' }}>No certifications on file.</span>
                                  ) : certs.map((c) => (
                                    <div key={c.id} style={{ padding: '8px 12px', borderRadius: 'var(--r-sm)', background: 'var(--card, #fff)', border: '1px solid var(--border)', fontSize: 12.5 }}>
                                      <strong>{c.type}</strong>
                                      {c.reference && <span className="g-mono" style={{ color: 'var(--ink3)', marginLeft: 8 }}>{c.reference}</span>}
                                      {c.expiry && <span style={{ color: 'var(--ink3)', marginLeft: 8 }}>Exp: {formatDate(c.expiry)}</span>}
                                    </div>
                                  ))}
                                </div>
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                  <Input value={certType} onChange={(e) => setCertType(e.target.value)} placeholder="Type (e.g. ASA-100, AS9120)" style={{ width: 210 }} aria-label="Cert type" />
                                  <Input value={certRef} onChange={(e) => setCertRef(e.target.value)} placeholder="Reference #" style={{ width: 170 }} aria-label="Cert ref" />
                                  <Button size="sm" onClick={() => addCert(s.id)}><Icon name="plus" size={13} /> Add Cert</Button>
                                </div>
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

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New ANGA supplier</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Supplier Name</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. AAR Corp EMEA" aria-label="Supplier Name" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Contact Email</label>
                  <Input value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
                </div>
                <div>
                  <label style={LABEL}>Contact Phone</label>
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Saving...' : 'Create Supplier'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
