import { FinanceDocumentListExport } from '../components/FinanceDocumentListExport.js';
import { useFinanceDocumentRoute } from '../hooks/useFinanceDocumentRoute.js';
import { csvText } from '../lib/financeDocuments.js';
import { FinanceDocumentActions } from '../components/FinanceDocumentActions.js';
import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { apiFetch } from '../lib/api.js';
import { Icon } from '../components/Icon.js';
import { useCurrency } from '../hooks/useCurrency.js';
import { PageHeader } from '../components/PageHeader.js';
import { showAlert } from '../lib/alert.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { isAppEnabled, useEnabledApps } from '../hooks/useEnabledApps.js';
import { useFinanceConfiguration } from '../hooks/useFinanceConfiguration.js';
import { Tip } from '../components/ui/tooltip.js';
import { Dialog, DialogContent, DialogHeader, DialogBody, DialogFooter, DialogTitle } from '../components/ui/dialog.js';
import { financeCatalogOptions, financeIndustryName, type FinanceIndustryKey } from '@hudumika/types';

const CATS: Record<string, { label: string; color: string }> = {
  PORT_CHARGES:    { label: 'Port Charges',    color: 'var(--blue)' },
  CUSTOMS_DUTY:    { label: 'Customs Duty',    color: 'var(--red)' },
  FREIGHT:         { label: 'Freight',         color: 'var(--teal)' },
  HANDLING:        { label: 'Handling',        color: 'var(--gold)' },
  TRANSPORT:       { label: 'Transport',       color: 'var(--purple)' },
  INSPECTION_FEE:  { label: 'Inspection Fee',  color: 'var(--green)' },
  AGENT_FEE:       { label: 'Agent Fee',       color: 'var(--red)' },
  MISCELLANEOUS:   { label: 'Miscellaneous',   color: 'var(--ink3)' },
  FUEL:            { label: 'Fuel',            color: '#0891b2' },
  MAINTENANCE:     { label: 'Maintenance',     color: '#7c3aed' },
};

const SOURCE_LABEL: Record<string, string> = {
  fleet_vehicle: 'Fleet', fleet_fuel: 'Fleet · Fuel', fleet_maintenance: 'Fleet · Maintenance',
};

export type ExpenseSource = 'finance' | 'fleet_vehicle' | 'fleet_fuel' | 'fleet_maintenance';

export interface ExpenseListItem {
  id: string;
  source: ExpenseSource;
  name: string;
  amount: number;
  date: string;
  category: string;
  is_revenue: boolean;
  shipment_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  business_line_id: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  editable: boolean;
  retirement_status: string;
}

export interface ExpenseDetail {
  industry_key?: FinanceIndustryKey | null; industry_work_id?: string | null;
  id: string;
  name: string;
  amount: number;
  expense_date: string;
  category: string;
  shipment_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  business_line_id: string | null;
  payment_mode: string | null;
  reference: string | null;
  note: string | null;
  is_revenue: boolean;
  attachment_data: string | null;
  efd_verified: boolean | null;
  efd_verified_at: string | null;
  efd_error: string | null;
  retirement_status: string;
  retired_by: string | null;
  retired_at: string | null;
  retirement_note: string | null;
}

const RETIREMENT_LABEL: Record<string, { label: string; color: string }> = {
  pending: { label: 'Retirement pending', color: 'var(--gold)' },
  retired: { label: 'Retired', color: 'var(--green)' },
  short: { label: 'Retired — short', color: 'var(--red)' },
  written_off: { label: 'Written off', color: 'var(--ink3)' },
};

function fmt(n: number) {
  return 'TZS ' + n.toLocaleString();
}

