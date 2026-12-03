import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { SectionCard } from '../components/SectionCard.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog.js';
import { Banner } from '../components/ui/alert.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import type { LensProject } from '@hudumika/types';
import './Lens.css';

interface IssueStats {
  total: number;
  open: number;
}

export function LensProjects() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<LensProject[]>([]);
  const [projectIssues, setProjectIssues] = useState<Record<string, IssueStats>>({});
  const [loading, setLoading] = useState(true);
  const [openModal, setOpenModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ key: '', name: '', description: '', lead_id: '' });
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  // null = creating; an id = editing that project.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; avatar_url: string | null }[]>([]);

  useEffect(() => {
    apiFetch<any>('/v1/staff/staff')
      .then(r => setPeople((r?.items ?? []).map((s: any) => ({ id: s.user_id, name: s.name || s.email, avatar_url: s.avatar_url ?? null }))))
      .catch(() => setPeople([]));
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiFetch('/v1/lens/projects'),
      apiFetch('/v1/lens/items?include_closed=1&limit=500').catch(() => ({ data: [] })),
    ])
      .then(([res, itemsRes]: [any, any]) => {
        setProjects(Array.isArray(res) ? res : []);

        const counts: Record<string, IssueStats> = {};
        const items = Array.isArray(itemsRes?.data) ? itemsRes.data : [];
        for (const it of items) {
          if (!it.project_id) continue;
          if (!counts[it.project_id]) counts[it.project_id] = { total: 0, open: 0 };
          counts[it.project_id].total++;
          if (it.status !== 'DONE' && it.status !== 'WONTFIX') {
            counts[it.project_id].open++;
          }
        }
        setProjectIssues(counts);
      })
      .catch(() => {
        setProjects([]);
        setProjectIssues({});
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setEditingId(null);
    setError(null);
    setForm({ key: '', name: '', description: '', lead_id: '' });
    setOpenModal(true);
  }

  function openEdit(p: LensProject) {
    setEditingId(p.id);
    setError(null);
    setForm({ key: p.key, name: p.name, description: p.description ?? '', lead_id: (p as any).lead_id ?? '' });
    setOpenModal(true);
  }

  async function setActive(p: LensProject, is_active: boolean) {
    try {
      await apiFetch(`/v1/lens/projects/${p.id}`, { method: 'PATCH', body: JSON.stringify({ is_active }) });
      load();
    } catch (err: any) {
      setError(err?.message || 'Could not update the project');
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!form.key.trim() || !form.name.trim()) {
      setError('Key and Name are required');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (editingId) {
        await apiFetch(`/v1/lens/projects/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: form.name.trim(), description: form.description.trim() || null, lead_id: form.lead_id || null }),
        });
      } else {
        await apiFetch('/v1/lens/projects', {
          method: 'POST',
          body: JSON.stringify({ ...form, lead_id: form.lead_id || null }),
        });
      }
      setOpenModal(false);
      setForm({ key: '', name: '', description: '', lead_id: '' });
      load();
    } catch (err: any) {
      setError(err?.message || 'Could not save the project');
    } finally {
      setSubmitting(false);
    }
  }

  const activeCount = useMemo(() => projects.filter(p => p.is_active !== false).length, [projects]);
  const archivedCount = useMemo(() => projects.length - activeCount, [projects, activeCount]);
  const leadsCount = useMemo(() => projects.filter(p => Boolean(p.lead_id)).length, [projects]);

  const filtered = useMemo(() => {
    return projects.filter(p => {
      if (statusFilter === 'active' && p.is_active === false) return false;
      if (statusFilter === 'archived' && p.is_active !== false) return false;

      if (!query.trim()) return true;
      const q = query.toLowerCase().trim();
      return (
        p.name.toLowerCase().includes(q) ||
        p.key.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      );
    });
  }, [projects, statusFilter, query]);

  return (
    <div className="lens-workspace">
      <PageHeader
        titlePlain="Engineering"
        titleEm="projects"
        subtitle="Manage product repositories, engineering domains, and release tracks."
        crumbs={[{ label: 'Source', to: '/lens' }, { label: 'Projects' }]}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={load}
              aria-label="Refresh project list"
            >
              <Icon name="refresh" size={14} />
              <span>Refresh</span>
            </Button>
            <Button size="sm" onClick={openCreate} aria-label="Create new engineering project">
              <Icon name="plus" size={14} />
              <span>New Project</span>
            </Button>
          </div>
        }
      />

      {/* KPI Metrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
        <div style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '14px 16px', boxShadow: 'var(--elev-sm)' }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>{projects.length}</div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Total Projects</div>
        </div>
        <div style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '14px 16px', boxShadow: 'var(--elev-sm)' }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>{activeCount}</div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Active Tracks</div>
        </div>
        <div style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '14px 16px', boxShadow: 'var(--elev-sm)' }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>{archivedCount}</div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Archived</div>
        </div>
        <div style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '14px 16px', boxShadow: 'var(--elev-sm)' }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>{leadsCount}</div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Assigned Leads</div>
        </div>
      </div>

      {/* Toolbar: Tabs, Search & View Switcher */}
      <div className="lens-projects-toolbar">
        <Tabs value={statusFilter} onValueChange={(val: any) => setStatusFilter(val)}>
          <TabsList>
            <TabsTrigger value="all">
              <span>All</span>
              <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({projects.length})</span>
            </TabsTrigger>
            <TabsTrigger value="active">
              <span>Active</span>
              <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({activeCount})</span>
            </TabsTrigger>
            <TabsTrigger value="archived">
              <span>Archived</span>
              <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({archivedCount})</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 240 }}>
            <span
              style={{
                position: 'absolute',
                left: 9,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink3)',
                pointerEvents: 'none',
                display: 'flex',
                zIndex: 1,
              }}
            >
              <Icon name="search" size={14} />
            </span>
            <Input
              type="search"
              aria-label="Search projects by key or name"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search projects..."
              style={{ paddingLeft: 30 }}
            />
          </div>

          <div style={{ display: 'flex', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', overflow: 'hidden' }}>
            <Button
              variant={viewMode === 'grid' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('grid')}
              aria-label="Switch to compact grid view"
              style={{ borderRadius: 0, padding: '6px 10px', height: 32 }}
            >
              <Icon name="grid" size={14} />
            </Button>
            <Button
              variant={viewMode === 'table' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('table')}
              aria-label="Switch to roster table view"
              style={{ borderRadius: 0, padding: '6px 10px', height: 32 }}
            >
              <Icon name="list" size={14} />
            </Button>
          </div>
        </div>
      </div>

      {loading ? (
        <SectionLoading label="Loading engineering projects…" />
      ) : filtered.length === 0 ? (
        <SectionCard>
          <div className="lens-empty">
            <span className="lens-empty-icon"><Icon name="folder" size={24} /></span>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 8px 0', color: 'var(--ink)' }}>
              {query ? 'No matching projects found' : 'No projects registered'}
            </h3>
            <p style={{ color: 'var(--ink3)', fontSize: 13, margin: '0 0 16px 0', maxWidth: 420 }}>
              {query
                ? 'Try adjusting your search criteria or switch the status filter tab.'
                : 'Create an engineering project to group issues, track cycle velocity, and manage domain ownership.'}
            </p>
            {query ? (
              <Button size="sm" variant="outline" onClick={() => setQuery('')} aria-label="Clear project search">
                Clear search
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate} aria-label="Create your first project">
                Create Project
              </Button>
            )}
          </div>
        </SectionCard>
      ) : viewMode === 'grid' ? (
        /* Compact Grid View */
        <div className="lens-project-grid-compact">
          {filtered.map(p => {
            const isActive = p.is_active !== false;
            const lead = people.find(x => x.id === (p as any).lead_id);
            const stats = projectIssues[p.id] ?? { total: 0, open: 0 };

            return (
              <article
                key={p.id}
                className="lens-project-card-compact"
                onClick={() => navigate(`/lens?project_id=${p.id}`)}
                tabIndex={0}
                role="button"
                aria-label={`Open issues for ${p.name}`}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/lens?project_id=${p.id}`);
                  }
                }}
              >
                <div>
                  <div className="lens-project-card-header">
                    <span className="lens-project-key-tag">{p.key}</span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: isActive ? 'var(--green)' : 'var(--ink3)',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: isActive ? 'var(--green)' : 'var(--ink3)',
                        }}
                      />
                      {isActive ? 'Active' : 'Archived'}
                    </span>
                  </div>

                  <h3 className="lens-project-title" title={p.name}>
                    {p.name}
                  </h3>

                  <p className="lens-project-desc" title={p.description || 'No description provided.'}>
                    {p.description || 'No domain description provided.'}
                  </p>

                  <div className="lens-project-meta-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden' }}>
                      {lead ? (
                        <>
                          <PersonAvatar userId={lead.id} name={lead.name} src={lead.avatar_url} size={20} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--ink2)' }}>
                            {lead.name}
                          </span>
                        </>
                      ) : (
                        <span style={{ color: 'var(--ink3)' }}>No lead assigned</span>
                      )}
                    </div>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontWeight: stats.open > 0 ? 600 : 500,
                        color: stats.open > 0 ? 'var(--ink)' : 'var(--ink3)',
                        flexShrink: 0,
                      }}
                    >
                      <Icon name="inbox" size={12} color={stats.open > 0 ? 'var(--teal)' : 'var(--ink3)'} />
                      <span>{stats.open} open</span>
                    </span>
                  </div>
                </div>

                <div className="lens-project-card-footer" onClick={e => e.stopPropagation()}>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => navigate(`/lens?project_id=${p.id}`)}
                    aria-label={`View board issues for ${p.name}`}
                  >
                    <span>Issues</span>
                    <Icon name="arrowRight" size={12} />
                  </Button>

                  <div className="lens-project-card-actions">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => openEdit(p)}
                      aria-label={`Edit ${p.name}`}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setActive(p, !isActive)}
                      aria-label={`${isActive ? 'Archive' : 'Restore'} ${p.name}`}
                      style={{ color: 'var(--ink3)' }}
                    >
                      {isActive ? 'Archive' : 'Restore'}
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Roster Table View */
        <SectionCard padded={false}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em' }}>Key</th>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em' }}>Project</th>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em' }}>Lead</th>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em' }}>Status</th>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em' }}>Issues</th>
                  <th style={{ padding: '10px 14px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.04em', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(p => {
                  const isActive = p.is_active !== false;
                  const lead = people.find(x => x.id === (p as any).lead_id);
                  const stats = projectIssues[p.id] ?? { total: 0, open: 0 };

                  return (
                    <tr
                      key={p.id}
                      style={{ borderBottom: '1px solid var(--border-light)', cursor: 'pointer' }}
                      onClick={() => navigate(`/lens?project_id=${p.id}`)}
                    >
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <span className="lens-project-key-tag">{p.key}</span>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{p.name}</div>
                        {p.description && (
                          <div style={{ fontSize: 11.5, color: 'var(--ink3)', marginTop: 2, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {p.description}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        {lead ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <PersonAvatar userId={lead.id} name={lead.name} src={lead.avatar_url} size={20} />
                            <span style={{ color: 'var(--ink2)' }}>{lead.name}</span>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--ink3)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <Badge variant={isActive ? 'success' : 'gray'}>
                          {isActive ? 'Active' : 'Archived'}
                        </Badge>
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <span style={{ fontWeight: stats.open > 0 ? 600 : 400, color: stats.open > 0 ? 'var(--ink)' : 'var(--ink3)' }}>
                          {stats.open} open ({stats.total} total)
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                          <Button variant="outline" size="xs" onClick={() => navigate(`/lens?project_id=${p.id}`)} aria-label={`View issues for ${p.name}`}>
                            Issues
                          </Button>
                          <Button variant="ghost" size="xs" onClick={() => openEdit(p)} aria-label={`Edit ${p.name}`}>
                            Edit
                          </Button>
                          <Button variant="ghost" size="xs" onClick={() => setActive(p, !isActive)} aria-label={`${isActive ? 'Archive' : 'Restore'} ${p.name}`} style={{ color: 'var(--ink3)' }}>
                            {isActive ? 'Archive' : 'Restore'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* New / Edit Project Dialog */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent>
          <DialogTitle>{editingId ? 'Edit project' : 'New project'}</DialogTitle>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
            {error && <Banner variant="error">{error}</Banner>}
            <div>
              <label htmlFor="project-key" style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 5, textTransform: 'uppercase', color: 'var(--ink2)', letterSpacing: '0.04em' }}>
                Project Key *
              </label>
              <Input
                id="project-key"
                aria-label="Project Key"
                type="text"
                value={form.key}
                onChange={e => setForm(f => ({ ...f, key: e.target.value.toUpperCase() }))}
                placeholder="e.g. HUD, PLAT, COMPLY"
                maxLength={8}
                required
                disabled={!!editingId}
                style={{ fontFamily: 'monospace' }}
              />
            </div>
            <div>
              <label htmlFor="project-name" style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 5, textTransform: 'uppercase', color: 'var(--ink2)', letterSpacing: '0.04em' }}>
                Project Name *
              </label>
              <Input
                id="project-name"
                aria-label="Project Name"
                type="text"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Platform Infrastructure"
                required
              />
            </div>
            <div>
              <label htmlFor="project-desc" style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 5, textTransform: 'uppercase', color: 'var(--ink2)', letterSpacing: '0.04em' }}>
                Description
              </label>
              <Textarea
                id="project-desc"
                aria-label="Description"
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                rows={3}
                placeholder="Brief summary of domain ownership and scope"
              />
            </div>
            <div>
              <label htmlFor="project-lead" style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 5, textTransform: 'uppercase', color: 'var(--ink2)', letterSpacing: '0.04em' }}>
                Technical Lead
              </label>
              <Select value={form.lead_id || '__none__'} onValueChange={v => setForm(f => ({ ...f, lead_id: v === '__none__' ? '' : v }))}>
                <SelectTrigger id="project-lead" aria-label="Technical Lead">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No lead assigned</SelectItem>
                  {people.map(x => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 12 }}>
              <Button type="button" variant="ghost" onClick={() => setOpenModal(false)} aria-label="Cancel">
                Cancel
              </Button>
              <Button type="submit" variant="default" loading={submitting} loadingText="Saving…" aria-label={editingId ? 'Save project changes' : 'Create new project'}>
                {editingId ? 'Save Changes' : 'Create Project'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default LensProjects;
