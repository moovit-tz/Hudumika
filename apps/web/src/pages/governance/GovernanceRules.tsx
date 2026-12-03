import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Icon } from '../../components/Icon.js';
import { DataTable, type TableColumn, type RowAction } from '../../components/ui/DataTable.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Label } from '../../components/ui/label.js';
import { Switch } from '../../components/ui/switch.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { apiFetch } from '../../lib/api.js';
import { formatAmount } from '../../lib/currency.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { G, RULE_STATUS, num, typeLabel, entityLabel, useGovMeta, type Rule, type ApproverStep } from './governanceApi.js';
import './Governance.css';

const GROUP = '__group';
const ANY = '__any';
const ROLES = [
  { id: 'TENANT_ADMIN', label: 'Workspace owner' }, { id: 'ADMIN', label: 'Director' }, { id: 'MANAGER', label: 'Manager' },
  { id: 'FINANCE', label: 'Finance officer' }, { id: 'SENIOR', label: 'Senior officer' }, { id: 'SALES', label: 'Sales officer' },
];

function band(r: Pick<Rule, 'min_amount' | 'max_amount' | 'currency'>) {
  const lo = num(r.min_amount), hi = num(r.max_amount);
  if (lo === null && hi === null) return 'Any amount';
  if (hi === null) return `Above ${formatAmount(Math.floor(lo!), r.currency)}`;
  if (!lo) return `Up to ${formatAmount(hi, r.currency)}`;
  return `${formatAmount(Math.ceil(lo), r.currency)} – ${formatAmount(hi, r.currency)}`;
}
const stepText = (s: ApproverStep) => `${s.label}${s.count > 1 ? ` ×${s.count}` : ''}${s.scope === 'group' && !/group/i.test(s.label) ? ' (group)' : ''}`;

