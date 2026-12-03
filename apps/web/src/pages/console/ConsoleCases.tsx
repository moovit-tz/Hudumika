import { useEffect, useState, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog.js';
import { Icon } from '../../components/Icon.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { apiFetch, apiDownload } from '../../lib/api.js';
import { LoadState, fmtRel, hasPerm, useStaff, useStaffData } from './console-shared.js';
import { DataTable, Empty, KpiGrid, KpiLink, KPICard, Notice, Panel, Pill, TD, TR, appName } from './console-ui.js';

const isOpen = (s: string) => s === 'OPEN' || s === 'IN_PROGRESS';

/** The SLA cell: what is due next, or why nothing is. */
function SlaCell({ c }: { c: any }) {
  if (!isOpen(c.status)) return <Pill kind="outcome" value={c.customer_outcome ?? 'pending'} />;
  if (c.sla?.paused) return <Pill kind="sla" value="paused" />;
  if (c.sla?.overdue) return <Pill kind="sla" value="breached" />;
  const due = c.first_response_at ? c.resolution_due_at : c.first_response_due_at;
  return <span className="console-cell-sub" style={{ fontSize: 'var(--text-sm, 12px)' }}>{c.first_response_at ? 'Resolve' : 'Respond'} {fmtRel(due)}</span>;
}

export function CaseTable({ items, onClaimed, emptyTitle = 'No cases here', emptyText }: { items: any[]; onClaimed?: () => void; emptyTitle?: string; emptyText?: string }) {
  const { me } = useStaff();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const claim = async (c: any) => {
    setBusy(c.id); setMsg(null);
    try { await apiFetch(`/v1/staff/cases/${c.id}/claim`, { method: 'POST', body: JSON.stringify({ version: c.version }) }); setMsg({ ok: true, text: `${c.ref_number} is now yours.` }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'Could not claim.' }); }
    finally { setBusy(null); onClaimed?.(); }
  };
  if (!items.length) return <Empty icon="inbox" title={emptyTitle}>{emptyText}</Empty>;
  return (
    <div className="console-stack">
      <Notice msg={msg} />
      <DataTable headers={['Case', 'Customer', 'Product', 'Priority', 'Owner', 'SLA', '']}>
        {items.map(c => (
          <TR key={c.id} onClick={() => navigate(`/console/cases/${c.id}`)}>
            <TD style={{ minWidth: 260 }}>
              <div className="console-cell-main">
                <div style={{ minWidth: 0 }}>
                  <Link to={`/console/cases/${c.id}`} onClick={e => e.stopPropagation()} className="console-cell-title" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{c.subject}</Link>
                  <div className="console-cell-sub">
                    <span className="console-mono">{c.ref_number}</span> · <Pill kind="status" value={c.status} /> · {c.team_name ?? 'No team'} · opened {fmtRel(c.created_at)}
                    {c.escalated ? <> · <strong style={{ color: 'var(--red)' }}>Escalated</strong></> : null}
                  </div>
                </div>
              </div>
            </TD>
            <TD>
              <Link to={`/console/customers/${c.tenant_id}`} onClick={e => e.stopPropagation()} className="console-cell-main" style={{ textDecoration: 'none' }}>
                <CompanyAvatar name={c.customer_name} logoUrl={c.customer_logo_url} size={26} />
                <span className="console-cell-title" style={{ fontWeight: 500 }}>{c.customer_name}</span>
              </Link>
            </TD>
            <TD nowrap>{c.app ? <Link to={`/console/products/${c.app}`} onClick={e => e.stopPropagation()} style={{ color: 'var(--ink)' }}>{appName(c.app)}</Link> : '—'}</TD>
            <TD nowrap><div className="console-row" style={{ gap: 6 }}><Pill kind="priority" value={c.priority} /><Pill kind="severity" value={c.severity} /></div></TD>
            <TD nowrap>{c.owner_user_id
              ? <span className="console-cell-main"><PersonAvatar userId={c.owner_user_id} name={c.owner_name ?? '—'} src={c.owner_avatar_url} size={24} /><span>{c.owner_name}</span></span>
              : <span style={{ color: 'var(--ink3)' }}>Unassigned</span>}</TD>
            <TD nowrap><SlaCell c={c} /></TD>
            <TD right nowrap>
              {!c.owner_user_id && hasPerm(me, 'cases.claim') && isOpen(c.status) && (
                <Button size="sm" variant="outline" loading={busy === c.id} onClick={e => { e.stopPropagation(); claim(c); }}>Claim</Button>
              )}
            </TD>
          </TR>
        ))}
      </DataTable>
    </div>
  );
}

