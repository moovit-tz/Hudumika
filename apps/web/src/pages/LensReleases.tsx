import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Banner } from '../components/ui/alert.js';
import { SectionCard } from '../components/SectionCard.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog.js';
import { apiFetch } from '../lib/api.js';
import type { LensRelease, LensReleaseStatus } from '@hudumika/types';

const STATUS_VARIANT: Record<LensReleaseStatus, 'success' | 'brand' | 'warning' | 'gray' | 'error'> = {
  RELEASED: 'success',
  STAGED: 'brand',
  IN_PROGRESS: 'warning',
  PLANNED: 'gray',
  CANCELLED: 'error',
};

const STATUS_OPTIONS: Array<{ key: 'ALL' | LensReleaseStatus; label: string; dotColor?: string }> = [
  { key: 'ALL', label: 'All releases' },
  { key: 'PLANNED', label: 'Planned', dotColor: 'var(--ink3)' },
  { key: 'IN_PROGRESS', label: 'In progress', dotColor: 'var(--gold)' },
  { key: 'STAGED', label: 'Staged', dotColor: 'var(--teal)' },
  { key: 'RELEASED', label: 'Released', dotColor: 'var(--green)' },
  { key: 'CANCELLED', label: 'Cancelled', dotColor: 'var(--red)' },
];

