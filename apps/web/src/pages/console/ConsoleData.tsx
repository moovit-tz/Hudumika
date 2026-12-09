/**
 * Staff console ▸ Data & insights (/console/data).
 *
 * Three separately authorised activities, each behind its own permission
 * (the API re-checks every call):
 *   - Monitoring (data.monitor): platform and per-workspace metrics, each with
 *     its definition, denominator, unit, source, freshness and coverage.
 *   - Investigations (data.investigate / data.unmask / data.export_identifiable):
 *     purpose + case reference, masked by default, logged, no impersonation.
 *   - Commercial datasets (data.define / data.publish / data.entitle / data.approve
 *     / data.govern): field catalogue, suppression policy, consent, governed
 *     definitions with preview, runs, exports, and the product lifecycle.
 *
 * Forms are inline panels or routed pages, never modals.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { Switch } from '../../components/ui/switch.js';
import { Combobox } from '../../components/ui/combobox.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs.js';
import { CompanyAvatar, PersonAvatar } from '../../components/PersonAvatar.js';
import { Icon } from '../../components/Icon.js';
import { apiDownload, apiFetch } from '../../lib/api.js';
import { AccessDenied, LoadState, fmtDate, fmtRel, hasPerm, useStaff, useStaffData } from './console-shared.js';
import { DataTable, Empty, Facts, KpiGrid, KpiLink, Notice, Panel, TD, TR } from './console-ui.js';

type Msg = { ok: boolean; text: string } | null;
const post = (path: string, body: unknown = {}, method = 'POST') => apiFetch(path, { method, body: JSON.stringify(body) });
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const num = (v: unknown, digits = 0) => v === null || v === undefined || v === '' ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: digits });
const human = (v: string) => v.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

function useAct(reload?: () => void) {
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<any>, ok = 'Saved.') => {
    setMsg(null); setBusy(true);
    try { const r = await fn(); setMsg({ ok: true, text: typeof ok === 'string' ? ok : 'Done.' }); reload?.(); return r ?? true; }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'That did not work.' }); return null; }
    finally { setBusy(false); }
  };
  return { msg, setMsg, busy, act };
}

function Pick({ label, value, options, onChange, disabled }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className="console-field">{label}
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label}><SelectValue placeholder={label} /></SelectTrigger>
        <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    </label>
  );
}

function DateField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="console-field">{label}<DatePicker aria-label={label} date={parseDateOnly(value) ?? null} onChange={d => onChange(d ? toDateOnlyString(d) : '')} /></label>;
}

function Checks({ label, options, value, onChange, max }: { label: string; options: { key: string; label: string; hint?: string }[]; value: string[]; onChange: (v: string[]) => void; max?: number }) {
  return (
    <fieldset className="console-field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ marginBottom: 6 }}>{label}{max ? <span className="console-muted" style={{ fontWeight: 400 }}> · up to {max}</span> : null}</legend>
      <div className="console-fields">
        {options.map(o => {
          const on = value.includes(o.key);
          return (
            <label key={o.key} className="console-row" style={{ fontWeight: 400, alignItems: 'flex-start', flexWrap: 'nowrap' }} title={o.hint}>
              <Checkbox checked={on} disabled={!on && !!max && value.length >= max} onCheckedChange={c => onChange(c ? [...value, o.key] : value.filter(x => x !== o.key))} aria-label={o.label} />
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const TONE: Record<string, string> = {
  opted_in: 'var(--green)', opted_out: 'var(--ink3)', published: 'var(--green)', active: 'var(--green)', ready: 'var(--green)', succeeded: 'var(--green)',
  pending_payment: 'var(--gold)', pending_approval: 'var(--gold)', in_review: 'var(--gold)', queued: 'var(--blue)', running: 'var(--blue)', checked: 'var(--blue)', defined: 'var(--blue)', rights_approved: 'var(--blue)', proposed: 'var(--ink3)',
  superseded: 'var(--ink3)', retired: 'var(--ink3)', withdrawn: 'var(--ink3)', revoked: 'var(--red)', denied: 'var(--red)', failed: 'var(--red)', expired: 'var(--ink3)',
  unreviewed: 'var(--gold)', public: 'var(--green)', internal: 'var(--blue)', confidential: 'var(--teal)', personal: 'var(--red)', sensitive: 'var(--red)',
};
function State({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="console-muted">—</span>;
  return <span className="console-scope-chip" style={{ color: TONE[value] ?? 'var(--ink2)', fontWeight: 600 }}>{human(value)}</span>;
}

// ── Page ──────────────────────────────────────────────────────────────────
const TABS: { id: string; label: string; anyOf: string[] }[] = [
  { id: 'monitor', label: 'Monitoring', anyOf: ['data.monitor'] },
  { id: 'products', label: 'Data products', anyOf: ['data.publish', 'data.approve', 'data.entitle', 'data.define', 'data.govern'] },
  { id: 'datasets', label: 'Datasets & exports', anyOf: ['data.define', 'data.approve'] },
  { id: 'governance', label: 'Governance', anyOf: ['data.govern', 'data.approve', 'data.define', 'data.publish'] },
  { id: 'investigations', label: 'Investigations', anyOf: ['data.investigate', 'data.approve'] },
];

export function ConsoleData() {
  const { me } = useStaff();
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter(t => hasPerm(me, ...t.anyOf));
  if (!tabs.length) return <AccessDenied what="data and insights" />;
  const tab = tabs.find(t => t.id === params.get('tab'))?.id ?? tabs[0].id;
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', 'Data & insights']} titlePlain="Data &" titleEm="insights"
        subtitle="Monitoring, purpose-bound investigations and governed commercial datasets: three separate permissions." />
      <Tabs value={tab} onValueChange={v => setParams({ tab: v }, { replace: true })}>
        <TabsList>{tabs.map(t => <TabsTrigger key={t.id} value={t.id}><span className="ds-tabs-trigger-label">{t.label}</span></TabsTrigger>)}</TabsList>
      </Tabs>
      {tab === 'monitor' && <MonitorTab />}
      {tab === 'products' && <ProductsTab />}
      {tab === 'datasets' && <DatasetsTab />}
      {tab === 'governance' && <GovernanceTab />}
      {tab === 'investigations' && <InvestigationsTab />}
    </div>
  );
}

// ── Monitoring ────────────────────────────────────────────────────────────
function useCustomers(enabled: boolean) {
  const r = useStaffData<any>(enabled ? '/v1/staff/customers?limit=200' : null);
  return (r.data?.items ?? []).map((t: any) => ({ value: t.id as string, label: t.name as string, sublabel: t.slug as string }));
}

function MonitorTab() {
  const { me } = useStaff();
  const [f, setF] = useState({ from: daysAgo(30), to: today(), country: '', industry: '', asset_class: '', tenant: '' });
  const [applied, setApplied] = useState(f);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]).toString();
  const mon = useStaffData<any>(`/v1/staff/data/monitor?${qs}`);
  const customers = useCustomers(hasPerm(me, 'customers.view'));
  const groups = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const m of mon.data?.metrics ?? []) g.set(m.group, [...(g.get(m.group) ?? []), m]);
    return [...g.entries()];
  }, [mon.data]);
  return (
    <div className="console-stack">
      <Panel title="Filters" icon="filter" sub="Every metric lists which of these it honours; the rest are shown as not applicable.">
        <form className="console-stack" onSubmit={e => { e.preventDefault(); setApplied(f); }}>
          <div className="console-fields">
            <DateField label="From" value={f.from} onChange={v => setF({ ...f, from: v })} />
            <DateField label="To" value={f.to} onChange={v => setF({ ...f, to: v })} />
            <label className="console-field">Country (ISO code)<Input value={f.country} maxLength={2} onChange={e => setF({ ...f, country: e.target.value.toUpperCase() })} placeholder="e.g. TZ" /></label>
            <label className="console-field">Industry<Input value={f.industry} onChange={e => setF({ ...f, industry: e.target.value })} placeholder="e.g. aviation" /></label>
            <label className="console-field">Asset class<Input value={f.asset_class} onChange={e => setF({ ...f, asset_class: e.target.value })} placeholder="e.g. excavator" /></label>
            {customers.length > 0 && (
              <label className="console-field">Workspace
                <Combobox aria-label="Workspace" placeholder="All in your scope" searchPlaceholder="Search workspaces" value={f.tenant} options={[{ value: '', label: 'All in your scope' }, ...customers]} onChange={v => setF({ ...f, tenant: v })} />
              </label>
            )}
          </div>
          <div className="console-row"><Button type="submit">Apply</Button><Button type="button" variant="ghost" onClick={() => { const d = { from: daysAgo(30), to: today(), country: '', industry: '', asset_class: '', tenant: '' }; setF(d); setApplied(d); }}>Reset</Button></div>
        </form>
      </Panel>
      <LoadState loading={mon.loading} error={mon.error} onRetry={mon.reload}>
        {groups.map(([group, metrics]) => (
          <Panel key={group} title={group} icon="trendingUp" flush>
            <div className="console-table-wrap">
              <DataTable headers={['Metric', 'Value', 'Denominator', 'Definition & source', 'Coverage', 'Freshness', 'Filters honoured']}>
                {metrics.map((m: any) => (
                  <TR key={m.key}>
                    <TD><div className="console-cell-main"><span className="console-cell-title">{m.label}</span>{m.limitations && <span className="console-cell-sub">{m.limitations}</span>}</div></TD>
                    <TD nowrap>
                      <strong>{m.value === null ? 'Unknown' : num(m.value, 1)}</strong> <span className="console-muted">{m.unit}</span>
                      {m.by_currency?.length ? <div className="console-cell-sub">{m.by_currency.map((c: any) => `${c.currency} ${num(c.amount)}`).join(' · ')}</div> : null}
                      {m.unknown?.count ? <div className="console-cell-sub" style={{ color: 'var(--gold)' }}>{m.unknown.label}: {num(m.unknown.count)}</div> : null}
                    </TD>
                    <TD>{m.denominator ? <><span>{num(m.denominator.value)}</span><div className="console-cell-sub">{m.denominator.label}</div></> : <span className="console-muted">—</span>}</TD>
                    <TD><div className="console-cell-sub" style={{ maxWidth: 360 }}>{m.definition}</div><div className="console-mono console-cell-sub">{m.source}</div></TD>
                    <TD nowrap>{num(m.coverage)} workspace{m.coverage === 1 ? '' : 's'}</TD>
                    <TD nowrap>{m.freshness ? fmtRel(m.freshness) : <span className="console-muted">No data</span>}</TD>
                    <TD><span className="console-cell-sub">{m.filters_applied.join(', ') || 'none'}</span></TD>
                  </TR>
                ))}
              </DataTable>
            </div>
          </Panel>
        ))}
        <Panel title="Workspaces with activity" icon="building" sub={`${mon.data?.period?.from} to ${mon.data?.period?.to}, inside your customer scope (top 100)`} flush>
          {mon.data?.tenants?.length ? (
            <div className="console-table-wrap">
              <DataTable headers={['Workspace', 'Country', 'Assets', 'Jobs completed', 'Store orders', 'Hire contracts', 'Policies underwritten', 'Last sign-in']}>
                {mon.data.tenants.map((t: any) => (
                  <TR key={t.id}>
                    <TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><CompanyAvatar name={t.name} size={24} /><Link to={`/console/customers/${t.id}`}>{t.name}</Link></span></TD>
                    <TD>{t.country ?? <span className="console-muted">Unknown</span>}</TD>
                    <TD right>{num(t.assets)}</TD><TD right>{num(t.jobs_completed)}</TD><TD right>{num(t.orders)}</TD><TD right>{num(t.hire_contracts)}</TD><TD right>{num(t.policies_underwritten)}</TD>
                    <TD nowrap>{fmtRel(t.last_sign_in)}</TD>
                  </TR>
                ))}
              </DataTable>
            </div>
          ) : <Empty icon="building" title="No workspace activity for these filters" />}
        </Panel>
      </LoadState>
    </div>
  );
}

// ── Governance ────────────────────────────────────────────────────────────
const CLASSES = ['unreviewed', 'public', 'internal', 'confidential', 'personal', 'sensitive'];
const USES = ['operations', 'monitoring', 'investigation', 'commercial'];

function GovernanceTab() {
  const { me } = useStaff();
  return (
    <div className="console-stack">
      <PolicyPanel canEdit={hasPerm(me, 'data.govern')} />
      <FieldsPanel canEdit={hasPerm(me, 'data.govern')} />
      {hasPerm(me, 'data.govern', 'data.approve') && <ParticipationPanel canEdit={hasPerm(me, 'data.govern')} />}
    </div>
  );
}

const POLICY_FIELDS: [string, string, string][] = [
  ['min_tenants', 'Minimum workspaces per cell', 'A cell from fewer contributing workspaces is suppressed.'],
  ['min_records', 'Minimum records per cell', 'A cell from fewer records is suppressed.'],
  ['dominance_pct', 'Dominance limit (%)', 'Suppressed when one workspace contributes more than this share.'],
  ['restricted_min_tenants', 'Minimum workspaces, restricted sources', 'Insurance and finance sources.'],
  ['rare_value_min_tenants', 'Rare value threshold (workspaces)', 'Dimension values seen in fewer workspaces become "other".'],
  ['max_preview_rows', 'Preview row limit', ''],
  ['max_export_rows', 'Export row limit', ''],
  ['max_period_months', 'Longest period (months)', ''],
  ['export_expiry_days', 'Exports expire after (days)', ''],
  ['investigation_hours', 'Investigations expire after (hours)', ''],
  ['derived_retention_days', 'Keep derived results (days)', 'Runs and superseded versions are purged after this.'],
];

function PolicyPanel({ canEdit }: { canEdit: boolean }) {
  const pol = useStaffData<any>('/v1/staff/data/policy');
  const [draft, setDraft] = useState<any>(null);
  const { msg, busy, act } = useAct(pol.reload);
  useEffect(() => { if (pol.data) setDraft(pol.data.policy); }, [pol.data]);
  return (
    <Panel title="Disclosure and retention policy" icon="shield" sub={pol.data?.policy?.updated_at ? `Last changed ${fmtDate(pol.data.policy.updated_at)}` : 'Applies to every commercial cell and export'}>
      <LoadState loading={pol.loading} error={pol.error} onRetry={pol.reload}>
        {draft && (
          <form className="console-stack" onSubmit={e => { e.preventDefault(); const body = Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, Number(draft[k])])); act(() => post('/v1/staff/data/policy', { ...body, identifiable_export_needs_approval: !!draft.identifiable_export_needs_approval }, 'PUT'), 'Policy saved.'); }}>
            <Notice msg={msg} />
            <div className="console-fields">
              {POLICY_FIELDS.map(([k, label, hint]) => (
                <label key={k} className="console-field" title={hint}>{label}<Input type="number" disabled={!canEdit} value={draft[k] ?? ''} onChange={e => setDraft({ ...draft, [k]: e.target.value })} /></label>
              ))}
            </div>
            <label className="console-row" style={{ fontWeight: 400 }}>
              <Switch disabled={!canEdit} checked={!!draft.identifiable_export_needs_approval} onCheckedChange={v => setDraft({ ...draft, identifiable_export_needs_approval: v })} aria-label="Identifiable exports need approval" />
              Identifiable exports need a second person’s approval
            </label>
            {canEdit && <div><Button type="submit" disabled={busy}>Save policy</Button></div>}
          </form>
        )}
      </LoadState>
    </Panel>
  );
}

function FieldsPanel({ canEdit }: { canEdit: boolean }) {
  const [filter, setFilter] = useState({ classification: 'unreviewed', q: '', source: '' });
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  const fields = useStaffData<any>(`/v1/staff/data/fields?${qs}`);
  const sources = useStaffData<any>('/v1/staff/data/sources');
  const [sel, setSel] = useState<string[]>([]);
  const [patch, setPatch] = useState({ classification: 'internal', authorized_uses: ['operations', 'monitoring'], commercial_eligible: false, export_eligible: false, notes: '' });
  const { msg, busy, act } = useAct(() => { fields.reload(); setSel([]); });
  const rows: any[] = fields.data?.fields ?? [];
  const commercialOk = ['public', 'internal', 'confidential'].includes(patch.classification) && patch.authorized_uses.includes('commercial');
  return (
    <Panel title="Field catalogue" icon="layers" sub="Who may use each field, for what. Seeing a field in the console and selling it are separate decisions; unreviewed fields stay out of commercial data."
      action={canEdit ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => { const r = await post('/v1/staff/data/fields/sync'); return r; }, 'Inventory refreshed from the database.')}>Refresh inventory</Button> : undefined}>
      <div className="console-stack">
        <Notice msg={msg} />
        <div className="console-row">
          {(fields.data?.summary ?? []).map((s: any) => (
            <button key={s.classification} type="button" data-ui-native-button="" className="console-scope-chip" style={{ cursor: 'pointer', borderColor: filter.classification === s.classification ? 'var(--teal)' : undefined }}
              onClick={() => setFilter({ ...filter, classification: filter.classification === s.classification ? '' : s.classification })}>
              <span style={{ color: TONE[s.classification] }}>{human(s.classification)}</span> {s.n}{s.commercial ? ` · ${s.commercial} commercial` : ''}
            </button>
          ))}
        </div>
        <div className="console-fields">
          <label className="console-field">Search<Input value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} placeholder="table.column" /></label>
          <Pick label="Used by source" value={filter.source || 'any'} onChange={v => setFilter({ ...filter, source: v === 'any' ? '' : v })}
            options={[['any', 'Any'], ...(sources.data?.sources ?? []).map((s: any) => [s.key, s.label] as [string, string])]} />
        </div>
        {canEdit && sel.length > 0 && (
          <div className="card" style={{ padding: 14 }}>
            <form className="console-stack" onSubmit={e => { e.preventDefault(); act(() => post('/v1/staff/data/fields', { ids: sel, patch: { ...patch, notes: patch.notes || undefined } }, 'PUT'), `${sel.length} field decision(s) saved.`); }}>
              <strong>Decide {sel.length} selected field{sel.length === 1 ? '' : 's'}</strong>
              <div className="console-fields">
                <Pick label="Classification" value={patch.classification} options={CLASSES.map(c => [c, human(c)])} onChange={v => setPatch({ ...patch, classification: v, commercial_eligible: ['personal', 'sensitive', 'unreviewed'].includes(v) ? false : patch.commercial_eligible })} />
                <label className="console-field">Note<Input value={patch.notes} onChange={e => setPatch({ ...patch, notes: e.target.value })} placeholder="Why (kept with the decision)" /></label>
              </div>
              <Checks label="Authorised uses" options={USES.map(u => ({ key: u, label: human(u) }))} value={patch.authorized_uses} onChange={v => setPatch({ ...patch, authorized_uses: v, commercial_eligible: v.includes('commercial') && patch.commercial_eligible })} />
              <div className="console-row">
                <label className="console-row" style={{ fontWeight: 400 }}><Switch checked={patch.commercial_eligible} disabled={!commercialOk} onCheckedChange={v => setPatch({ ...patch, commercial_eligible: v })} aria-label="Eligible for commercial datasets" />Eligible for commercial datasets</label>
                <label className="console-row" style={{ fontWeight: 400 }}><Switch checked={patch.export_eligible} onCheckedChange={v => setPatch({ ...patch, export_eligible: v })} aria-label="Eligible for export" />Eligible for export</label>
              </div>
              {!commercialOk && <span className="console-muted">Commercial use needs a public, internal or confidential classification and “Commercial” among the uses. Personal and sensitive fields can never be commercial.</span>}
              <div className="console-row"><Button type="submit" disabled={busy}>Save decision</Button><Button type="button" variant="ghost" onClick={() => setSel([])}>Clear selection</Button></div>
            </form>
          </div>
        )}
        <LoadState loading={fields.loading} error={fields.error} onRetry={fields.reload} empty={!rows.length} emptyText="No fields match.">
          <div className="console-table-wrap">
            <DataTable headers={[...(canEdit ? [''] : []), 'Field', 'Classification', 'Uses', 'Commercial', 'Export', 'Reviewed']}>
              {rows.map(r => (
                <TR key={r.id} selected={sel.includes(r.id)}>
                  {canEdit && <TD><Checkbox checked={sel.includes(r.id)} onCheckedChange={c => setSel(c ? [...sel, r.id] : sel.filter(x => x !== r.id))} aria-label={`Select ${r.source_table}.${r.column_name}`} /></TD>}
                  <TD><div className="console-cell-main"><span className="console-mono">{r.source_table}.{r.column_name}</span><span className="console-cell-sub">{r.data_type}{r.owner_app ? ` · ${r.owner_app}` : ''}{r.notes ? ` · ${r.notes}` : ''}</span></div></TD>
                  <TD><State value={r.classification} /></TD>
                  <TD><span className="console-cell-sub">{(r.authorized_uses ?? []).join(', ')}</span></TD>
                  <TD>{r.commercial_eligible ? 'Yes' : 'No'}</TD>
                  <TD>{r.export_eligible ? 'Yes' : 'No'}</TD>
                  <TD nowrap>{r.reviewed_at ? <><span>{r.reviewed_by_name ?? 'Staff'}</span><div className="console-cell-sub">{fmtRel(r.reviewed_at)}</div></> : <span className="console-muted">Never</span>}</TD>
                </TR>
              ))}
            </DataTable>
          </div>
        </LoadState>
      </div>
    </Panel>
  );
}

function ParticipationPanel({ canEdit }: { canEdit: boolean }) {
  const [q, setQ] = useState('');
  const part = useStaffData<any>(`/v1/staff/data/participation${q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  const sources = useStaffData<any>('/v1/staff/data/sources');
  const [editing, setEditing] = useState<any>(null);
  const { msg, busy, act } = useAct(() => { part.reload(); setEditing(null); });
  const srcOpts = (sources.data?.sources ?? []).map((s: any) => ({ key: s.key, label: s.label + (s.restricted ? ' (restricted)' : '') }));
  const restrictedOpts = (sources.data?.sources ?? []).filter((s: any) => s.restricted).map((s: any) => ({ key: s.key, label: s.label }));
  const rows: any[] = part.data?.participation ?? [];
  return (
    <Panel title="Workspace participation" icon="users"
      sub={<>Only a workspace administrator opts a workspace in (Settings ▸ Data sharing). Staff record contract terms here; terms never opt anyone in. {part.data?.totals ? `${part.data.totals.opted_in} opted in · ${part.data.totals.opted_out} opted out.` : ''}</>}>
      <div className="console-stack">
        <Notice msg={msg} />
        <label className="console-field" style={{ maxWidth: 360 }}>Find a workspace<Input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or address (2+ characters)" /></label>
        {editing && canEdit && (
          <div className="card" style={{ padding: 14 }}>
            <form className="console-stack" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/participation/${editing.id}/terms`, { contract_ref: editing.contract_ref || undefined, excluded_sources: editing.excluded_sources ?? [], restricted_rights: editing.restricted_rights ?? [], notes: editing.notes || undefined }, 'PUT'), 'Terms recorded.'); }}>
              <strong>Terms for {editing.name}</strong>
              <div className="console-fields">
                <label className="console-field">Contract reference<Input value={editing.contract_ref ?? ''} onChange={e => setEditing({ ...editing, contract_ref: e.target.value })} placeholder="Needed for restricted rights" /></label>
                <label className="console-field">Notes<Input value={editing.notes ?? ''} onChange={e => setEditing({ ...editing, notes: e.target.value })} /></label>
              </div>
              <Checks label="Sources excluded by contract" options={srcOpts} value={editing.excluded_sources ?? []} onChange={v => setEditing({ ...editing, excluded_sources: v })} />
              {restrictedOpts.length > 0 && <Checks label="Rights granted to restricted sources" options={restrictedOpts} value={editing.restricted_rights ?? []} onChange={v => setEditing({ ...editing, restricted_rights: v })} />}
              <div className="console-row"><Button type="submit" disabled={busy}>Record terms</Button><Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></div>
            </form>
          </div>
        )}
        <LoadState loading={part.loading} error={part.error} onRetry={part.reload} empty={!rows.length} emptyText={q ? 'No workspace in your scope matches.' : 'No workspace has decided yet.'}>
          <div className="console-table-wrap">
            <DataTable headers={['Workspace', 'Commercial use', 'Decided', 'Contract', 'Excluded', 'Restricted rights', '']}>
              {rows.map(r => (
                <TR key={r.id}>
                  <TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><CompanyAvatar name={r.name} size={24} />{r.name}</span></TD>
                  <TD>{r.commercial ? <State value={r.commercial} /> : <span className="console-muted">Not decided (excluded)</span>}</TD>
                  <TD nowrap>{r.decided_at ? <>{fmtDate(r.decided_at)}<div className="console-cell-sub">{r.consent_version}</div></> : '—'}</TD>
                  <TD>{r.contract_ref ?? '—'}</TD>
                  <TD><span className="console-cell-sub">{(r.excluded_sources ?? []).join(', ') || '—'}</span></TD>
                  <TD><span className="console-cell-sub">{(r.restricted_rights ?? []).join(', ') || '—'}</span></TD>
                  <TD>{canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing({ ...r })}>Terms</Button>}</TD>
                </TR>
              ))}
            </DataTable>
          </div>
        </LoadState>
      </div>
    </Panel>
  );
}

// ── Datasets: builder, preview, definitions, runs, exports ───────────────
const emptySpec = () => ({ def_key: '', name: '', source: '', purpose: 'operational', measures: [] as string[], dimensions: [] as string[], grain: 'month', period_from: daysAgo(180).slice(0, 8) + '01', period_to: today(), filters: {} as Record<string, string>, schedule: 'none' });

function specPayload(s: ReturnType<typeof emptySpec>) {
  const filters = Object.fromEntries(Object.entries(s.filters).filter(([k, v]) => v.trim() && s.dimensions.includes(k)).map(([k, v]) => [k, v.split(',').map(x => x.trim()).filter(Boolean)]));
  return { source: s.source, purpose: s.purpose, measures: s.measures, dimensions: s.dimensions, grain: s.grain, period_from: s.period_from, period_to: s.period_to, filters };
}

export function CellsTable({ result }: { result: any }) {
  const dims: string[] = result.dimensions ?? result.spec?.dimensions ?? [...new Set<string>((result.rows ?? []).flatMap((r: any) => Object.keys(r.dims ?? {})))];
  const cols: any[] = result.columns ?? [];
  const rows: any[] = result.rows ?? [];
  if (!rows.length) return <Empty icon="barChart" title="No cells">Nothing matched, or every contributing workspace was excluded.</Empty>;
  return (
    <div className="console-table-wrap">
      <DataTable compact headers={['Period', ...dims.map(human), ...cols.map(c => `${c.label}${c.unit ? ` (${c.unit})` : ''}`), 'Workspaces', 'Records', 'Status']}>
        {rows.map((r, i) => (
          <TR key={i}>
            <TD nowrap>{r.period}</TD>
            {dims.map(d => <TD key={d}>{r.dims?.[d] ?? <span className="console-muted">Unknown</span>}</TD>)}
            {cols.map(c => <TD key={c.key} right>{r.suppressed ? <span className="console-muted">—</span> : num(r.values?.[c.key], 2)}</TD>)}
            <TD>{r.contributors}</TD><TD>{r.records}</TD>
            <TD>{r.suppressed ? <span style={{ color: 'var(--gold)' }}>Suppressed · {r.suppressed}</span> : 'Published'}</TD>
          </TR>
        ))}
      </DataTable>
    </div>
  );
}

function Quality({ res }: { res: any }) {
  const q = res.quality ?? {};
  return (
    <div className="console-stack" style={{ gap: 8 }}>
      <KpiGrid>
        <KpiLink title="Cells" value={num(q.cells)} icon="barChart" color="var(--teal)" hint={res.truncated ? `Showing ${res.rows.length} of ${res.total_cells}` : `${res.total_cells} in total`} />
        <KpiLink title="Suppressed" value={`${num(q.suppressed_share_pct, 1)}%`} icon="eyeOff" color="var(--gold)" hint={`${q.suppressed_primary ?? 0} small or dominated, ${q.suppressed_complementary ?? 0} complementary`} />
        <KpiLink title="Contributing workspaces" value={num(res.cohort?.included_tenants)} icon="building" color="var(--blue)" hint={`${q.coverage_pct ?? 0}% of ${res.cohort?.active_tenants ?? 0} with activity`} />
        <KpiLink title="Left out" value={num((res.cohort?.excluded_no_consent ?? 0) + (res.cohort?.excluded_by_terms ?? 0) + (res.cohort?.excluded_no_rights ?? 0))} icon="lock" color="var(--ink3)" hint={`${res.cohort?.excluded_no_consent ?? 0} no consent · ${res.cohort?.excluded_by_terms ?? 0} by terms · ${res.cohort?.excluded_no_rights ?? 0} no rights`} />
      </KpiGrid>
      <Facts items={[
        ['Observations', num(q.observations)],
        ['Unknown values (kept visible)', Object.entries(q.unknown_values ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'None'],
        ['Rare values coarsened to “other”', Object.entries(q.coarsened_to_other ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'None'],
        ['Money without an exchange rate', q.missing_fx_observations ? `${q.missing_fx_observations} observations left out` : 'None'],
        ['Observed', q.earliest_observation ? `${fmtDate(q.earliest_observation)} – ${fmtDate(q.latest_observation)}` : 'No observations'],
        ['Governance', res.governance?.ok ? 'Every field cleared for this purpose' : (res.governance?.problems ?? []).join('; ')],
      ]} />
      {res.methodology?.notes?.length ? <ul className="console-cell-sub" style={{ margin: 0, paddingLeft: 18 }}>{res.methodology.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul> : null}
    </div>
  );
}

function DatasetsTab() {
  const { me } = useStaff();
  const canDefine = hasPerm(me, 'data.define');
  const defs = useStaffData<any>(canDefine || hasPerm(me, 'data.approve') ? '/v1/staff/data/definitions' : null);
  const [building, setBuilding] = useState(false);
  const [openRun, setOpenRun] = useState<string | null>(null);
  return (
    <div className="console-stack">
      {canDefine && (building ? <Builder onClose={() => setBuilding(false)} onSaved={() => { setBuilding(false); defs.reload(); }} /> : <div><Button onClick={() => setBuilding(true)}>New dataset definition</Button></div>)}
      <DefinitionsPanel defs={defs} canDefine={canDefine} onRun={setOpenRun} />
      {openRun && <RunPanel id={openRun} onClose={() => setOpenRun(null)} />}
      <ExportsPanel />
    </div>
  );
}

function Builder({ onClose, onSaved, initial }: { onClose: () => void; onSaved: () => void; initial?: Partial<ReturnType<typeof emptySpec>> }) {
  const sources = useStaffData<any>('/v1/staff/data/sources');
  const [s, setS] = useState(() => ({ ...emptySpec(), ...(initial ?? {}) }));
  const [preview, setPreview] = useState<any>(null);
  const { msg, busy, act } = useAct();
  const src = (sources.data?.sources ?? []).find((x: any) => x.key === s.source);
  const ready = s.source && s.measures.length > 0 && s.period_from && s.period_to;
  return (
    <Panel title="Dataset definition" icon="layers" sub="Choose measures, dimensions, period and cohort filters; preview with quality before saving. Saving a key again creates a new version."
      action={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="console-stack">
        <Notice msg={msg} />
        <div className="console-fields">
          <Pick label="Source" value={s.source || ''} onChange={v => setS({ ...s, source: v, measures: [], dimensions: [], filters: {} })}
            options={(sources.data?.sources ?? []).map((x: any) => [x.key, x.label + (x.restricted ? ' (restricted)' : '')] as [string, string])} />
          <Pick label="Purpose" value={s.purpose} onChange={v => setS({ ...s, purpose: v })} options={[['operational', 'Operational (everyone, internal only)'], ['commercial', 'Commercial (consenting workspaces only)']]} />
          <Pick label="Grain" value={s.grain} onChange={v => setS({ ...s, grain: v })} options={[['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']]} />
          <DateField label="Period from" value={s.period_from} onChange={v => setS({ ...s, period_from: v })} />
          <DateField label="Period to" value={s.period_to} onChange={v => setS({ ...s, period_to: v })} />
        </div>
        {src && (
          <>
            <div className="console-cell-sub">{src.description}</div>
            <Checks label="Measures" options={src.measures.map((m: any) => ({ key: m.key, label: `${m.label}${m.unit ? ` (${m.unit})` : ''}`, hint: m.definition }))} value={s.measures} onChange={v => setS({ ...s, measures: v })} max={12} />
            <Checks label="Dimensions" options={src.dimensions.map((d: any) => ({ key: d.key, label: d.label, hint: d.definition }))} value={s.dimensions} onChange={v => setS({ ...s, dimensions: v })} max={4} />
            {s.dimensions.length > 0 && (
              <div className="console-fields">
                {s.dimensions.map(d => <label key={d} className="console-field">Only {human(d)} (comma-separated)<Input value={s.filters[d] ?? ''} onChange={e => setS({ ...s, filters: { ...s.filters, [d]: e.target.value } })} placeholder="All values" /></label>)}
              </div>
            )}
            {src.notes?.length ? <ul className="console-cell-sub" style={{ margin: 0, paddingLeft: 18 }}>{src.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul> : null}
          </>
        )}
        <div className="console-row">
          <Button type="button" variant="outline" disabled={!ready || busy} onClick={async () => { const r = await act(() => post('/v1/staff/data/definitions/preview', specPayload(s)), 'Preview computed.'); if (r && r !== true) setPreview(r); }}>Preview</Button>
        </div>
        {preview && <><Quality res={preview} /><CellsTable result={preview} /></>}
        <form className="console-stack" onSubmit={async e => {
          e.preventDefault();
          const r = await act(() => post('/v1/staff/data/definitions', { ...specPayload(s), def_key: s.def_key, name: s.name, schedule: s.schedule }), 'Definition saved.');
          if (r && r !== true) onSaved();
        }}>
          <div className="console-fields">
            <label className="console-field">Name<Input required minLength={3} value={s.name} onChange={e => setS({ ...s, name: e.target.value })} placeholder="e.g. Parts demand by channel" /></label>
            <label className="console-field">Key<Input required pattern="[a-z0-9-]{3,60}" value={s.def_key} onChange={e => setS({ ...s, def_key: e.target.value.toLowerCase() })} placeholder="parts-demand-channel" /></label>
            <Pick label="Refresh" value={s.schedule} onChange={v => setS({ ...s, schedule: v })} options={[['none', 'Only when run'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]} />
          </div>
          <div><Button type="submit" disabled={!ready || busy}>Save definition</Button></div>
        </form>
      </div>
    </Panel>
  );
}

function DefinitionsPanel({ defs, canDefine, onRun }: { defs: { data: any; loading: boolean; error: string | null; reload: () => void }; canDefine: boolean; onRun: (id: string) => void }) {
  const [running, setRunning] = useState<string | null>(null);
  const [purpose, setPurpose] = useState('');
  const { msg, busy, act } = useAct(defs.reload);
  const rows: any[] = defs.data?.definitions ?? [];
  return (
    <Panel title="Saved definitions" icon="fileText" sub="Versioned; each records its lineage (the fields it reads)." flush>
      <div className="console-stack" style={{ padding: msg ? '12px 16px 0' : 0 }}><Notice msg={msg} /></div>
      <LoadState loading={defs.loading} error={defs.error} onRetry={defs.reload} empty={!rows.length} emptyText="No definitions yet.">
        <div className="console-table-wrap">
          <DataTable headers={['Definition', 'Purpose', 'Measures × dimensions', 'Period', 'Refresh', 'Last run', '']}>
            {rows.map(d => (
              <React.Fragment key={d.id}>
                <TR>
                  <TD><div className="console-cell-main"><span className="console-cell-title">{d.name} <span className="console-muted">v{d.version}</span></span><span className="console-cell-sub console-mono">{d.def_key} · {d.source}</span></div></TD>
                  <TD><State value={d.status === 'active' ? d.purpose : d.status} /></TD>
                  <TD><span className="console-cell-sub">{d.measures.join(', ')} × {d.dimensions.join(', ') || 'total'}</span></TD>
                  <TD nowrap>{String(d.period_from).slice(0, 10)} – {String(d.period_to).slice(0, 10)}<div className="console-cell-sub">by {d.grain}</div></TD>
                  <TD>{d.schedule === 'none' ? '—' : human(d.schedule)}{d.next_run_at ? <div className="console-cell-sub">next {fmtRel(d.next_run_at)}</div> : null}</TD>
                  <TD nowrap>{d.last_run ? <><State value={d.last_run.status} /> <button type="button" data-ui-native-button="" className="console-link-btn" onClick={() => onRun(d.last_run.id)}>Open</button><div className="console-cell-sub">{d.last_run.row_count ?? 0} cells · {d.last_run.suppressed_cells ?? 0} suppressed</div></> : <span className="console-muted">Never</span>}</TD>
                  <TD>{canDefine && d.status === 'active' && <Button size="sm" variant="ghost" onClick={() => { setRunning(running === d.id ? null : d.id); setPurpose(''); }}>Run</Button>}</TD>
                </TR>
                {running === d.id && (
                  <tr><td colSpan={7} style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
                    <form className="console-row" onSubmit={async e => { e.preventDefault(); const r = await act(() => post(`/v1/staff/data/definitions/${d.id}/runs`, { purpose, run_now: true }), 'Run finished.'); if (r && r !== true) { setRunning(null); onRun(r.run.id); } }}>
                      <label className="console-field grow">Purpose of this run<Input required minLength={5} value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="Why it is being computed (recorded in the audit log)" /></label>
                      <Button type="submit" disabled={busy}>Run now</Button>
                    </form>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </DataTable>
        </div>
      </LoadState>
    </Panel>
  );
}

function RunPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { me } = useStaff();
  const run = useStaffData<any>(`/v1/staff/data/runs/${id}`);
  const [purpose, setPurpose] = useState('');
  const { msg, busy, act } = useAct();
  const r = run.data?.run;
  return (
    <Panel title={r ? `Run of ${r.def_name} v${r.def_version}` : 'Run'} icon="play" sub={r ? <>{human(r.kind)} · <State value={r.status} /> · {fmtDate(r.finished_at ?? r.queued_at)}{r.expires_at ? ` · kept until ${fmtDate(r.expires_at)}` : ''}</> : undefined}
      action={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <LoadState loading={run.loading} error={run.error} onRetry={run.reload}>
        {r && (
          <div className="console-stack">
            {r.error && <Notice msg={{ ok: false, text: r.error }} />}
            {r.purged_at && <Empty icon="archive" title="Purged">This run’s result passed its retention period.</Empty>}
            {r.result && <><Quality res={{ ...r.result, quality: r.quality, cohort: r.quality?.cohort, governance: r.quality?.governance, total_cells: r.result.total, truncated: r.result.total > r.result.shown }} /><CellsTable result={r.result} /></>}
            {r.result && hasPerm(me, 'data.define') && (
              <form className="console-row" onSubmit={e => { e.preventDefault(); act(() => post('/v1/staff/data/exports', { run_id: r.id, purpose }), 'Export created; download it from Exports below.'); }}>
                <label className="console-field grow">Export purpose<Input required minLength={10} value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="Who will use it and for what" /></label>
                <Button type="submit" disabled={busy}>Create export</Button>
              </form>
            )}
            <Notice msg={msg} />
          </div>
        )}
      </LoadState>
    </Panel>
  );
}

function ExportsPanel() {
  const { me } = useStaff();
  const ex = useStaffData<any>('/v1/staff/data/exports');
  const [deciding, setDeciding] = useState<{ id: string; mode: 'approve' | 'deny' | 'revoke' } | null>(null);
  const [note, setNote] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const { msg, busy, act } = useAct(() => { ex.reload(); setDeciding(null); setNote(''); });
  const rows: any[] = ex.data?.exports ?? [];
  const approver = hasPerm(me, 'data.approve');
  return (
    <Panel title="Exports" icon="download" sub={approver ? 'Every export, with purpose, approver, expiry and access history.' : 'Your exports. Downloads are logged against the export.'} flush>
      <div style={{ padding: msg ? '12px 16px 0' : 0 }}><Notice msg={msg} /></div>
      <LoadState loading={ex.loading} error={ex.error} onRetry={ex.reload} empty={!rows.length} emptyText="No exports yet.">
        <div className="console-table-wrap">
          <DataTable headers={['Export', 'Purpose', 'Requested', 'Approval', 'Expires', 'Accesses', '']}>
            {rows.map(e => {
              const mine = e.requested_by === me?.userId;
              return (
                <React.Fragment key={e.id}>
                  <TR>
                    <TD><div className="console-cell-main"><span className="console-cell-title">{e.kind === 'identifiable' ? `Identifiable · ${e.scope?.subject}` : `Dataset · ${e.scope?.definition}`}</span><span className="console-cell-sub">{e.row_count} rows{e.case_ref ? ` · ${e.case_ref}` : ''}{e.scope?.tenant_name ? ` · ${e.scope.tenant_name}` : ''}</span></div></TD>
                    <TD><span className="console-cell-sub" style={{ maxWidth: 280, display: 'inline-block' }}>{e.purpose}</span></TD>
                    <TD nowrap><span className="console-row" style={{ flexWrap: 'nowrap' }}><PersonAvatar userId={e.requested_by} name={e.requested_by_name} size={22} />{e.requested_by_name}</span><div className="console-cell-sub">{fmtRel(e.created_at)}</div></TD>
                    <TD><State value={e.status} />{e.approved_by_name ? <div className="console-cell-sub">{e.approved_by_name}{e.decision_note ? ` · ${e.decision_note}` : ''}</div> : null}</TD>
                    <TD nowrap>{e.purged_at ? 'Purged' : fmtRel(e.expires_at)}</TD>
                    <TD><button type="button" data-ui-native-button="" className="console-link-btn" onClick={() => setDetail(detail === e.id ? null : e.id)}>{e.accesses}</button></TD>
                    <TD>
                      <div className="console-row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                        {mine && e.status === 'ready' && !e.purged_at && <>
                          <Button size="sm" variant="ghost" onClick={() => act(() => apiDownload(`/v1/staff/data/exports/${e.id}/download?format=csv`, `export-${e.id.slice(0, 8)}.csv`), 'Downloaded (logged).')}>CSV</Button>
                          <Button size="sm" variant="ghost" onClick={() => act(() => apiDownload(`/v1/staff/data/exports/${e.id}/download?format=json`, `export-${e.id.slice(0, 8)}.json`), 'Downloaded (logged).')}>JSON</Button>
                        </>}
                        {approver && !mine && e.status === 'pending_approval' && <>
                          <Button size="sm" variant="outline" onClick={() => setDeciding({ id: e.id, mode: 'approve' })}>Approve</Button>
                          <Button size="sm" variant="ghost" onClick={() => setDeciding({ id: e.id, mode: 'deny' })}>Deny</Button>
                        </>}
                        {(mine || approver) && e.status !== 'revoked' && e.status !== 'denied' && <Button size="sm" variant="ghost" onClick={() => setDeciding({ id: e.id, mode: 'revoke' })}>Revoke</Button>}
                      </div>
                    </TD>
                  </TR>
                  {deciding && deciding.id === e.id && (
                    <tr><td colSpan={7} style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
                      <form className="console-row" onSubmit={ev => { ev.preventDefault(); act(() => deciding.mode === 'revoke' ? post(`/v1/staff/data/exports/${e.id}/revoke`, { reason: note }) : post(`/v1/staff/data/exports/${e.id}/decide`, { decision: deciding.mode, note }), deciding.mode === 'revoke' ? 'Export revoked and its data purged.' : `Export ${deciding.mode === 'approve' ? 'approved' : 'denied'}.`); }}>
                        <label className="console-field grow">{deciding.mode === 'revoke' ? 'Reason for revoking' : 'Decision note'}<Input required minLength={3} value={note} onChange={ev => setNote(ev.target.value)} /></label>
                        <Button type="submit" disabled={busy}>{human(deciding.mode)}</Button><Button type="button" variant="ghost" onClick={() => setDeciding(null)}>Cancel</Button>
                      </form>
                    </td></tr>
                  )}
                  {detail === e.id && <tr><td colSpan={7} style={{ padding: 12, borderBottom: '1px solid var(--border)' }}><ExportAccess id={e.id} /></td></tr>}
                </React.Fragment>
              );
            })}
          </DataTable>
        </div>
      </LoadState>
    </Panel>
  );
}

function ExportAccess({ id }: { id: string }) {
  const d = useStaffData<any>(`/v1/staff/data/exports/${id}`);
  return (
    <LoadState loading={d.loading} error={d.error} empty={!d.data?.access?.length} emptyText="Never downloaded.">
      <ul className="console-cell-sub" style={{ margin: 0, paddingLeft: 18 }}>{(d.data?.access ?? []).map((a: any, i: number) => <li key={i}>{a.name} · {a.action} · {fmtDate(a.created_at)}</li>)}</ul>
    </LoadState>
  );
}

// ── Investigations ───────────────────────────────────────────────────────
function InvestigationsTab() {
  const { me } = useStaff();
  const list = useStaffData<any>('/v1/staff/data/investigations');
  const canOpen = hasPerm(me, 'data.investigate');
  const subjects = useStaffData<any>(canOpen ? '/v1/staff/data/investigations/subjects' : null);
  const customers = useCustomers(canOpen && hasPerm(me, 'customers.view'));
  const [form, setForm] = useState({ tenant_id: '', case_ref: '', purpose: '', subjects: [] as string[] });
  const [opening, setOpening] = useState(false);
  const navigate = useNavigate();
  const { msg, busy, act } = useAct(list.reload);
  const rows: any[] = list.data?.investigations ?? [];
  return (
    <div className="console-stack">
      <Notice msg={msg} />
      {canOpen && (opening ? (
        <Panel title="Open an investigation" icon="search" sub="Identifiable records of one customer, for a stated purpose and case. Masked by default; every read is logged. This does not sign you in as anyone." action={<Button size="sm" variant="ghost" onClick={() => setOpening(false)}>Cancel</Button>}>
          <form className="console-stack" onSubmit={async e => { e.preventDefault(); const r = await act(() => post('/v1/staff/data/investigations', form), 'Investigation opened.'); if (r && r !== true) navigate(`/console/data/investigations/${r.investigation.id}`); }}>
            <div className="console-fields">
              <label className="console-field">Customer
                <Combobox aria-label="Customer" placeholder="Choose a customer in your scope" searchPlaceholder="Search customers" value={form.tenant_id} options={customers} onChange={v => setForm({ ...form, tenant_id: v })} />
              </label>
              <label className="console-field">Case reference<Input required minLength={3} value={form.case_ref} onChange={e => setForm({ ...form, case_ref: e.target.value })} placeholder="e.g. CASE-1042" /></label>
            </div>
            <label className="console-field">Purpose<Textarea required minLength={15} value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} placeholder="What you need to establish and why (at least 15 characters)" /></label>
            <Checks label="Records you need" options={(subjects.data?.subjects ?? []).map((s: any) => ({ key: s.key, label: s.label }))} value={form.subjects} onChange={v => setForm({ ...form, subjects: v })} />
            <div><Button type="submit" disabled={busy || !form.tenant_id || !form.subjects.length}>Open investigation</Button></div>
          </form>
        </Panel>
      ) : <div><Button onClick={() => setOpening(true)}>Open an investigation</Button></div>)}
      <Panel title={canOpen && !hasPerm(me, 'data.approve') ? 'Your investigations' : 'Investigations'} icon="eye" flush>
        <LoadState loading={list.loading} error={list.error} onRetry={list.reload} empty={!rows.length} emptyText="No investigations.">
          <div className="console-table-wrap">
            <DataTable headers={['Case', 'Customer', 'Investigator', 'Records', 'Reads', 'Status']}>
              {rows.map(i => (
                <TR key={i.id} onClick={() => navigate(`/console/data/investigations/${i.id}`)}>
                  <TD><div className="console-cell-main"><span className="console-cell-title">{i.case_ref}</span><span className="console-cell-sub" style={{ maxWidth: 320 }}>{i.purpose}</span></div></TD>
                  <TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><CompanyAvatar name={i.tenant_name} size={22} />{i.tenant_name}</span></TD>
                  <TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><PersonAvatar userId={i.actor_id} name={i.actor_name} size={22} />{i.actor_name}</span></TD>
                  <TD><span className="console-cell-sub">{i.subjects.join(', ')}</span></TD>
                  <TD>{i.reads}</TD>
                  <TD nowrap>{i.open ? <>Open · expires {fmtRel(i.expires_at)}</> : i.closed_at ? `Closed ${fmtRel(i.closed_at)}` : 'Expired'}</TD>
                </TR>
              ))}
            </DataTable>
          </div>
        </LoadState>
      </Panel>
    </div>
  );
}

export function ConsoleDataInvestigation() {
  const { id = '' } = useParams();
  const { me } = useStaff();
  const det = useStaffData<any>(`/v1/staff/data/investigations/${id}`);
  const inv = det.data?.investigation;
  const mine = inv && inv.actor_id === me?.userId;
  const [subject, setSubject] = useState('');
  const [unmask, setUnmask] = useState(false);
  const [q, setQ] = useState('');
  const [records, setRecords] = useState<any>(null);
  const [exp, setExp] = useState({ justification: '', unmask: false });
  const [closeNote, setCloseNote] = useState('');
  const { msg, busy, act } = useAct(det.reload);
  useEffect(() => { if (inv && !subject) setSubject(inv.subjects[0]); }, [inv, subject]);
  const read = async () => {
    const r = await act(() => apiFetch(`/v1/staff/data/investigations/${id}/records?subject=${subject}&unmask=${unmask ? 1 : 0}${q ? `&q=${encodeURIComponent(q)}` : ''}`), unmask ? 'Read unmasked (logged).' : 'Read (logged).');
    if (r && r !== true) setRecords(r);
  };
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', { label: 'Data & insights', to: '/console/data?tab=investigations' }, 'Investigation']} titlePlain="Investigation" titleEm={inv?.case_ref ?? ''} backTo="/console/data?tab=investigations" backLabel="Investigations" />
      <LoadState loading={det.loading} error={det.error} onRetry={det.reload}>
        {inv && (
          <div className="console-stack">
            <Notice msg={msg} />
            <Panel title="Scope" icon="shield">
              <Facts items={[
                ['Customer', inv.tenant_name], ['Case', inv.case_ref], ['Purpose', inv.purpose], ['Records in scope', inv.subjects.join(', ')],
                ['Opened', fmtDate(inv.opened_at)], ['Status', inv.open ? `Open · expires ${fmtRel(inv.expires_at)}` : inv.closed_at ? `Closed ${fmtDate(inv.closed_at)}${inv.close_note ? ` · ${inv.close_note}` : ''}` : 'Expired'],
              ]} />
            </Panel>
            {mine && inv.open && (
              <Panel title="Records" icon="eye" sub="Personal and sensitive fields are masked unless you choose to unmask, which needs its own permission and is logged separately.">
                <div className="console-stack">
                  <form className="console-row" onSubmit={e => { e.preventDefault(); read(); }}>
                    <Pick label="Records" value={subject} onChange={v => { setSubject(v); setRecords(null); }} options={inv.subjects.map((s: string) => [s, human(s)])} />
                    <label className="console-field grow">Search<Input value={q} onChange={e => setQ(e.target.value)} placeholder="Narrow to what the case is about" /></label>
                    {hasPerm(me, 'data.unmask') && <label className="console-row" style={{ fontWeight: 400 }}><Switch checked={unmask} onCheckedChange={setUnmask} aria-label="Unmask" />Unmask</label>}
                    <Button type="submit" disabled={busy}>Read</Button>
                  </form>
                  {records && (records.rows.length ? (
                    <div className="console-table-wrap">
                      <DataTable compact headers={records.columns}>
                        {records.rows.map((r: any, i: number) => <TR key={i}>{records.columns.map((c: string) => <TD key={c}><span className={records.masked_fields?.includes(c) ? 'console-mono' : undefined}>{r[c] === null || r[c] === undefined ? '—' : String(r[c])}</span></TD>)}</TR>)}
                      </DataTable>
                    </div>
                  ) : <Empty icon="search" title="No records" />)}
                  {records?.masked_fields?.length ? <span className="console-cell-sub">Masked: {records.masked_fields.join(', ')}</span> : null}
                </div>
              </Panel>
            )}
            {mine && inv.open && hasPerm(me, 'data.export_identifiable') && (
              <Panel title="Request an identifiable export" icon="download" sub="Needs another person’s approval when the policy says so; expires within 7 days; downloads are logged.">
                <form className="console-stack" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/investigations/${id}/exports`, { subject, ...exp }), 'Export requested. Find it under Datasets & exports.'); }}>
                  <label className="console-field">Justification<Textarea required minLength={15} value={exp.justification} onChange={e => setExp({ ...exp, justification: e.target.value })} placeholder={`Why ${human(subject || 'these records')} must leave the console`} /></label>
                  {hasPerm(me, 'data.unmask') && <label className="console-row" style={{ fontWeight: 400 }}><Switch checked={exp.unmask} onCheckedChange={v => setExp({ ...exp, unmask: v })} aria-label="Include unmasked values" />Include unmasked values</label>}
                  <div><Button type="submit" disabled={busy || !subject}>Request export of {human(subject || 'records')}</Button></div>
                </form>
              </Panel>
            )}
            <Panel title="Access log" icon="clock" flush>
              {det.data.log.length ? (
                <div className="console-table-wrap">
                  <DataTable headers={['When', 'Who', 'Records', 'Count', 'Unmasked']}>
                    {det.data.log.map((l: any, i: number) => <TR key={i}><TD nowrap>{fmtDate(l.created_at)}</TD><TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><PersonAvatar name={l.name} size={22} />{l.name}</span></TD><TD>{l.subject}</TD><TD>{l.record_count}</TD><TD>{l.unmasked_fields.length ? l.unmasked_fields.join(', ') : 'No'}</TD></TR>)}
                  </DataTable>
                </div>
              ) : <Empty icon="clock" title="Nothing read yet" />}
            </Panel>
            {mine && !inv.closed_at && (
              <Panel title="Close" icon="lock">
                <form className="console-row" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/investigations/${id}/close`, { note: closeNote }), 'Investigation closed.'); }}>
                  <label className="console-field grow">Outcome<Input required minLength={3} value={closeNote} onChange={e => setCloseNote(e.target.value)} placeholder="What was found" /></label>
                  <Button type="submit" variant="outline" disabled={busy}>Close investigation</Button>
                </form>
              </Panel>
            )}
          </div>
        )}
      </LoadState>
    </div>
  );
}

// ── Products ─────────────────────────────────────────────────────────────
const LIFECYCLE = ['proposed', 'rights_approved', 'defined', 'checked', 'in_review', 'published'];

function ProductsTab() {
  const { me } = useStaff();
  const list = useStaffData<any>('/v1/staff/data/products');
  const sources = useStaffData<any>('/v1/staff/data/sources');
  const canPublish = hasPerm(me, 'data.publish');
  const [creating, setCreating] = useState(false);
  const [p, setP] = useState({ product_key: '', name: '', source: '', audience: '', question: '', methodology: '', limitations: '', permitted_use: '', refresh_cadence: 'Monthly', price_usd: '0', pricing_note: '', delivery_formats: ['dashboard', 'download', 'api'] });
  const navigate = useNavigate();
  const { msg, busy, act } = useAct(list.reload);
  const rows: any[] = list.data?.products ?? [];
  return (
    <div className="console-stack">
      <Notice msg={msg} />
      {canPublish && (
        <div className="console-row">
          {!creating && <Button onClick={() => setCreating(true)}>Propose a product</Button>}
          <Button variant="outline" disabled={busy} onClick={() => act(async () => { const r = await post('/v1/staff/data/products/seed'); return r; }, 'Catalogue proposals added (existing ones are kept).')}>Add the standard catalogue proposals</Button>
        </div>
      )}
      {creating && (
        <Panel title="Propose a data product" icon="package" sub="A proposal goes through rights, definition, checks and a second person’s review before anyone can buy it." action={<Button size="sm" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>}>
          <form className="console-stack" onSubmit={async e => {
            e.preventDefault();
            const r = await act(() => post('/v1/staff/data/products', { ...p, price_usd: Number(p.price_usd), pricing_note: p.pricing_note || undefined }), 'Proposed.');
            if (r && r !== true) navigate(`/console/data/products/${r.product.id}`);
          }}>
            <div className="console-fields">
              <label className="console-field">Name<Input required minLength={3} value={p.name} onChange={e => setP({ ...p, name: e.target.value })} /></label>
              <label className="console-field">Key<Input required pattern="[a-z0-9-]{3,60}" value={p.product_key} onChange={e => setP({ ...p, product_key: e.target.value.toLowerCase() })} placeholder="parts-demand-index" /></label>
              <Pick label="Source" value={p.source} onChange={v => setP({ ...p, source: v })} options={(sources.data?.sources ?? []).map((s: any) => [s.key, s.label + (s.restricted ? ' (restricted)' : '')] as [string, string])} />
              <label className="console-field">Refresh cadence<Input required minLength={3} value={p.refresh_cadence} onChange={e => setP({ ...p, refresh_cadence: e.target.value })} /></label>
              <label className="console-field">Price (USD per 12 months)<Input type="number" min={0} value={p.price_usd} onChange={e => setP({ ...p, price_usd: e.target.value })} /></label>
              <label className="console-field">Pricing note<Input value={p.pricing_note} onChange={e => setP({ ...p, pricing_note: e.target.value })} /></label>
            </div>
            {([['audience', 'Who it is for'], ['question', 'The question it answers'], ['methodology', 'Methodology'], ['limitations', 'Limitations'], ['permitted_use', 'Permitted use']] as const).map(([k, l]) => (
              <label key={k} className="console-field">{l}<Textarea required minLength={k === 'methodology' ? 20 : 10} value={(p as any)[k]} onChange={e => setP({ ...p, [k]: e.target.value })} /></label>
            ))}
            <Checks label="Delivery" options={[{ key: 'dashboard', label: 'Dashboard' }, { key: 'download', label: 'Download' }, { key: 'api', label: 'API' }]} value={p.delivery_formats} onChange={v => setP({ ...p, delivery_formats: v })} />
            <div><Button type="submit" disabled={busy || !p.source || !p.delivery_formats.length}>Propose</Button></div>
          </form>
        </Panel>
      )}
      <Panel title="Products" icon="package" flush>
        <LoadState loading={list.loading} error={list.error} onRetry={list.reload} empty={!rows.length} emptyText="No data products yet.">
          <div className="console-table-wrap">
            <DataTable headers={['Product', 'Source', 'Stage', 'Live version', 'Price', 'Active buyers', 'Updated']}>
              {rows.map(r => (
                <TR key={r.id} onClick={() => navigate(`/console/data/products/${r.id}`)}>
                  <TD><div className="console-cell-main"><span className="console-cell-title">{r.name}{r.restricted ? <span className="console-muted"> · restricted</span> : null}</span><span className="console-cell-sub console-mono">{r.product_key}</span></div></TD>
                  <TD>{r.source}</TD>
                  <TD><State value={r.status} /></TD>
                  <TD>{r.live_version ? `v${r.live_version}` : '—'}</TD>
                  <TD nowrap>{Number(r.price_usd) ? `USD ${num(r.price_usd)}` : 'Complimentary'}</TD>
                  <TD>{r.active_entitlements}</TD>
                  <TD nowrap>{fmtRel(r.updated_at)}</TD>
                </TR>
              ))}
            </DataTable>
          </div>
        </LoadState>
      </Panel>
    </div>
  );
}

export function ConsoleDataProduct() {
  const { id = '' } = useParams();
  const { me } = useStaff();
  const det = useStaffData<any>(`/v1/staff/data/products/${id}`);
  const defs = useStaffData<any>(hasPerm(me, 'data.define', 'data.publish', 'data.approve') ? '/v1/staff/data/definitions' : null);
  const { msg, busy, act } = useAct(det.reload);
  const [f, setF] = useState<any>({ basis: '', restricted_basis: '', definition_id: '', note: '', reason: '' });
  const [checks, setChecks] = useState<any>(null);
  const p = det.data?.product;
  const can = (perm: string) => hasPerm(me, perm);
  const isProposer = p?.proposed_by === me?.userId, isSubmitter = p?.submitted_by === me?.userId;
  const defOptions = (defs.data?.definitions ?? []).filter((d: any) => p && d.source === p.source && d.purpose === 'commercial' && d.status === 'active');
  const stage = p ? LIFECYCLE.indexOf(p.status) : -1;
  const lastChecks = checks ?? p?.checks;
  return (
    <div className="console-page">
      <PageHeader crumbs={['Console', { label: 'Data & insights', to: '/console/data?tab=products' }, 'Product']} titlePlain={p ? p.name.split(' ').slice(0, -1).join(' ') : 'Data'} titleEm={p ? p.name.split(' ').slice(-1)[0] : 'product'} backTo="/console/data?tab=products" backLabel="Data products" />
      <LoadState loading={det.loading} error={det.error} onRetry={det.reload}>
        {p && (
          <div className="console-stack">
            <Notice msg={msg} />
            <Panel title="Lifecycle" icon="layers" sub={<>Now: <State value={p.status} /></>}>
              <ol className="console-row" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 6 }}>
                {LIFECYCLE.map((s, i) => (
                  <li key={s} className="console-scope-chip" style={{ fontWeight: i === stage ? 700 : 500, color: i < stage || p.status === 'published' ? 'var(--green)' : i === stage ? 'var(--teal)' : 'var(--ink3)' }}>
                    {i < stage || (p.status === 'published' && i <= stage) ? <Icon name="checkCircle" size={12} /> : null} {human(s)}
                  </li>
                ))}
                {['withdrawn', 'revoked'].includes(p.status) && <li className="console-scope-chip" style={{ color: 'var(--red)', fontWeight: 700 }}>{human(p.status)}</li>}
              </ol>
              <div style={{ marginTop: 12 }}>
                <Facts items={[
                  ['Proposed by', p.proposed_by_name], ['Rights approved by', p.rights_approved_by_name ?? '—'], ['Submitted by', p.submitted_by_name ?? '—'], ['Published by', p.approved_by_name ?? '—'],
                  ['Rights basis', p.rights?.basis ?? '—'], ...(p.restricted ? [['Restricted-source basis', p.rights?.restricted_basis ?? '—'] as [string, string]] : []),
                  ['Definition', det.data.definition ? `${det.data.definition.name} v${det.data.definition.version}` : '—'],
                ]} />
              </div>
            </Panel>

            {/* Next step, for whoever may take it. */}
            {p.status === 'proposed' && can('data.approve') && (
              <Panel title="Approve source rights" icon="shield" sub={isProposer ? 'You proposed this product; someone else must approve its rights.' : 'Record the basis on which this data may be sold.'}>
                {!isProposer && (
                  <form className="console-stack" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/products/${id}/approve-rights`, { basis: f.basis, restricted_basis: p.restricted ? f.restricted_basis : undefined }), 'Rights approved.'); }}>
                    <label className="console-field">Basis<Textarea required minLength={20} value={f.basis} onChange={e => setF({ ...f, basis: e.target.value })} placeholder="e.g. Sellers opted in under data-sharing-2026-12; aggregate cells only" /></label>
                    {p.restricted && <label className="console-field">Restricted-source basis<Textarea required minLength={10} value={f.restricted_basis} onChange={e => setF({ ...f, restricted_basis: e.target.value })} placeholder="The contracts granting rights to this restricted source" /></label>}
                    <div><Button type="submit" disabled={busy}>Approve rights</Button></div>
                  </form>
                )}
              </Panel>
            )}
            {['rights_approved', 'defined', 'checked', 'published'].includes(p.status) && can('data.publish') && (
              <Panel title={p.status === 'published' ? 'Prepare the next version' : 'Definition and checks'} icon="fileText" sub="Attach a commercial definition on the same source, run the checks, then submit for review.">
                <div className="console-stack">
                  <form className="console-row" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/products/${id}/define`, { definition_id: f.definition_id }), 'Definition attached.'); }}>
                    <Pick label="Commercial definition" value={f.definition_id} onChange={v => setF({ ...f, definition_id: v })} options={defOptions.map((d: any) => [d.id, `${d.name} v${d.version}`] as [string, string])} />
                    <Button type="submit" variant="outline" disabled={busy || !f.definition_id}>Attach</Button>
                    {!defOptions.length && <span className="console-muted">No active commercial definition on {p.source}. <Link to="/console/data?tab=datasets">Create one</Link>.</span>}
                  </form>
                  {['defined', 'checked'].includes(p.status) && (
                    <div className="console-row">
                      <Button variant="outline" disabled={busy} onClick={async () => { const r = await act(() => post(`/v1/staff/data/products/${id}/check`), 'Checks run.'); if (r && r !== true) setChecks(r.checks); }}>Run checks</Button>
                      {p.status === 'checked' && <Button disabled={busy} onClick={() => act(() => post(`/v1/staff/data/products/${id}/submit`, {}), 'Submitted for review.')}>Submit for review</Button>}
                    </div>
                  )}
                </div>
              </Panel>
            )}
            {lastChecks?.checks && (
              <Panel title="Checks" icon="checkCircle" sub={lastChecks.checked_at ? `Run ${fmtDate(lastChecks.checked_at)} · ${lastChecks.pass ? 'pass' : 'not passing'}` : undefined}>
                <ul className="console-list">
                  {lastChecks.checks.map((c: any) => (
                    <li key={c.key}>
                      <Icon name={c.ok ? 'checkCircle' : 'alertCircle'} size={16} color={c.ok ? 'var(--green)' : c.warning ? 'var(--gold)' : 'var(--red)'} />
                      <div className="console-list-main"><div className="console-list-title">{c.label}{c.warning ? ' (warning)' : ''}</div><div className="console-list-meta">{c.detail}</div></div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {p.status === 'in_review' && can('data.approve') && (
              <Panel title="Review" icon="eye" sub={isSubmitter ? 'You submitted this; someone else must review it.' : 'Publishing freezes the checked result as a new version; the previous one is superseded.'}>
                {!isSubmitter && (
                  <form className="console-stack" onSubmit={e => e.preventDefault()}>
                    <label className="console-field">Note<Input required minLength={3} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
                    <div className="console-row">
                      <Button disabled={busy || f.note.trim().length < 3} onClick={() => act(() => post(`/v1/staff/data/products/${id}/review`, { decision: 'publish', note: f.note }), 'Published.')}>Publish</Button>
                      <Button variant="outline" disabled={busy || f.note.trim().length < 3} onClick={() => act(() => post(`/v1/staff/data/products/${id}/review`, { decision: 'reject', note: f.note }), 'Sent back.')}>Send back</Button>
                    </div>
                  </form>
                )}
              </Panel>
            )}

            <Panel title="Catalogue page" icon="fileText">
              <Facts items={[
                ['Audience', p.audience], ['Question', p.question], ['Methodology', p.methodology], ['Limitations', p.limitations], ['Permitted use', p.permitted_use],
                ['Cadence', p.refresh_cadence], ['Delivery', (p.delivery_formats ?? []).join(', ')], ['Price', Number(p.price_usd) ? `USD ${num(p.price_usd)} per 12 months${p.pricing_note ? ` · ${p.pricing_note}` : ''}` : 'Complimentary only'],
              ]} />
            </Panel>

            <Panel title="Versions" icon="layers" flush>
              {det.data.versions.length ? (
                <div className="console-table-wrap">
                  <DataTable headers={['Version', 'Status', 'Cells', 'Coverage', 'Published', 'Kept until']}>
                    {det.data.versions.map((v: any) => (
                      <TR key={v.id}>
                        <TD>v{v.version}</TD><TD><State value={v.status} /></TD><TD>{v.row_count}{v.coverage?.suppressed_cells ? <div className="console-cell-sub">{v.coverage.suppressed_cells} suppressed</div> : null}</TD>
                        <TD>{v.coverage?.included_tenants ?? '—'} workspaces{v.coverage?.coverage_pct !== undefined ? <div className="console-cell-sub">{v.coverage.coverage_pct}% of active</div> : null}</TD>
                        <TD nowrap>{fmtDate(v.published_at)}</TD><TD nowrap>{v.purged_at ? 'Purged' : fmtDate(v.retain_until)}</TD>
                      </TR>
                    ))}
                  </DataTable>
                </div>
              ) : <Empty icon="layers" title="Not published yet" />}
            </Panel>

            <EntitlementsPanel product={p} entitlements={det.data.entitlements} usage={det.data.usage} reload={det.reload} />

            {(can('data.publish') || can('data.approve')) && p.status !== 'revoked' && (
                <Panel title="Withdraw or revoke" icon="archive" sub="Withdrawing stops new sales and keeps current buyers until expiry. Revoking ends all access now and purges published results.">
                  <form className="console-row" onSubmit={e => e.preventDefault()}>
                    <label className="console-field grow">Reason<Input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="At least 5 characters" /></label>
                    {p.status !== 'withdrawn' && can('data.publish') && <Button variant="outline" disabled={busy || f.reason.trim().length < 5} onClick={() => act(() => post(`/v1/staff/data/products/${id}/withdraw`, { note: f.reason }), 'Withdrawn.')}>Withdraw</Button>}
                    {can('data.approve') && <Button variant="outline" disabled={busy || f.reason.trim().length < 5} onClick={() => act(() => post(`/v1/staff/data/products/${id}/revoke`, { note: f.reason }), 'Revoked; access ended and results purged.')}>Revoke</Button>}
                  </form>
                </Panel>
            )}

            <Panel title="History" icon="clock">
              <ul className="console-list">
                {det.data.events.map((e: any, i: number) => (
                  <li key={i}><div className="console-list-main"><div className="console-list-title">{human(e.action)}{e.name ? ` · ${e.name}` : ''}</div><div className="console-list-meta">{fmtDate(e.created_at)}{e.note ? ` · ${e.note}` : ''}</div></div></li>
                ))}
              </ul>
            </Panel>
          </div>
        )}
      </LoadState>
    </div>
  );
}

function EntitlementsPanel({ product, entitlements, usage, reload }: { product: any; entitlements: any[]; usage: any[]; reload: () => void }) {
  const { me } = useStaff();
  const canEntitle = hasPerm(me, 'data.entitle');
  const [g, setG] = useState({ buyer_workspace: '', months: '12', detail: 'standard', price_usd: String(Number(product.price_usd) || 0), complimentary_reason: '' });
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const { msg, busy, act } = useAct(() => { reload(); setRevoking(null); setReason(''); });
  const free = Number(g.price_usd) === 0;
  return (
    <Panel title="Buyers" icon="users" sub={usage.length ? `Usage: ${usage.map((u: any) => `${u.channel} ${u.n}× (${u.rows} rows)`).join(' · ')}` : 'No deliveries yet.'}>
      <div className="console-stack">
        <Notice msg={msg} />
        {canEntitle && product.status === 'published' && (
          <form className="console-stack" onSubmit={e => { e.preventDefault(); act(() => post(`/v1/staff/data/products/${product.id}/entitlements`, { buyer_workspace: g.buyer_workspace.trim(), months: Number(g.months), detail: g.detail, price_usd: Number(g.price_usd), complimentary_reason: free ? g.complimentary_reason : undefined }), free ? 'Access granted.' : 'Invoice raised in billing; access starts when it is paid.'); }}>
            <div className="console-fields">
              <label className="console-field">Buyer workspace address<Input required minLength={2} value={g.buyer_workspace} onChange={e => setG({ ...g, buyer_workspace: e.target.value })} placeholder="workspace-slug" /></label>
              <label className="console-field">Months<Input type="number" min={1} max={36} value={g.months} onChange={e => setG({ ...g, months: e.target.value })} /></label>
              <Pick label="Detail" value={g.detail} onChange={v => setG({ ...g, detail: v })} options={[['standard', 'Every period'], ['summary', 'Latest period only']]} />
              <label className="console-field">Price (USD)<Input type="number" min={0} value={g.price_usd} onChange={e => setG({ ...g, price_usd: e.target.value })} /></label>
            </div>
            {free && <label className="console-field">Why complimentary<Input required minLength={10} value={g.complimentary_reason} onChange={e => setG({ ...g, complimentary_reason: e.target.value })} placeholder="e.g. Contributing insurer’s own benchmark" /></label>}
            <div><Button type="submit" disabled={busy}>Grant the current version</Button></div>
          </form>
        )}
        {entitlements.length ? (
          <div className="console-table-wrap">
            <DataTable headers={['Buyer', 'Version', 'Detail', 'Status', 'Period', 'Invoice', '']}>
              {entitlements.map((e: any) => {
                const expired = new Date(e.expires_at) < new Date();
                return (
                  <React.Fragment key={e.id}>
                    <TR>
                      <TD><span className="console-row" style={{ flexWrap: 'nowrap' }}><CompanyAvatar name={e.buyer_name} size={22} />{e.buyer_name}</span></TD>
                      <TD>v{e.version}</TD><TD>{e.detail === 'summary' ? 'Latest period' : 'Every period'}</TD>
                      <TD><State value={expired && e.status === 'active' ? 'expired' : e.status} /></TD>
                      <TD nowrap>{fmtDate(e.starts_at)} – {fmtDate(e.expires_at)}</TD>
                      <TD>{e.invoice_id ? <>{e.invoice_number ?? 'Invoice'} · {e.invoice_status}<div className="console-cell-sub">USD {num(e.price_usd)}</div></> : <span className="console-cell-sub">{e.complimentary_reason ?? 'Complimentary'}</span>}</TD>
                      <TD>{canEntitle && e.status !== 'revoked' && (
                        <div className="console-row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                          {product.status === 'published' && <Button size="sm" variant="ghost" onClick={() => act(() => post(`/v1/staff/data/entitlements/${e.id}/renew`, { months: 12, ...(Number(e.price_usd) ? {} : { price_usd: 0, complimentary_reason: e.complimentary_reason ?? 'Renewal of a complimentary entitlement' }) }), 'Renewed on the current version.')}>Renew</Button>}
                          <Button size="sm" variant="ghost" onClick={() => setRevoking(e.id)}>Revoke</Button>
                        </div>
                      )}</TD>
                    </TR>
                    {revoking === e.id && (
                      <tr><td colSpan={7} style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
                        <form className="console-row" onSubmit={ev => { ev.preventDefault(); act(() => post(`/v1/staff/data/entitlements/${e.id}/revoke`, { reason }), 'Access revoked.'); }}>
                          <label className="console-field grow">Reason<Input required minLength={5} value={reason} onChange={ev => setReason(ev.target.value)} /></label>
                          <Button type="submit" disabled={busy}>Revoke access</Button><Button type="button" variant="ghost" onClick={() => setRevoking(null)}>Cancel</Button>
                        </form>
                      </td></tr>
                    )}
                  </React.Fragment>
                );
              })}
            </DataTable>
          </div>
        ) : <Empty icon="users" title="No buyers yet" />}
      </div>
    </Panel>
  );
}
