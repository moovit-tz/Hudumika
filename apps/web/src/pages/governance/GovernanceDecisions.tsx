import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { Icon } from '../../components/Icon.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Label } from '../../components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { SectionCard } from '../../components/SectionCard.js';
import { apiFetch, apiDownload } from '../../lib/api.js';
import { formatAmount } from '../../lib/currency.js';
import { showAlert } from '../../lib/alert.js';
import {
  G, CONFORMANCE, SEVERITY, SOURCE_APP, sourceLink, fmtDate, fmtDateTime, typeLabel, entityLabel, useGovMeta,
  type DecisionRow, type DecisionDetail, type Deviation, type Conformance,
} from './governanceApi.js';
import './Governance.css';

const ALL = '__all';
const PROCUREMENT_TYPES = ['purchase_order', 'purchase_request', 'tender_award'];

/** The decision register. `procurement` presets the view to purchases, requests and tenders. */
export function GovernanceDecisions({ procurement = false }: { procurement?: boolean }) {
  const navigate = useNavigate();
  const { meta } = useGovMeta();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<DecisionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const f = {
    conformance: params.get('conformance') ?? ALL,
    decision_type: params.get('type') ?? ALL,
    entity_id: params.get('entity') ?? ALL,
    severity: params.get('severity') ?? ALL,
  };
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value === ALL || !value) next.delete(key); else next.set(key, value);
    setParams(next, { replace: true }); setPage(1);
  };

  const load = useCallback(() => {
    setLoading(true); setError('');
    const qs = new URLSearchParams({ limit: String(pageSize), offset: String((page - 1) * pageSize) });
    if (f.conformance !== ALL) qs.set('conformance', f.conformance);
    if (f.decision_type !== ALL) qs.set('decision_type', f.decision_type);
    if (f.entity_id !== ALL) qs.set('entity_id', f.entity_id);
    if (f.severity !== ALL) { qs.set('severity', f.severity); qs.set('open_only', 'true'); }
    const q = params.get('q'); if (q) qs.set('q', q);
    const requests = procurement && f.decision_type === ALL
      ? Promise.all(PROCUREMENT_TYPES.map(t => { const s = new URLSearchParams(qs); s.set('decision_type', t); s.set('limit', '500'); s.set('offset', '0'); return apiFetch(`${G}/decisions?${s}`); }))
          .then(parts => { const all = parts.flatMap(p => p.rows as DecisionRow[]).sort((a, b) => b.requested_at.localeCompare(a.requested_at)); return { total: all.length, rows: all.slice((page - 1) * pageSize, page * pageSize) }; })
      : apiFetch(`${G}/decisions?${qs}`);
    requests.then(r => { setRows(r.rows); setTotal(r.total); })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load decisions.'))
      .finally(() => setLoading(false));
  }, [params, page, pageSize, procurement]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  useEffect(() => { const t = setTimeout(() => { if ((params.get('q') ?? '') !== search) setFilter('q', search.trim()); }, 350); return () => clearTimeout(t); }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeOptions = useMemo(() => (meta?.decision_types ?? []).filter(t => !procurement || PROCUREMENT_TYPES.includes(t.id)), [meta, procurement]);
  const columns: TableColumn<DecisionRow>[] = [
    { key: 'decision', header: 'Decision', render: r => (
      <div className="gov-cell-main">
        <span className="gov-title">{r.title}</span>
        <span className="gov-sub">{r.decision_number} · {typeLabel(meta, r.decision_type)} · {SOURCE_APP[r.source_app] ?? r.source_app}{r.reconstructed ? ' · rebuilt from history' : ''}</span>
      </div>) },
    { key: 'amount', header: 'Amount', align: 'right', render: r => r.amount === null ? '—' : <span className="tabular-nums">{formatAmount(r.amount, r.currency || 'TZS')}</span> },
    ...(procurement ? [{ key: 'supplier', header: 'Supplier', hideAt: 'md' as const, render: (r: DecisionRow) => r.counterparty_name ? <span className="gov-person"><CompanyAvatar id={r.counterparty_id} kind="suppliers" name={r.counterparty_name} size={24} />{r.counterparty_name}</span> : '—' }] : []),
    { key: 'requester', header: 'Raised by', hideAt: 'md', render: r => r.requester_name ? <span className="gov-person"><PersonAvatar userId={r.requester_id ?? undefined} name={r.requester_name} size={24} />{r.requester_name}</span> : <span className="text-muted-foreground">Not recorded</span> },
    { key: 'entity', header: 'Entity', hideAt: 'sm', render: r => <span className="gov-nowrap">{r.entity_name ?? entityLabel(meta, r.entity_id)}</span> },
    { key: 'conformance', header: 'Process', render: r => (
      <div className="gov-badges">
        <Badge variant={CONFORMANCE[r.conformance].variant} title={CONFORMANCE[r.conformance].hint}>{CONFORMANCE[r.conformance].label}</Badge>
        {r.open_deviations > 0 && r.top_severity && <Badge variant={SEVERITY[r.top_severity].variant}>{r.open_deviations} open · {SEVERITY[r.top_severity].label}</Badge>}
      </div>) },
    { key: 'date', header: 'Raised', hideAt: 'sm', render: r => <span className="gov-nowrap">{fmtDate(r.requested_at)}</span> },
  ];

  const filtersActive = f.conformance !== ALL || f.decision_type !== ALL || f.entity_id !== ALL || f.severity !== ALL || !!params.get('q');
  return (
    <div className="gov-page">
      <PageHeader crumbs={[{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }, procurement ? 'Procurement' : 'Decision register']}
        titlePlain={procurement ? 'Procurement' : 'Decision'} titleEm={procurement ? 'checks' : 'register'}
        actions={<Button variant="outline" size="sm" onClick={() => {
          const qs = new URLSearchParams();
          if (f.conformance !== ALL) qs.set('conformance', f.conformance);
          if (f.decision_type !== ALL) qs.set('decision_type', f.decision_type);
          if (f.entity_id !== ALL) qs.set('entity_id', f.entity_id);
          apiDownload(`${G}/decisions.csv?${qs}`, `decision-register-${new Date().toISOString().slice(0, 10)}.csv`).catch(e => showAlert(e instanceof Error ? e.message : 'Could not export.', { variant: 'error' }));
        }}><Icon name="download" size={14} />Export CSV</Button>}
        subtitle={procurement ? 'Every purchase, purchase request and tender, checked against the procurement guideline: quotes, lowest bid, deadlines, split orders and approvals.' : 'Every decision that needed approval across the group, with the rule that applied and anything that was not followed.'} />
      <div className="gov-filters" role="search">
        <div className="gov-filter gov-filter--grow">
          <Label htmlFor="gov-q">Search</Label>
          <Input id="gov-q" value={search} onChange={e => setSearch(e.target.value)} placeholder="Number, title or supplier" />
        </div>
        <div className="gov-filter">
          <Label htmlFor="gov-conf">Process</Label>
          <Select value={f.conformance} onValueChange={v => setFilter('conformance', v)}>
            <SelectTrigger id="gov-conf" aria-label="Process result"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All results</SelectItem>{(Object.keys(CONFORMANCE) as Conformance[]).map(c => <SelectItem key={c} value={c}>{CONFORMANCE[c].label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="gov-filter">
          <Label htmlFor="gov-type">Kind</Label>
          <Select value={f.decision_type} onValueChange={v => setFilter('type', v)}>
            <SelectTrigger id="gov-type" aria-label="Kind of decision"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All kinds</SelectItem>{typeOptions.map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="gov-filter">
          <Label htmlFor="gov-entity">Entity</Label>
          <Select value={f.entity_id} onValueChange={v => setFilter('entity', v)}>
            <SelectTrigger id="gov-entity" aria-label="Legal entity"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All entities</SelectItem>{(meta?.entities ?? []).map(e => <SelectItem key={e.id} value={e.id}>{e.legal_name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="gov-filter">
          <Label htmlFor="gov-sev">Open issues</Label>
          <Select value={f.severity} onValueChange={v => setFilter('severity', v)}>
            <SelectTrigger id="gov-sev" aria-label="Open issue severity"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>Any</SelectItem>{(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map(s => <SelectItem key={s} value={s}>{SEVERITY[s].label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {filtersActive && <Button variant="ghost" size="sm" className="gov-clear" onClick={() => { setSearch(''); setParams(new URLSearchParams(), { replace: true }); }}>Clear filters</Button>}
      </div>
      <DataTable
        columns={columns} rows={rows} idKey="id" loading={loading} error={error} onRetry={load}
        onRowClick={r => navigate(`/complyos/governance/decisions/${r.id}`)}
        serverPagination={{ page, pageSize, total, onPageChange: setPage, onPageSizeChange: s => { setPageSize(s); setPage(1); } }}
        emptyIcon="clipboardList"
        emptyTitle={filtersActive ? 'Nothing matches these filters' : procurement ? 'No purchases recorded yet' : 'No decisions recorded yet'}
        emptyMessage={filtersActive ? 'Try a wider filter.' : 'Decisions appear here as they are made in FinOps, Projects and the other apps. An administrator can rebuild the register from past records on the Governance overview.'}
      />
    </div>
  );
}

const RESOLUTIONS = [
  { value: 'explained', label: 'Explained', hint: 'There is a valid reason; the record stands.' },
  { value: 'accepted_exception', label: 'Accepted exception', hint: 'Allowed this once, until an expiry date.' },
  { value: 'remediated', label: 'Remediated', hint: 'The missing step has since been done.' },
  { value: 'false_positive', label: 'False positive', hint: 'The check was wrong about this record.' },
];

function DeviationCard({ d, canResolve, onDone }: { d: Deviation; canResolve: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('explained');
  const [text, setText] = useState('');
  const [expires, setExpires] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const sev = SEVERITY[d.severity];
  async function save(next = status) {
    setSaving(true); setErr('');
    try {
      await apiFetch(`${G}/deviations/${d.id}/resolve`, { method: 'POST', body: JSON.stringify({ status: next, resolution: text.trim() || undefined, exception_expires_at: next === 'accepted_exception' ? expires || null : null }) });
      setOpen(false); onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  }
  const resolved = d.status !== 'open';
  return (
    <li className={`gov-dev gov-dev--${resolved ? 'resolved' : d.severity.toLowerCase()}`}>
      <div className="gov-dev-head">
        <div className="gov-badges"><Badge variant={sev.variant}>{sev.label}</Badge>{resolved && <Badge variant="gray">{RESOLUTIONS.find(r => r.value === d.status)?.label ?? d.status}</Badge>}</div>
        <span className="gov-sub mono">{d.code}</span>
      </div>
      <p className="gov-dev-summary">{d.summary}</p>
      {resolved && <p className="gov-sub">{d.resolution}{d.exception_expires_at ? ` · exception until ${fmtDate(d.exception_expires_at)}` : ''}{d.resolved_by_name ? ` · ${d.resolved_by_name}, ${fmtDate(d.resolved_at)}` : ''}</p>}
      {canResolve && !open && (
        <div className="gov-dev-actions">
          {resolved ? <Button size="sm" variant="ghost" disabled={saving} onClick={() => save('open')}>Reopen</Button> : <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Resolve</Button>}
        </div>
      )}
      {open && (
        <form className="gov-resolve" onSubmit={e => { e.preventDefault(); void save(); }}>
          <div className="gov-filter">
            <Label htmlFor={`res-${d.id}`}>Outcome</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id={`res-${d.id}`} aria-label="Outcome"><SelectValue /></SelectTrigger>
              <SelectContent>{RESOLUTIONS.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
            </Select>
            <span className="gov-sub">{RESOLUTIONS.find(r => r.value === status)?.hint}</span>
          </div>
          {status === 'accepted_exception' && (
            <div className="gov-filter">
              <span className="gov-label">Exception ends</span>
              <DatePicker aria-label="Exception ends" date={parseDateOnly(expires) ?? null} onChange={dt => setExpires(dt ? toDateOnlyString(dt) : '')} />
            </div>
          )}
          <div className="gov-filter gov-filter--grow">
            <Label htmlFor={`why-${d.id}`}>Reason</Label>
            <Textarea id={`why-${d.id}`} value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="What happened, and who agreed it" />
          </div>
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
          <div className="gov-dev-actions"><Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" size="sm" disabled={saving}>{saving ? 'Saving…' : 'Save outcome'}</Button></div>
        </form>
      )}
    </li>
  );
}

function SignPanel({ d, onDone }: { d: DecisionDetail; onDone: () => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'' | 'approve' | 'reject'>('');
  const [err, setErr] = useState('');
  async function act(action: 'approve' | 'reject') {
    if (action === 'reject' && !comment.trim()) { setErr('Say why it is rejected.'); return; }
    setBusy(action); setErr('');
    try {
      await apiFetch(`${G}/decisions/${d.id}/${action}`, { method: 'POST', body: JSON.stringify({ comment: comment.trim() || undefined }) });
      setComment(''); onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work.'); }
    finally { setBusy(''); }
  }
  return (
    <SectionCard title="Your approval" collapsible={false}>
      <p className="gov-sub">You can sign as: {d.can_sign.join(', ')}.</p>
      <div className="gov-filter gov-filter--grow">
        <Label htmlFor="sign-comment">Comment</Label>
        <Textarea id="sign-comment" rows={2} value={comment} onChange={e => setComment(e.target.value)} placeholder="Optional when approving; required to reject" />
      </div>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      <div className="gov-dev-actions">
        <Button variant="outline" size="sm" disabled={!!busy} onClick={() => act('reject')}>{busy === 'reject' ? 'Rejecting…' : 'Reject'}</Button>
        <Button size="sm" disabled={!!busy} onClick={() => act('approve')}><Icon name="checkCircle" size={14} />{busy === 'approve' ? 'Approving…' : 'Approve'}</Button>
      </div>
    </SectionCard>
  );
}

export function GovernanceDecisionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { meta } = useGovMeta();
  const [d, setD] = useState<DecisionDetail | null>(null);
  const [error, setError] = useState('');
  const [rechecking, setRechecking] = useState(false);
  const load = useCallback(() => { apiFetch(`${G}/decisions/${id}`).then(setD).catch(e => setError(e instanceof Error ? e.message : 'Could not load this decision.')); }, [id]);
  useEffect(load, [load]);
  const crumbs = [{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }, { label: 'Decision register', to: '/complyos/governance/decisions' }];
  if (error) return <div className="gov-page"><PageHeader crumbs={crumbs} titlePlain="Decision not" titleEm="found" subtitle={error} onBack={() => navigate('/complyos/governance/decisions')} /></div>;
  if (!d) return <div className="gov-page"><PageHeader crumbs={crumbs} titlePlain="Loading" titleEm="decision" /><div className="gov-skeleton" aria-busy="true" /></div>;
  const c = CONFORMANCE[d.conformance];
  const link = sourceLink(d);
  const tender = d.facts?.tender as any;
  const unverified: string[] = d.facts?._unverified ?? [];
  async function recheck() {
    setRechecking(true);
    try { await apiFetch(`${G}/decisions/${d!.id}/reevaluate`, { method: 'POST' }); load(); }
    catch (e) { showAlert(e instanceof Error ? e.message : 'Could not re-check this decision.', { variant: 'error' }); }
    finally { setRechecking(false); }
  }
  return (
    <div className="gov-page">
      <PageHeader crumbs={[...crumbs, d.decision_number]} title={d.title} onBack={() => navigate(-1)}
        subtitle={<>{typeLabel(meta, d.decision_type)} · {SOURCE_APP[d.source_app] ?? d.source_app}{d.source_ref ? ` ${d.source_ref}` : ''} · raised {fmtDate(d.requested_at)}{d.reconstructed ? ' · rebuilt from history' : ''}</>}
        actions={<div className="gov-actions">{link && <Button variant="outline" size="sm" asChild><Link to={link}><Icon name="externalLink" size={14} />Open record</Link></Button>}<Button variant="outline" size="sm" disabled={rechecking} onClick={recheck}><Icon name="refresh" size={14} />{rechecking ? 'Checking…' : 'Re-check'}</Button></div>} />

      <div className={`gov-verdict gov-verdict--${d.conformance}`}>
        <Badge variant={c.variant}>{c.label}</Badge>
        <p>{d.conformance === 'deviated' ? `${d.deviations.filter(x => x.status === 'open').length} open of ${d.deviations.length} issue${d.deviations.length === 1 ? '' : 's'} found.` : c.hint}</p>
        {d.rule && <span className="gov-sub">Rule {d.rule.rule_code} v{d.rule.version} · {d.rule.name}</span>}
      </div>

      <div className="gov-detail-grid">
        <div className="gov-col">
          {d.status === 'pending' && d.can_sign.length > 0 && <SignPanel d={d} onDone={load} />}
          {d.status === 'pending' && d.still_needed.length > 0 && (
            <SectionCard title="Still needed before it can go ahead" collapsible={false}>
              <ul className="gov-plain-list">{d.still_needed.map(r => <li key={r}>{r}</li>)}</ul>
            </SectionCard>
          )}
          {d.deviations.length > 0 && (
            <SectionCard title="What was not followed">
              <ul className="gov-dev-list">{d.deviations.map(x => <DeviationCard key={x.id} d={x} canResolve={!!meta?.can.resolve} onDone={load} />)}</ul>
            </SectionCard>
          )}
          {unverified.length > 0 && (
            <SectionCard title="Could not be checked">
              <ul className="gov-plain-list">{unverified.map(u => <li key={u}>{u}</li>)}</ul>
            </SectionCard>
          )}
          {tender && (
            <SectionCard title={`Tender ${tender.rfq_number ?? ''}`}>
              <p className="gov-sub">Deadline {fmtDate(tender.deadline)}{tender.awarded_at ? ` · awarded ${fmtDate(tender.awarded_at)}` : ''}{tender.award_reason ? ` · reason: ${tender.award_reason}` : ''}</p>
              <div className="gov-table-wrap"><table className="gov-table">
                <thead><tr><th>Supplier</th><th className="r">Quote</th><th>Submitted</th><th>Result</th></tr></thead>
                <tbody>{(tender.quotes ?? []).map((q: any) => (
                  <tr key={q.supplier_id}><td><span className="gov-person"><CompanyAvatar id={q.supplier_id} kind="suppliers" name={q.supplier_name ?? 'Supplier'} size={22} />{q.supplier_name ?? 'Supplier'}</span></td>
                    <td className="r tabular-nums">{q.amount === null ? '—' : formatAmount(q.amount, q.currency || d.currency || 'TZS')}</td>
                    <td>{q.recorded_at ? fmtDate(q.recorded_at) : <span className="text-muted-foreground">Not recorded</span>}</td>
                    <td>{q.awarded ? <Badge variant="success">Awarded</Badge> : null}</td></tr>))}
                </tbody>
              </table></div>
            </SectionCard>
          )}
          {!tender && ['purchase_order', 'tender_award'].includes(d.decision_type) && <SectionCard title="Tender"><p className="gov-sub">No tender is linked to this order.</p></SectionCard>}
          <SectionCard title="Approvals">
            {d.approvals.length ? (
              <ol className="gov-timeline">{d.approvals.map(a => (
                <li key={a.id}><PersonAvatar userId={a.user_id ?? undefined} name={a.user_name ?? 'Unknown'} size={28} />
                  <div><span className="gov-title">{a.user_name ?? 'Unknown'} <Badge variant={a.decision === 'rejected' ? 'error' : 'success'}>{a.decision === 'approved' ? 'Approved' : a.decision === 'rejected' ? 'Rejected' : 'Executed'}</Badge></span>
                    <span className="gov-sub">{[a.step_label, a.role_at_time, fmtDateTime(a.decided_at)].filter(Boolean).join(' · ')}</span>
                    {a.comment && <span className="gov-sub">“{a.comment}”</span>}</div></li>))}
              </ol>
            ) : <p className="gov-sub">No approval is recorded for this decision.</p>}
          </SectionCard>
          {d.policy_changes.length > 0 && (
            <SectionCard title="Change made">
              {d.policy_changes.map(p => <PolicyDiff key={p.id} before={p.before_value} after={p.after_value} />)}
            </SectionCard>
          )}
        </div>
        <aside className="gov-col gov-col--side" aria-label="Decision details">
          <SectionCard title="Details" collapsible={false}>
            <dl className="gov-dl">
              <dt>Amount</dt><dd className="tabular-nums">{d.amount === null ? '—' : formatAmount(d.amount, d.currency || 'TZS')}</dd>
              <dt>Raised by</dt><dd>{d.requester_name ? <span className="gov-person"><PersonAvatar userId={d.requester_id ?? undefined} name={d.requester_name} size={22} />{d.requester_name}</span> : 'Not recorded'}</dd>
              {d.counterparty_name && <><dt>Counterparty</dt><dd><span className="gov-person"><CompanyAvatar id={d.counterparty_id} kind="suppliers" name={d.counterparty_name} size={22} />{d.counterparty_name}</span></dd></>}
              <dt>Entity</dt><dd>{d.entity_name ?? entityLabel(meta, d.entity_id)}</dd>
              {d.department_name && <><dt>Department</dt><dd>{d.department_name}</dd></>}
              <dt>Status</dt><dd className="capitalize">{d.status}</dd>
              {d.executed_at && <><dt>Acted on</dt><dd>{fmtDate(d.executed_at)}</dd></>}
              <dt>Register no.</dt><dd className="mono">{d.decision_number}</dd>
            </dl>
            {d.description && <p className="gov-sub">{d.description}</p>}
            {d.justification && <p className="gov-sub">Justification: {d.justification}</p>}
          </SectionCard>
          {d.rule && (
            <SectionCard title="Rule applied" collapsible={false}>
              <p className="gov-title">{d.rule.rule_code} v{d.rule.version}</p>
              <p className="gov-sub">{d.rule.name}</p>
              <ul className="gov-plain-list">{d.rule.approvers.map((s, i) => <li key={i}>{s.label}{s.count > 1 ? ` ×${s.count}` : ''}{s.scope === 'group' ? ' (group sign-off)' : ''}</li>)}</ul>
              {d.rule.process?.tender && <p className="gov-sub">Tender: {d.rule.process.tender.min_quotes ?? 1} quotes{d.rule.process.tender.lowest_or_reason ? ', lowest or a written reason' : ''}{d.rule.process.tender.respect_deadline ? ', within the deadline' : ''}.</p>}
              {d.facts?._fx && (
                <p className="gov-sub">
                  Converted {formatAmount(d.facts._fx.amount, d.facts._fx.from)} to {formatAmount(d.facts._fx.converted, d.facts._fx.to)} at {d.facts._fx.rate} (rate of {fmtDate(d.facts._fx.rate_date)}) to place it in this rule's band.
                </p>
              )}
              <Link className="gov-link" to="/complyos/governance/rules">Authority matrix</Link>
            </SectionCard>
          )}
        </aside>
      </div>
    </div>
  );
}

export function PolicyDiff({ before, after }: { before: unknown; after: unknown }) {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(k => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  const show = (v: unknown) => v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (!before) return <p className="gov-sub">New: {keys.length} setting{keys.length === 1 ? '' : 's'} defined.</p>;
  if (!keys.length) return <p className="gov-sub">No visible difference.</p>;
  return (
    <div className="gov-table-wrap"><table className="gov-table">
      <thead><tr><th>Setting</th><th>Before</th><th>After</th></tr></thead>
      <tbody>{keys.map(k => <tr key={k}><td>{k.replace(/_/g, ' ')}</td><td className="mono gov-wrap">{show(b[k])}</td><td className="mono gov-wrap">{show(a[k])}</td></tr>)}</tbody>
    </table></div>
  );
}
