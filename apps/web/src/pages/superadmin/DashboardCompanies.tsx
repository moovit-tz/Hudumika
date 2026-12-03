import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from '../../lib/router.js';
import { Icon } from '../../components/Icon.js';
import { PageHeader } from '../../components/PageHeader.js';
import { hasPerm, LoadState, useStaff } from '../console/console-shared.js';
import { CompanyAvatar, PersonAvatar } from '../../components/PersonAvatar.js';
import { useAuth } from '../../hooks/useAuth.js';
import { apiDownload, apiFetch } from '../../lib/api.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { SlidersHorizontal, X } from 'lucide-react';
import { Switch } from '../../components/ui/switch.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, DialogBody } from '../../components/ui/dialog.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { Input } from '../../components/ui/input.js';
import { Button } from '../../components/ui/button.js';
import { Tip } from '../../components/ui/tooltip.js';
import { Badge as UiBadge } from '../../components/ui/badge.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { PaginationBar } from '../../components/PaginationBar.js';
import { type CustomerAccountType, type StaffCustomerRow, type FinanceCapabilitySummary, type FinanceConfiguration } from '@hudumika/types';
import {
  Badge, CoAv, PLAN_CFG, CO_CFG, TX_CFG,
  type Company, type Subscription, type Package, type Addon, type Domain, type Transaction,
  type PlanId, type CoStatus, type TxStatus,
  COMPANIES, SUBSCRIPTIONS,
  mapAddonFromApi, fmtCurrency, fmtDate, avColor, coByID,
  Spark, BarChart, DonutChart, KPICard, PageHdr,
  DataTable, useSortState, sortedRows, TR, TD, ActBtn,
} from './shared.js';
export function DashboardView() {
  const isMobile = useIsMobile();
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    apiFetch('/v1/superadmin/dashboard-stats')
      .then(res => {
        setStats(res);
        setLoading(false);
      })
      .catch(() => {
        setError(true);
        setLoading(false);
      });
  }, []);

  if (loading) return <div style={{ textAlign:'center', padding:'48px 0', color:'var(--ink3)' }}>Loading dashboard statistics…</div>;
  if (error || !stats) return <div style={{ textAlign:'center', padding:'48px 0', color:'var(--ink3)' }}>Error loading dashboard stats. Check server connection.</div>;

  const { kpis, planDist, spark, monthlyRev, transactions, platformInsights } = stats;
  // Below two months of history a sparkline is a straight line, so the cards
  // show the number and say why there is no trend beside it.
  const noHistory = (stats.monthsWithData ?? 0) < 2 ? 'not enough history yet' : undefined;

  return (
    <div>
      <PageHdr title="Super Admin Dashboard" sub="All companies, revenue and activity at a glance" />

      {/* KPI row */}
      <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'repeat(2,1fr)' : 'repeat(4,1fr)', gap:16, marginBottom:24 }}>
        <KPICard title="Total Companies"    value={String(kpis.totalCompanies)}       icon="building"   color="var(--teal)"   spark={spark.companies}   emptyHint={noHistory} />
        <KPICard title="Active Companies"   value={String(kpis.activeCompanies)}      icon="check"      color="var(--teal)"  spark={spark.active}      emptyHint={noHistory} />
        <KPICard title="Total Subscribers"  value={`${kpis.totalSubscribers} users`}  icon="users"      color="var(--teal)" spark={spark.subscribers} emptyHint={noHistory} />
        {/* Money received, not a list-price run-rate — the run-rate estimate is
            the smaller figure and was previously the one shown as "earnings". */}
        <KPICard title="Revenue Collected"  value={fmtCurrency(kpis.collectedRevenue ?? 0)} icon="dollarSign" color="var(--teal)" spark={spark.earnings}
                 hint={`${fmtCurrency(kpis.totalEarnings)} list-price run rate`} />
      </div>

      {/* Charts row */}
      <div style={{ display:'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 280px', gap:16, marginBottom:24 }}>
        {/* Monthly revenue bar */}
        <div className="card" style={{ padding:'20px 22px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
            <div>
              <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)' }}>Monthly Revenue</div>
              <div style={{ fontSize:11, color:'var(--ink3)' }}>Payments received, last 6 months</div>
            </div>
            <div style={{ fontSize:20, fontWeight:800, color:'var(--teal)', letterSpacing:'-0.02em' }}>{fmtCurrency(kpis.collectedRevenue ?? 0)}</div>
          </div>
          <BarChart data={monthlyRev} color="var(--teal)" />
        </div>

        {/* Company growth */}
        <div className="card" style={{ padding:'20px 22px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
            <div>
              <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)' }}>Company Growth</div>
              <div style={{ fontSize:11, color:'var(--ink3)' }}>Registrations per month</div>
            </div>
            {/* The "+6% MoM" badge that used to sit here was a literal. There is
                no month-on-month figure to show until there are two months. */}
            <span style={{ fontSize:12, fontWeight:700, color:'var(--ink2)' }}>
              {(stats.companyGrowth ?? []).reduce((s: number, m: any) => s + m.value, 0)} in 6 months
            </span>
          </div>
          <BarChart data={stats.companyGrowth ?? []} color="var(--teal)" />
        </div>

        {/* Plans donut */}
        <div className="card" style={{ padding:'20px 22px' }}>
          <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)', marginBottom:4 }}>Plan Distribution</div>
          <div style={{ fontSize:11, color:'var(--ink3)', marginBottom:16 }}>Active subscriptions</div>
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:12 }}>
            <DonutChart segments={planDist} />
            <div style={{ width:'100%', display:'flex', flexDirection:'column', gap:6 }}>
              {planDist.map((p: any)=>(
                <div key={p.label} style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                    <span style={{ width:8, height:8, borderRadius:99, background:p.color, flexShrink:0 }} />
                    <span style={{ fontSize:12, color:'var(--ink2)' }}>{p.label}</span>
                  </div>
                  <span style={{ fontSize:12, fontWeight:700, color:'var(--ink)' }}>{p.pct}%</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom row */}
      <div style={{ display:'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap:16 }}>
        {/* Recent transactions */}
        <div className="card" style={{ padding:'20px 22px' }}>
          <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)', marginBottom:14 }}>Recent Transactions</div>
          <div style={{ display:'flex', flexDirection:'column', gap:0 }}>
            {transactions.length === 0 && (
              <div style={{ fontSize:12, color:'var(--ink3)', padding:'14px 0' }}>No payments recorded yet.</div>
            )}
            {/* companyName comes from the join on tenants. This used to call
                coByID(), which searches the mock COMPANIES array — a real
                tenant id never matched, so every row read "Unknown Company". */}
            {transactions.map((tx: any)=>{
              const txcfg = TX_CFG[tx.status as TxStatus] || TX_CFG.completed;
              return (
                <div key={tx.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 0', borderBottom:'1px solid var(--border)' }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:12, fontWeight:600, color:'var(--ink)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{tx.companyName || 'Deleted company'}</div>
                    <div style={{ fontSize:11, color:'var(--ink3)' }}>{tx.txRef}{tx.payerName ? ` · ${tx.payerName}` : ''}</div>
                  </div>
                  <div style={{ textAlign:'right' }}>
                    <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)' }}>{fmtCurrency(tx.amount)}</div>
                    <Badge cfg={txcfg} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* "Upcoming Renewals" used to live here, built by claiming every tenant
            renews in exactly 30 days. `tenants` has no expiry or renewal column
            and there is no subscriptions table, so there is nothing to show —
            the panel is gone rather than filled with a date nobody committed to.
            Rollup cards for the two domain "Insights" layers relocated out of
            this shell (Decompose SuperAdmin M1/M3) take the slot instead — a
            real number, linking straight to where the detail now lives. */}
        <div className="card" style={{ padding:'20px 22px' }}>
          <div style={{ fontSize:13, fontWeight:700, color:'var(--ink)', marginBottom:14 }}>Platform Insights</div>
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            <Link to="/lens" style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 12px', borderRadius:'var(--r)', border:'1px solid var(--border)', textDecoration:'none', color:'inherit' }}>
              <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                <Icon name="alertCircle" size={16} color={platformInsights.lens.critical > 0 ? 'var(--red)' : 'var(--ink3)'} />
                <div>
                  <div style={{ fontSize:12.5, fontWeight:600, color:'var(--ink)' }}>Source — open engineering items</div>
                  <div style={{ fontSize:11, color:'var(--ink3)' }}>
                    {platformInsights.lens.critical > 0 ? `${platformInsights.lens.critical} critical · ` : ''}across every part of the platform
                  </div>
                </div>
              </div>
              <div style={{ fontSize:18, fontWeight:800, color:'var(--ink)' }}>{platformInsights.lens.openTotal}</div>
            </Link>
            <Link to="/nexushr/platform-devices" style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 12px', borderRadius:'var(--r)', border:'1px solid var(--border)', textDecoration:'none', color:'inherit' }}>
              <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                <Icon name="fingerprint" size={16} color={platformInsights.devices.error > 0 ? 'var(--red)' : 'var(--ink3)'} />
                <div>
                  <div style={{ fontSize:12.5, fontWeight:600, color:'var(--ink)' }}>Attendance devices — all tenants</div>
                  <div style={{ fontSize:11, color:'var(--ink3)' }}>
                    {platformInsights.devices.online} online · {platformInsights.devices.offline} offline
                    {platformInsights.devices.error > 0 ? ` · ${platformInsights.devices.error} error` : ''}
                  </div>
                </div>
              </div>
              <div style={{ fontSize:18, fontWeight:800, color:'var(--ink)' }}>{platformInsights.devices.total}</div>
            </Link>
            <div style={{ fontSize:11, color:'var(--ink3)', textAlign:'center' }}>
              Filterable, exportable detail for devices is in <Link to="/hudubi/reports" style={{ color:'var(--teal)', fontWeight:600 }}>HuduBI Reports</Link> — "Attendance devices by status".
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   COMPANIES VIEW
══════════════════════════════════════════════════ */
type TypeChoice = CustomerAccountType | 'unclassified';
const TYPE_LABELS = { individual: 'Individual', company: 'Company', unclassified: 'Unclassified' };
interface CoForm { name: string; plan: string; accountType: TypeChoice }
const CO_FORM_DEFAULT: CoForm = { name: '', plan: 'starter', accountType: 'unclassified' };

function AccountTypeField({ value, onChange }: { value: TypeChoice; onChange: (value: TypeChoice) => void }) {
  return <div className="space-y-1">
    <label className="text-xs font-bold">Account type</label>
    <Select value={value} onValueChange={v => onChange(v as TypeChoice)}>
      <SelectTrigger aria-label="Account type"><SelectValue /></SelectTrigger>
      <SelectContent>{Object.entries(TYPE_LABELS).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

// Each row already has a real checkbox + name — a different dot colour per
// app added nothing but visual noise, since the checkbox state (not colour)
// is what carries the actual information here.
const TENANT_APPS: { id: string; name: string }[] = [
  { id: 'clearos',   name: 'ClearOS' },
  { id: 'finops',    name: 'FinOps' },
  { id: 'nexushr',     name: 'Axis' },
  { id: 'bliss',     name: 'Bliss' },
  { id: 'complyos',  name: 'Custodia' },
  { id: 'crm',       name: 'CRM' },
  { id: 'cloud',     name: 'Cloud' },
  { id: 'email',     name: 'Email' },
  { id: 'contacts',  name: 'Contacts' },
  { id: 'ai',        name: 'AI' },
  { id: 'store',     name: 'Store' },
  { id: 'ondi',      name: 'Ondi' },
  { id: 'tracking',  name: 'Tracking' },
  { id: 'workspace', name: 'Admin' },
  { id: 'demurrage',     name: 'Demurrage' },
  { id: 'cargotracker',  name: 'CargoTracker' },
  { id: 'petti',         name: 'Petti' },
  { id: 'notes',         name: 'Notes' },
  { id: 'sign',          name: 'eSign' },
  { id: 'sms',           name: 'SMS' },
];

interface TenantCustomer {
  id: string; name: string; email: string | null; phone: string | null; phone_wa: string | null;
  account_status: string; active: boolean; created_at: string;
}

interface TenantFinanceOverview {
  capabilitySummary: FinanceCapabilitySummary;
  configuration: FinanceConfiguration;
}

export function CompaniesView() {
  const { user, impersonate } = useAuth();
  const { me } = useStaff();
  const canImpersonate = user?.role === 'SUPER_ADMIN';
  const admin = canImpersonate || !!me?.isSuperAdmin;
  const manage = admin || (!!me?.platformWide && hasPerm(me, 'customers.manage'));
  const billing = admin || (!!me?.platformWide && hasPerm(me, 'billing.change'));
  const [impersonating, setImpersonating] = useState<string|null>(null);
  const [params, setParams] = useSearchParams();
  const mine = params.get('mine') === '1';
  const search = params.get('q') ?? '';
  const [draft, setDraft] = useState(search);
  const pageSize = [10, 25, 50, 100].includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 25;
  const offset = Math.min(100000, Math.max(0, Math.floor(Number(params.get('offset')) || 0)));
  const [details, setDetails] = useState(false);
  const [compact, setCompact] = useState(true);
  const [revision, setRevision] = useState(0);
  const load = () => setRevision(value => value + 1);
  const change = (key: string, value: string) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (key !== 'offset') next.delete('offset');
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    if (draft.trim() === search) return;
    const timer = setTimeout(() => change('q', draft.trim()), 350);
    return () => clearTimeout(timer);
  }, [draft, search]);
  const query = new URLSearchParams(params);
  query.set('limit', String(pageSize));
  query.set('offset', String(offset));
  const path = '/v1/staff/customers?' + query;
  const [result, setResult] = useState<{ items: StaffCustomerRow[]; total: number } | null>(null);
  const [listError, setListError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setListError('');
    apiFetch<{ items: StaffCustomerRow[]; total: number }>(path, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(err => { if (!controller.signal.aborted) setListError(err.message); });
    return () => controller.abort();
  }, [path, revision]);
  useEffect(() => {
    if (result && offset && !result.items.length) change('offset', String(Math.max(0, Math.ceil(result.total / pageSize) - 1) * pageSize));
  }, [result, offset, pageSize]);
  const [showAdd, setShowAdd] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [form, setForm] = useState<CoForm>(CO_FORM_DEFAULT);
  const [editForm, setEditForm] = useState<CoForm>(CO_FORM_DEFAULT);
  const [selectedCoId, setSelectedCoId] = useState<string|null>(null);
  const [editEnabledApps, setEditEnabledApps] = useState<Record<string, boolean>>({});
  const [addonsCatalog, setAddonsCatalog] = useState<Addon[]>([]);
  const [editAddonGrants, setEditAddonGrants] = useState<Record<string, boolean>>({});
  const [editFinance, setEditFinance] = useState<TenantFinanceOverview | null>(null);
  const [editFinanceLoading, setEditFinanceLoading] = useState(false);

  useEffect(() => {
    if (!showEdit || !billing) return;
    apiFetch('/v1/addons').then(res => setAddonsCatalog((res.data as any[]).map(mapAddonFromApi))).catch(() => {});
  }, [showEdit, billing]);

  const [deleteTarget, setDeleteTarget] = useState<StaffCustomerRow|null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function handleImpersonate(co: StaffCustomerRow) {
    setImpersonating(co.id);
    try {
      await impersonate(co.id);
    } catch (err: any) {
      setImpersonating(null);
      showAlert(`Login As failed: ${err?.message ?? 'No active admin found for this company.'}`);
    }
  }

  async function addCompany() {
    if (!form.name.trim()) return;
    try {
      await apiFetch('/v1/superadmin/tenants', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          account_type: form.accountType === 'unclassified' ? null : form.accountType,
          slug: form.name.split(' ')[0].toLowerCase(),
          plan: form.plan,
          active: true
        })
      });
      await load();
      setForm(CO_FORM_DEFAULT);
      setShowAdd(false);
    } catch (err: any) {
      showAlert(`Failed to add company: ${err?.message ?? 'Unknown error'}`);
    }
  }

  const [grantsLoaded, setGrantsLoaded] = useState(false);
  const editRequest = React.useRef(0);
  function openEdit(co: StaffCustomerRow) {
    const request = ++editRequest.current;
    setSelectedCoId(co.id);
    setEditForm({
      name: co.name,
      plan: co.plan,
      accountType: co.account_type ?? 'unclassified',
    });
    setEditEnabledApps({});
    setEditAddonGrants({});
    setEditFinance(null);
    setEditFinanceLoading(true);
    setShowEdit(true);
    setGrantsLoaded(false);
    if (billing) Promise.all([
      apiFetch(`/v1/superadmin/tenants/${co.id}/apps`), apiFetch(`/v1/superadmin/tenants/${co.id}/addons`),
    ]).then(([apps, addons]) => {
      if (request !== editRequest.current) return;
      setEditEnabledApps(apps.enabledApps || {}); setEditAddonGrants(addons.addonGrants || {}); setGrantsLoaded(true);
    }).catch(() => showAlert('Could not load app and add-on grants.'));
    if (admin || hasPerm(me, 'billing.view')) apiFetch(`/v1/superadmin/tenants/${co.id}/finance`)
      .then((r: TenantFinanceOverview) => request === editRequest.current && setEditFinance(r))
      .catch(() => request === editRequest.current && setEditFinance(null))
      .finally(() => request === editRequest.current && setEditFinanceLoading(false));
  }

  async function saveEditCompany() {
    if (!selectedCoId) return;
    try {
      await apiFetch(`/v1/superadmin/tenants/${selectedCoId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          account_type: editForm.accountType === 'unclassified' ? null : editForm.accountType,
          ...(billing ? { plan: editForm.plan } : {})
        })
      });
      if (billing && grantsLoaded) {
      await apiFetch(`/v1/superadmin/tenants/${selectedCoId}/apps`, {
        method: 'PATCH',
        body: JSON.stringify({ enabledApps: editEnabledApps }),
      });
      await apiFetch(`/v1/superadmin/tenants/${selectedCoId}/addons`, {
        method: 'PATCH',
        body: JSON.stringify({ addonGrants: editAddonGrants }),
      });
      }
      await load();
      setShowEdit(false);
      setSelectedCoId(null);
    } catch (err: any) {
      showAlert(`Failed to update company: ${err?.message ?? 'Unknown error'}`);
    }
  }

  async function toggleSuspend(co: StaffCustomerRow) {
    const suspending = co.active;
    const verb = suspending ? 'suspend' : 'reactivate';
    const warning = suspending
      ? `Suspend ${co.name}? Every user at this company will be signed out of any active session and unable to sign back in until you reactivate it.`
      : `Reactivate ${co.name}? Their staff will be able to sign in again immediately.`;
    if (!(await showConfirm(warning, { confirmLabel: suspending ? 'Suspend' : 'Reactivate' }))) return;
    try {
      await apiFetch(`/v1/superadmin/tenants/${co.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !suspending }),
      });
      await load();
    } catch (err: any) {
      showAlert(`Failed to ${verb} company: ${err?.message ?? 'Unknown error'}`);
    }
  }

  async function confirmDeleteCompany() {
    if (!deleteTarget || deleteConfirmText !== deleteTarget.name || deleting) return;
    setDeleting(true);
    try {
      await apiFetch(`/v1/superadmin/tenants/${deleteTarget.id}`, { method: 'DELETE' });
      await load();
      setDeleteTarget(null);
      setDeleteConfirmText('');
    } catch (err: any) {
      showAlert(`Failed to delete company: ${err?.message ?? 'Unknown error'}`);
    } finally {
      setDeleting(false);
    }
  }

  const filter = (key: string, label: string, options: { value: string; label: string }[]) => ({
    label, allLabel: 'All', value: params.get(key), options, onChange: (value: string | null) => change(key, value ?? ''),
  });
  return (<div className="console-page">
    <PageHeader crumbs={['Console', 'Customers']} titlePlain={mine ? 'My' : undefined} titleEm={mine ? 'customers' : 'Customers'} actions={<div className="console-row">
      <Button variant="outline" size="sm" onClick={load}>Refresh</Button>
      {hasPerm(me, 'customers.export') && <Button variant="outline" size="sm" onClick={() => apiDownload('/v1/staff/customers/export?' + query, 'customers.csv')}>Export CSV</Button>}
      {admin && <Button size="sm" onClick={() => setShowAdd(true)}>Add customer</Button>}
    </div>} />
    <SearchToolbar search={draft} onSearch={setDraft} placeholder="Search customers or contacts…" quickFilters={[
      filter('mine', 'Ownership', [{ value: '1', label: 'My customers' }]),
      filter('type', 'Account type', Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }))),
      filter('status', 'Status', [{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }]),
      filter('plan', 'Plan', [...Object.keys(PLAN_CFG), 'starter-tzs', 'business-tzs', 'scale-tzs'].map(value => ({ value, label: value }))),
    ]} />
    <div className="console-row">
      <Button size="xs" variant="outline" aria-pressed={details} onClick={() => setDetails(!details)}>Account details</Button>
      <Button size="xs" variant="outline" aria-pressed={compact} onClick={() => setCompact(!compact)}>Compact rows</Button>
    </div>
    <LoadState loading={!result && !listError} error={listError || null} onRetry={load}>
      {result && <><DataTable compact={compact} headers={['Customer', 'Account type', 'Primary contact', 'Account owner', 'Plan', 'Open cases', 'Status',
        ...(details ? ['Users', 'Subdomain', 'Customer since'] : []), 'Actions']}>
        {result.items.map(co => <TR key={co.id}>
          <TD><Link className="console-cell-main" to={`/console/customers/${co.id}`}><CompanyAvatar name={co.name} logoUrl={co.logo_url} size={28} />{co.name}</Link></TD>
          <TD>{TYPE_LABELS[co.account_type ?? 'unclassified']}</TD>
          <TD>{co.contact_name ? <span className="console-cell-main"><PersonAvatar kind="contacts" name={co.contact_name} size={24} />{co.contact_name}</span> : '—'}<div className="console-cell-sub">{co.contact_email}</div></TD>
          <TD>{co.owner_name ? <span className="console-cell-main"><PersonAvatar userId={co.owner_user_id} name={co.owner_name} src={co.owner_avatar_url} size={24} />{co.owner_name}</span> : 'Unassigned'}</TD>
          <TD>{co.plan}</TD><TD>{co.open_cases}</TD><TD><UiBadge variant={co.active ? 'success' : 'gray'}>{co.active ? 'Active' : 'Suspended'}</UiBadge></TD>
          {details && <><TD>{co.users}</TD><TD>{co.subdomain || '—'}</TD><TD>{fmtDate(co.created_at)}</TD></>}
          <TD><div className="console-row">
            {canImpersonate ? <Button size="xs" variant="outline" disabled={!!impersonating} onClick={() => handleImpersonate(co)}>Sign in as</Button> :
              hasPerm(me, 'access.request') && <Button asChild size="xs" variant="outline"><Link to={`/console/access/new?tenant=${co.id}`}>Request access</Link></Button>}
            {manage && <>
              <ActBtn icon="edit" title="Edit customer" onClick={() => openEdit(co)} />
              <ActBtn icon={co.active ? 'lock' : 'unlock'} title={co.active ? 'Suspend customer' : 'Reactivate customer'} onClick={() => toggleSuspend(co)} />
              <ActBtn icon="trash" title="Delete customer" onClick={() => { setDeleteTarget(co); setDeleteConfirmText(''); }} />
            </>}
          </div></TD>
        </TR>)}
      </DataTable>
      {!result.items.length && <p className="console-state">No customers match this view.</p>}
      <PaginationBar page={Math.floor(offset / pageSize) + 1} pageSize={pageSize} pageSizeOptions={[10,25,50,100]} total={result.total}
        onPageChange={page => change('offset', String((page - 1) * pageSize))} onPageSizeChange={size => change('limit', String(size))} itemLabel="customer" />
      </>}
    </LoadState>
      {/* Add customer Dialog */}
      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent className="max-w-md p-0 overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border bg-card">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center border border-teal-200 dark:border-teal-800">
                <Icon name="plus" size={18} />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-foreground">Add customer</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Create a customer workspace.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="p-6 space-y-3.5">
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground/85 block">Customer name *</label>
              <Input
                value={form.name}
                onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                placeholder="Summit Traders Ltd"
                autoFocus
              />
            </div>

            <AccountTypeField value={form.accountType} onChange={accountType => setForm(p => ({ ...p, accountType }))} />
            <div className="space-y-1">
              <label className="text-xs font-bold text-foreground/85 block">Subscription Tier</label>
              <Select value={form.plan} onValueChange={v => setForm(p => ({ ...p, plan: v as PlanId }))}>
                <SelectTrigger className="w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PLAN_CFG) as PlanId[]).map(k => (
                    <SelectItem key={k} value={k}>{PLAN_CFG[k].label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="p-4 border-t border-border bg-muted/20 gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={addCompany}
              disabled={!form.name.trim()}
            >
              Add customer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit customer Dialog */}
      <Dialog open={showEdit} onOpenChange={setShowEdit}>
        <DialogContent className="max-w-xl p-0 overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border bg-card">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950 text-teal-600 dark:text-teal-400 flex items-center justify-center border border-teal-200 dark:border-teal-800">
                <Icon name="edit" size={18} />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-foreground">Edit customer</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Update subscription tier, enabled applications, and add-on grants.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <DialogBody className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
            <AccountTypeField value={editForm.accountType} onChange={accountType => setEditForm(p => ({ ...p, accountType }))} />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-foreground/85 block">Customer name</label>
                <Input
                  value={editForm.name}
                  onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))} aria-label="Customer name" />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-foreground/85 block">Subscription Tier</label>
                <Select disabled={!billing} value={editForm.plan} onValueChange={v => setEditForm(p => ({ ...p, plan: v as PlanId }))}>
                  <SelectTrigger className="w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PLAN_CFG) as PlanId[]).map(k => (
                      <SelectItem key={k} value={k}>{PLAN_CFG[k].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {billing && grantsLoaded && <>
            <div className="space-y-1.5 pt-1">
              <label className="text-xs font-bold text-foreground/85 block">Enabled Workspace Applications</label>
              <div className="grid grid-cols-2 gap-2 p-3 bg-muted/40 rounded-lg border border-border">
                {TENANT_APPS.map(app => {
                  const enabled = editEnabledApps[app.id] !== false;
                  return (
                    <label key={app.id} className="flex items-center gap-2 text-xs text-foreground cursor-pointer py-0.5">
                      <Checkbox
                        checked={enabled}
                        onCheckedChange={c => setEditEnabledApps(p => ({ ...p, [app.id]: c === true }))}
                      />
                      <span>{app.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {addonsCatalog.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <label className="text-xs font-bold text-foreground/85 block">Platform Add-ons</label>
                <div className="grid grid-cols-2 gap-2 p-3 bg-muted/40 rounded-lg border border-border">
                  {addonsCatalog.map(addon => {
                    const granted = editAddonGrants[addon.code] === true;
                    return (
                      <label key={addon.code} className="flex items-center gap-2 text-xs text-foreground cursor-pointer py-0.5">
                        <Checkbox
                          checked={granted}
                          onCheckedChange={c => setEditAddonGrants(p => ({ ...p, [addon.code]: c === true }))}
                        />
                        <span>{addon.name} <span className="text-muted-foreground font-mono">(${addon.monthly}/mo)</span></span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5 pt-1">
              <label className="text-xs font-bold text-foreground/85 block">Finance Module Access</label>
              <div className="p-3 bg-muted/40 rounded-lg border border-border">
                {editFinanceLoading ? (
                  <SectionLoading label="Loading Finance access" />
                ) : editFinance ? (() => {
                  const summary = editFinance.capabilitySummary;
                  const enabled = summary.capabilities.filter(item => item.enabled).length;
                  const available = summary.capabilities.filter(item => item.state === 'available').length;
                  const locked = summary.capabilities.filter(item => item.state === 'not_entitled').length;
                  const quota = summary.usage.limit == null
                    ? `${summary.usage.used.toLocaleString()} actions · Unlimited`
                    : `${summary.usage.used.toLocaleString()} / ${summary.usage.limit.toLocaleString()} actions`;
                  return (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <UiBadge variant={summary.edition === 'advanced' ? 'brand' : 'gray'}>
                          {summary.edition === 'advanced' ? 'Finance Advanced' : 'Finance Basic'}
                        </UiBadge>
                        <span className="text-[11px] text-muted-foreground">{quota} / {summary.usage.period}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          ['Enabled', enabled, 'var(--green)'],
                          ['Available', available, 'var(--gold)'],
                          ['Plan locked', locked, 'var(--ink3)'],
                        ].map(([label, value, color]) => (
                          <div key={String(label)} className="bg-card border border-border rounded-md p-2 text-center">
                            <div className="text-sm font-bold" style={{ color: String(color) }}>{value}</div>
                            <div className="text-[10px] text-muted-foreground">{label}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })() : (
                  <span className="text-xs text-muted-foreground">Finance access details unavailable.</span>
                )}
              </div>
            </div>
            </>}
          </DialogBody>

          <DialogFooter className="p-4 border-t border-border bg-muted/20 gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowEdit(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={saveEditCompany}
              disabled={!editForm.name.trim()}
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={o => { if (!o) { setDeleteTarget(null); setDeleteConfirmText(''); } }}>
        <DialogContent className="sm:max-w-md">
          {deleteTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Delete {deleteTarget.name}?</DialogTitle>
              </DialogHeader>
              <div style={{ display:'flex', flexDirection:'column', gap:12, padding:'4px 0' }}>
                <p style={{ fontSize:13, color:'var(--ink2)', margin:0 }}>
                  This permanently deletes every shipment, invoice, document and user account belonging to <strong>{deleteTarget.name}</strong>. This cannot be undone — there is no backup or recovery.
                </p>
                <p style={{ fontSize:13, color:'var(--ink2)', margin:0 }}>
                  Type <strong>{deleteTarget.name}</strong> to confirm.
                </p>
                <Input
                  value={deleteConfirmText}
                  onChange={e => setDeleteConfirmText(e.target.value)}
                  placeholder={deleteTarget.name}
                  autoFocus
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setDeleteTarget(null); setDeleteConfirmText(''); }}>Cancel</Button>
                <Button
                  variant="destructive"
                  disabled={deleteConfirmText !== deleteTarget.name || deleting}
                  onClick={confirmDeleteCompany}
                >
                  {deleting ? 'Deleting…' : 'Delete permanently'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}


export function WorkspaceCustomers({ customer }: { customer: { id: string; name: string } }) {
  const { impersonateCustomer, user } = useAuth();
  const [error, setError] = useState('');
  const [customersCo, setCustomersCo] = useState<{ id: string; name: string } | null>(null);
  const [tenantCustomers, setTenantCustomers] = useState<TenantCustomer[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [impersonatingCustomerId, setImpersonatingCustomerId] = useState<string|null>(null);
  const [resyncingCloud, setResyncingCloud] = useState(false);

  async function openCustomers(co: { id: string; name: string }) {
    setCustomersCo(co);
    setLoadingCustomers(true); setError('');
    try {
      const res = await apiFetch(`/v1/superadmin/tenants/${co.id}/customers`);
      setTenantCustomers(Array.isArray(res?.data) ? res.data : []);
    } catch {
      setError('Could not load workspace customers.'); setTenantCustomers([]);
    } finally {
      setLoadingCustomers(false);
    }
  }

  async function handleImpersonateCustomer(customer: TenantCustomer) {
    setImpersonatingCustomerId(customer.id);
    try {
      await impersonateCustomer(customer.id);
    } catch (err: any) {
      setImpersonatingCustomerId(null);
      showAlert(`Login As Customer failed: ${err?.message ?? 'Unknown error'}`);
    }
  }

  async function handleResyncCloudLinks() {
    if (!customersCo || resyncingCloud) return;
    setResyncingCloud(true);
    try {
      const res = await apiFetch(`/v1/superadmin/tenants/${customersCo.id}/resync-cloud-links`, { method: 'POST' });
      showAlert(`Retagged ${res.customersTagged} customer folder(s) and ${res.shipmentsTagged} shipment folder(s).`, { title: 'Cloud links resynced', variant: 'success' });
    } catch (err: any) {
      showAlert(`Resync failed: ${err?.message ?? 'Unknown error'}`);
    } finally {
      setResyncingCloud(false);
    }
  }

  return <><Button variant="outline" size="sm" onClick={() => openCustomers(customer)}>Workspace customers</Button>
      {/* Customers List Dialog */}
      <Dialog open={!!customersCo} onOpenChange={o => { if (!o) setCustomersCo(null); }}>
        <DialogContent className="max-w-2xl p-0 overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border bg-card flex flex-row items-center justify-between">
            <div>
              <DialogTitle className="text-base font-bold text-foreground">
                {customersCo?.name} — Workspace customers
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                Client accounts registered in this company&apos;s workspace.
              </DialogDescription>
            </div>
            <Tip label="Retag customer and shipment Cloud folders created before entity linking existed" side="top">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resyncingCloud}
                onClick={handleResyncCloudLinks}
                className="h-8 text-xs font-semibold"
              >
                {resyncingCloud ? 'Resyncing…' : 'Resync Cloud Links'}
              </Button>
            </Tip>
          </DialogHeader>

          <DialogBody className="p-4 max-h-[70vh] overflow-y-auto">
            {loadingCustomers ? (
              <div className="text-center py-8 text-xs text-muted-foreground">Loading customers…</div>
            ) : error ? <p role="alert">{error}</p> : tenantCustomers.length === 0 ? (
              <div className="text-center py-8 text-xs text-muted-foreground">This company has no customers yet.</div>
            ) : (
              <DataTable compact={true} headers={['Customer','Contact','Status','Actions']}>
                {tenantCustomers.map(cust => (
                  <TR key={cust.id}>
                    <TD>
                      <span className="inline-flex items-center gap-2">
                        <PersonAvatar userId={cust.id} kind="customers" name={cust.name} size={22} />
                        <span className="font-semibold text-xs">{cust.name}</span>
                      </span>
                    </TD>
                    <TD>
                      <div className="text-xs">{cust.email || '—'}</div>
                      <div className="text-[11px] text-muted-foreground">{cust.phone || cust.phone_wa || ''}</div>
                    </TD>
                    <TD>
                      <Badge cfg={cust.active ? { label: cust.account_status || 'Active', color:'var(--green)', bg:'var(--green-l)' } : { label:'Inactive', color:'var(--ink3)', bg:'var(--bg)' }} />
                    </TD>
                    <TD right>
                      <button
                        type="button"
                        title={`Login as ${cust.name}`}
                        disabled={user?.role !== 'SUPER_ADMIN' || !!impersonatingCustomerId}
                        onClick={() => handleImpersonateCustomer(cust)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '2px 8px',
                          borderRadius: 'var(--r-sm)',
                          border: '1px solid var(--teal)',
                          background: 'var(--teal-l)',
                          color: 'var(--teal)',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: impersonatingCustomerId ? 'not-allowed' : 'pointer',
                          fontFamily: 'var(--font)',
                          opacity: impersonatingCustomerId === cust.id ? 0.6 : 1,
                          whiteSpace: 'nowrap',
                          minHeight: 24,
                          boxSizing: 'border-box',
                          lineHeight: 1.2
                        }}
                        data-ui-native-button=""
                      >
                        <Icon name="eye" size={10} color="var(--teal)" />
                        {impersonatingCustomerId === cust.id ? 'Switching…' : 'Login As Customer'}
                      </button>
                    </TD>
                  </TR>
                ))}
              </DataTable>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

  </>;
}
