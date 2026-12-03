import { useEffect, useState } from 'react';
import { Link, useNavigate } from '../../lib/router.js';
import { PaginationBar } from '../../components/PaginationBar.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { apiDownload, apiFetch } from '../../lib/api.js';
import { LoadState, fmtDate, fmtRel, hasPerm, useStaff, useStaffData } from './console-shared.js';
import { DataTable, Empty, Facts, KpiGrid, KpiLink, Notice, Panel, Pill, TD, TR, appName } from './console-ui.js';

type Msg = { ok: boolean; text: string } | null;
function useAct(reload: () => unknown) {
  const [msg, setMsg] = useState<Msg>(null);
  const act = async (fn: () => Promise<unknown>, ok = 'Saved.') => {
    setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); reload(); return true; } catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'That did not work.' }); return false; }
  };
  return { msg, act };
}

// ── Security ──────────────────────────────────────────────────────────────
export { ConsoleSecurity } from './ConsoleSecurity.js';

// ── Billing ───────────────────────────────────────────────────────────────
export function ConsoleBilling() {
  const { me } = useStaff();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useStaffData<any>('/v1/staff/billing');
  const invoices: any[] = data?.invoices ?? [];
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', 'Billing']} titlePlain="Billing" titleEm="summary"
        actions={<div className="console-row">
          {hasPerm(me, 'billing.export') && <Button variant="outline" onClick={() => apiDownload('/v1/staff/billing/export', 'subscription-invoices.csv')}>Export CSV</Button>}
          {me?.tools.includes('subscriptions') && <Button asChild><Link to="/console/billing/subscriptions">Manage subscriptions</Link></Button>}
        </div>} />
      <LoadState loading={loading} error={error} onRetry={reload}>
        {data && <>
          <KpiGrid>
            {data.plans.map((p: any) => <KpiLink key={p.plan} title={String(p.plan ?? 'No plan')} value={String(p.customers)} icon="creditCard" color="var(--teal)" hint="Customers" />)}
          </KpiGrid>
          <Panel title="Recent subscription invoices" sub={`${invoices.length} in your scope`} icon="fileText" flush>
            {invoices.length ? (
              <DataTable headers={['Invoice', 'Customer', 'Plan', 'Amount', 'Period from']}>
                {invoices.map((i: any) => (
                  <TR key={i.id} onClick={() => navigate(`/console/customers/${i.tenant_id}`)}>
                    <TD nowrap><span className="console-mono">{i.invoice_number}</span></TD>
                    <TD><span className="console-cell-main"><CompanyAvatar name={i.customer_name} size={24} /><span className="console-cell-title" style={{ fontWeight: 500 }}>{i.customer_name}</span></span></TD>
                    <TD nowrap>{i.plan_code}</TD>
                    <TD nowrap><strong>{i.currency} {Number(i.amount).toLocaleString()}</strong></TD>
                    <TD nowrap>{String(i.period_start).slice(0, 10)}</TD>
                  </TR>
                ))}
              </DataTable>
            ) : <Empty icon="fileText" title="No subscription invoices" />}
          </Panel>
        </>}
      </LoadState>
    </div>
  );
}

// ── Audit & reports ───────────────────────────────────────────────────────
export function ConsoleAudit() {
  const { me } = useStaff();
  const [action, setAction] = useState('');
  const [applied, setApplied] = useState('');
  const [staffPage, setStaffPage] = useState(1);
  const [operatorPage, setOperatorPage] = useState(1);
  const pageSize = 20;
  useEffect(() => {
    const timer = setTimeout(() => {
      if (action.trim() !== applied) { setApplied(action.trim()); setStaffPage(1); }
    }, 400);
    return () => clearTimeout(timer);
  }, [action, applied]);
  const qs = applied ? `?action=${encodeURIComponent(applied)}` : '';
  const params = new URLSearchParams({ action: applied, limit: String(pageSize), operatorLimit: String(pageSize),
    offset: String((staffPage - 1) * pageSize), operatorOffset: String((operatorPage - 1) * pageSize) });
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', 'Audit & reports']} titlePlain="Staff" titleEm="activity"
        actions={hasPerm(me, 'audit.export') ? <Button variant="outline" onClick={() => apiDownload(`/v1/staff/audit/export${qs}`, 'staff-audit.csv')}>Export CSV</Button> : undefined} />
      <SearchToolbar search={action} onSearch={setAction} placeholder="Filter by action…"
        quickFilter={{ label: 'Area', allLabel: 'All actions', value: ['staff.', 'access.', 'case.', 'platform_admin.'].includes(applied) ? applied : null,
          options: [{ value: 'staff.', label: 'Staff grants' }, { value: 'access.', label: 'Customer access' }, { value: 'case.', label: 'Cases' }, { value: 'platform_admin.', label: 'Platform tools' }],
          onChange: v => setAction(v ?? '') }} />
      <AuditResults key={params.toString()} query={params.toString()} staffPage={staffPage} operatorPage={operatorPage}
        pageSize={pageSize} onStaffPage={setStaffPage} onOperatorPage={setOperatorPage} />
    </div>
  );
}

