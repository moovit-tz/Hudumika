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
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
  fmtMinor,
} from './shared.js';
import { DEMO_ANGA_CUSTOMERS } from './demoData.js';

interface Customer {
  id: string; name: string; email: string | null; phone: string | null; currency: string;
  credit_limit_minor: number | null; payment_terms_days: number | null;
  aircraft?: Aircraft[];
}
interface Aircraft { id: string; registration: string; aircraft_type: string | null; msn: string | null; base: string | null }

export function GerejiAngaCustomers() {
  const [rows, setRows] = useState<Customer[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [aircraft, setAircraft] = useState<Aircraft[]>([]);
  const [newReg, setNewReg] = useState('');
  const [newType, setNewType] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');

  const reload = useCallback(() => {
    apiFetch('/v1/gereji/anga/customers')
      .then((d) => {
        const live: Customer[] = d.customers ?? [];
        if (live.length > 0) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_ANGA_CUSTOMERS);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_ANGA_CUSTOMERS);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const filtered = q.trim()
    ? rows.filter((r) => [r.name, r.email, r.phone].filter(Boolean).join(' ').toLowerCase().includes(q.toLowerCase()))
    : rows;

  function resetForm() { setName(''); setEmail(''); setPhone(''); setCreditLimit(''); setPaymentTerms(''); }

  async function create() {
    if (!name.trim()) { showAlert('Enter the customer name.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(), email: email.trim() || undefined, phone: phone.trim() || undefined,
          credit_limit_minor: creditLimit ? Math.round(Number(creditLimit) * 100) : undefined,
          payment_terms_days: paymentTerms ? Number(paymentTerms) : undefined,
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create customer.'); }
    finally { setSaving(false); }
  }

  async function expand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    setNewReg(''); setNewType('');
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setAircraft(found?.aircraft ?? []);
      return;
    }
    const d = await apiFetch(`/v1/gereji/anga/customers/${id}/aircraft`).catch(() => ({ aircraft: [] }));
    setAircraft(d.aircraft ?? []);
  }

  async function addAircraft(customerId: string) {
    if (!newReg.trim()) { showAlert('Enter the tail registration.'); return; }
    if (isDemo) {
      const added: Aircraft = { id: `demo-ac-${Date.now()}`, registration: newReg.trim().toUpperCase(), aircraft_type: newType.trim() || null, msn: null, base: 'HTDA' };
      setAircraft((prev) => [...prev, added]);
      setNewReg(''); setNewType('');
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/customers/${customerId}/aircraft`, {
        method: 'POST', body: JSON.stringify({ registration: newReg.trim(), aircraft_type: newType.trim() || undefined }),
      });
      const d = await apiFetch(`/v1/gereji/anga/customers/${customerId}/aircraft`);
      setAircraft(d.aircraft ?? []);
      setNewReg(''); setNewType('');
    } catch (e: any) { showAlert(e.message || 'Failed to add aircraft.'); }
  }

  const totalCredit = rows.reduce((s, r) => s + Number(r.credit_limit_minor ?? 0), 0);
  const avgTerms = rows.length ? Math.round(rows.reduce((s, r) => s + Number(r.payment_terms_days ?? 0), 0) / rows.length) : 0;
  const totalDemoTails = rows.reduce((s, r) => s + (r.aircraft?.length ?? 0), 0);

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Customers"
        titleEm="fleet"
        subtitle="Airline and charter operators — credit limits, payment terms and expandable tail-number fleets."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Customer</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="airline operators & aircraft fleets" />

      <GerejiKpiGrid
        items={[
          { label: 'Operators', value: rows.length, icon: 'users', tone: 'teal', sub: 'Synced to Hudumika parties', delta: 'Active', deltaTone: 'pos' },
          { label: 'Credit Facility', value: fmtMinor(totalCredit, 'USD'), icon: 'invoice', tone: 'blue', sub: 'Approved operator limits', delta: 'Managed', deltaTone: 'neutral' },
          { label: 'Avg Payment Terms', value: `${avgTerms} days`, icon: 'calendar', tone: 'gold', sub: 'Net settlement window', delta: 'Standard', deltaTone: 'neutral' },
          { label: 'Tracked Aircraft', value: isDemo ? totalDemoTails : 'Click row', icon: 'compass', tone: 'green', sub: 'Expand operator for tails', delta: '5H- registry', deltaTone: 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <div style={{ minWidth: 280, flex: '0 1 360px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search operator name, email..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="users"
              title="No matching operators"
              description="Add an airline or charter operator to manage their credit terms and aircraft fleet."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Customer</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Operator', 'Contact', 'Credit Limit', 'Payment Terms', 'Fleet'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => (
                    <React.Fragment key={c.id}>
                      <tr style={{ cursor: 'pointer' }} onClick={() => expand(c.id)}>
                        <td style={TD}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <CompanyAvatar name={c.name} size={28} />
                            <div>
                              <div style={{ fontWeight: 600 }}>{c.name}</div>
                              <div className="g-subtext">{c.currency} Account</div>
                            </div>
                          </div>
                        </td>
                        <td style={TD}>
                          <div style={{ fontSize: 12.5 }}>{c.email ?? '—'}</div>
                          <div className="g-subtext">{c.phone ?? ''}</div>
                        </td>
                        <td style={{ ...TD, fontWeight: 600 }} className="g-mono">
                          {c.credit_limit_minor != null ? fmtMinor(c.credit_limit_minor, c.currency) : '—'}
                        </td>
                        <td style={TD}>
                          {c.payment_terms_days != null ? <Badge variant="gray">Net {c.payment_terms_days}d</Badge> : '—'}
                        </td>
                        <td style={TD}>
                          <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); expand(c.id); }}>
                            {expanded === c.id ? 'Hide fleet' : `View fleet${c.aircraft ? ` (${c.aircraft.length})` : ''}`}
                          </Button>
                        </td>
                      </tr>
                      {expanded === c.id && (
                        <tr>
                          <td colSpan={5} style={{ padding: 0 }}>
                            <div className="g-expand-box">
                              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                Registered Aircraft Fleet
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                                {aircraft.length === 0 ? (
                                  <span style={{ fontSize: 13, color: 'var(--ink3)' }}>No aircraft registered for this operator yet.</span>
                                ) : aircraft.map((ac) => (
                                  <div key={ac.id} style={{ padding: '10px 14px', borderRadius: 'var(--r-sm)', background: 'var(--card, #fff)', border: '1px solid var(--border)', minWidth: 210 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                      <span className="g-plate">{ac.registration}</span>
                                      {ac.msn && <span className="g-mono" style={{ fontSize: 11, color: 'var(--ink3)' }}>MSN {ac.msn}</span>}
                                    </div>
                                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>{ac.aircraft_type ?? 'Aircraft'}</div>
                                    {ac.base && <div className="g-subtext">{ac.base}</div>}
                                  </div>
                                ))}
                              </div>
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                                <Input value={newReg} onChange={(e) => setNewReg(e.target.value)} placeholder="Tail reg (e.g. 5H-TCJ)" style={{ width: 170 }} aria-label="Tail registration" />
                                <Input value={newType} onChange={(e) => setNewType(e.target.value)} placeholder="Type (e.g. ATR 72-600)" style={{ width: 200 }} aria-label="Aircraft type" />
                                <Button size="sm" onClick={() => addAircraft(c.id)}><Icon name="plus" size={13} /> Add Aircraft</Button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New ANGA customer</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Operator Name</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Air Tanzania Company Ltd" aria-label="Operator Name" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Email</label>
                  <Input value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
                </div>
                <div>
                  <label style={LABEL}>Phone</label>
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
                </div>
                <div>
                  <label style={LABEL}>Credit Limit (USD)</label>
                  <Input type="number" min={0} value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} aria-label="Credit Limit" />
                </div>
                <div>
                  <label style={LABEL}>Payment Terms (Days)</label>
                  <Input type="number" min={0} value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} aria-label="Payment Terms" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Saving...' : 'Create Customer'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
