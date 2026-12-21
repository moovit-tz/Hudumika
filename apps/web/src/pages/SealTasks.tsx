import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { KanbanBoard, type KanbanColumn, type KanbanCardData } from '../components/ui/kanban-board.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, sealDate } from './seal/SealKit.js';

interface Task {
  id: string; compartmentId: string | null; lotId: string | null; title: string;
  status: 'open' | 'in_progress' | 'complete' | 'blocked'; priority: 'low' | 'medium' | 'high' | 'urgent';
  assignedTo: string | null; assigneeName?: string; dueDate: string | null; note: string | null; compartmentName?: string; lotDescription?: string;
}
const COLUMNS: KanbanColumn<Task['status']>[] = [
  { id: 'open', label: 'To do', color: 'var(--ink2)' },
  { id: 'in_progress', label: 'Doing', color: 'var(--blue)' },
  { id: 'blocked', label: 'Blocked', color: 'var(--red)' },
  { id: 'complete', label: 'Done', color: 'var(--green)' },
];
const PRIORITY: Record<Task['priority'], { label: string; tone: 'gray' | 'info' | 'warning' | 'error' }> = {
  low: { label: 'Low', tone: 'gray' }, medium: { label: 'Medium', tone: 'info' }, high: { label: 'High', tone: 'warning' }, urgent: { label: 'Urgent', tone: 'error' },
};

/** Warehouse jobs on a board. They also show in the Tasks app. */
export function SealTasks() {
  const [compartmentId] = useSealCompartmentId();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [compartments, setCompartments] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<Task['priority']>('medium');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState<Date | undefined>(undefined);
  const [facility, setFacility] = useState(compartmentId ?? '');

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Task[]>(`/v1/seal/tasks${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setTasks(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => {
    apiFetch<any>('/v1/hr/staff').then(r => setStaff(Array.isArray(r) ? r : r.data || r.staff || [])).catch(() => setStaff([]));
    apiFetch<any[]>('/v1/seal/compartments').then(setCompartments).catch(() => setCompartments([]));
  }, []);
  useEffect(() => { if (compartmentId) setFacility(compartmentId); }, [compartmentId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/v1/seal/tasks', { method: 'POST', body: JSON.stringify({ title: title.trim(), priority, assignedTo: assignee || null, dueDate: due ? toDateOnlyString(due) : null, compartmentId: facility || null }) });
      setTitle(''); setAssignee(''); setDue(undefined); setShowNew(false);
      load();
    } catch (err: any) { showAlert(err.message || 'The task could not be created.'); } finally { setSaving(false); }
  }
  async function move(t: Task, status: Task['status']) {
    setTasks(prev => prev.map(x => x.id === t.id ? { ...x, status } : x));
    try { await apiFetch(`/v1/seal/tasks/${t.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); }
    catch (err: any) { showAlert(err.message || 'The task could not be moved.'); load(); }
  }

  const overdue = tasks.filter(t => t.dueDate && t.status !== 'complete' && new Date(t.dueDate) < new Date(new Date().toDateString())).length;
  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Operations', 'Tasks']} titlePlain="Warehouse" titleEm="tasks" subtitle="Assign and track warehouse jobs. Drag a card to change its status. Tasks also appear in the Tasks app."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New task</span></Button>
        </>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="New task">
          <form onSubmit={create} className="sk-form">
            <SealFormGrid columns={4}>
              <SealField label="What needs doing" htmlFor="tk-title" required wide><Input id="tk-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Re-stack rack B-04 after inspection" /></SealField>
              <SealField label="Facility" htmlFor="tk-fac">
                <Select value={facility || '__none__'} onValueChange={v => setFacility(v === '__none__' ? '' : v)}>
                  <SelectTrigger id="tk-fac" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="__none__">Any facility</SelectItem>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </SealField>
              <SealField label="Priority" htmlFor="tk-pri">
                <Select value={priority} onValueChange={v => setPriority(v as Task['priority'])}>
                  <SelectTrigger id="tk-pri" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(PRIORITY) as Task['priority'][]).map(p => <SelectItem key={p} value={p}>{PRIORITY[p].label}</SelectItem>)}</SelectContent>
                </Select>
              </SealField>
              <SealField label="Assign to"><Combobox options={staff.map(s => ({ value: s.id, label: s.name }))} value={assignee} onChange={setAssignee} placeholder="Unassigned" emptyText="No matching staff." aria-label="Assign to" /></SealField>
              <SealField label="Due"><DatePicker date={due} onChange={setDue} triggerClassName="w-full" placeholder="No date" aria-label="Due" /></SealField>
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!title.trim()}>Create task</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <MetricsRow cards={[
        { title: 'To do', value: String(tasks.filter(t => t.status === 'open').length), icon: 'clipboardList' },
        { title: 'Doing', value: String(tasks.filter(t => t.status === 'in_progress').length), icon: 'activity', emphasis: 'primary' },
        { title: 'Blocked', value: String(tasks.filter(t => t.status === 'blocked').length), icon: 'alertTriangle' },
        { title: 'Overdue', value: String(overdue), icon: 'clock', comparisonLabel: 'Past due and not done' },
      ]} />
      {loading ? <SectionLoading label="Loading tasks…" /> : (
        <KanbanBoard<KanbanCardData & { task: Task }, Task['status']>
          columns={COLUMNS} items={tasks.map(t => ({ id: t.id, columnId: t.status, task: t }))} emptyMessage="Nothing here"
          onDrop={(itemId, _from, to) => { const t = tasks.find(x => x.id === itemId); if (t && t.status !== to) void move(t, to as Task['status']); }}
          renderCard={item => {
            const t = item.task;
            const late = t.dueDate && t.status !== 'complete' && new Date(t.dueDate) < new Date(new Date().toDateString());
            return (
              <div className="sk-task">
                <div className="sk-row sk-between sk-top"><span className="sk-task-title">{t.title}</span><Badge variant={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Badge></div>
                {(t.compartmentName || t.lotDescription) && <span className="sk-sub">{[t.compartmentName, t.lotDescription].filter(Boolean).join(' · ')}</span>}
                <div className="sk-row sk-between">
                  <span className="sk-row sk-sub">{t.assigneeName ? <><PersonAvatar userId={t.assignedTo} name={t.assigneeName} size={18} />{t.assigneeName}</> : 'Unassigned'}</span>
                  {t.dueDate && <span className={late ? 'sk-sub sk-out-of-range' : 'sk-sub'}>{late ? 'Overdue · ' : ''}{sealDate(t.dueDate)}</span>}
                </div>
              </div>
            );
          }} />
      )}
    </SealPage>
  );
}