// ── Detail Panel (Aside) — only ever shown for editable ('finance') rows ──────
function ExpenseDetailPanel({ expense, onClose, onChanged, shipments, customers, suppliers, isMobile }: {
  expense: ExpenseDetail; onClose: () => void; onChanged: () => void;
  shipments: any[]; customers: any[]; suppliers: any[]; isMobile?: boolean;
}) {
  const { fmt } = useCurrency();
  const financeConfiguration = useFinanceConfiguration();
  const cat = CATS[expense.category];
  const job = shipments.find(j => j.id === expense.shipment_id);
  const client = customers.find(c => c.id === expense.customer_id);
  const supplier = suppliers.find(s => s.id === expense.supplier_id);
  const businessLine = financeConfiguration.data?.businessLines.find(line => line.id === expense.business_line_id);
  const [efdChecking, setEfdChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [retireNote, setRetireNote] = useState(expense.retirement_note || '');

  async function verifyEfdReceipt() {
    if (!expense.reference?.trim() || efdChecking) return;
    setEfdChecking(true);
    try {
      const result = await apiFetch('/v1/tra/verify-receipt', {
        method: 'POST',
        body: JSON.stringify({ rctvnum: expense.reference.trim() }),
      });
      await apiFetch(`/v1/finance/expenses/${expense.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          efd_verified: !!result.verified,
          efd_error: result.verified ? undefined : (result.error || 'Receipt could not be verified against TRA'),
        }),
      });
      onChanged();
    } catch (err: any) {
      await apiFetch(`/v1/finance/expenses/${expense.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ efd_verified: false, efd_error: err?.message || 'Verification request failed' }),
      }).catch(() => {});
      onChanged();
    } finally {
      setEfdChecking(false);
    }
  }

  function handleReceiptFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      if (typeof ev.target?.result !== 'string') return;
      setUploadingReceipt(true);
      try {
        await apiFetch(`/v1/finance/expenses/${expense.id}`, { method: 'PATCH', body: JSON.stringify({ attachment_data: ev.target!.result }) });
        onChanged();
      } catch (err: any) { showAlert(err.message || 'Failed to upload receipt'); }
      finally { setUploadingReceipt(false); }
    };
    reader.readAsDataURL(file);
  }

  async function markRetired(status: 'retired' | 'short' | 'written_off') {
    setRetiring(true);
    try {
      await apiFetch(`/v1/finance/expenses/${expense.id}/retire`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note: retireNote.trim() || undefined }),
      });
      onChanged();
    } catch (err: any) { showAlert(err.message || 'Failed to update retirement status'); }
    finally { setRetiring(false); }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await apiFetch(`/v1/finance/expenses/${expense.id}`, { method: 'DELETE' });
      onClose();
      onChanged();
    } catch (err: any) {
      showAlert(err.message || 'Failed to delete expense');
      setDeleting(false);
    }
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--white)', minWidth: 0, overflow: 'hidden' }}>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>Expense Details</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <Tip label="Delete expense"><button type="button" aria-label={`Delete expense ${expense.name}`} onClick={handleDelete} disabled={deleting} style={{ background: 'var(--red-l)', border: 'none', borderRadius: 'var(--r)', padding: 'var(--ds-btn-py-sm) 8px', cursor: deleting ? 'wait' : 'pointer', color: 'var(--red)', minHeight: 'var(--ctl-h-sm)', boxSizing: 'border-box', lineHeight: 1.25}} data-ui-native-button=""><Icon name="trash" size={14} /></button></Tip>
          <Tip label="Close"><button type="button" aria-label="Close" onClick={onClose} style={{ background: 'var(--bg)', border: 'none', borderRadius: 'var(--r)', padding: 'var(--ds-btn-py-sm) 8px', cursor: 'pointer', color: 'var(--ink)', minHeight: 'var(--ctl-h-sm)', boxSizing: 'border-box', lineHeight: 1.25}} data-ui-native-button=""><Icon name="x" size={14} /></button></Tip>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>

        <FinanceDocumentActions kind="expense" id={expense.id} label={expense.name}/>
        {/* Title Block */}
        <div style={{ marginBottom: 24 }}>
          <PageHeader crumbs={['Finance','Expenses']} titlePlain={expense.name.split(' ').slice(0,-1).join(' ')} titleEm={expense.name.split(' ').slice(-1)[0]} subtitle="Expense voucher"/>
          <div style={{ fontSize: 28, fontWeight: 800, color: expense.is_revenue ? 'var(--green)' : 'var(--red)' }}>
            {expense.is_revenue ? '+' : '-'}{fmt(expense.amount, 'TZS')}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 'var(--r-sm)', background: cat ? `${cat.color}18` : 'var(--bg)', color: cat?.color || 'var(--ink)' }}>
              {cat?.label || expense.category}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 'var(--r-sm)', background: 'var(--bg)', color: 'var(--ink)' }}>
              {expense.expense_date.split('T')[0]}
            </span>
          </div>
        </div>

        {/* Info Grid */}
        {expense.industry_key && <p className="mb-4 text-sm">Industry: <strong>{financeIndustryName(expense.industry_key)}</strong>{expense.industry_work_id && <Link className="ml-3 text-primary underline" to={`/finance/industries/${expense.industry_key}/${expense.industry_work_id}`}>View linked work</Link>}</p>}
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 16, marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Payment Mode</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{expense.payment_mode || '—'}</div>
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Reference / Receipt #</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 6 }}>{expense.reference || '—'}</div>
            {expense.reference && (
              expense.efd_verified ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Icon name="checkCircle" size={13} color="var(--green)" />
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--green)' }}>EFD Verified</span>
                </div>
              ) : (
                <div>
                  <button type="button" onClick={verifyEfdReceipt} disabled={efdChecking}
                    style={{ padding: 'var(--ds-btn-py-xs) 10px', borderRadius: 'var(--r)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--ink2)', fontSize: "var(--text-base)", fontWeight: 700, cursor: efdChecking ? 'default' : 'pointer', minHeight: 'var(--ctl-h-xs)', boxSizing: 'border-box', lineHeight: 1.25}} data-ui-native-button="">
                    {efdChecking ? 'Checking with TRA…' : 'Verify with TRA'}
                  </button>
                  {expense.efd_error && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 4 }}>{expense.efd_error}</div>}
                </div>
              )
            )}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Linked Shipment (Job)</div>
            {job ? (
              <Link to={`/clearos/clearance/${job.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, color: 'var(--ink)', background: 'hsl(var(--muted))', padding: '4px 8px', borderRadius: 'var(--r-sm)', textDecoration: 'none' }}>
                <Icon name="package" size={12} /> {job.bl_number || job.ref_number}
              </Link>
            ) : <div style={{ fontSize: 13, color: 'var(--ink3)' }}>—</div>}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Linked Client</div>
            {client ? (
              <Link to={`/crm/customers?id=${client.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, color: 'var(--green)', background: 'var(--green-l)', padding: '4px 8px', borderRadius: 'var(--r-sm)', textDecoration: 'none' }}>
                <Icon name="building" size={12} /> {client.name}
              </Link>
            ) : <div style={{ fontSize: 13, color: 'var(--ink3)' }}>—</div>}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Paid To Supplier</div>
            {supplier ? (
              <Link to={`/finance/vendors/${supplier.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, color: 'var(--gold)', background: 'var(--gold-l)', padding: '4px 8px', borderRadius: 'var(--r-sm)', textDecoration: 'none' }}>
                <Icon name="warehouse" size={12} /> {supplier.name}
              </Link>
            ) : <div style={{ fontSize: 13, color: 'var(--ink3)' }}>—</div>}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Business Line</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{businessLine ? `${businessLine.name} · ${businessLine.code}` : 'Unassigned'}</div>
          </div>
        </div>

        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 4 }}>Notes / Description</div>
          <div style={{ fontSize: 13, color: 'var(--ink)', background: 'var(--bg)', padding: 12, borderRadius: 'var(--r)', minHeight: 60, whiteSpace: 'pre-wrap' }}>
            {expense.note || <span style={{ color: 'var(--ink3)', fontStyle: 'italic' }}>No additional notes provided.</span>}
          </div>
        </div>

        {expense.retirement_status !== 'not_required' && (
          <div style={{ marginBottom: 24, border: '1.5px solid var(--border)', borderRadius: 'var(--r)', padding: 16, background: 'var(--bg)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase' }}>Petty Cash Retirement</div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: RETIREMENT_LABEL[expense.retirement_status]?.color || 'var(--ink3)' }}>
                {RETIREMENT_LABEL[expense.retirement_status]?.label || expense.retirement_status}
              </span>
            </div>
            {expense.retirement_status === 'pending' ? (
              <>
                <div style={{ fontSize: 12, color: 'var(--ink2)', marginBottom: 10 }}>
                  Cash was disbursed for this advance — attach the receipt and record how it was retired.
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, border: '1.5px dashed var(--border)', borderRadius: 'var(--r)', cursor: uploadingReceipt ? 'wait' : 'pointer', background: 'var(--white)', marginBottom: 10 }}>
                  {expense.attachment_data
                    ? <img src={expense.attachment_data} alt="Receipt" style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 'var(--r-sm)', flexShrink: 0 }} />
                    : <Icon name="paperclip" size={16} color="var(--ink3)" />}
                  <span style={{ fontSize: 12, fontWeight: 600, color: expense.attachment_data ? 'var(--teal)' : 'var(--ink3)' }}>
                    {uploadingReceipt ? 'Uploading…' : expense.attachment_data ? 'Receipt attached — click to replace' : 'Attach receipt image'}
                  </span>
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleReceiptFile} disabled={uploadingReceipt} />
                </label>
                <textarea data-ui-field="textarea"
                  value={retireNote}
                  onChange={e => setRetireNote(e.target.value)}
                  placeholder="Note (e.g. shortfall reason, receipts count)"
                  rows={2}
                  style={{ width: '100%', boxSizing: 'border-box', fontSize: "var(--text-base)", fontFamily: 'var(--font)', padding: "var(--ds-input-py) var(--space-md)", border: '1px solid var(--border)', borderRadius: 'var(--r)', resize: 'vertical', marginBottom: 10, background: 'var(--white)', color: 'var(--ink)' }}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" disabled={retiring} onClick={() => markRetired('retired')}
                    style={{ padding: 'var(--ds-btn-py-sm) 12px', borderRadius: 'var(--r)', border: 'none', background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))', fontSize: "var(--text-base)", fontWeight: 700, cursor: retiring ? 'wait' : 'pointer', minHeight: 'var(--ctl-h-sm)', boxSizing: 'border-box', lineHeight: 1.25 }} data-ui-native-button="">
                    Mark retired
                  </button>
                  <button type="button" disabled={retiring} onClick={() => markRetired('short')}
                    style={{ padding: 'var(--ds-btn-py-sm) 12px', borderRadius: 'var(--r)', border: '1px solid var(--border)', background: 'var(--white)', color: 'var(--ink2)', fontSize: "var(--text-base)", fontWeight: 700, cursor: retiring ? 'wait' : 'pointer', minHeight: 'var(--ctl-h-sm)', boxSizing: 'border-box', lineHeight: 1.25 }} data-ui-native-button="">
                    Mark short
                  </button>
                  <button type="button" disabled={retiring} onClick={() => markRetired('written_off')}
                    style={{ padding: 'var(--ds-btn-py-sm) 12px', borderRadius: 'var(--r)', border: '1px solid var(--border)', background: 'var(--white)', color: 'var(--ink2)', fontSize: "var(--text-base)", fontWeight: 700, cursor: retiring ? 'wait' : 'pointer', minHeight: 'var(--ctl-h-sm)', boxSizing: 'border-box', lineHeight: 1.25 }} data-ui-native-button="">
                    Write off
                  </button>
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ink2)' }}>
                {expense.retired_at ? `${expense.retired_at.split('T')[0]} — ` : ''}{expense.retirement_note || 'No note.'}
              </div>
            )}
          </div>
        )}

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', marginBottom: 8 }}>Receipt Attachment</div>
          {expense.attachment_data ? (
            <div style={{ border: '1.5px solid var(--border)', borderRadius: 'var(--r)', padding: 4, background: 'var(--bg)' }}>
              <img src={expense.attachment_data} alt="Receipt Attachment" style={{ width: '100%', height: 'auto', borderRadius: 'var(--r-sm)', display: 'block' }} />
            </div>
          ) : (
            <div style={{ border: '1.5px dashed var(--border)', borderRadius: 'var(--r)', padding: 30, textAlign: 'center', background: 'var(--bg)', color: 'var(--ink3)' }}>
              <Icon name="paperclip" size={24} style={{ opacity: 0.5, marginBottom: 8 }} />
              <div style={{ fontSize: 12, fontWeight: 600 }}>No attachment uploaded</div>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}

// ── Main Page ──────────────────────────────────────────────────────────────────
export const Expenses: React.FC = () => {
  const configuration = useFinanceConfiguration();
  const documentRoute=useFinanceDocumentRoute("expenses");
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const { fmt } = useCurrency();
  const [items, setItems] = useState<ExpenseListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expStats, setExpStats] = useState<{
    total: number; totalCosts: number; totalRevenue: number; costCount: number;
    revCount: number; avgCost: number; netMargin: number; marginPct: number;
    pendingRetirements: number; revThisMonth: number; revThisWeek: number;
  } | null>(null);
  const fetchStats = useCallback(() => { apiFetch('/v1/finance/expenses/stats').then(setExpStats).catch(() => {}); }, []);
  const [shipments, setShipments] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);

  function refresh() {
    setLoading(true);
    return apiFetch('/v1/finance/expenses')
      .then((res: any) => setItems(res?.data ?? []))
      .catch((err: unknown) => showAlert(err instanceof Error ? err.message : 'Could not load expenses.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    refresh(); fetchStats();
    apiFetch('/v1/customers').then((res: any) => setCustomers(res.data ?? res ?? [])).catch((err: unknown) => showAlert(err instanceof Error ? err.message : 'Could not load customers.'));
    apiFetch('/v1/suppliers').then((res: any) => setSuppliers(Array.isArray(res) ? res : [])).catch((err: unknown) => showAlert(err instanceof Error ? err.message : 'Could not load suppliers.'));
  }, []);

  // Only a workspace with ClearOS has shipments. Everyone else opened this page to an error popup.
  const enabledApps = useEnabledApps();
  const hasShipments = enabledApps !== null && isAppEnabled('clearos', enabledApps);
  useEffect(() => {
    if (!hasShipments) return;
    apiFetch('/v1/shipments').then((res: any) => setShipments(res?.data ?? res ?? [])).catch((err: unknown) => showAlert(err instanceof Error ? err.message : 'Could not load shipments.'));
  }, [hasShipments]);

  const [filterCat, setFilterCat] = useState('');
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ExpenseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const isSplit = selectedId !== null;

  // Bulk Upload State
  const [bulkCsv, setBulkCsv] = useState('');

  const filtered = items.filter(e => {
    if (filterCat && e.category !== filterCat) return false;
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      const nameMatch = e.name.toLowerCase().includes(q);
      const catMatch = (CATS[e.category]?.label ?? e.category).toLowerCase().includes(q);
      const sourceMatch = (SOURCE_LABEL[e.source] || '').toLowerCase().includes(q);
      return nameMatch || catMatch || sourceMatch;
    }
    return true;
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const paged = filtered.slice(offset, offset + PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [filterCat, search]);

  const totalExp = filtered.filter(e => !e.is_revenue).reduce((s, e) => s + e.amount, 0);
  const totalRev = filtered.filter(e => e.is_revenue).reduce((s, e) => s + e.amount, 0);
  // Real date-scoped sums, not a guessed share of the lifetime total (that
  // used to be `totalRev * 0.38` / `* 0.09` — see FinanceVendors.tsx's fix
  // for the same anti-pattern and why it's wrong).
  const revThisMonth = (() => {
    const now = new Date();
    return filtered.filter(e => e.is_revenue).reduce((s, e) => {
      const d = new Date(e.date);
      return s + (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() ? e.amount : 0);
    }, 0);
  })();
  const revThisWeek = (() => {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    return filtered.filter(e => e.is_revenue).reduce((s, e) => s + (new Date(e.date) >= weekAgo ? e.amount : 0), 0);
  })();

  function exportCsv() {
    const rows = [
      ['Description', 'Date', 'Category', 'Type', 'Amount (TZS)', 'Source'],
      ...filtered.map(e => [
        e.name, e.date.split('T')[0], CATS[e.category]?.label ?? e.category,
        e.is_revenue ? 'Revenue' : 'Expense', e.amount, SOURCE_LABEL[e.source] || 'Finance',
      ]),
    ];
    const csv = csvText(rows);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expenses-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function selectRow(item: ExpenseListItem) {
    if (!item.editable) {
      if (item.vehicle_id) navigate(`/tracking/vehicles/${item.vehicle_id}`);
      return;
    }
    documentRoute.open('detail',item.id);
    setSelectedId(item.id);
    setDetailLoading(true);
    try {
      const detail = await apiFetch(`/v1/finance/expenses/${item.id}`);
      setSelectedDetail(detail);
    } catch (err) {
      setSelectedDetail(null);
      showAlert(err instanceof Error ? err.message : 'Could not load this expense.');
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(()=>{ if(documentRoute.id){setSelectedId(documentRoute.id);setDetailLoading(true);apiFetch(`/v1/finance/expenses/${documentRoute.id}`).then(setSelectedDetail).catch(e=>showAlert(e.message)).finally(()=>setDetailLoading(false));}else{setSelectedId(null);setSelectedDetail(null);} },[documentRoute.path]);

  function closeDetail() {
    documentRoute.open('list');
    setSelectedId(null);
    setSelectedDetail(null);
  }

  const handleBulkUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkSaving(true);

    const lines = bulkCsv.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      setBulkSaving(false);
      showAlert('Add at least one CSV row to import.');
      return;
    }
    if (lines[0].toLowerCase().includes('name') || lines[0].toLowerCase().includes('amount')) {
      lines.shift();
    }

    try {
      for (const line of lines) {
        const cols = line.split(',');
        if (cols.length < 2) throw new Error(`Invalid CSV row: ${line}`);
        await apiFetch('/v1/finance/expenses', {
          method: 'POST',
          body: JSON.stringify({
            name: cols[0].trim(),
            amount: Number(cols[1].trim()) || 0,
            expense_date: cols[2] ? cols[2].trim() : new Date().toISOString().split('T')[0],
            category: cols[3] ? cols[3].trim() : 'MISCELLANEOUS',
            payment_mode: cols[4] ? cols[4].trim() : 'Cash',
            note: 'Imported via Bulk Upload',
          }),
        });
      }
      setShowBulkUpload(false);
      setBulkCsv('');
      await refresh(); fetchStats();
    } catch (err) {
      showAlert(err instanceof Error ? err.message : 'Bulk expense import failed.');
    } finally {
      setBulkSaving(false);
    }
  };

  if(documentRoute.id && selectedDetail && !detailLoading)return <ExpenseDetailPanel expense={selectedDetail} onClose={closeDetail} onChanged={()=>{apiFetch(`/v1/finance/expenses/${selectedDetail.id}`).then(setSelectedDetail).catch(e=>showAlert(e.message));}} shipments={shipments} customers={customers} suppliers={suppliers} isMobile={isMobile}/>;
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <FinanceDocumentListExport kind="expense"/>
      <PageHeader
        crumbs={['FINANCE', 'EXPENSES']}
        titlePlain="Expense "
        titleEm="tracking"
        subtitle="Company expenses and revenue, classified for your industries and allocated to the work that incurred them."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/finance/expenses/categories"><Icon name="tag" size={13} /> Manage Categories</Link>
            </Button>
            <Button onClick={() => navigate('/finance/expenses/new')}>
              <Icon name="plus" size={14} /> Add Expense
            </Button>
          </>
        }
      />

      {/* KPI row directly below header (matching standard format) */}
      {!isSplit && (
        <MetricsRow cards={[
          {
            title: 'TOTAL COSTS',
            value: fmt(expStats?.totalCosts ?? totalExp, 'TZS'),
            invertTrend: true,
            sub1Label: 'LINE ITEMS', sub1Value: String(expStats?.costCount ?? items.filter(e => !e.is_revenue).length),
            sub2Label: 'AVG COST', sub2Value: fmt(expStats?.avgCost ?? 0, 'TZS'), barHighlight: 'var(--red)', loading: !expStats,
          },
          {
            title: 'TOTAL REVENUE',
            value: fmt(expStats?.totalRevenue ?? totalRev, 'TZS'),
            sub1Label: 'THIS MONTH', sub1Value: fmt(expStats?.revThisMonth ?? revThisMonth, 'TZS'),
            sub2Label: 'THIS WEEK', sub2Value: fmt(expStats?.revThisWeek ?? revThisWeek, 'TZS'), barHighlight: 'var(--green)', loading: !expStats,
          },
          {
            emphasis: 'primary', title: 'NET MARGIN',
            value: fmt(expStats?.netMargin ?? (totalRev - totalExp), 'TZS'),
            sub1Label: 'MARGIN %', sub1Value: expStats ? `${expStats.marginPct}%` : (!totalRev ? '—' : `${Math.round(((totalRev - totalExp) / totalRev) * 100)}%`),
            sub2Label: 'ALL ITEMS', sub2Value: String(expStats?.total ?? items.length), barHighlight: 'var(--blue)', loading: !expStats,
          },
          {
            title: 'PENDING RETIREMENTS',
            value: String(expStats?.pendingRetirements ?? items.filter(e => e.retirement_status === 'pending').length),
            sub1Label: 'PENDING', sub1Value: String(expStats?.pendingRetirements ?? items.filter(e => e.retirement_status === 'pending').length),
            sub2Label: 'TOTAL', sub2Value: String(expStats?.total ?? items.length), barHighlight: 'var(--gold)', loading: !expStats,
          },
        ]} />
      )}

      <div style={{ padding: '16px 0 8px' }}>
        <SearchToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Search expenses, descriptions or tags…"
          activeFilterCount={filterCat ? 1 : 0}
          onFiltersClick={() => setShowFilters(f => !f)}
          filtersOpen={showFilters}
          actions={
            <>
              <Tip label="Bulk upload"><button type="button" className="stb-icon-btn" onClick={() => setShowBulkUpload(true)} aria-label="Bulk upload" data-ui-native-button="">
                <Icon name="upload" size={14} />
              </button></Tip>
              <Tip label="Export page CSV"><button type="button" className="stb-icon-btn" onClick={exportCsv} aria-label="Export page CSV" data-ui-native-button=""><Icon name="download" size={14} /></button></Tip>
            </>
          }
        />
        {showFilters && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 0 4px' }}>
            <SingleSelectFilter
              label="Category"
              options={[...new Set([...financeCatalogOptions(configuration.data?.industries ?? []).expenses,...items.map(item=>item.category)])].map(key=>({value:key,label:CATS[key]?.label ?? key}))}
              value={filterCat || null}
              onChange={v => setFilterCat(v ?? '')}
              allLabel="All Categories"
            />
          </div>
        )}
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>

      {/* ── Left: List Panel ── */}
      <div style={{ width: '100%', flexShrink: 0, display: isSplit ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden' }}>

        {/* Table Header */}
        <div style={{ display: 'flex', padding: '8px 20px', background: 'var(--bg)', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div className="th" style={{ flex: 2 }}>Description</div>
          {!isSplit && !isMobile && <div className="th" style={{ flex: 1 }}>Date</div>}
          <div className="th" style={{ flex: 1 }}>Category</div>
          {!isSplit && !isMobile && <div className="th" style={{ flex: 1 }}>Source</div>}
          <div className="th" style={{ flex: 1, textAlign: 'right' }}>Amount (TZS)</div>
        </div>

        {/* Table Body */}
        <div style={{ flex: 1, overflowY: 'auto', background: 'var(--bg)' }}>
          {!loading && filtered.length === 0 && <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink3)' }}>No expense records found.</div>}
          {paged.map(e => {
            const cat = CATS[e.category];
            const isSel = selectedId === e.id;
            return (
              <div
                key={`${e.source}-${e.id}`}
                onClick={() => selectRow(e)}
                style={{ display: 'flex', alignItems: 'center', padding: '12px 20px', borderBottom: '1px solid var(--border)', background: isSel ? 'var(--teal-l)' : 'var(--white)', cursor: 'pointer', transition: 'background 0.15s' }}
              >

                {/* Description */}
                <div style={{ flex: 2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}><Link to={e.editable?`/finance/expenses/${e.id}`:`/tracking/vehicles/${e.vehicle_id}`} onClick={event=>event.stopPropagation()}>{e.name}</Link></span>
                    {e.retirement_status === 'pending' && (
                      <span title="Petty cash retirement pending" style={{ fontSize: 10, fontWeight: 700, color: 'var(--gold)', background: 'var(--gold-l)', padding: '1px 6px', borderRadius: 'var(--r-sm)'}}>Retire</span>
                    )}
                  </div>
                  {(isSplit || isMobile) && <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{e.date.split('T')[0]}</div>}
                  {e.vehicle_label && !isSplit && <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>{e.vehicle_label}</div>}
                </div>

                {/* Date */}
                {!isSplit && !isMobile && <div style={{ flex: 1, fontSize: 12, color: 'var(--ink2)' }}>{e.date.split('T')[0]}</div>}

                {/* Category */}
                <div style={{ flex: 1 }}>
                  <span style={{ fontFamily: 'var(--font)', fontWeight: 600, fontSize: 10, padding: '2px 8px', borderRadius: 'var(--r-sm)', background: cat ? `${cat.color}18` : 'var(--bg)', color: cat?.color || 'var(--ink3)' }}>
                    {cat?.label || e.category}
                  </span>
                </div>

                {/* Source */}
                {!isSplit && !isMobile && (
                  <div style={{ flex: 1 }}>
                    {e.source !== 'finance' ? (
                      <Badge variant="info">{SOURCE_LABEL[e.source]}</Badge>
                    ) : (
                      <>
                        {e.shipment_id && <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--ink)', background: 'hsl(var(--muted))', padding: '2px 6px', borderRadius: 'var(--r-sm)', width: 'fit-content', marginBottom: 2 }}><Icon name="package" size={10} /> Job Link</div>}
                        {e.customer_id && <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--green)', background: 'var(--green-l)', padding: '2px 6px', borderRadius: 'var(--r-sm)', width: 'fit-content' }}><Icon name="building" size={10} /> Client Link</div>}
                      </>
                    )}
                  </div>
                )}

                {/* Amount */}
                <div style={{ flex: 1, fontFamily: 'var(--font)', fontSize: 14, fontWeight: 700, color: e.is_revenue ? 'var(--green)' : 'var(--red)', textAlign: 'right' }}>
                  {e.is_revenue ? '+' : '-'}{(e.amount || 0).toLocaleString()}
                </div>

              </div>
            );
          })}
        </div>

        {/* Pager Footer */}
        {filtered.length > PAGE_SIZE && (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            flexWrap: 'wrap', padding: '12px 20px', borderTop: '1px solid var(--border)',
            fontSize: 12.5, color: 'var(--ink3)', background: 'var(--white)', flexShrink: 0
          }}>
            <span>
              Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, filtered.length)} of {filtered.length.toLocaleString()} record{filtered.length === 1 ? '' : 's'}
            </span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: "var(--action-py) var(--space-md)",
                  border: '1px solid var(--border)', borderRadius: 'var(--r-sm)',
                  background: 'var(--white)', color: currentPage === 1 ? 'var(--ink3)' : 'var(--ink)',
                  fontSize: "var(--text-base)", fontWeight: 600, cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                  opacity: currentPage === 1 ? 0.5 : 1
                }}
               data-ui-native-button="">
                <Icon name="chevronLeft" size={13} /> Previous
              </button>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)', minWidth: 80, textAlign: 'center' }}>
                Page {currentPage} of {pageCount}
              </span>
              <button
                type="button"
                disabled={currentPage === pageCount}
                onClick={() => setPage(p => Math.min(pageCount, p + 1))}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: "var(--action-py) var(--space-md)",
                  border: '1px solid var(--border)', borderRadius: 'var(--r-sm)',
                  background: 'var(--white)', color: currentPage === pageCount ? 'var(--ink3)' : 'var(--ink)',
                  fontSize: "var(--text-base)", fontWeight: 600, cursor: currentPage === pageCount ? 'not-allowed' : 'pointer',
                  opacity: currentPage === pageCount ? 0.5 : 1
                }}
               data-ui-native-button="">
                Next <Icon name="chevronRight" size={13} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Right: Aside Detail Panel ── */}
      {isSplit && selectedDetail && !detailLoading && (
        <ExpenseDetailPanel
          expense={selectedDetail}
          onClose={closeDetail}
          onChanged={() => { refresh(); fetchStats(); apiFetch(`/v1/finance/expenses/${selectedDetail.id}`).then(setSelectedDetail).catch((err: unknown) => showAlert(err instanceof Error ? err.message : 'Could not refresh this expense.')); }}
          shipments={shipments}
          customers={customers}
          suppliers={suppliers}
          isMobile={isMobile}
        />
      )}

      {/* ── Bulk Upload Dialog — bulk CSV paste stays a dialog, unlike single Add Expense ── */}
      <Dialog open={showBulkUpload} onOpenChange={o => { if (!o) setShowBulkUpload(false); }}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Bulk upload expenses</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleBulkUpload} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
            <DialogBody>
              <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: 'var(--ink2)', marginBottom: 4 }}>Paste CSV data</label>
              <div style={{ fontSize: 11, color: 'var(--ink3)', marginBottom: 8 }}>Format: <code style={{ background: 'var(--bg)', padding: '2px 4px', borderRadius: 'var(--r-sm)'}}>Name, Amount, Date, Category, PaymentMode</code></div>
              <textarea data-ui-field="textarea"
                className="input-field"
                rows={8}
                placeholder={"Port Charges, 250000, 2026-06-14, PORT_CHARGES, Bank Transfer\nLunch, 15000, 2026-06-14, MISCELLANEOUS, Cash"}
                required
                value={bulkCsv}
                onChange={e => setBulkCsv(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', resize: 'none', fontFamily: "var(--font)", fontSize: "var(--text-base)" }}
              ></textarea>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowBulkUpload(false)}>Cancel</Button>
              <Button type="submit" loading={bulkSaving} loadingText="Importing…">Import</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
};
