import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from '../lib/router.js';
import type { LensItem } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Icon } from '../components/Icon.js';
import { SectionCard } from '../components/SectionCard.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../components/ui/table.js';
import { apiFetch } from '../lib/api.js';

import './Lens.css';

interface Project {
  id: string;
  name: string;
  key: string;
}

const stages = [
  { value: 'OPEN', label: 'Planned' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'BLOCKED', label: 'Blocked' },
  { value: 'DONE', label: 'Completed' },
  { value: 'WONTFIX', label: 'Closed without delivery' },
] as const;

export function LensRoadmap() {

  const [items, setItems] = useState<LensItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  // New Epic modal
  const [openModal, setOpenModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [form, setForm] = useState({
    title: '',
    body: '',
    project_id: '',
    status: 'OPEN',
    severity: 'NORMAL',
    confidence: 'CONFIRMED',
  });

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiFetch<any>('/v1/lens/items?kind=EPIC&include_closed=1'),
      apiFetch<any>('/v1/lens/projects').catch(() => []),
    ])
      .then(([itemRes, projRes]) => {
        const list = Array.isArray(itemRes) ? itemRes : itemRes?.data ?? [];
        setItems(list);
        setProjects(Array.isArray(projRes) ? projRes : []);
        setError('');
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleCreateEpic(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) {
      setSaveError('An Epic title is required');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await apiFetch('/v1/lens/items', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'EPIC',
          title: form.title.trim(),
          body: form.body.trim() || null,
          project_id: form.project_id || null,
          status: form.status,
          severity: form.severity,
          confidence: form.confidence,
        }),
      });
      setOpenModal(false);
      setForm({ title: '', body: '', project_id: '', status: 'OPEN', severity: 'NORMAL', confidence: 'CONFIRMED' });
      load();
    } catch (err: any) {
      setSaveError(err?.message || 'Could not create epic');
    } finally {
      setSaving(false);
    }
  }

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    projects.forEach(p => map.set(p.id, p));
    return map;
  }, [projects]);

  const search = query.trim().toLowerCase();
  const scoped = items.filter(epic =>
    (projectFilter === 'ALL' || epic.project_id === projectFilter) &&
    [epic.title, epic.ref, epic.body].some(value => value?.toLowerCase().includes(search))
  );
  const groups = stages.map(stage => ({ ...stage, items: scoped.filter(epic => epic.status === stage.value) }));
  const visible = groups.filter(group => statusFilter === 'ALL' || group.value === statusFilter);
  const count = visible.reduce((total, group) => total + group.items.length, 0);
  const isFiltered = !!search || projectFilter !== 'ALL' || statusFilter !== 'ALL';
  const epicPath = (epic: LensItem) => `/lens/items/${encodeURIComponent(epic.ref)}`;
  const opened = (epic: LensItem) => new Date(epic.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const projectName = (epic: LensItem) => projectMap.get(epic.project_id ?? '')?.name ?? 'Unassigned';

  return (
    <div className="lens-workspace roadmap">
      <PageHeader crumbs={[{ label: 'Source', to: '/lens' }, 'Roadmap']} titlePlain="Product" titleEm="roadmap"
        actions={<Button size="sm" onClick={() => setOpenModal(true)}><Icon name="plus" size={15} />New epic</Button>} />
      <div className="roadmap-controls">
        <Input type="search" aria-label="Search epics" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search epics by title or reference…" />
        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger aria-label="Filter by project"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ALL">All projects</SelectItem>
            {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.key})</SelectItem>)}
          </SelectContent>
        </Select>
        <Tabs value={viewMode} onValueChange={v => setViewMode(v as typeof viewMode)}>
          <TabsList aria-label="Roadmap view">
            <TabsTrigger value="grid"><Icon name="columns" size={14} />Board</TabsTrigger>
            <TabsTrigger value="table"><Icon name="list" size={14} />Table</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {loading ? <SectionLoading /> : error ? <Banner variant="error" title="Roadmap unavailable">
        {error} <Button variant="outline" size="xs" onClick={load}>Retry</Button>
      </Banner> : <>
        <div className="roadmap-summary" role="group" aria-label="Filter epics by stage">
          {[{ value: 'ALL', label: 'All epics', items: scoped }, ...groups].map(group => (
            <Button key={group.value} variant="ghost" className="roadmap-stat" data-stage={group.value}
              aria-pressed={group.value === statusFilter} onClick={() => setStatusFilter(group.value)}>
              <span>{group.label}</span><strong>{group.items.length}</strong>
            </Button>
          ))}
        </div>
        {!count ? <SectionCard><div className="lens-empty">
          <Icon name="map" size={24} /><h2>{isFiltered ? 'No matching epics' : 'No epics yet'}</h2>
          {isFiltered ? <Button variant="outline" size="sm" onClick={() => { setQuery(''); setProjectFilter('ALL'); setStatusFilter('ALL'); }}>Clear filters</Button> :
            <Button size="sm" onClick={() => setOpenModal(true)}>Create first epic</Button>}
        </div></SectionCard> : viewMode === 'grid' ? (
          <div className="roadmap-lanes">
            {visible.filter(group => group.items.length).map(group => (
              <section className="roadmap-lane" key={group.value} data-stage={group.value}>
                <h2><span className="roadmap-dot" />{group.label}<span>{group.items.length}</span></h2>
                {group.items.map(epic => (
                  <Link key={epic.id} className="roadmap-epic" to={epicPath(epic)}>
                    <span className="roadmap-ref">{epic.ref}</span>
                    <h3>{epic.title}</h3>
                    {epic.body && <p className="lens-record-preview">{epic.body}</p>}
                    <div className="roadmap-context"><Icon name="folder" size={14} />{projectName(epic)}</div>
                    <footer><time dateTime={epic.created_at}>{opened(epic)}</time>
                      {['HIGH','CRITICAL'].includes(epic.severity) && <Badge variant="warning">{epic.severity.toLowerCase()}</Badge>}
                    </footer>
                  </Link>
                ))}
              </section>
            ))}
          </div>
        ) : <SectionCard padded={false}><Table aria-label="Roadmap epics">
          <TableHeader><TableRow>{['Epic', 'Project', 'Stage', 'Severity', 'Opened'].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{visible.flatMap(group => group.items.map(epic => (
            <TableRow key={epic.id}>
              <TableCell><Link className="roadmap-table-title" to={epicPath(epic)}><span className="roadmap-ref">{epic.ref}</span>{epic.title}</Link>
                {epic.body && <p className="roadmap-table-preview">{epic.body}</p>}</TableCell>
              <TableCell>{projectName(epic)}</TableCell><TableCell>{group.label}</TableCell>
              <TableCell className="capitalize">{epic.severity.toLowerCase()}</TableCell><TableCell>{opened(epic)}</TableCell>
            </TableRow>
          )))}</TableBody>
        </Table></SectionCard>}
      </>}

      {/* New Epic Dialog */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent>
          <DialogTitle>New epic</DialogTitle>
          <form onSubmit={handleCreateEpic} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
            {saveError && (
              <div style={{ padding: '8px 12px', background: 'var(--red-l, #fee2e2)', color: 'var(--red, #b91c1c)', borderRadius: 6, fontSize: 13 }}>
                {saveError}
              </div>
            )}

            <div>
              <label htmlFor="epic-title" style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--ink3)' }}>
                Epic Title *
              </label>
              <Input
                id="epic-title"
                type="text"
                value={form.title}
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                placeholder="e.g. Multi-Tenant Cross-Border Freight Gateway"
                required
                autoFocus
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label htmlFor="epic-project" style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--ink3)' }}>
                  Project
                </label>
                <Select value={form.project_id || '__none__'} onValueChange={v => setForm(f => ({ ...f, project_id: v === '__none__' ? '' : v }))}>
                  <SelectTrigger id="epic-project"><SelectValue placeholder="Unassigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Unassigned</SelectItem>
                    {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.key})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label htmlFor="epic-status" style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--ink3)' }}>
                  Status
                </label>
                <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v }))}>
                  <SelectTrigger id="epic-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OPEN">Open</SelectItem>
                    <SelectItem value="IN_PROGRESS">In Progress</SelectItem>
                    <SelectItem value="BLOCKED">Blocked</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <label htmlFor="epic-desc" style={{ display: 'block', fontSize: 11, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--ink3)' }}>
                Description
              </label>
              <Textarea
                id="epic-desc"
                value={form.body}
                onChange={e => setForm(f => ({ ...f, body: e.target.value }))}
                rows={4}
                placeholder="Describe key outcomes, business motivation, and acceptance criteria"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setOpenModal(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !form.title.trim()}>
                {saving ? 'Creating...' : 'Create epic'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default LensRoadmap;