const QUEUES = [
  { value: 'all', label: 'All cases' }, { value: 'open', label: 'Open' }, { value: 'team', label: 'My teams' }, { value: 'unassigned', label: 'Unassigned' }, { value: 'onboarding', label: 'Onboarding' },
  { value: 'escalated', label: 'Escalations' }, { value: 'overdue', label: 'Overdue' }, { value: 'awaiting_outcome', label: 'Confirm outcome' }, { value: 'incidents', label: 'Incident cases' },
];

export function ConsoleCases() {
  const { me } = useStaff();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'incidents' && hasPerm(me, 'incidents.view') ? 'incidents' : hasPerm(me, 'cases.view') ? 'cases' : 'incidents';
  const queue = params.get('queue') ?? 'all';
  // `ticket` comes from links made by the former /admin/issues page.
  const search = params.get('q') ?? params.get('ticket') ?? '';
  const app = params.get('app');
  const kind = params.get('kind');
  const status = params.get('status');
  const [q, setQ] = useState(search);
  const set = (k: string, v: string | null) => setParams(p => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  // Search applies after a short pause in typing.
  useEffect(() => { const t = setTimeout(() => { if (q !== search) setParams(p => { const n = new URLSearchParams(p); n.delete('ticket'); if (q.trim()) n.set('q', q.trim()); else n.delete('q'); return n; }, { replace: true }); }, 350); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const filters = { queue, ...(search ? { q: search } : {}), ...(app ? { app } : {}), ...(kind ? { kind } : {}), ...(status ? { status } : {}) };
  const path = tab === 'cases' ? `/v1/staff/cases?${new URLSearchParams(filters)}` : null;
  const products = useStaffData<any>(tab === 'cases' && hasPerm(me, 'products.view') ? '/v1/staff/products' : null);
  const productOptions = (products.data?.items ?? []).map((p: any) => ({ value: p.app, label: appName(p.app) }));
  const cases = useStaffData<any>(path);
  const overview = useStaffData<any>(tab === 'cases' && hasPerm(me, 'overview.platform', 'overview.operations') ? '/v1/staff/overview' : null);
  const k = overview.data?.cases;
  const queueLabel = QUEUES.find(x => x.value === queue)?.label ?? 'Cases';
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', 'Cases & incidents']} titlePlain="Cases &" titleEm="incidents"
        actions={tab === 'cases' && hasPerm(me, 'cases.export') ? <Button variant="outline" onClick={() => apiDownload(`/v1/staff/cases/export?${new URLSearchParams(filters)}`, 'cases.csv')}>Export CSV</Button> : undefined} />
      {hasPerm(me, 'cases.view') && hasPerm(me, 'incidents.view') && (
        <Tabs value={tab} onValueChange={v => set('tab', v)}>
          <TabsList>
            <TabsTrigger value="cases"><span className="ds-tabs-trigger-label">Cases</span></TabsTrigger>
            <TabsTrigger value="incidents"><span className="ds-tabs-trigger-label">Incidents</span></TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {tab === 'cases' ? (
        <>
          {k && (
            <KpiGrid>
              <KpiLink to="/console/cases?queue=open" title="Open cases" value={String(k.open)} icon="inbox" color="var(--teal)" hint="Open or in progress" />
              <KpiLink to="/console/cases?queue=unassigned" title="Unassigned" value={String(k.unassigned)} icon="userPlus" color="var(--gold)" hint="Waiting for an owner" />
              <KpiLink to="/console/cases?queue=overdue" title="Overdue" value={String(k.overdue)} icon="clock" color="var(--red)" hint="Past due" />
              <KpiLink to="/console/cases?queue=awaiting_outcome" title="Confirm outcome" value={String(k.awaiting_outcome)} icon="checkCircle" color="var(--green)" hint="Resolved, not confirmed" />
            </KpiGrid>
          )}
          <SearchToolbar
            search={q} onSearch={setQ} placeholder="Search cases…"
            quickFilters={[
              { label: 'Queue', allLabel: 'All cases', value: queue === 'all' ? null : queue, options: QUEUES.filter(x => x.value !== 'all'), onChange: v => set('queue', v ?? 'all'), columns: 2 },
              { label: 'Status', allLabel: 'Any status', value: status, options: [{ value: 'OPEN', label: 'Open' }, { value: 'IN_PROGRESS', label: 'In progress' }, { value: 'RESOLVED', label: 'Resolved' }, { value: 'CLOSED', label: 'Closed' }], onChange: v => set('status', v) },
              { label: 'Type', allLabel: 'All types', value: kind, options: [{ value: 'bug', label: 'Bug reports' }, { value: 'general', label: 'Support requests' }], onChange: v => set('kind', v) },
              ...(productOptions.length ? [{ label: 'Product', allLabel: 'All products', value: app, options: productOptions, onChange: (v: string | null) => set('app', v), columns: 2 }] : []),
            ]}
          />
          <Panel title={queueLabel} sub={cases.data?.items ? `${cases.data.items.length} case${cases.data.items.length === 1 ? '' : 's'}${search ? ` matching “${search}”` : ''}` : undefined} icon="inbox" flush>
            <LoadState loading={cases.loading} error={cases.error} onRetry={cases.reload}>
              <CaseTable items={cases.data?.items ?? []} onClaimed={() => { cases.reload(); overview.reload(); }}
                emptyTitle={search ? 'No matching cases' : 'This queue is clear'} emptyText={search ? 'Try a different reference, subject or customer.' : 'No cases in this queue for your scope.'} />
            </LoadState>
          </Panel>
        </>
      ) : <Incidents />}
    </div>
  );
}

export function ConsoleMyWork() {
  const { me } = useStaff();
  const mine = useStaffData<any>('/v1/staff/cases?queue=mine');
  const team = useStaffData<any>(me?.teams.length ? '/v1/staff/cases?queue=team' : null);
  const reassign = useStaffData<any>(hasPerm(me, 'cases.assign') ? '/v1/staff/work/needs-reassignment' : null);
  const mineItems: any[] = mine.data?.items ?? [];
  const teamItems: any[] = team.data?.items ?? [];
  const hasTeam = !!me?.teams.length;
  const canAssign = hasPerm(me, 'cases.assign');
  const [selected, setSelected] = useState('mine');
  const queues = [
    { id: 'mine', label: 'Assigned to me', items: mineItems, source: mine, empty: 'Nothing assigned to you' },
    { id: 'overdue', label: 'Overdue', items: mineItems.filter(c => c.sla?.overdue), source: mine, empty: 'No overdue cases' },
    { id: 'waiting', label: 'Waiting on customer', items: mineItems.filter(c => c.sla?.paused), source: mine, empty: 'No cases waiting on a customer' },
    ...(hasTeam ? [
      { id: 'team', label: 'My teams’ cases', items: teamItems, source: team, empty: 'Your teams’ queues are clear' },
      { id: 'unclaimed', label: 'Unclaimed', items: teamItems.filter(c => !c.owner_user_id && isOpen(c.status)), source: team, empty: 'No cases to claim' },
    ] : []),
    ...(canAssign ? [{ id: 'reassign', label: 'Needs reassignment', items: reassign.data?.items ?? [], source: reassign, empty: 'No cases need reassignment' }] : []),
  ];
  const active = queues.find(q => q.id === selected) ?? queues[0];
  const isTeamQueue = active.id === 'team' || active.id === 'unclaimed';
  return (
    <div className="console-page console-my-work">
      <PageHeader crumbs={['Console', 'My work']} titlePlain="My" titleEm="work"
        subtitle={hasTeam ? me?.teams.map(t => t.name).join(' · ') : undefined} />
      <div className="my-work-layout">
        <nav className="card my-work-queues" aria-label="Work queues">
          <h2>Queues</h2>
          {queues.map(q => (
            <Button key={q.id} variant="ghost" size="sm" className="my-work-choice"
              aria-pressed={active.id === q.id} onClick={() => setSelected(q.id)}>
              <span>{q.label}</span><strong>{q.source.loading ? '…' : q.source.error ? '—' : q.items.length}</strong>
            </Button>
          ))}
        </nav>
        <Panel title={active.label} icon={isTeamQueue ? 'users' : active.id === 'reassign' ? 'alertTriangle' : 'inbox'}
          action={isTeamQueue && hasPerm(me, 'cases.view') ? <Button asChild variant="ghost" size="xs"><Link to="/console/cases?queue=team">Open team queue</Link></Button> : undefined} flush>
          <LoadState loading={active.source.loading} error={active.source.error} onRetry={active.source.reload}>
            {active.id === 'reassign' ? (<>
            {(reassign.data?.items ?? []).length ? (
              <ul className="console-list">
                {reassign.data.items.map((c: any) => (
                  <li key={c.id}>
                    <div className="console-list-main">
                      <Link to={`/console/cases/${c.id}`}><div className="console-list-title">{c.subject}</div></Link>
                      <div className="console-list-meta"><span className="console-mono">{c.ref_number}</span> · {c.owner_name && <><PersonAvatar userId={c.owner_user_id} name={c.owner_name} size={20} /> {c.owner_name} · </>}{c.reason}</div>
                    </div>
                    <Button asChild size="sm" variant="outline"><Link to={`/console/cases/${c.id}`}>Reassign</Link></Button>
                  </li>
                ))}
              </ul>
            ) : <Empty icon="checkCircle" title="No stranded work">Every open case has an available owner.</Empty>}
            </>) : <CaseTable items={active.items} emptyTitle={active.empty} onClaimed={() => {
              void mine.reload();
              if (hasTeam) void team.reload();
            }} />}
          </LoadState>
        </Panel>
      </div>
    </div>
  );
}

const INC_STEPS = [
  { value: 'investigating', label: 'Investigating' },
  { value: 'identified', label: 'Identified' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'resolved', label: 'Resolved' },
];
const SEVERITIES = [
  { value: 'S1', label: 'S1 · Critical' }, { value: 'S2', label: 'S2 · Major' },
  { value: 'S3', label: 'S3 · Minor' }, { value: 'S4', label: 'S4 · Low' },
];
const SEV_RANK: Record<string, number> = { S1: 0, S2: 1, S3: 2, S4: 3 };

/** "2 h 10 min", "3 d 4 h": how long an incident has run, or ran. */
function incidentDuration(from: string, to?: string | null): string {
  const mins = Math.max(0, Math.round(((to ? new Date(to) : new Date()).getTime() - new Date(from).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? `${h} h ${mins % 60} min` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`;
}

function StatusTrack({ status }: { status: string }) {
  const at = Math.max(0, INC_STEPS.findIndex(s => s.value === status));
  return (
    <ol className="console-inc-track" aria-label={`Status: ${INC_STEPS[at].label}`}>
      {INC_STEPS.map((s, i) => (
        <li key={s.value} className={`console-inc-step${i < at ? ' is-done' : ''}${i === at ? ' is-current' : ''}`} aria-current={i === at ? 'step' : undefined}>
          <span className="console-inc-step-dot" aria-hidden />
          <span className="console-inc-step-label">{s.label}</span>
          {i < INC_STEPS.length - 1 && <span className="console-inc-step-line" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

function IncidentRow({ i, canManage, onManage }: { i: any; canManage: boolean; onManage: (i: any) => void }) {
  const resolved = i.status === 'resolved';
  const notice = i.public_summary ? (i.public_summary_approved_at ? 'live' : 'draft') : 'none';
  return (
    <article className={`console-inc sev-${String(i.severity || 'S2').toLowerCase()}${resolved ? ' is-resolved' : ''}`} aria-labelledby={`inc-${i.id}`}>
      <div className="console-inc-main">
        <div className="console-inc-top">
          <Pill kind="severity" value={i.severity} />
          <span className="console-mono">{i.ref}</span>
          <span aria-hidden>·</span>
          <Link to={`/console/products/${i.app_id}`}>{appName(i.app_id)}</Link>
        </div>
        <h3 className="console-inc-title" id={`inc-${i.id}`}>{i.title}</h3>
        <StatusTrack status={i.status} />
        <div className="console-inc-meta">
          {i.owner_name && (
            <span>
              <PersonAvatar userId={i.owner_user_id} name={i.owner_name} src={i.owner_avatar_url} size={20} />
              <strong>{i.owner_name}</strong> leads
            </span>
          )}
          <span>
            <Icon name="clock" size={13} />
            {resolved
              ? <>Resolved {fmtRel(i.resolved_at)} · lasted {incidentDuration(i.started_at, i.resolved_at)}</>
              : <>Started {fmtRel(i.started_at)} · <strong>{incidentDuration(i.started_at)}</strong> so far</>}
          </span>
        </div>
        <div className={`console-inc-notice ${notice}`}>
          <Icon name={notice === 'live' ? 'checkCircle' : notice === 'draft' ? 'edit' : 'info'} size={14}
            color={notice === 'live' ? 'var(--green)' : notice === 'draft' ? 'var(--gold)' : 'var(--ink3)'} style={{ flexShrink: 0, marginTop: 2 }} />
          {notice === 'none'
            ? <span>No customer notice</span>
            : <span className="console-inc-notice-text"><strong>{notice === 'live' ? 'Notice live: ' : 'Draft notice: '}</strong>{i.public_summary}</span>}
        </div>
      </div>
      <div className="console-inc-side">
        <div className="console-inc-impact">
          <span className={`console-inc-stat${!resolved && Number(i.customers) > 0 ? ' is-hot' : ''}`}>
            <strong>{i.customers}</strong>{Number(i.customers) === 1 ? 'customer' : 'customers'}
          </span>
          <Link to={`/console/cases?app=${i.app_id}`} className="console-inc-stat" aria-label={`${i.open_cases} open cases for ${appName(i.app_id)}`}>
            <strong>{i.open_cases}</strong>open cases
          </Link>
        </div>
        {canManage && <Button size="sm" variant="outline" onClick={() => onManage(i)}>Update</Button>}
      </div>
    </article>
  );
}

function Incidents() {
  const { me } = useStaff();
  const canManage = hasPerm(me, 'incidents.manage');
  const inc = useStaffData<any>('/v1/staff/incidents');
  const products = useStaffData<any>(canManage ? '/v1/staff/products' : null);

  const [show, setShow] = useState<string | null>('active');
  const [productFilter, setProductFilter] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Declare
  const [form, setForm] = useState({ app_id: '', title: '', severity: 'S2' });
  const [open, setOpen] = useState(false);
  const [declaring, setDeclaring] = useState(false);
  const [declareError, setDeclareError] = useState<string | null>(null);

  // Update
  const [editing, setEditing] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ status: 'investigating', severity: 'S2', title: '', public_summary: '' });
  const [updating, setUpdating] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const declare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.app_id || !form.title.trim() || declaring) return;
    setDeclaring(true); setDeclareError(null);
    try {
      const row = await apiFetch('/v1/staff/incidents', { method: 'POST', body: JSON.stringify(form) });
      setForm({ app_id: '', title: '', severity: 'S2' });
      setOpen(false);
      setMsg({ ok: true, text: `${row?.ref ?? 'Incident'} declared.` });
      inc.reload();
    } catch (x: any) {
      setDeclareError(x?.message ?? 'Could not declare the incident.');
    } finally {
      setDeclaring(false);
    }
  };

  const openEdit = (i: any) => {
    setEditing(i); setEditError(null);
    setEditForm({ status: i.status || 'investigating', severity: i.severity || 'S2', title: i.title || '', public_summary: i.public_summary || '' });
  };

  const saveEdit = async () => {
    if (!editing?.id || updating) return;
    setUpdating(true); setEditError(null);
    try {
      // Send only what changed, so a status update never touches the notice.
      const changed = Object.fromEntries(Object.entries(editForm).filter(([k, v]) => (v ?? '') !== (editing[k] ?? '')));
      if (Object.keys(changed).length === 0) { setEditing(null); return; }
      await apiFetch(`/v1/staff/incidents/${editing.id}`, { method: 'PATCH', body: JSON.stringify(changed) });
      setMsg({ ok: true, text: `${editing.ref} updated.` });
      setEditing(null);
      inc.reload();
    } catch (err: any) {
      setEditError(err?.message || 'Could not update the incident.');
    } finally {
      setUpdating(false);
    }
  };

  const publishNotice = async () => {
    if (!editing?.id || updating) return;
    setUpdating(true); setEditError(null);
    try {
      await apiFetch(`/v1/staff/incidents/${editing.id}/approve-summary`, { method: 'POST' });
      setMsg({ ok: true, text: `Customer notice published for ${editing.ref}.` });
      setEditing(null);
      inc.reload();
    } catch (err: any) {
      setEditError(err?.message || 'Could not publish the notice.');
    } finally {
      setUpdating(false);
    }
  };

  const items: any[] = inc.data?.items ?? [];
  const productList: string[] = (products.data?.items ?? []).map((p: any) => p.app);
  const productOptions = useMemo(() => {
    const ids = new Set<string>([...productList, ...items.map(i => i.app_id)]);
    return [...ids].map(a => ({ value: a, label: appName(a) })).sort((a, b) => a.label.localeCompare(b.label));
  }, [productList.join(','), items]); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = useMemo(() => {
    const active = items.filter(i => i.status !== 'resolved');
    return {
      total: items.length,
      active: active.length,
      resolved: items.length - active.length,
      urgent: active.filter(i => i.severity === 'S1' || i.severity === 'S2').length,
      customers: active.reduce((n, i) => n + (Number(i.customers) || 0), 0),
      openCases: active.reduce((n, i) => n + (Number(i.open_cases) || 0), 0),
    };
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter(i => {
        if (show === 'active' && i.status === 'resolved') return false;
        if (show === 'resolved' && i.status !== 'resolved') return false;
        if (productFilter && i.app_id !== productFilter) return false;
        if (severityFilter && i.severity !== severityFilter) return false;
        if (q) return [i.title, i.ref, appName(i.app_id), i.owner_name].some(v => String(v ?? '').toLowerCase().includes(q));
        return true;
      })
      // Open work first, most severe first, newest first.
      .sort((a, b) => (Number(a.status === 'resolved') - Number(b.status === 'resolved'))
        || ((SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9))
        || (new Date(b.started_at).getTime() - new Date(a.started_at).getTime()));
  }, [items, show, productFilter, severityFilter, query]);

  const narrowed = Boolean(query.trim() || productFilter || severityFilter);
  const panelTitle = show === 'active' ? 'Active incidents' : show === 'resolved' ? 'Resolved incidents' : 'All incidents';
  const editingNoticeChanged = editing && (editForm.public_summary || '') !== (editing.public_summary || '');

  return (
    <div className="console-stack">
      <Notice msg={msg} />

      <KpiGrid>
        <KPICard title="Active" value={String(stats.active)} icon="alertTriangle" color="var(--red)" hint={`${stats.total} recorded`} />
        <KPICard title="S1 or S2" value={String(stats.urgent)} icon="zap" color="var(--gold)" hint="Need an urgent response" />
        <KPICard title="Customers affected" value={String(stats.customers)} icon="users" color="var(--blue)" hint="In active incidents" />
        <KPICard title="Linked cases" value={String(stats.openCases)} icon="inbox" color="var(--teal)" hint="Open, in active incidents" />
      </KpiGrid>

      <SearchToolbar
        search={query} onSearch={setQuery} placeholder="Search incidents…"
        quickFilters={[
          { label: 'Show', allLabel: 'All incidents', value: show, onChange: setShow,
            options: [{ value: 'active', label: `Active (${stats.active})` }, { value: 'resolved', label: `Resolved (${stats.resolved})` }] },
          { label: 'Severity', allLabel: 'Any severity', value: severityFilter, onChange: setSeverityFilter, options: SEVERITIES },
          ...(productOptions.length > 1 ? [{ label: 'Product', allLabel: 'All products', value: productFilter, onChange: setProductFilter, options: productOptions, columns: 2 }] : []),
        ]}
        actions={canManage ? (
          <Button size="sm" onClick={() => { setDeclareError(null); setOpen(true); }}>
            <Icon name="alertTriangle" size={14} /> Declare incident
          </Button>
        ) : undefined}
      />

      <Panel title={panelTitle} sub={inc.data ? `${filtered.length} shown` : undefined} icon="alertTriangle" flush>
        <LoadState loading={inc.loading} error={inc.error} onRetry={inc.reload}>
          {filtered.length === 0 ? (
            <Empty icon="checkCircle" title={narrowed ? 'No matching incidents' : show === 'active' ? 'No active incidents' : 'No incidents'}>
              {narrowed ? 'Try another search or filter.' : show === 'active' ? 'Every product in your scope is running normally.' : 'Nothing has been declared in your products.'}
            </Empty>
          ) : (
            <div className="console-inc-list">
              {filtered.map(i => <IncidentRow key={i.id} i={i} canManage={canManage} onManage={openEdit} />)}
            </div>
          )}
        </LoadState>
      </Panel>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Declare incident</DialogTitle>
          <form className="console-form console-stack" onSubmit={declare} style={{ marginTop: 12 }}>
            {declareError && <Notice msg={{ ok: false, text: declareError }} />}
            <div className="console-fields">
              <label className="console-field" htmlFor="declare-product">Product
                <Select value={form.app_id} onValueChange={v => setForm({ ...form, app_id: v })}>
                  <SelectTrigger id="declare-product"><SelectValue placeholder="Choose a product" /></SelectTrigger>
                  <SelectContent>{productList.map(a => <SelectItem key={a} value={a}>{appName(a)}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="console-field" htmlFor="declare-severity">Severity
                <Select value={form.severity} onValueChange={v => setForm({ ...form, severity: v })}>
                  <SelectTrigger id="declare-severity"><SelectValue /></SelectTrigger>
                  <SelectContent>{SEVERITIES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
            </div>
            <label className="console-field" htmlFor="declare-title">What is happening
              <Input id="declare-title" required minLength={3} maxLength={300} value={form.title}
                onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Payment webhooks delayed" />
            </label>
            <div className="console-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" loading={declaring} loadingText="Declaring…" disabled={!form.app_id || !form.title.trim()}>Declare</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {editing && (
        <Dialog open onOpenChange={o => { if (!o) setEditing(null); }}>
          <DialogContent>
            <DialogTitle>Update {editing.ref}</DialogTitle>
            <div className="console-form console-stack" style={{ marginTop: 12 }}>
              {editError && <Notice msg={{ ok: false, text: editError }} />}
              <div className="console-fields">
                <label className="console-field" htmlFor="edit-status">Status
                  <Select value={editForm.status} onValueChange={v => setEditForm({ ...editForm, status: v })}>
                    <SelectTrigger id="edit-status"><SelectValue /></SelectTrigger>
                    <SelectContent>{INC_STEPS.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
                <label className="console-field" htmlFor="edit-severity">Severity
                  <Select value={editForm.severity} onValueChange={v => setEditForm({ ...editForm, severity: v })}>
                    <SelectTrigger id="edit-severity"><SelectValue /></SelectTrigger>
                    <SelectContent>{SEVERITIES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
              </div>
              <label className="console-field" htmlFor="edit-title">Title
                <Input id="edit-title" value={editForm.title} onChange={e => setEditForm({ ...editForm, title: e.target.value })} />
              </label>
              <label className="console-field" htmlFor="edit-notice">Customer notice
                <Textarea id="edit-notice" rows={3} value={editForm.public_summary}
                  onChange={e => setEditForm({ ...editForm, public_summary: e.target.value })}
                  placeholder="What customers notice, and what we are doing" />
                <span className="console-muted" style={{ fontWeight: 400 }}>
                  {editing.public_summary_approved_at
                    ? (editingNoticeChanged ? 'Saving a change takes the notice back to draft.' : 'Published to customers.')
                    : 'Draft. Customers see it once published.'}
                </span>
              </label>
              <div className="console-row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                {editing.public_summary && !editing.public_summary_approved_at && !editingNoticeChanged && (
                  <Button type="button" variant="outline" onClick={publishNotice} disabled={updating}>Publish notice</Button>
                )}
                <Button type="button" onClick={saveEdit} loading={updating} loadingText="Saving…">Save</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
