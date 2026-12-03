import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Icon } from '../../components/Icon.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Label } from '../../components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { apiFetch } from '../../lib/api.js';
import { formatAmount } from '../../lib/currency.js';
import { showAlert } from '../../lib/alert.js';
import { CONFORMANCE, fmtDate, fmtDateTime, type Conformance } from './governanceApi.js';
import './Governance.css';

const R = '/v1/comply/governance-requests';
const NONE = '__none';
const STATUS: Record<string, { label: string; variant: 'info' | 'success' | 'error' | 'gray' }> = {
  pending: { label: 'Waiting for approval', variant: 'info' }, approved: { label: 'Approved', variant: 'success' },
  executed: { label: 'Done', variant: 'success' }, rejected: { label: 'Rejected', variant: 'error' }, cancelled: { label: 'Withdrawn', variant: 'gray' },
};
interface Mine { id: string; decision_number: string; decision_type: string; title: string; amount: number | null; currency: string | null; status: string; conformance: Conformance; requested_at: string }
interface Awaiting { id: string; decision_number: string; decision_type: string; title: string; amount: number | null; currency: string | null; requested_at: string; requester_id: string | null; requester_name: string | null; source_app: string; can_sign: string[] }
interface ReqMeta { types: { id: string; label: string; department: string }[]; entities: { id: string; legal_name: string; currency: string }[]; departments: { id: string; name: string }[] }
const crumbs = [{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }];
const money = (a: number | null, c: string | null) => (a === null ? '—' : formatAmount(a, c || 'TZS'));