export function GovernanceRules() {
  const navigate = useNavigate();
  const { meta } = useGovMeta();
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => {
    setLoading(true);
    apiFetch(`${G}/rules`).then(setRules).catch(e => setError(e instanceof Error ? e.message : 'Could not load rules.')).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  const visible = useMemo(() => rules.filter(r => showRetired || r.status !== 'retired'), [rules, showRetired]);

  async function act(r: Rule, action: 'submit' | 'activate' | 'retire' | 'new-version' | 'delete') {
    const prompts: Record<string, string> = {
      activate: `Activate ${r.rule_code} v${r.version}? It applies to new decisions at once and existing decisions of this kind are re-checked. The change is recorded with you as approver.`,
      retire: `Retire ${r.rule_code}? Decisions it covered will show as “No rule” unless another rule applies.`,
      delete: `Delete the draft ${r.rule_code} v${r.version}?`,
    };
    if (prompts[action] && !(await showConfirm(prompts[action], { confirmLabel: action === 'activate' ? 'Activate' : action === 'retire' ? 'Retire' : 'Delete', variant: action === 'activate' ? undefined : 'danger' as any }))) return;
    setBusy(r.id);
    try {
      const res = await apiFetch(action === 'delete' ? `${G}/rules/${r.id}` : `${G}/rules/${r.id}/${action}`, { method: action === 'delete' ? 'DELETE' : 'POST' });
      if (action === 'new-version') navigate(`/complyos/governance/rules/${res.id}/edit`);
      else load();
    } catch (e) { showAlert(e instanceof Error ? e.message : 'That did not work.', { variant: 'error' }); }
    finally { setBusy(''); }
  }
  async function addStarter() {
    try {
      const r = await apiFetch(`${G}/rules/starter`, { method: 'POST' });
      showAlert(r.added.length ? `Added ${r.added.length} draft rules: ${r.added.join(', ')}. Review the amounts, then submit and activate them.` : 'The starter rules are already here.', { variant: 'success', title: 'Starter rules' });
      load();
    } catch (e) { showAlert(e instanceof Error ? e.message : 'Could not add starter rules.', { variant: 'error' }); }
  }

  const columns: TableColumn<Rule>[] = [
    { key: 'rule', header: 'Rule', render: r => <div className="gov-cell-main"><span className="gov-title">{r.name}</span><span className="gov-sub mono">{r.rule_code} v{r.version} · {typeLabel(meta, r.decision_type)}</span></div> },
    { key: 'scope', header: 'Applies to', hideAt: 'md', render: r => <div className="gov-cell-main"><span>{entityLabel(meta, r.scope_entity_id)}{r.scope_entity_id && r.include_children ? ' and below' : ''}</span>{r.department_id && <span className="gov-sub">{meta?.departments.find(d => d.id === r.department_id)?.name ?? 'Department'}</span>}</div> },
    { key: 'band', header: 'Amount', render: r => <span className="tabular-nums">{band(r)}</span> },
    { key: 'approvers', header: 'Must approve', render: r => <div className="gov-cell-main">{r.approvers.map((s, i) => <span key={i}>{stepText(s)}</span>)}{r.reserved && <span><Badge variant="info">Reserved for group</Badge></span>}</div> },
    { key: 'process', header: 'Process', hideAt: 'md', render: r => r.process?.tender ? `Tender: ${r.process.tender.min_quotes ?? 1} quotes` : r.process?.split_window_days ? `Split check ${r.process.split_window_days} days` : '—' },
    { key: 'status', header: 'Status', render: r => <Badge variant={RULE_STATUS[r.status].variant}>{RULE_STATUS[r.status].label}</Badge> },
  ];
  const rowActions = (r: Rule): RowAction<Rule>[] => {
    const can = meta?.can;
    const out: RowAction<Rule>[] = [];
    out.push({ label: r.status === 'draft' && can?.manage_rules ? 'Edit' : 'View', icon: r.status === 'draft' ? 'edit' as const : 'eye' as const, onClick: x => navigate(`/complyos/governance/rules/${x.id}${x.status === 'draft' ? '/edit' : ''}`) });
    if (r.status === 'draft' && can?.manage_rules) out.push({ label: 'Submit for approval', icon: 'send' as const, onClick: x => act(x, 'submit'), disabled: busy === r.id });
    if (r.status === 'pending_approval' && can?.approve) out.push({ label: 'Approve and activate', icon: 'checkCircle' as const, onClick: x => act(x, 'activate'), disabled: busy === r.id });
    if (r.status === 'active' && can?.manage_rules) out.push({ label: 'Start a new version', icon: 'copy' as const, onClick: x => act(x, 'new-version') });
    if (r.status === 'active' && can?.approve) out.push({ label: 'Retire', icon: 'archive' as const, onClick: x => act(x, 'retire'), variant: 'danger', separator: true });
    if (r.status === 'draft' && can?.manage_rules) out.push({ label: 'Delete draft', icon: 'trash' as const, onClick: x => act(x, 'delete'), variant: 'danger', separator: true });
    return out;
  };

  return (
    <div className="gov-page">
      <PageHeader crumbs={[{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }, 'Authority matrix']} titlePlain="Authority" titleEm="matrix"
        subtitle="Who must approve what, by kind of decision, amount, entity and department. Group-wide rules apply everywhere; a rule for one entity or department overrides them there, except where the group has reserved a decision."
        actions={meta?.can.manage_rules ? <div className="gov-actions"><Button variant="outline" size="sm" onClick={addStarter}><Icon name="sparkle" size={14} />Add starter rules</Button><Button size="sm" onClick={() => navigate('/complyos/governance/rules/new')}><Icon name="plus" size={14} />New rule</Button></div> : undefined} />
      {error && <Banner variant="error">{error}</Banner>}
      <div className="gov-toolbar"><label className="gov-switch"><Switch checked={showRetired} onCheckedChange={setShowRetired} aria-label="Show retired rules" />Show retired rules</label></div>
      <DataTable columns={columns} rows={visible} idKey="id" loading={loading} rowActions={rowActions} pageSize={50}
        onRowClick={r => navigate(`/complyos/governance/rules/${r.id}${r.status === 'draft' && meta?.can.manage_rules ? '/edit' : ''}`)}
        emptyIcon="shield" emptyTitle="No rules yet" emptyMessage="Start from the starter rules (example amounts in TZS) or create your own. Nothing applies until a rule is approved and activated."
        emptyAction={meta?.can.manage_rules ? { label: 'Add starter rules', onClick: addStarter } : undefined} />
      <Simulator />
    </div>
  );
}

function Simulator() {
  const { meta } = useGovMeta();
  const [type, setType] = useState('purchase_order');
  const [entity, setEntity] = useState(GROUP);
  const [amount, setAmount] = useState('7000000');
  const [currency, setCurrency] = useState('TZS');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  async function run(e?: React.FormEvent) {
    e?.preventDefault(); setError('');
    try { setResult(await apiFetch(`${G}/rules/simulate`, { method: 'POST', body: JSON.stringify({ decision_type: type, entity_id: entity === GROUP ? null : entity, amount: amount ? Number(amount) : null, currency }) })); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not run the check.'); }
  }
  return (
    <SectionCard title="Who must approve this?">
      <form className="gov-filters" onSubmit={run}>
        <div className="gov-filter"><Label htmlFor="sim-type">Kind</Label>
          <Select value={type} onValueChange={setType}><SelectTrigger id="sim-type" aria-label="Kind of decision"><SelectValue /></SelectTrigger>
            <SelectContent>{(meta?.decision_types ?? []).map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent></Select></div>
        <div className="gov-filter"><Label htmlFor="sim-entity">Entity</Label>
          <Select value={entity} onValueChange={setEntity}><SelectTrigger id="sim-entity" aria-label="Entity"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={GROUP}>Group-wide</SelectItem>{(meta?.entities ?? []).map(x => <SelectItem key={x.id} value={x.id}>{x.legal_name}</SelectItem>)}</SelectContent></Select></div>
        <div className="gov-filter"><Label htmlFor="sim-amount">Amount</Label><Input id="sim-amount" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></div>
        <div className="gov-filter gov-filter--narrow"><Label htmlFor="sim-cur">Currency</Label><Input id="sim-cur" value={currency} maxLength={3} onChange={e => setCurrency(e.target.value.toUpperCase())} /></div>
        <Button type="submit" className="gov-filter-btn">Check</Button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result && (result.rule ? (
        <div className="gov-sim">
          <p><b>{result.rule.rule_code} v{result.rule.version}</b> · {result.rule.name}{result.reserved?.length ? <> · group reserved rules still apply: {result.reserved.join(', ')}</> : null}</p>
          {result.rule.process?.tender && <p className="gov-sub">Needs a tender with {result.rule.process.tender.min_quotes ?? 1} quotes.</p>}
          <ul className="gov-sim-steps">{result.steps.map((s: any, i: number) => (
            <li key={i}><div className="gov-title">{stepText(s)}{s.reserved_from_group && <Badge variant="info">From {s.rule}</Badge>}</div>
              {s.eligible.length ? <div className="gov-people">{s.eligible.slice(0, 8).map((p: any) => <span key={p.id} className="gov-person"><PersonAvatar userId={p.id} name={p.name} size={24} />{p.name}</span>)}{s.eligible.length > 8 && <span className="gov-sub">+{s.eligible.length - 8} more</span>}</div>
                : <span className="gov-sub gov-warn">Nobody can sign this step yet. Assign the role or the governance.approve permission in Ondi.</span>}</li>))}
          </ul>
        </div>
      ) : <p className="gov-sub">{result.reason === 'currency_mismatch' ? 'No active rule is set in that currency.' : 'No active rule covers this. It would be recorded as “No rule”.'}</p>)}
    </SectionCard>
  );
}

interface Draft {
  rule_code: string; name: string; decision_type: string; scope_entity_id: string; include_children: boolean; department_id: string;
  min_amount: string; max_amount: string; currency: string; approvers: ApproverStep[]; distinct_people: boolean; reserved: boolean;
  tender: boolean; min_quotes: string; lowest_or_reason: boolean; respect_deadline: boolean; split_window_days: string; require_request_approval: boolean;
  effective_from: string; effective_to: string; notes: string;
}
const EMPTY: Draft = {
  rule_code: '', name: '', decision_type: 'purchase_order', scope_entity_id: GROUP, include_children: true, department_id: ANY,
  min_amount: '', max_amount: '', currency: 'TZS', approvers: [{ label: 'Budget owner', roles: ['MANAGER'], permission: 'governance.approve', count: 1 }],
  distinct_people: true, reserved: false, tender: false, min_quotes: '3', lowest_or_reason: true, respect_deadline: true, split_window_days: '30',
  require_request_approval: false, effective_from: '', effective_to: '', notes: '',
};
function fromRule(r: Rule): Draft {
  return {
    rule_code: r.rule_code, name: r.name, decision_type: r.decision_type, scope_entity_id: r.scope_entity_id ?? GROUP, include_children: r.include_children,
    department_id: r.department_id ?? ANY, min_amount: r.min_amount == null ? '' : String(num(r.min_amount)), max_amount: r.max_amount == null ? '' : String(num(r.max_amount)),
    currency: r.currency, approvers: r.approvers, distinct_people: r.distinct_people, reserved: r.reserved,
    tender: !!r.process?.tender, min_quotes: String(r.process?.tender?.min_quotes ?? 3), lowest_or_reason: r.process?.tender?.lowest_or_reason ?? true,
    respect_deadline: r.process?.tender?.respect_deadline ?? true, split_window_days: r.process?.split_window_days ? String(r.process.split_window_days) : '',
    require_request_approval: !!r.process?.require_request_approval, effective_from: r.effective_from ? String(r.effective_from).slice(0, 10) : '',
    effective_to: r.effective_to ? String(r.effective_to).slice(0, 10) : '', notes: r.notes ?? '',
  };
}

/** Routed rule editor (no modal). Read-only for anything that isn't a draft. */
export function GovernanceRuleEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { meta } = useGovMeta();
  const [rule, setRule] = useState<Rule | null>(null);
  const [d, setD] = useState<Draft>(EMPTY);
  const [loading, setLoading] = useState(!!id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!id) return;
    apiFetch(`${G}/rules`).then((all: Rule[]) => { const r = all.find(x => x.id === id); if (!r) setError('Rule not found.'); else { setRule(r); setD(fromRule(r)); } })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load the rule.')).finally(() => setLoading(false));
  }, [id]);
  const readOnly = !!rule && (rule.status !== 'draft' || !meta?.can.manage_rules);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(prev => ({ ...prev, [k]: v }));
  const setStep = (i: number, patch: Partial<ApproverStep>) => set('approvers', d.approvers.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const payload = {
      rule_code: d.rule_code.trim().toUpperCase(), name: d.name.trim(), decision_type: d.decision_type,
      scope_entity_id: d.scope_entity_id === GROUP ? null : d.scope_entity_id, include_children: d.include_children,
      department_id: d.department_id === ANY ? null : d.department_id,
      min_amount: d.min_amount === '' ? null : Number(d.min_amount), max_amount: d.max_amount === '' ? null : Number(d.max_amount),
      currency: d.currency, approvers: d.approvers.map(s => ({ ...s, label: s.label.trim(), count: Number(s.count) || 1 })),
      distinct_people: d.distinct_people, reserved: d.reserved,
      process: {
        tender: d.tender ? { min_quotes: Number(d.min_quotes) || 1, lowest_or_reason: d.lowest_or_reason, respect_deadline: d.respect_deadline } : null,
        ...(d.split_window_days ? { split_window_days: Number(d.split_window_days) } : {}),
        require_request_approval: d.require_request_approval,
      },
      notes: d.notes.trim() || null, effective_from: d.effective_from || null, effective_to: d.effective_to || null,
    };
    setSaving(true);
    try {
      await apiFetch(rule ? `${G}/rules/${rule.id}` : `${G}/rules`, { method: rule ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      navigate('/complyos/governance/rules');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the rule.'); }
    finally { setSaving(false); }
  }

  const crumbs = [{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }, { label: 'Authority matrix', to: '/complyos/governance/rules' }];
  const title = !id ? 'New rule' : rule ? `${rule.rule_code} v${rule.version}` : 'Rule';
  return (
    <div className="gov-page">
      <PageHeader crumbs={[...crumbs, title]} title={title} onBack={() => navigate('/complyos/governance/rules')}
        subtitle={rule ? <><Badge variant={RULE_STATUS[rule.status].variant}>{RULE_STATUS[rule.status].label}</Badge>{rule.activated_by_name ? ` · activated by ${rule.activated_by_name}` : ''}{readOnly && rule.status !== 'draft' ? ' · start a new version from the matrix to change it' : ''}</> : 'Drafts change nothing until they are submitted, approved and activated.'} />
      {loading ? <div className="gov-skeleton" aria-busy="true" /> : (
        <form className="gov-form" onSubmit={save}>
          <fieldset disabled={readOnly} className="gov-fieldset">
            <SectionCard title="What it covers" collapsible={false}>
              <div className="gov-form-grid">
                <div className="gov-filter"><Label htmlFor="r-code">Rule code</Label><Input id="r-code" value={d.rule_code} disabled={!!rule || readOnly} onChange={e => set('rule_code', e.target.value.toUpperCase())} placeholder="PUR-5" required /></div>
                <div className="gov-filter gov-filter--wide"><Label htmlFor="r-name">Name</Label><Input id="r-name" value={d.name} onChange={e => set('name', e.target.value)} placeholder="Kenya purchases above KES 1,000,000" required /></div>
                <div className="gov-filter"><Label htmlFor="r-type">Kind of decision</Label>
                  <Select value={d.decision_type} onValueChange={v => set('decision_type', v)} disabled={readOnly}><SelectTrigger id="r-type" aria-label="Kind of decision"><SelectValue /></SelectTrigger>
                    <SelectContent>{(meta?.decision_types ?? []).map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent></Select></div>
                <div className="gov-filter"><Label htmlFor="r-entity">Entity</Label>
                  <Select value={d.scope_entity_id} onValueChange={v => set('scope_entity_id', v)} disabled={readOnly}><SelectTrigger id="r-entity" aria-label="Entity"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={GROUP}>Group-wide (every entity)</SelectItem>{(meta?.entities ?? []).map(x => <SelectItem key={x.id} value={x.id}>{x.legal_name}</SelectItem>)}</SelectContent></Select></div>
                <div className="gov-filter"><Label htmlFor="r-dept">Department</Label>
                  <Select value={d.department_id} onValueChange={v => set('department_id', v)} disabled={readOnly}><SelectTrigger id="r-dept" aria-label="Department"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={ANY}>All departments</SelectItem>{(meta?.departments ?? []).map(x => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent></Select></div>
                {d.scope_entity_id !== GROUP && <label className="gov-switch"><Switch checked={d.include_children} onCheckedChange={v => set('include_children', v)} aria-label="Include the entities below it" />Also applies to the entities below it</label>}
              </div>
              <div className="gov-form-grid">
                <div className="gov-filter"><Label htmlFor="r-min">From amount</Label><Input id="r-min" inputMode="decimal" value={d.min_amount} onChange={e => set('min_amount', e.target.value.replace(/[^\d.]/g, ''))} placeholder="No lower limit" /></div>
                <div className="gov-filter"><Label htmlFor="r-max">Up to amount</Label><Input id="r-max" inputMode="decimal" value={d.max_amount} onChange={e => set('max_amount', e.target.value.replace(/[^\d.]/g, ''))} placeholder="No upper limit" /></div>
                <div className="gov-filter gov-filter--narrow"><Label htmlFor="r-cur">Currency</Label><Input id="r-cur" value={d.currency} maxLength={3} onChange={e => set('currency', e.target.value.toUpperCase())} /></div>
                <div className="gov-filter"><span className="gov-label">Effective from</span><DatePicker aria-label="Effective from" date={parseDateOnly(d.effective_from) ?? null} onChange={x => set('effective_from', x ? toDateOnlyString(x) : '')} /></div>
                <div className="gov-filter"><span className="gov-label">Effective until</span><DatePicker aria-label="Effective until" date={parseDateOnly(d.effective_to) ?? null} onChange={x => set('effective_to', x ? toDateOnlyString(x) : '')} /></div>
              </div>
            </SectionCard>

            <SectionCard title="Who must approve" collapsible={false}>
              <ol className="gov-steps">{d.approvers.map((s, i) => (
                <li key={i} className="gov-step">
                  <div className="gov-form-grid">
                    <div className="gov-filter gov-filter--wide"><Label htmlFor={`s-label-${i}`}>Step {i + 1}</Label><Input id={`s-label-${i}`} value={s.label} onChange={e => setStep(i, { label: e.target.value })} placeholder="Finance director" required /></div>
                    <div className="gov-filter gov-filter--narrow"><Label htmlFor={`s-count-${i}`}>People</Label><Input id={`s-count-${i}`} inputMode="numeric" value={String(s.count)} onChange={e => setStep(i, { count: Math.max(1, Math.min(10, Number(e.target.value.replace(/\D/g, '')) || 1)) })} /></div>
                  </div>
                  <fieldset className="gov-roles"><legend className="gov-sub">Who can sign</legend>
                    {ROLES.map(r => <label key={r.id} className="gov-check"><Checkbox checked={!!s.roles?.includes(r.id)} onCheckedChange={v => setStep(i, { roles: v ? [...(s.roles ?? []), r.id] : (s.roles ?? []).filter(x => x !== r.id) })} aria-label={r.label} />{r.label}</label>)}
                    <label className="gov-check"><Checkbox checked={s.permission === 'governance.approve'} onCheckedChange={v => setStep(i, { permission: v ? 'governance.approve' : null })} aria-label="Anyone granted the governance approver permission" />Anyone granted “governance approver” in Ondi</label>
                  </fieldset>
                  <div className="gov-step-foot">
                    <label className="gov-switch"><Switch checked={s.scope === 'group'} onCheckedChange={v => setStep(i, { scope: v ? 'group' : 'entity' })} aria-label="Must be a group-level approver" />Must be a group-level approver (central sign-off)</label>
                    {d.approvers.length > 1 && !readOnly && <Button type="button" variant="ghost" size="sm" onClick={() => set('approvers', d.approvers.filter((_, j) => j !== i))}>Remove step</Button>}
                  </div>
                </li>))}
              </ol>
              {!readOnly && d.approvers.length < 8 && <Button type="button" variant="outline" size="sm" onClick={() => set('approvers', [...d.approvers, { label: '', roles: [], permission: null, count: 1 }])}><Icon name="plus" size={14} />Add a step</Button>}
              <div className="gov-switches">
                <label className="gov-switch"><Switch checked={d.distinct_people} onCheckedChange={v => set('distinct_people', v)} aria-label="Each step needs a different person" />Each step needs a different person</label>
                <label className="gov-switch"><Switch checked={d.reserved} onCheckedChange={v => set('reserved', v)} aria-label="Reserved for the group" />Reserved for the group — a local rule can add steps but never remove these</label>
              </div>
            </SectionCard>

            <SectionCard title="Process" collapsible={false}>
              <label className="gov-switch"><Switch checked={d.tender} onCheckedChange={v => set('tender', v)} aria-label="Requires a tender" />Requires a tender</label>
              {d.tender && <div className="gov-form-grid">
                <div className="gov-filter gov-filter--narrow"><Label htmlFor="p-quotes">Minimum quotes</Label><Input id="p-quotes" inputMode="numeric" value={d.min_quotes} onChange={e => set('min_quotes', e.target.value.replace(/\D/g, ''))} /></div>
                <label className="gov-switch"><Switch checked={d.lowest_or_reason} onCheckedChange={v => set('lowest_or_reason', v)} aria-label="Award to the lowest quote or record a reason" />Award to the lowest quote, or record a reason</label>
                <label className="gov-switch"><Switch checked={d.respect_deadline} onCheckedChange={v => set('respect_deadline', v)} aria-label="Respect the submission deadline" />No award before the deadline, no late quotes</label>
              </div>}
              <div className="gov-form-grid">
                <div className="gov-filter"><Label htmlFor="p-split">Split-purchase window (days)</Label><Input id="p-split" inputMode="numeric" value={d.split_window_days} onChange={e => set('split_window_days', e.target.value.replace(/\D/g, ''))} placeholder="Off" /></div>
                <label className="gov-switch"><Switch checked={d.require_request_approval} onCheckedChange={v => set('require_request_approval', v)} aria-label="Purchase request must be approved first" />Purchase request must be approved before the order</label>
              </div>
              <div className="gov-filter gov-filter--grow"><Label htmlFor="r-notes">Notes</Label><Textarea id="r-notes" rows={3} value={d.notes} onChange={e => set('notes', e.target.value)} placeholder="Board resolution or policy this rule comes from" /></div>
            </SectionCard>
          </fieldset>
          {error && <Banner variant="error">{error}</Banner>}
          {!readOnly && <div className="gov-actions gov-form-actions"><Button type="button" variant="outline" onClick={() => navigate('/complyos/governance/rules')}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : rule ? 'Save draft' : 'Create draft'}</Button></div>}
        </form>
      )}
    </div>
  );
}

