import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealNote, sealDate } from './seal/SealKit.js';

interface Rule {
  id: string; compartmentId: string | null; name: string; triggerType: 'lot_flagged' | 'storage_expiring' | 'examination_pending' | 'low_stock';
  thresholdValue: number | null; actionType: 'create_task' | 'create_ticket'; actionAssignee: string | null; active: boolean;
}
interface Run { id: string; ruleId: string; ruleName?: string; subjectType: string; status: string; resultType: string | null; firedAt: string }
const TRIGGERS: Record<Rule['triggerType'], string> = {
  lot_flagged: 'A lot is seized or abandoned', storage_expiring: 'A lot’s limit is within N days',
  examination_pending: 'A customs examination is waiting', low_stock: 'A lot falls to N or fewer',
};

/** Simple rules that turn warehouse exceptions into tasks or support tickets when you run a check. */
export function SealAutomation() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [compartments, setCompartments] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [f, setF] = useState({ name: '', facility: '', trigger: 'storage_expiring' as Rule['triggerType'], threshold: '30', action: 'create_task' as Rule['actionType'], assignee: '' });

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([apiFetch<Rule[]>('/v1/seal/automation-rules'), apiFetch<Run[]>('/v1/seal/automation-runs')]).then(([r, ru]) => { setRules(r); setRuns(ru); setError(null); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
    apiFetch<any>('/v1/hr/staff').then(r => setStaff(Array.isArray(r) ? r : r.data || r.staff || [])).catch(() => setStaff([]));
    apiFetch<any[]>('/v1/seal/compartments').then(setCompartments).catch(() => setCompartments([]));
  }, [load]);

  const needsN = f.trigger === 'storage_expiring' || f.trigger === 'low_stock';
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/v1/seal/automation-rules', { method: 'POST', body: JSON.stringify({ name: f.name.trim(), compartmentId: f.facility || null, triggerType: f.trigger, thresholdValue: needsN && f.threshold ? Number(f.threshold) : null, actionType: f.action, actionAssignee: f.action === 'create_task' ? (f.assignee || null) : null }) });
      setF(x => ({ ...x, name: '' })); setShowNew(false); load();
    } catch (err: any) { showAlert(err.message || 'The rule could not be created.'); } finally { setSaving(false); }
  }
  async function toggle(r: Rule) {
    try { await apiFetch(`/v1/seal/automation-rules/${r.id}`, { method: 'PATCH', body: JSON.stringify({ active: !r.active }) }); load(); } catch (err: any) { showAlert(err.message || 'The rule could not be updated.'); }
  }
  async function remove(r: Rule) {
    if (!await showConfirm(`Delete the rule "${r.name}"? Tasks and tickets it already created are kept.`, { title: 'Delete rule', confirmLabel: 'Delete', variant: 'danger' })) return;
    try { await apiFetch(`/v1/seal/automation-rules/${r.id}`, { method: 'DELETE' }); load(); } catch (err: any) { showAlert(err.message || 'The rule could not be deleted.'); }
  }
  async function runCheck() {
    setRunning(true);
    try {
      const res = await apiFetch<any>('/v1/seal/automation-rules/evaluate', { method: 'POST' });
      showAlert(res.firedCount > 0 ? `${res.firedCount} task${res.firedCount === 1 ? '' : 's'} or ticket${res.firedCount === 1 ? '' : 's'} created.` : 'No rule matched anything right now.', { variant: 'success' });
      load();
    } catch (err: any) { showAlert(err.message || 'The check could not be run.'); } finally { setRunning(false); }
  }

  const ruleCols: TableColumn<Rule>[] = [
    { key: 'name', header: 'Rule', render: r => <span className="sk-stack"><strong>{r.name}</strong><span className="sk-sub">{compartments.find(c => c.id === r.compartmentId)?.name ?? 'All facilities'}</span></span> },
    { key: 'when', header: 'When', render: r => TRIGGERS[r.triggerType].replace('N', String(r.thresholdValue ?? 'N')) },
    { key: 'then', header: 'Then', hideAt: 'sm', render: r => r.actionType === 'create_task' ? `Create a task${r.actionAssignee ? ` for ${staff.find(s => s.id === r.actionAssignee)?.name ?? 'a colleague'}` : ''}` : 'Raise a support ticket' },
    { key: 'status', header: 'Status', render: r => <Badge variant={r.active ? 'success' : 'gray'}>{r.active ? 'On' : 'Paused'}</Badge> },
  ];
  const runCols: TableColumn<Run>[] = [
    { key: 'rule', header: 'Rule', render: r => r.ruleName ?? 'Deleted rule' },
    { key: 'subject', header: 'About', hideAt: 'sm', render: r => r.subjectType.replace(/_/g, ' ') },
    { key: 'result', header: 'Result', render: r => r.resultType === 'task' ? 'Task created' : 'Ticket raised' },
    { key: 'status', header: 'Status', render: r => <Badge variant={r.status === 'open' ? 'warning' : 'success'}>{r.status === 'open' ? 'Open' : 'Done'}</Badge> },
    { key: 'when', header: 'When', sortable: true, sortValue: r => r.firedAt, hideAt: 'md', render: r => sealDate(r.firedAt, true) },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Setup', 'Work rules']} titlePlain="Work" titleEm="rules" subtitle="Turn exceptions into tasks or support tickets. Rules run when you press Run check; they do not run on their own."
        actions={<>
          <Button variant="outline" loading={running} onClick={runCheck}><Icon name="zap" size={14} /><span>Run check</span></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New rule</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="New rule">
          <form onSubmit={create} className="sk-form">
            <SealFormGrid columns={3}>
              <SealField label="Name" htmlFor="ar-name" required wide><Input id="ar-name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Send seized lots to support" /></SealField>
              <SealField label="Facility" htmlFor="ar-fac">
                <Select value={f.facility || '__all__'} onValueChange={v => setF({ ...f, facility: v === '__all__' ? '' : v })}><SelectTrigger id="ar-fac" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="__all__">All facilities</SelectItem>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="When" htmlFor="ar-when">
                <Select value={f.trigger} onValueChange={v => setF({ ...f, trigger: v as Rule['triggerType'] })}><SelectTrigger id="ar-when" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(TRIGGERS) as Rule['triggerType'][]).map(t => <SelectItem key={t} value={t}>{TRIGGERS[t]}</SelectItem>)}</SelectContent></Select>
              </SealField>
              {needsN && <SealField label={f.trigger === 'storage_expiring' ? 'N (days)' : 'N (quantity)'} htmlFor="ar-n"><Input id="ar-n" type="number" min="0" step="any" value={f.threshold} onChange={e => setF({ ...f, threshold: e.target.value })} /></SealField>}
              <SealField label="Then" htmlFor="ar-then">
                <Select value={f.action} onValueChange={v => setF({ ...f, action: v as Rule['actionType'] })}><SelectTrigger id="ar-then" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="create_task">Create a warehouse task</SelectItem><SelectItem value="create_ticket">Raise a support ticket</SelectItem></SelectContent></Select>
              </SealField>
              {f.action === 'create_task' && <SealField label="Assign to"><Combobox options={staff.map(s => ({ value: s.id, label: s.name }))} value={f.assignee} onChange={v => setF({ ...f, assignee: v })} placeholder="Unassigned" emptyText="No matching staff." aria-label="Assign to" /></SealField>}
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!f.name.trim()}>Create rule</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <SealSection title="Rules" flush>
        <DataTable columns={ruleCols} rows={rules} idKey="id" loading={loading}
          empty={!loading && rules.length === 0} emptyIcon="zap" emptyTitle="No rules yet" emptyMessage="For example: create a task when a lot is within 14 days of its limit." emptyAction={{ label: 'New rule', onClick: () => setShowNew(true) }}
          rowActions={r => [
            { label: r.active ? 'Pause' : 'Turn on', icon: r.active ? 'pause' : 'play', onClick: () => toggle(r) },
            { label: 'Delete', icon: 'trash', variant: 'danger', separator: true, onClick: () => remove(r) },
          ]} />
      </SealSection>
      <SealSection title="Recently created" description="Tasks and tickets made by the last checks." flush>
        <DataTable columns={runCols} rows={runs} idKey="id" pageSize={25} defaultSortKey="when" defaultSortDir="desc" empty={runs.length === 0} emptyIcon="clock" emptyTitle="Nothing created yet" />
      </SealSection>
      <SealNote>Rules only look at what is in SEAL at the moment you run the check. Each one creates at most one open task or ticket per lot or examination.</SealNote>
    </SealPage>
  );
}
