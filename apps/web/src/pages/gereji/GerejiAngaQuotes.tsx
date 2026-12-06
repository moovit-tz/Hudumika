import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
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
  fmtMinor,
} from './shared.js';
import { DEMO_ANGA_CUSTOMERS, DEMO_ANGA_QUOTES, DEMO_ANGA_RFQS } from './demoData.js';

interface Quote {
  id: string; number: string; rfq_id: string | null; customer_id: string | null; version: number;
  previous_version_id: string | null; status: string; currency: string;
  subtotal_minor: number; margin_total_minor: number; total_minor: number; created_at: string;
  items?: QuoteItem[];
}
interface QuoteItem {
  id: string; pn_free_text: string | null; description: string | null; quantity: number;
  part_cost_minor: number; freight_minor: number; duty_vat_minor: number; clearance_fee_minor: number;
  handling_minor: number; margin_percent: number; line_cost_minor: number; margin_minor: number; sell_price_minor: number;
}
interface Customer { id: string; name: string }
interface Rfq { id: string; number: string }
interface DraftItem {
  pn_free_text: string; quantity: number; part_cost_minor: string; freight_minor: string;
  duty_vat_minor: string; clearance_fee_minor: string; handling_minor: string; margin_percent: string;
}
const EMPTY_ITEM: DraftItem = { pn_free_text: '', quantity: 1, part_cost_minor: '0', freight_minor: '0', duty_vat_minor: '0', clearance_fee_minor: '0', handling_minor: '0', margin_percent: '18' };

const QUOTE_BADGE: Record<string, 'gray' | 'info' | 'success' | 'error' | 'warning' | 'brand'> = {
  draft: 'gray', sent: 'info', accepted: 'success', rejected: 'error', expired: 'error', superseded: 'gray', converted: 'brand',
};
const TRANSITIONS: Record<string, string[]> = {
  draft: ['sent'], sent: ['accepted', 'rejected', 'expired'], accepted: ['converted'], rejected: [], expired: [], superseded: [], converted: [],
};