function AuditResults({ query, staffPage, operatorPage, pageSize, onStaffPage, onOperatorPage }: {
  query: string; staffPage: number; operatorPage: number; pageSize: number;
  onStaffPage: (page: number) => void; onOperatorPage: (page: number) => void;
}) {
  const { data, loading, error, reload } = useStaffData<any>(`/v1/staff/audit?${query}`);
  const staffActions: any[] = data?.staffActions ?? [];
  return (
      <LoadState loading={loading} error={error} onRetry={reload}>
        {data && <>
          <Panel title="Staff actions" icon="fileText" flush>
            {staffActions.length ? (
              <DataTable headers={['When', 'Who', 'Action', 'Target', 'Purpose', 'Result']}>
                {staffActions.map((a: any) => (
                  <TR key={a.id}>
                    <TD nowrap>{fmtDate(a.created_at)}</TD>
                    <TD nowrap><span className="console-cell-main"><PersonAvatar userId={a.actor_user_id} name={a.actor_name ?? 'System'} src={a.actor_avatar_url} size={24} />{a.actor_name ?? 'System'}</span></TD>
                    <TD nowrap><span className="console-mono">{a.action}</span></TD>
                    <TD><span className="console-cell-sub" style={{ overflowWrap: 'anywhere' }}>{a.target_type} {a.target_id ? String(a.target_id).slice(0, 12) : ''}{a.app_id ? ` · ${appName(a.app_id)}` : ''}</span></TD>
                    <TD>{a.purpose ?? <span style={{ color: 'var(--ink3)' }}>—</span>}</TD>
                    <TD nowrap><span style={{ fontWeight: 700, fontSize: 'var(--text-xs, 11px)', color: a.outcome === 'ok' ? 'var(--green)' : 'var(--red)' }}>{a.outcome === 'ok' ? 'OK' : a.outcome === 'denied' ? 'Denied' : 'Error'}</span></TD>
                  </TR>
                ))}
              </DataTable>
            ) : <Empty icon="fileText" title="No staff actions recorded" />}
            {data.staffTotal > 0 && <PaginationBar page={staffPage} pageSize={pageSize} total={data.staffTotal} onPageChange={onStaffPage} itemLabel="action" />}
          </Panel>
          <Panel title="Operator actions" sub="In customer workspaces" icon="eye" flush>
            {data.operatorActions.length ? (
              <ul className="console-list">
                {data.operatorActions.map((a: any) => (
                  <li key={a.id}><div className="console-list-main"><div className="console-list-title">{a.operator_name} — {String(a.action).replace(/_/g, ' ')}</div><div className="console-list-meta">{a.reason}</div></div><span className="console-muted">{fmtDate(a.created_at)}</span></li>
                ))}
              </ul>
            ) : <Empty icon="eye" title="None recorded" />}
            {data.operatorTotal > 0 && <PaginationBar page={operatorPage} pageSize={pageSize} total={data.operatorTotal} onPageChange={onOperatorPage} itemLabel="action" />}
          </Panel>
        </>}
      </LoadState>
  );
}