export function LensReleases() {
  const [releases, setReleases] = useState<LensRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [updating, setUpdating] = useState<string | null>(null);
  const [openModal, setOpenModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | LensReleaseStatus>('ALL');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState<string | null>(null);

  const [form, setForm] = useState({
    version: '',
    title: '',
    description: '',
    status: 'PLANNED' as LensReleaseStatus,
    git_tag: '',
    commit_sha: '',
    release_notes: '',
  });
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError('');
    setActionError(null);
    apiFetch('/v1/lens/releases')
      .then((res: any) => setReleases(Array.isArray(res) ? res : []))
      .catch(err => setLoadError(err.message || 'Could not load releases'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!form.version.trim() || !form.title.trim()) {
      setFormError('Version and Title are required');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await apiFetch('/v1/lens/releases', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setOpenModal(false);
      setForm({
        version: '',
        title: '',
        description: '',
        status: 'PLANNED',
        git_tag: '',
        commit_sha: '',
        release_notes: '',
      });
      load();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to create release');
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStatus(id: string, status: LensReleaseStatus) {
    setUpdating(id);
    setActionError(null);
    try {
      await apiFetch(`/v1/lens/releases/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      load();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update release status');
    } finally { setUpdating(null); }
  }

  async function handleCopy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSha(id);
      setTimeout(() => setCopiedSha(current => current === id ? null : current), 2000);
    } catch { setActionError('Could not copy the commit SHA.'); }
  }

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const matches = releases.filter(r => [r.title, r.version, r.description, r.git_tag, r.commit_sha]
      .some(value => value?.toLowerCase().includes(term)));
    return STATUS_OPTIONS.filter(stage => stage.key !== 'ALL').map(stage => ({
      ...stage, releases: matches.filter(r => r.status === stage.key),
    }));
  }, [releases, search]);
  const total = groups.reduce((sum, group) => sum + group.releases.length, 0);
  const visible = groups.filter(group => group.releases.length && (statusFilter === 'ALL' || group.key === statusFilter));
  const filtered = !!search.trim() || statusFilter !== 'ALL';

  return (
    <div className="lens-workspace roadmap lens-releases">
      <PageHeader titleEm="Releases" crumbs={[{ label: 'Source', to: '/lens' }, 'Releases']}
        actions={<Button size="sm" onClick={() => setOpenModal(true)}><Icon name="plus" size={15} />Plan release</Button>} />
      <Input type="search" className="release-search" aria-label="Search releases" placeholder="Search version, title, tag or commit…"
        value={search} onChange={event => setSearch(event.target.value)} />
      {actionError && <Banner variant="error" title="Release action failed">{actionError}</Banner>}
      {loading ? <SectionLoading /> : loadError ? (
        <Banner variant="error" title="Releases unavailable">{loadError} <Button size="xs" variant="outline" onClick={load}>Retry</Button></Banner>
      ) : <>
        <div className="roadmap-summary" role="group" aria-label="Filter releases by stage">
          {STATUS_OPTIONS.map(stage => (
            <Button key={stage.key} data-stage={stage.key} className="roadmap-stat" variant="ghost"
              aria-pressed={statusFilter === stage.key} onClick={() => setStatusFilter(stage.key)}>
              <span>{stage.label}</span><strong>{stage.key === 'ALL' ? total : groups.find(g => g.key === stage.key)?.releases.length}</strong>
            </Button>
          ))}
        </div>
        {visible.length ? visible.map(group => (
          <section key={group.key} className="release-section">
            <h2><span aria-hidden="true" style={{ background: group.dotColor }} />{group.label}<small>{group.releases.length}</small></h2>
            <div className="release-ledger">{group.releases.map(r => (
              <article className="release-entry" key={r.id}>
                <div className="release-version"><Badge variant={STATUS_VARIANT[r.status]}>{r.version}</Badge></div>
                <div className="release-content">
                  <h3>{r.title}</h3>
                  {r.description && <p>{r.description}</p>}
                  <div className="release-meta">
                    <time dateTime={r.created_at}>Created {new Date(r.created_at).toLocaleDateString()}</time>
                    {r.released_at && <time dateTime={r.released_at}>Released {new Date(r.released_at).toLocaleDateString()}</time>}
                    {r.git_tag && <code>{r.git_tag}</code>}
                    {r.commit_sha && <Button size="xs" variant="ghost" aria-label={`Copy commit SHA for ${r.version}`} onClick={() => handleCopy(r.commit_sha!, r.id)}>
                      <Icon name={copiedSha === r.id ? 'check' : 'copy'} size={13} />{copiedSha === r.id ? 'Copied' : r.commit_sha.slice(0, 8)}
                    </Button>}
                  </div>
                  {r.release_notes && <details><summary>Release notes</summary><p>{r.release_notes}</p></details>}
                </div>
                <div className="release-action">
                  {r.status === 'PLANNED' && <Button size="sm" variant="outline" disabled={!!updating} onClick={() => updateStatus(r.id, 'IN_PROGRESS')}>Start staging</Button>}
                  {r.status === 'IN_PROGRESS' && <Button size="sm" variant="outline" disabled={!!updating} onClick={() => updateStatus(r.id, 'STAGED')}>Mark staged</Button>}
                  {r.status === 'STAGED' && <Button size="sm" disabled={!!updating} onClick={() => updateStatus(r.id, 'RELEASED')}>Publish release</Button>}
                </div>
              </article>
            ))}</div>
          </section>
        )) : <SectionCard><div className="lens-empty"><Icon name="box2" size={24} />
          <h2>{filtered ? 'No matching releases' : 'No releases yet'}</h2>
          {filtered ? <Button size="sm" variant="outline" onClick={() => { setStatusFilter('ALL'); setSearch(''); }}>Clear filters</Button> :
            <Button size="sm" onClick={() => setOpenModal(true)}>Plan first release</Button>}
        </div></SectionCard>}
      </>}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent>
          <DialogTitle>Plan release</DialogTitle>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
            {formError && (
              <div
                style={{
                  padding: '8px 12px',
                  background: 'var(--red-l)',
                  color: 'var(--red)',
                  borderRadius: 'var(--r-sm)',
                  fontSize: 13,
                }}
              >
                {formError}
              </div>
            )}
            <div>
              <label
                htmlFor="release-version"
                style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase' }}
              >
                Version *
              </label>
              <Input
                id="release-version"
                type="text"
                value={form.version}
                onChange={e => setForm(f => ({ ...f, version: e.target.value }))}
                placeholder="e.g. v2.4.0 or 2026.11.1"
                required
              />
            </div>
            <div>
              <label
                htmlFor="release-title"
                style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase' }}
              >
                Title *
              </label>
              <Input
                id="release-title"
                type="text"
                value={form.title}
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                placeholder="e.g. November Platform Hardening"
                required
              />
            </div>
            <div>
              <label
                htmlFor="release-tag"
                style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase' }}
              >
                Git Tag (Optional)
              </label>
              <Input
                id="release-tag"
                type="text"
                value={form.git_tag}
                onChange={e => setForm(f => ({ ...f, git_tag: e.target.value }))}
                placeholder="e.g. release/v2.4.0"
              />
            </div>
            <div>
              <label
                htmlFor="release-notes"
                style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 4, textTransform: 'uppercase' }}
              >
                Release Notes / Changelog
              </label>
              <Textarea
                id="release-notes"
                value={form.release_notes}
                onChange={e => setForm(f => ({ ...f, release_notes: e.target.value }))}
                rows={4}
                placeholder="Summary of bug fixes, security patches, and verified improvements"
                style={{ fontFamily: 'monospace', fontSize: 12 }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10 }}>
              <Button type="button" variant="ghost" onClick={() => setOpenModal(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="default" disabled={submitting}>
                {submitting ? 'Planning...' : 'Plan Release'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default LensReleases;