export function GerejiAngaQuotes() {
  const [params] = useSearchParams();
  const [rows, setRows] = useState<Quote[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [rfqs, setRfqs] = useState<Rfq[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [expandedItems, setExpandedItems] = useState<QuoteItem[]>([]);

  const [rfqId, setRfqId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [items, setItems] = useState<DraftItem[]>([{ ...EMPTY_ITEM }]);

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/anga/quotes').catch(() => ({ quotes: [] })),
      apiFetch('/v1/gereji/anga/customers').catch(() => ({ customers: [] })),
      apiFetch('/v1/gereji/anga/rfqs').catch(() => ({ rfqs: [] })),
    ]).then(([qt, c, r]) => {
      const liveQuotes: Quote[] = qt.quotes ?? [];
      const liveCust: Customer[] = c.customers ?? [];
      const liveRfqs: Rfq[] = r.rfqs ?? [];
      if (liveQuotes.length > 0) {
        setIsDemo(false);
        setRows(liveQuotes);
        setCustomers(liveCust);
        setRfqs(liveRfqs);
      } else {
        setIsDemo(true);
        setRows(DEMO_ANGA_QUOTES);
        setCustomers(liveCust.length > 0 ? liveCust : DEMO_ANGA_CUSTOMERS);
        setRfqs(liveRfqs.length > 0 ? liveRfqs : DEMO_ANGA_RFQS);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  useEffect(() => {
    const presetRfq = params.get('rfq');
    if (presetRfq) { setRfqId(presetRfq); setOpen(true); }
  }, [params]);

  const filtered = rows.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (q.trim()) {
      const cust = customers.find((c) => c.id === r.customer_id);
      const hay = [r.number, cust?.name, r.currency].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  function resetForm() { setRfqId(''); setCustomerId(''); setCurrency('USD'); setItems([{ ...EMPTY_ITEM }]); }

  function updateItem(idx: number, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }

  function computeSellPreview(it: DraftItem) {
    const lineCost = (Number(it.part_cost_minor) || 0) + (Number(it.freight_minor) || 0) + (Number(it.duty_vat_minor) || 0) + (Number(it.clearance_fee_minor) || 0) + (Number(it.handling_minor) || 0);
    const margin = Math.round(lineCost * ((Number(it.margin_percent) || 0) / 100));
    return lineCost + margin;
  }

  async function create() {
    if (items.some((it) => !it.pn_free_text.trim())) { showAlert('Every item needs a part number.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/quotes', {
        method: 'POST',
        body: JSON.stringify({
          rfq_id: rfqId || undefined, customer_id: customerId || undefined, currency,
          items: items.map((it) => ({
            pn_free_text: it.pn_free_text.trim(), quantity: it.quantity,
            part_cost_minor: Number(it.part_cost_minor) || 0, freight_minor: Number(it.freight_minor) || 0,
            duty_vat_minor: Number(it.duty_vat_minor) || 0, clearance_fee_minor: Number(it.clearance_fee_minor) || 0,
            handling_minor: Number(it.handling_minor) || 0, margin_percent: Number(it.margin_percent) || 0,
          })),
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create quote.'); }
    finally { setSaving(false); }
  }

  async function expand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setExpandedItems(found?.items ?? []);
      return;
    }
    const d = await apiFetch(`/v1/gereji/anga/quotes/${id}`).catch(() => ({ items: [] }));
    setExpandedItems(d.items ?? []);
  }

  async function transition(id: string, status: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      showAlert(`Demo quote marked as ${status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/quotes/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function newVersion(id: string) {
    if (isDemo) {
      showAlert('Demo preview: create a live quote to clone versions on the backend.');
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/quotes/${id}/version`, { method: 'POST' });
      showAlert('New draft version created.', { variant: 'success' });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const totalPipeline = rows.reduce((s, r) => s + Number(r.total_minor || 0), 0);
  const totalMargin = rows.reduce((s, r) => s + Number(r.margin_total_minor || 0), 0);
  const totalSub = rows.reduce((s, r) => s + Number(r.subtotal_minor || 0), 0);
  const avgMarginPct = totalSub > 0 ? ((totalMargin / totalSub) * 100).toFixed(1) : '0.0';
  const acceptedMinor = rows.filter((r) => ['accepted', 'converted'].includes(r.status)).reduce((s, r) => s + Number(r.total_minor || 0), 0);

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Cost-buildup"
        titleEm="quotes"
        subtitle="Per-cent landed cost build-up — part, freight, duty/VAT, clearance, handling, margin and version control."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Quote</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="aviation quotes" />

      <GerejiKpiGrid
        items={[
          { label: 'Quoted Pipeline', value: fmtMinor(totalPipeline, 'USD'), icon: 'invoice', tone: 'teal', sub: `${rows.length} quotes`, delta: 'Minor-unit exact', deltaTone: 'neutral' },
          { label: 'Gross Margin', value: fmtMinor(totalMargin, 'USD'), icon: 'trendingUp', tone: 'green', sub: 'Across quoted lines', delta: `${avgMarginPct}% avg`, deltaTone: 'pos' },
          { label: 'Accepted Value', value: fmtMinor(acceptedMinor, 'USD'), icon: 'checkCircle', tone: 'blue', sub: 'Confirmed operator POs', delta: 'Ready to fulfill', deltaTone: 'pos' },
          { label: 'Awaiting Response', value: rows.filter((r) => r.status === 'sent').length, icon: 'clock', tone: 'gold', sub: 'Sent to operators', delta: 'Follow up', deltaTone: 'warn' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All Quotes', count: rows.length },
            { value: 'draft', label: 'Draft', count: rows.filter((r) => r.status === 'draft').length },
            { value: 'sent', label: 'Sent', count: rows.filter((r) => r.status === 'sent').length },
            { value: 'accepted', label: 'Accepted', count: rows.filter((r) => r.status === 'accepted').length },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search quote #, operator..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="invoice"
              title="No matching quotes"
              description="Build a landed-cost aviation quote from an open RFQ or directly for an operator."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Quote</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Quote #', 'Operator', 'Cost Subtotal', 'Margin', 'Sell Total', 'Status', 'Created', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const cust = customers.find((c) => c.id === r.customer_id);
                    const next = TRANSITIONS[r.status] ?? [];
                    return (
                      <React.Fragment key={r.id}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => expand(r.id)}>
                          <td style={TD}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span className="g-mono" style={{ fontWeight: 600 }}>{r.number}</span>
                              <Badge variant="gray">v{r.version}</Badge>
                            </div>
                          </td>
                          <td style={TD}>
                            {cust ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <CompanyAvatar name={cust.name} size={24} />
                                <span style={{ fontWeight: 500 }}>{cust.name}</span>
                              </div>
                            ) : <span style={{ color: 'var(--ink3)' }}>—</span>}
                          </td>
                          <td style={{ ...TD, color: 'var(--ink3)' }} className="g-mono">{fmtMinor(r.subtotal_minor, r.currency)}</td>
                          <td style={{ ...TD, color: 'var(--green)', fontWeight: 600 }} className="g-mono">{fmtMinor(r.margin_total_minor, r.currency)}</td>
                          <td style={{ ...TD, fontWeight: 700 }} className="g-mono">{fmtMinor(r.total_minor, r.currency)}</td>
                          <td style={TD}><Badge variant={QUOTE_BADGE[r.status] ?? 'gray'}>{r.status}</Badge></td>
                          <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.created_at)}</td>
                          <td style={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {next.map((s) => <DropdownMenuItem key={s} onClick={() => transition(r.id, s)}>Mark {s}</DropdownMenuItem>)}
                                {r.status !== 'superseded' && <DropdownMenuItem onClick={() => newVersion(r.id)}>Create new version</DropdownMenuItem>}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </td>
                        </tr>
                        {expanded === r.id && (
                          <tr>
                            <td colSpan={8} style={{ padding: 0 }}>
                              <div className="g-expand-box">
                                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                  Cost Build-Up Breakdown ({r.currency})
                                </div>
                                {expandedItems.length === 0 ? (
                                  <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No items on this quote.</div>
                                ) : (
                                  <table className="g-table" style={{ background: 'var(--card, #fff)', borderRadius: 'var(--r-sm)', overflow: 'hidden', border: '1px solid var(--border)' }}>
                                    <thead>
                                      <tr>
                                        {['PN', 'Qty', 'Part', 'Freight', 'Duty/VAT', 'Clearance', 'Handling', 'Margin %', 'Sell Price'].map((h) => (
                                          <th key={h} style={{ ...TH, fontSize: 10.5, padding: '8px 10px' }}>{h}</th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {expandedItems.map((it) => (
                                        <tr key={it.id}>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)', fontWeight: 600 }} className="g-mono">{it.pn_free_text ?? '—'}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{it.quantity}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{(it.part_cost_minor / 100).toFixed(2)}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{(it.freight_minor / 100).toFixed(2)}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{(it.duty_vat_minor / 100).toFixed(2)}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{(it.clearance_fee_minor / 100).toFixed(2)}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)' }} className="g-mono">{(it.handling_minor / 100).toFixed(2)}</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--green)' }} className="g-mono">{it.margin_percent}%</td>
                                          <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border)', fontWeight: 700 }} className="g-mono">{(it.sell_price_minor / 100).toFixed(2)}</td>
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

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="lg">
          <DialogHeader><DialogTitle>New ANGA Quote</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px', gap: 12 }}>
                <div>
                  <label style={LABEL}>RFQ (optional)</label>
                  <Select value={rfqId} onValueChange={setRfqId}>
                    <SelectTrigger aria-label="RFQ"><SelectValue placeholder="Link RFQ" /></SelectTrigger>
                    <SelectContent>{rfqs.map((r) => <SelectItem key={r.id} value={r.id}>{r.number}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <label style={LABEL}>Operator</label>
                  <Select value={customerId} onValueChange={setCustomerId}>
                    <SelectTrigger aria-label="Customer"><SelectValue placeholder="Select customer" /></SelectTrigger>
                    <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <label style={LABEL}>Currency</label>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger aria-label="Currency"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="TZS">TZS</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ ...LABEL, marginBottom: 0 }}>Cost Build-Up Lines (minor units / cents)</label>
                  <Button variant="ghost" size="sm" onClick={() => setItems((p) => [...p, { ...EMPTY_ITEM }])}>
                    <Icon name="plus" size={12} /> Add Line
                  </Button>
                </div>
                {items.map((it, idx) => (
                  <div key={idx} style={{ padding: 12, borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', marginBottom: 8, background: 'var(--card-sunken, var(--bg))' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 70px 1fr 1fr', gap: 8, marginBottom: 8 }}>
                      <Input value={it.pn_free_text} onChange={(e) => updateItem(idx, { pn_free_text: e.target.value })} placeholder="Part number" aria-label="PN" />
                      <Input type="number" min={1} value={it.quantity} onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) || 1 })} aria-label="Qty" />
                      <Input type="number" min={0} value={it.part_cost_minor} onChange={(e) => updateItem(idx, { part_cost_minor: e.target.value })} placeholder="Part cost (minor)" aria-label="Part cost" />
                      <Input type="number" min={0} value={it.freight_minor} onChange={(e) => updateItem(idx, { freight_minor: e.target.value })} placeholder="Freight (minor)" aria-label="Freight" />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 90px auto', gap: 8, alignItems: 'center' }}>
                      <Input type="number" min={0} value={it.duty_vat_minor} onChange={(e) => updateItem(idx, { duty_vat_minor: e.target.value })} placeholder="Duty/VAT" aria-label="Duty" />
                      <Input type="number" min={0} value={it.clearance_fee_minor} onChange={(e) => updateItem(idx, { clearance_fee_minor: e.target.value })} placeholder="Clearance" aria-label="Clearance" />
                      <Input type="number" min={0} value={it.handling_minor} onChange={(e) => updateItem(idx, { handling_minor: e.target.value })} placeholder="Handling" aria-label="Handling" />
                      <Input type="number" min={0} value={it.margin_percent} onChange={(e) => updateItem(idx, { margin_percent: e.target.value })} placeholder="Margin %" aria-label="Margin %" />
                      <span className="g-mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--teal)' }}>
                        Sell: {fmtMinor(computeSellPreview(it), currency)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Creating...' : 'Create Quote'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