// ── Platform settings (operations) ────────────────────────────────────────
const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dur = (m: number) => (m >= 1440 && m % 1440 === 0 ? `${m / 1440} d` : m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`);

export function ConsoleSettings() {
  const { me } = useStaff();
  const { data, loading, error, reload } = useStaffData<any>('/v1/staff/settings');
  const { msg, act } = useAct(reload);
  const [sla, setSla] = useState<Record<string, { f: string; r: string }>>({});
  const manage = hasPerm(me, 'settings.manage');
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', 'Settings']} titlePlain="Support" titleEm="rules" />
      <Notice msg={msg} />
      <LoadState loading={loading} error={error} onRetry={reload}>
        {data && <>
          <div className="console-two">
              <Panel title="SLA targets" sub="Minutes, per priority" icon="clock" flush>
                <DataTable headers={['Priority', 'First response', 'Resolution', 'Clock', ...(manage ? [''] : [])]}>
                  {data.sla.map((p: any) => {
                    const v = sla[p.priority] ?? { f: String(p.first_response_minutes), r: String(p.resolution_minutes) };
                    const dirty = v.f !== String(p.first_response_minutes) || v.r !== String(p.resolution_minutes);
                    return (
                      <TR key={p.priority}>
                        <TD nowrap><Pill kind="priority" value={p.priority} /></TD>
                        <TD nowrap>{manage ? <Input type="number" min={5} aria-label={`${p.priority} first response minutes`} value={v.f} onChange={e => setSla({ ...sla, [p.priority]: { ...v, f: e.target.value } })} style={{ width: 96 }} /> : dur(p.first_response_minutes)}</TD>
                        <TD nowrap>{manage ? <Input type="number" min={5} aria-label={`${p.priority} resolution minutes`} value={v.r} onChange={e => setSla({ ...sla, [p.priority]: { ...v, r: e.target.value } })} style={{ width: 96 }} /> : dur(p.resolution_minutes)}</TD>
                        <TD nowrap>{p.business_hours_only ? 'Business hours' : '24/7'}</TD>
                        {manage && <TD right nowrap><Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty} onClick={() => act(() => apiFetch(`/v1/staff/settings/sla/${p.priority}`, { method: 'PUT', body: JSON.stringify({ first_response_minutes: Number(v.f), resolution_minutes: Number(v.r), business_hours_only: p.business_hours_only }) }), `${p.priority} SLA saved.`)}>Save</Button></TD>}
                      </TR>
                    );
                  })}
                </DataTable>
              </Panel>
              <Panel title="Business hours" sub="Waiting on the customer pauses the clock" icon="calendar">
                {data.businessHours ? <Facts items={[
                  ['Time zone', data.businessHours.timezone],
                  ['Working days', data.businessHours.work_days.map((d: number) => DAY[d]).join(', ')],
                  ['Hours', `${hhmm(data.businessHours.start_minute)} – ${hhmm(data.businessHours.end_minute)}`],
                  ['Holidays', data.businessHours.holidays.length ? data.businessHours.holidays.join(', ') : 'None'],
                ]} /> : <Empty icon="clock" title="No business hours set" />}
              </Panel>
          </div>
          <Panel title="Routing rules" sub="First match wins" icon="link" flush>
              {data.routingRules.length ? (
                <DataTable headers={['#', 'Rule', 'Matches', 'Sends to', 'State', ...(manage ? [''] : [])]}>
                  {data.routingRules.map((r: any) => (
                    <TR key={r.id}>
                      <TD nowrap>{r.position}</TD>
                      <TD><span className="console-cell-title">{r.name}</span></TD>
                      <TD>{[r.app_id && appName(r.app_id), r.category && `category ${r.category}`, r.priority && `priority ${r.priority}`].filter(Boolean).join(' · ') || 'Everything'}</TD>
                      <TD nowrap><strong>{r.team_name}</strong></TD>
                      <TD nowrap><Pill kind="active" value={String(!!r.active)} /></TD>
                      {manage && <TD right nowrap>{r.active && <Button size="sm" variant="outline" onClick={() => act(() => apiFetch(`/v1/staff/settings/routing-rules/${r.id}`, { method: 'DELETE' }), 'Rule turned off.')}>Turn off</Button>}</TD>}
                    </TR>
                  ))}
                </DataTable>
              ) : <Empty icon="link" title="No routing rules">Cases route by team coverage.</Empty>}
          </Panel>
        </>}
      </LoadState>
    </div>
  );
}