/** What I've asked for, and what's waiting for my signature. Open to all staff. */
export function GovernanceRequests() {
  const navigate = useNavigate();
  const [data, setData] = useState<{ mine: Mine[]; awaiting: Awaiting[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { apiFetch(R).then(setData).catch(e => setError(e instanceof Error ? e.message : 'Could not load requests.')); }, []);
  useEffect(load, [load]);
  const mineCols: TableColumn<Mine>[] = [
    { key: 'title', header: 'Request', render: r => <div className="gov-cell-main"><span className="gov-title">{r.title}</span><span className="gov-sub">{r.decision_number}</span></div> },
    { key: 'amount', header: 'Amount', align: 'right', render: r => <span className="tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'status', header: 'Status', render: r => <Badge variant={(STATUS[r.status] ?? STATUS.pending).variant}>{(STATUS[r.status] ?? STATUS.pending).label}</Badge> },
    { key: 'date', header: 'Raised', hideAt: 'sm', render: r => <span className="gov-nowrap">{fmtDate(r.requested_at)}</span> },
  ];
  const awaitCols: TableColumn<Awaiting>[] = [
    { key: 'title', header: 'Decision', render: r => <div className="gov-cell-main"><span className="gov-title">{r.title}</span><span className="gov-sub">{r.decision_number} · you sign as {r.can_sign.join(', ')}</span></div> },
    { key: 'amount', header: 'Amount', align: 'right', render: r => <span className="tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'who', header: 'Raised by', hideAt: 'sm', render: r => r.requester_name ? <span className="gov-person"><PersonAvatar userId={r.requester_id ?? undefined} name={r.requester_name} size={24} />{r.requester_name}</span> : '—' },
  ];
  return (
    <div className="gov-page">
      <PageHeader crumbs={[...crumbs, 'Requests and approvals']} titlePlain="Requests and" titleEm="approvals"
        subtitle="Raise a decision that has no workflow of its own — a campaign budget, a discount, a settlement, an investment — and sign the decisions waiting for you."
        actions={<Button size="sm" onClick={() => navigate('/complyos/governance/requests/new')}><Icon name="plus" size={14} />New request</Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      <SectionCard title={`Waiting for your approval${data ? ` (${data.awaiting.length})` : ''}`} collapsible={false}>
        <DataTable columns={awaitCols} rows={data?.awaiting ?? []} idKey="id" loading={!data && !error} onRowClick={r => navigate(`/complyos/governance/requests/${r.id}`)}
          emptyIcon="checkCircle" emptyTitle="Nothing waiting for you" emptyMessage="Decisions the authority matrix asks you to sign appear here." />
      </SectionCard>
      <SectionCard title="What you've asked for" collapsible={false}>
        <DataTable columns={mineCols} rows={data?.mine ?? []} idKey="id" loading={!data && !error} onRowClick={r => navigate(`/complyos/governance/requests/${r.id}`)}
          emptyIcon="clipboardList" emptyTitle="No requests yet" emptyMessage="Raise one when a decision needs sign-off and no other app handles it." emptyAction={{ label: 'New request', onClick: () => navigate('/complyos/governance/requests/new') }} />
      </SectionCard>
    </div>
  );
}

/** Routed form (no modal): raise a decision request. */
export function GovernanceNewRequest() {
  const navigate = useNavigate();
  const [meta, setMeta] = useState<ReqMeta | null>(null);
  const [f, setF] = useState({ decision_type: 'marketing_campaign', title: '', description: '', justification: '', entity_id: NONE, department_id: NONE, amount: '', currency: 'TZS', counterparty_name: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { apiFetch(`${R}/meta`).then(setMeta).catch(e => setError(e instanceof Error ? e.message : 'Could not load the form.')); }, []);
  const set = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }));
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(''); setSaving(true);
    try {
      const r = await apiFetch(R, { method: 'POST', body: JSON.stringify({
        decision_type: f.decision_type, title: f.title.trim(), description: f.description.trim() || undefined, justification: f.justification.trim(),
        entity_id: f.entity_id === NONE ? null : f.entity_id, department_id: f.department_id === NONE ? null : f.department_id,
        amount: f.amount === '' ? null : Number(f.amount), currency: f.currency, counterparty_name: f.counterparty_name.trim() || undefined,
      }) });
      showAlert(r.still_needed?.length ? `Sent as ${r.decision_number}. Waiting for: ${r.still_needed.join(' ')}` : `Recorded as ${r.decision_number}. No rule in your authority matrix covers it, so no approval is required.`, { variant: 'success', title: 'Request raised' });
      navigate(`/complyos/governance/requests/${r.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not raise the request.'); }
    finally { setSaving(false); }
  }
  return (
    <div className="gov-page">
      <PageHeader crumbs={[...crumbs, { label: 'Requests and approvals', to: '/complyos/governance/requests' }, 'New request']} titlePlain="New" titleEm="request" onBack={() => navigate('/complyos/governance/requests')}
        subtitle="It goes to whoever your authority matrix names for this kind of decision, amount and entity." />
      <form className="gov-form" onSubmit={submit}>
        <SectionCard title="The decision" collapsible={false}>
          <div className="gov-form-grid">
            <div className="gov-filter"><Label htmlFor="q-type">Kind</Label>
              <Select value={f.decision_type} onValueChange={v => set('decision_type', v)}><SelectTrigger id="q-type" aria-label="Kind of decision"><SelectValue /></SelectTrigger>
                <SelectContent>{(meta?.types ?? []).map(t => <SelectItem key={t.id} value={t.id}>{t.label} · {t.department}</SelectItem>)}</SelectContent></Select></div>
            <div className="gov-filter gov-filter--wide"><Label htmlFor="q-title">Title</Label><Input id="q-title" required value={f.title} onChange={e => set('title', e.target.value)} placeholder="Q1 radio campaign, Dar es Salaam" /></div>
          </div>
          <div className="gov-form-grid">
            <div className="gov-filter"><Label htmlFor="q-amount">Amount</Label><Input id="q-amount" inputMode="decimal" value={f.amount} onChange={e => set('amount', e.target.value.replace(/[^\d.]/g, ''))} placeholder="Leave blank if none" /></div>
            <div className="gov-filter gov-filter--narrow"><Label htmlFor="q-cur">Currency</Label><Input id="q-cur" maxLength={3} value={f.currency} onChange={e => set('currency', e.target.value.toUpperCase())} /></div>
            <div className="gov-filter"><Label htmlFor="q-party">Other party</Label><Input id="q-party" value={f.counterparty_name} onChange={e => set('counterparty_name', e.target.value)} placeholder="Agency, customer or counterparty" /></div>
          </div>
          <div className="gov-form-grid">
            <div className="gov-filter"><Label htmlFor="q-entity">Entity</Label>
              <Select value={f.entity_id} onValueChange={v => set('entity_id', v)}><SelectTrigger id="q-entity" aria-label="Entity"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Group-wide</SelectItem>{(meta?.entities ?? []).map(x => <SelectItem key={x.id} value={x.id}>{x.legal_name}</SelectItem>)}</SelectContent></Select></div>
            <div className="gov-filter"><Label htmlFor="q-dept">Department</Label>
              <Select value={f.department_id} onValueChange={v => set('department_id', v)}><SelectTrigger id="q-dept" aria-label="Department"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Not specific</SelectItem>{(meta?.departments ?? []).map(x => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="gov-filter gov-filter--grow"><Label htmlFor="q-why">Why it's needed</Label><Textarea id="q-why" required rows={4} value={f.justification} onChange={e => set('justification', e.target.value)} placeholder="The case for it, the alternatives considered, and what happens if it's not approved" /></div>
          <div className="gov-filter gov-filter--grow"><Label htmlFor="q-desc">Details</Label><Textarea id="q-desc" rows={3} value={f.description} onChange={e => set('description', e.target.value)} placeholder="Optional: scope, dates, terms" /></div>
        </SectionCard>
        {error && <Banner variant="error">{error}</Banner>}
        <div className="gov-actions gov-form-actions"><Button type="button" variant="outline" onClick={() => navigate('/complyos/governance/requests')}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Sending…' : 'Send for approval'}</Button></div>
      </form>
    </div>
  );
}

export function GovernanceRequestDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(() => { apiFetch(`${R}/${id}`).then(setD).catch(e => setError(e instanceof Error ? e.message : 'Could not load this request.')); }, [id]);
  useEffect(load, [load]);
  async function act(action: 'approve' | 'reject' | 'withdraw') {
    if (action === 'reject' && !comment.trim()) { showAlert('Say why it is rejected.', { variant: 'warning' }); return; }
    setBusy(action);
    try { await apiFetch(`${R}/${id}/${action}`, { method: 'POST', body: JSON.stringify({ comment: comment.trim() || undefined }) }); setComment(''); load(); }
    catch (e) { showAlert(e instanceof Error ? e.message : 'That did not work.', { variant: 'error' }); }
    finally { setBusy(''); }
  }
  const head = [...crumbs, { label: 'Requests and approvals', to: '/complyos/governance/requests' }];
  if (error) return <div className="gov-page"><PageHeader crumbs={head} titlePlain="Request not" titleEm="found" subtitle={error} onBack={() => navigate('/complyos/governance/requests')} /></div>;
  if (!d) return <div className="gov-page"><PageHeader crumbs={head} titlePlain="Loading" titleEm="request" /><div className="gov-skeleton" aria-busy="true" /></div>;
  const st = STATUS[d.status] ?? STATUS.pending;
  return (
    <div className="gov-page">
      <PageHeader crumbs={[...head, d.decision_number]} title={d.title} onBack={() => navigate('/complyos/governance/requests')}
        subtitle={<>{d.decision_number} · raised {fmtDate(d.requested_at)}{d.requester_name ? ` by ${d.requester_name}` : ''}</>} />
      <div className={`gov-verdict gov-verdict--${d.conformance}`}>
        <Badge variant={st.variant}>{st.label}</Badge>
        <p>{d.status === 'pending' ? (d.still_needed.length ? `Waiting for: ${d.still_needed.join(' ')}` : 'No approval is required by your authority matrix.') : CONFORMANCE[d.conformance as Conformance]?.hint}</p>
      </div>
      <div className="gov-detail-grid">
        <div className="gov-col">
          {d.can_sign.length > 0 && (
            <SectionCard title="Your approval" collapsible={false}>
              <p className="gov-sub">You can sign as: {d.can_sign.join(', ')}.</p>
              <div className="gov-filter gov-filter--grow"><Label htmlFor="r-comment">Comment</Label><Textarea id="r-comment" rows={2} value={comment} onChange={e => setComment(e.target.value)} placeholder="Optional when approving; required to reject" /></div>
              <div className="gov-dev-actions"><Button variant="outline" size="sm" disabled={!!busy} onClick={() => act('reject')}>Reject</Button><Button size="sm" disabled={!!busy} onClick={() => act('approve')}><Icon name="checkCircle" size={14} />{busy === 'approve' ? 'Approving…' : 'Approve'}</Button></div>
            </SectionCard>
          )}
          {d.steps.length > 0 && (
            <SectionCard title="Who can sign" collapsible={false}>
              <ul className="gov-sim-steps">{d.steps.map((s: any, i: number) => (
                <li key={i}><div className="gov-title">{s.label}</div>
                  {s.signers.length ? <div className="gov-people">{s.signers.map((p: any) => <span key={p.id} className="gov-person"><PersonAvatar userId={p.id} name={p.name} size={24} />{p.name}</span>)}</div> : <span className="gov-sub gov-warn">Nobody can sign this step yet.</span>}</li>))}
              </ul>
            </SectionCard>
          )}
          <SectionCard title="Why it's needed" collapsible={false}><p className="gov-dev-summary" style={{ whiteSpace: 'pre-wrap' }}>{d.justification || '—'}</p>{d.description && <p className="gov-sub" style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>}</SectionCard>
          <SectionCard title="Approvals">
            {d.approvals.length ? <ol className="gov-timeline">{d.approvals.map((a: any) => (
              <li key={a.id}><PersonAvatar userId={a.user_id ?? undefined} name={a.user_name ?? 'Unknown'} size={28} />
                <div><span className="gov-title">{a.user_name} <Badge variant={a.decision === 'rejected' ? 'error' : 'success'}>{a.decision === 'rejected' ? 'Rejected' : 'Approved'}</Badge></span>
                  <span className="gov-sub">{[a.step_label, fmtDateTime(a.decided_at)].filter(Boolean).join(' · ')}</span>{a.comment && <span className="gov-sub">“{a.comment}”</span>}</div></li>))}</ol>
              : <p className="gov-sub">No one has signed yet.</p>}
          </SectionCard>
        </div>
        <aside className="gov-col gov-col--side" aria-label="Request details">
          <SectionCard title="Details" collapsible={false}>
            <dl className="gov-dl">
              <dt>Amount</dt><dd className="tabular-nums">{money(d.amount, d.currency)}</dd>
              {d.counterparty_name && <><dt>Other party</dt><dd>{d.counterparty_name}</dd></>}
              <dt>Entity</dt><dd>{d.entity_name ?? 'Group-wide'}</dd>
              {d.department_name && <><dt>Department</dt><dd>{d.department_name}</dd></>}
              <dt>Rule</dt><dd>{d.rule_code ? `${d.rule_code} v${d.rule_version}` : 'None applies'}</dd>
            </dl>
            {d.status === 'pending' && d.can_sign.length === 0 && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => act('withdraw')}>Withdraw request</Button>}
          </SectionCard>
        </aside>
      </div>
    </div>
  );
}
