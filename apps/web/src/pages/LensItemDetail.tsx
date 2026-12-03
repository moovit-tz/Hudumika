import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Banner } from '../components/ui/alert.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { SectionCard } from '../components/SectionCard.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog.js';
import { apiFetch } from '../lib/api.js';
import { useAuth } from '../hooks/useAuth.js';
import type { LensItem, LensComment } from '@hudumika/types';

const KINDS = ['BUG', 'FEATURE', 'DEBT', 'DECISION', 'QUESTION', 'RISK', 'EPIC'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'];
const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];
const CONFIDENCES = ['CONFIRMED', 'SUSPECTED', 'UNVERIFIED'];
const ENVIRONMENTS = ['production', 'staging', 'development'];
const STATUS_LABEL: Record<string, string> = {
  OPEN: 'Open', IN_PROGRESS: 'In progress', BLOCKED: 'Blocked', DONE: 'Done', WONTFIX: "Won't fix",
};
const NONE = '__none__';
const CLOSED = ['DONE', 'WONTFIX'];

type Item = LensItem & {
  events?: any[]; comments?: LensComment[]; links?: any[]; snapshots?: any[];
  children?: { id: string; ref: string; kind: string; title: string; status: string; severity: string }[];
  area_name?: string | null; project_name?: string | null; project_key?: string | null;
  release_version?: string | null; cycle_name?: string | null;
  parent_ref?: string | null; parent_title?: string | null; assignee_avatar_url?: string | null;
};
type Option = { id: string; label: string };
type Person = { id: string; name: string; avatar_url: string | null };

/** The text fields the edit form owns, each sent only when it changed. */
const TEXT_FIELDS = ['title', 'body', 'evidence', 'waiting_on', 'reproduction_steps', 'root_cause', 'fix_summary'] as const;
const REF_FIELDS = ['area_id', 'project_id', 'release_id', 'cycle_id', 'parent_id', 'assignee_id'] as const;
type Draft = Record<(typeof TEXT_FIELDS)[number] | (typeof REF_FIELDS)[number] | 'kind' | 'severity' | 'priority' | 'confidence' | 'environment', string>;

function draftOf(item: Item): Draft {
  const d: any = {};
  for (const f of TEXT_FIELDS) d[f] = (item as any)[f] ?? '';
  for (const f of REF_FIELDS) d[f] = (item as any)[f] ?? '';
  d.kind = item.kind; d.severity = item.severity; d.priority = item.priority ?? 'MEDIUM';
  d.confidence = item.confidence; d.environment = item.environment ?? 'production';
  return d;
}

const label: React.CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--ink3)',
  textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4,
};
const block: React.CSSProperties = {
  fontSize: 13, background: 'var(--surface-hover)', padding: '10px 14px',
  borderRadius: 'var(--r-sm)', whiteSpace: 'pre-wrap', color: 'var(--ink2)',
};

function Attr({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <span style={label}>{name}</span>
      <div style={{ fontSize: 13, color: 'var(--ink)' }}>{children}</div>
    </div>
  );
}

function Pick({ id, value, onChange, options, none }: {
  id: string; value: string; onChange: (v: string) => void; options: Option[]; none?: string;
}) {
  return (
    <Select value={value || NONE} onValueChange={v => onChange(v === NONE ? '' : v)}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {none && <SelectItem value={NONE}>{none}</SelectItem>}
        {options.map(o => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function TextSection({ title, text, tone }: { title: string; text?: string | null; tone?: 'fix' }) {
  if (!text) return null;
  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
      <span style={label}>{title}</span>
      <div style={tone === 'fix' ? { ...block, background: 'var(--teal-l)', color: 'var(--teal-d)' } : block}>{text}</div>
    </div>
  );
}

/** How each status reads in the child list: icon, colour, badge, and sort order (open work first). */
const CHILD_STATUS: Record<string, { icon: string; color: string; badge: 'error' | 'info' | 'warning' | 'success' | 'gray'; order: number }> = {
  BLOCKED: { icon: 'alertTriangle', color: 'var(--red)', badge: 'error', order: 0 },
  IN_PROGRESS: { icon: 'clock', color: 'var(--blue)', badge: 'info', order: 1 },
  OPEN: { icon: 'circle', color: 'var(--ink3)', badge: 'warning', order: 2 },
  DONE: { icon: 'checkCircle', color: 'var(--green)', badge: 'success', order: 3 },
  WONTFIX: { icon: 'xCircle', color: 'var(--ink3)', badge: 'gray', order: 4 },
};

function ChildItems({ children }: { children: NonNullable<Item['children']> }) {
  const sorted = [...children].sort((a, b) => (CHILD_STATUS[a.status]?.order ?? 9) - (CHILD_STATUS[b.status]?.order ?? 9));
  const count = (s: string) => children.filter(c => c.status === s).length;
  const closed = count('DONE') + count('WONTFIX');
  const pct = Math.round((closed / children.length) * 100);
  const segments = ['DONE', 'WONTFIX', 'IN_PROGRESS', 'BLOCKED', 'OPEN'].map(s => ({ s, n: count(s) })).filter(x => x.n > 0);

  return (
    <SectionCard title={`Child items (${children.length})`}>
      <div className="lens-children-summary">
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--ink)' }}>
            <strong style={{ fontSize: 20, marginRight: 6 }}>{closed}/{children.length}</strong>closed
          </span>
          <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{pct}%</span>
        </div>
        <div className="lens-children-bar" role="img"
          aria-label={segments.map(x => `${x.n} ${STATUS_LABEL[x.s].toLowerCase()}`).join(', ')}>
          {segments.map(x => (
            <span key={x.s} style={{ flexGrow: x.n, background: x.s === 'OPEN' ? 'var(--border)' : CHILD_STATUS[x.s].color }} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink3)' }}>
          {segments.map(x => (
            <span key={x.s} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Icon name={CHILD_STATUS[x.s].icon as any} size={12} style={{ color: CHILD_STATUS[x.s].color }} />
              {x.n} {STATUS_LABEL[x.s].toLowerCase()}
            </span>
          ))}
        </div>
      </div>

      <div className="lens-children-list">
        {sorted.map(c => {
          const st = CHILD_STATUS[c.status] ?? CHILD_STATUS.OPEN;
          const isClosed = CLOSED.includes(c.status);
          const sevColor = c.severity === 'CRITICAL' ? 'var(--red)' : c.severity === 'HIGH' ? 'var(--gold)' : 'var(--ink3)';
          return (
            <Link key={c.id} to={`/lens/items/${c.ref}`} className="lens-child-row">
              <Icon name={st.icon as any} size={18} style={{ color: st.color, flexShrink: 0, marginTop: 1 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="lens-child-title" style={{ color: isClosed ? 'var(--ink2)' : 'var(--ink)' }}>{c.title}</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6, fontSize: 11.5, color: 'var(--ink3)' }}>
                  <Badge variant={st.badge}>{STATUS_LABEL[c.status] ?? c.status}</Badge>
                  <span style={{ fontWeight: 700, color: 'var(--ink2)' }}>{c.ref}</span>
                  <span aria-hidden>·</span>
                  <span>{c.kind.toLowerCase()}</span>
                  <span aria-hidden>·</span>
                  <span style={{ color: sevColor, fontWeight: c.severity === 'CRITICAL' || c.severity === 'HIGH' ? 700 : 400 }}>
                    {c.severity.toLowerCase()}
                  </span>
                </div>
              </div>
              <Icon name="chevronRight" size={14} style={{ color: 'var(--ink3)', flexShrink: 0, alignSelf: 'center' }} />
            </Link>
          );
        })}
      </div>
    </SectionCard>
  );
}

export function LensItemDetail() {
  const { ref } = useParams<{ ref: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Edit form
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [opts, setOpts] = useState<{ areas: Option[]; projects: Option[]; releases: Option[]; cycles: Option[]; parents: Option[]; people: Person[] }>({
    areas: [], projects: [], releases: [], cycles: [], parents: [], people: [],
  });

  // Comment draft
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  // Close / reopen
  const [statusModal, setStatusModal] = useState(false);
  const [targetStatus, setTargetStatus] = useState<string>('DONE');
  const [resolutionText, setResolutionText] = useState('');
  const [reopenReasonText, setReopenReasonText] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);

  // Verification
  const [verifyModal, setVerifyModal] = useState(false);
  const [verifySummary, setVerifySummary] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Push to tracker
  const [pushModal, setPushModal] = useState(false);
  const [pushProvider, setPushProvider] = useState('github');
  const [pushing, setPushing] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [connections, setConnections] = useState<any[]>([]);

  // Manual link
  const [linkModal, setLinkModal] = useState(false);
  const [linkForm, setLinkForm] = useState({ provider: 'github', kind: 'issue', external_id: '', url: '' });
  const [linkError, setLinkError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!ref) return;
    apiFetch(`/v1/lens/items/${ref.toUpperCase()}`)
      .then((res: any) => { setItem(res); setError(null); })
      .catch((err: any) => setError(err?.message || 'Item not found'))
      .finally(() => setLoading(false));
  }, [ref]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  useEffect(() => {
    apiFetch('/v1/lens/connections')
      .then((res: any) => setConnections(Array.isArray(res) ? res : []))
      .catch(() => setConnections([]));
  }, []);

  /** Pick lists for the edit form; loaded once, the first time Edit opens. */
  const loadOptions = useCallback(async () => {
    const get = (url: string) => apiFetch<any>(url).catch(() => []);
    const [areas, projects, releases, cycles, epics, staff] = await Promise.all([
      get('/v1/lens/areas'), get('/v1/lens/projects'), get('/v1/lens/releases'),
      get('/v1/lens/cycles'), get('/v1/lens/items?kind=EPIC&include_closed=1'), get('/v1/staff/staff'),
    ]);
    const list = (x: any) => (Array.isArray(x) ? x : Array.isArray(x?.data) ? x.data : Array.isArray(x?.items) ? x.items : []);
    setOpts({
      areas: list(areas).map((a: any) => ({ id: a.id, label: a.name })),
      projects: list(projects).map((p: any) => ({ id: p.id, label: `${p.name} (${p.key})` })),
      releases: list(releases).map((r: any) => ({ id: r.id, label: r.project_key ? `${r.project_key} ${r.version}` : r.version })),
      cycles: list(cycles).map((c: any) => ({ id: c.id, label: c.name })),
      parents: list(epics).map((e: any) => ({ id: e.id, label: `${e.ref} ${e.title}` })),
      people: list(staff).map((s: any) => ({ id: s.user_id, name: s.name || s.email, avatar_url: s.avatar_url ?? null })),
    });
  }, []);

  function startEdit() {
    if (!item) return;
    setDraft(draftOf(item));
    setEditError(null);
    setEditing(true);
    loadOptions();
  }

  async function patch(body: Record<string, unknown>, okText?: string) {
    if (!ref) return false;
    try {
      await apiFetch(`/v1/lens/items/${ref}`, { method: 'PATCH', body: JSON.stringify(body) });
      if (okText) setNotice({ kind: 'ok', text: okText });
      load();
      return true;
    } catch (e: any) {
      setNotice({ kind: 'err', text: e?.message || 'Could not save' });
      return false;
    }
  }

  async function saveEdit() {
    if (!item || !draft || !ref) return;
    if (!draft.title.trim()) { setEditError('A title is required.'); return; }
    const before = draftOf(item);
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(draft) as (keyof Draft)[]) {
      const v = k === 'title' ? draft[k].trim() : draft[k];
      if (v !== before[k]) body[k] = (TEXT_FIELDS as readonly string[]).includes(k) || (REF_FIELDS as readonly string[]).includes(k) ? (v || null) : v;
    }
    if (body.title === null) delete body.title;
    if ('assignee_id' in body) {
      const who = [...opts.people, ...(user ? [{ id: (user as any).id, name: (user as any).name ?? '' }] : [])]
        .find(p => p.id === body.assignee_id);
      body.assignee_name = body.assignee_id ? (who?.name || null) : null;
    }
    if (Object.keys(body).length === 0) { setEditing(false); return; }
    setSaving(true); setEditError(null);
    try {
      await apiFetch(`/v1/lens/items/${ref}`, { method: 'PATCH', body: JSON.stringify(body) });
      setEditing(false);
      setNotice({ kind: 'ok', text: 'Saved.' });
      load();
    } catch (e: any) {
      setEditError(e?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim() || !ref) return;
    setSubmittingComment(true);
    try {
      await apiFetch(`/v1/lens/items/${ref}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentText.trim() }),
      });
      setCommentText('');
      load();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Could not post the comment' });
    } finally {
      setSubmittingComment(false);
    }
  }

  function changeStatus(next: string) {
    if (!item || next === item.status) return;
    if (CLOSED.includes(next) || CLOSED.includes(item.status)) {
      setTargetStatus(next); setStatusError(null); setStatusModal(true);
      return;
    }
    patch({ status: next }, `Moved to ${STATUS_LABEL[next]}.`);
  }

  async function handleStatusChange() {
    if (!ref) return;
    if (CLOSED.includes(targetStatus) && !resolutionText.trim()) {
      setStatusError('Write how it was settled.');
      return;
    }
    setStatusError(null);
    try {
      await apiFetch(`/v1/lens/items/${ref}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: targetStatus,
          resolution: CLOSED.includes(targetStatus) ? resolutionText.trim() : undefined,
          reopen_reason: !CLOSED.includes(targetStatus) && reopenReasonText.trim() ? reopenReasonText.trim() : undefined,
        }),
      });
      setStatusModal(false);
      setResolutionText('');
      setReopenReasonText('');
      load();
    } catch (err: any) {
      setStatusError(err?.message || 'Could not change the status');
    }
  }

  async function handleVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ref || !verifySummary.trim() || verifying) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      await apiFetch(`/v1/lens/items/${ref}`, {
        method: 'PATCH',
        body: JSON.stringify({ verification_status: 'VERIFIED', verification_evidence: verifySummary.trim() }),
      });
      setVerifyModal(false);
      setVerifySummary('');
      load();
    } catch (err: any) {
      setVerifyError(err?.message || 'Could not record it');
    } finally {
      setVerifying(false);
    }
  }

  async function handlePush() {
    if (!ref) return;
    setPushing(true);
    setPushError(null);
    try {
      const conn = connections.find(c => c.provider === pushProvider);
      await apiFetch(`/v1/lens/items/${ref}/push`, {
        method: 'POST',
        body: JSON.stringify({ provider: pushProvider, connection_id: conn?.id }),
      });
      setPushModal(false);
      load();
    } catch (err: any) {
      setPushError(err?.message || 'Could not push it');
    } finally {
      setPushing(false);
    }
  }

  async function addLink(e: React.FormEvent) {
    e.preventDefault();
    if (!ref || !linkForm.external_id.trim()) return;
    setLinkError(null);
    try {
      await apiFetch(`/v1/lens/items/${ref}/links`, {
        method: 'POST',
        body: JSON.stringify({ ...linkForm, external_id: linkForm.external_id.trim(), url: linkForm.url.trim() || null }),
      });
      setLinkModal(false);
      setLinkForm({ provider: 'github', kind: 'issue', external_id: '', url: '' });
      load();
    } catch (err: any) {
      setLinkError(err?.message || 'Could not add the link');
    }
  }

  async function removeLink(linkId: string) {
    if (!ref) return;
    try {
      await apiFetch(`/v1/lens/items/${ref}/links/${linkId}`, { method: 'DELETE' });
      load();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err?.message || 'Could not remove the link' });
    }
  }

  if (loading) {
    return <div className="lens-page"><SectionLoading /></div>;
  }

  if (error || !item) {
    return (
      <div className="lens-page">
        <PageHeader titlePlain="Item not" titleEm="found" crumbs={[{ label: 'Source', to: '/lens' }, { label: ref ?? 'Item' }]}
          backTo="/lens" backLabel="Board" />
        <SectionCard>
          <div style={{ textAlign: 'center', padding: 30, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            <p style={{ color: 'var(--red)', fontSize: 14, margin: 0 }}>{error || 'This item does not exist.'}</p>
          </div>
        </SectionCard>
      </div>
    );
  }

  const isClosed = CLOSED.includes(item.status);
  // PageHeader accents only the final word; the trailing period is its own.
  const words = item.title.trim().replace(/\.+$/, '').split(/\s+/);
  const lastWord = words.pop() ?? '';
  const people: Person[] = [...opts.people];
  if (user && !people.some(p => p.id === (user as any).id)) {
    people.unshift({ id: (user as any).id, name: (user as any).name ?? 'Me', avatar_url: (user as any).avatar_url ?? null });
  }
  if (item.assignee_id && !people.some(p => p.id === item.assignee_id)) {
    people.push({ id: item.assignee_id, name: item.assignee_name || 'Assignee', avatar_url: item.assignee_avatar_url ?? null });
  }
  const set = (k: keyof Draft) => (v: string) => setDraft(d => (d ? { ...d, [k]: v } : d));
  const enumOpts = (xs: string[]) => xs.map(x => ({ id: x, label: x }));

  return (
    <div className="lens-page">
      <PageHeader
        titlePlain={[item.ref, ...words].join(' ')}
        titleEm={lastWord}
        subtitle={`${item.environment || 'production'} · opened ${new Date(item.created_at).toLocaleDateString()}${item.updated_at ? ` · updated ${new Date(item.updated_at).toLocaleDateString()}` : ''}`}
        crumbs={[{ label: 'Source', to: '/lens' }, { label: item.ref }]}
        onBack={() => { if (window.history.length > 1) navigate(-1); else navigate('/lens'); }}
        backLabel="Board"
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!editing && (
              <Button variant="outline" onClick={startEdit}>
                <Icon name="edit" size={14} /> Edit
              </Button>
            )}
            <Button variant="outline" onClick={() => setPushModal(true)}>
              <Icon name="share" size={14} /> Push
            </Button>
            {isClosed ? (
              <Button variant="outline" onClick={() => changeStatus('OPEN')}>Reopen</Button>
            ) : (
              <Button onClick={() => changeStatus('DONE')}>Close</Button>
            )}
          </div>
        }
      />

      {notice && (
        <Banner variant={notice.kind === 'ok' ? 'success' : 'error'} onDismiss={() => setNotice(null)}>{notice.text}</Banner>
      )}

      <div className="lens-detail-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          {editing && draft ? (
            <SectionCard title="Edit item" collapsible={false}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
                {editError && <div style={{ gridColumn: '1 / -1' }}><Banner variant="error">{editError}</Banner></div>}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="edit-title" style={label}>Title *</label>
                  <Input id="edit-title" value={draft.title} onChange={e => set('title')(e.target.value)} maxLength={300} autoFocus />
                </div>
                <div><label htmlFor="edit-kind" style={label}>Kind</label>
                  <Pick id="edit-kind" value={draft.kind} onChange={set('kind')} options={enumOpts(KINDS)} /></div>
                <div><label htmlFor="edit-severity" style={label}>Severity</label>
                  <Pick id="edit-severity" value={draft.severity} onChange={set('severity')} options={enumOpts(SEVERITIES)} /></div>
                <div><label htmlFor="edit-priority" style={label}>Priority</label>
                  <Pick id="edit-priority" value={draft.priority} onChange={set('priority')} options={enumOpts(PRIORITIES)} /></div>
                <div><label htmlFor="edit-confidence" style={label}>Confidence</label>
                  <Pick id="edit-confidence" value={draft.confidence} onChange={set('confidence')} options={enumOpts(CONFIDENCES)} /></div>
                <div><label htmlFor="edit-environment" style={label}>Environment</label>
                  <Pick id="edit-environment" value={draft.environment} onChange={set('environment')}
                    options={enumOpts(ENVIRONMENTS.includes(draft.environment) ? ENVIRONMENTS : [...ENVIRONMENTS, draft.environment])} /></div>
                <div><label htmlFor="edit-assignee" style={label}>Assignee</label>
                  <Pick id="edit-assignee" value={draft.assignee_id} onChange={set('assignee_id')} none="Unassigned"
                    options={people.map(p => ({ id: p.id, label: p.name }))} /></div>
                <div><label htmlFor="edit-area" style={label}>Area</label>
                  <Pick id="edit-area" value={draft.area_id} onChange={set('area_id')} none="None" options={opts.areas} /></div>
                <div><label htmlFor="edit-project" style={label}>Project</label>
                  <Pick id="edit-project" value={draft.project_id} onChange={set('project_id')} none="None" options={opts.projects} /></div>
                <div><label htmlFor="edit-release" style={label}>Release</label>
                  <Pick id="edit-release" value={draft.release_id} onChange={set('release_id')} none="None" options={opts.releases} /></div>
                <div><label htmlFor="edit-cycle" style={label}>Cycle</label>
                  <Pick id="edit-cycle" value={draft.cycle_id} onChange={set('cycle_id')} none="None" options={opts.cycles} /></div>
                <div style={{ gridColumn: '1 / -1' }}><label htmlFor="edit-parent" style={label}>Parent epic</label>
                  <Pick id="edit-parent" value={draft.parent_id} onChange={set('parent_id')} none="None"
                    options={[
                      ...opts.parents.filter(o => o.id !== item.id),
                      ...(item.parent_id && !opts.parents.some(o => o.id === item.parent_id) ? [{ id: item.parent_id, label: `${item.parent_ref} ${item.parent_title ?? ''}` }] : []),
                    ]} /></div>
                {([
                  ['body', 'Description', 6], ['evidence', 'How you know', 3], ['reproduction_steps', 'Steps to reproduce', 3],
                  ['root_cause', 'Root cause', 3], ['fix_summary', 'Fix summary', 3],
                ] as const).map(([k, l, rows]) => (
                  <div key={k} style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor={`edit-${k}`} style={label}>{l}</label>
                    <Textarea id={`edit-${k}`} rows={rows} value={draft[k]} onChange={e => set(k)(e.target.value)} />
                  </div>
                ))}
                <div style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="edit-waiting" style={label}>Waiting on</label>
                  <Input id="edit-waiting" value={draft.waiting_on} onChange={e => set('waiting_on')(e.target.value)} />
                </div>
                <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <Button variant="outline" type="button" onClick={() => setEditing(false)}>Cancel</Button>
                  <Button type="button" onClick={saveEdit} loading={saving} loadingText="Saving…" disabled={!draft.title.trim()}>Save</Button>
                </div>
              </div>
            </SectionCard>
          ) : (
            <SectionCard title="Details">
              <div style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
                {item.body || <span style={{ color: 'var(--ink3)' }}>No description.</span>}
              </div>
              <TextSection title="How you know" text={item.evidence} />
              <TextSection title="Steps to reproduce" text={item.reproduction_steps} />
              <TextSection title="Root cause" text={item.root_cause} />
              <TextSection title="Fix summary" text={item.fix_summary} tone="fix" />
              <TextSection title="Waiting on" text={item.waiting_on} />
              <TextSection title="Reopen reason" text={item.reopen_reason} />
            </SectionCard>
          )}

          {(item.children?.length ?? 0) > 0 && <ChildItems children={item.children!} />}

          <SectionCard title="Verification">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Badge variant={item.verification_status === 'VERIFIED' ? 'success' : 'warning'}>
                  {item.verification_status || 'UNVERIFIED'}
                </Badge>
                {item.verified_at && (
                  <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{new Date(item.verified_at).toLocaleDateString()}</span>
                )}
              </div>
              {item.verification_status === 'VERIFIED' ? (
                <Button size="sm" variant="outline" onClick={() => patch({ verification_status: 'UNVERIFIED' }, 'Marked unverified.')}>
                  Mark unverified
                </Button>
              ) : (
                <Button size="sm" onClick={() => { setVerifySummary(item.verification_evidence ?? ''); setVerifyError(null); setVerifyModal(true); }}>
                  <Icon name="check" size={14} /> Record evidence
                </Button>
              )}
            </div>
            {item.verification_evidence
              ? <div style={block}>{item.verification_evidence}</div>
              : <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No evidence yet.</div>}
          </SectionCard>

          {item.snapshots && item.snapshots.length > 0 && (
            <SectionCard title="Snapshots">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {item.snapshots.map((s: any) => (
                  <div key={s.id} style={{ ...block, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, whiteSpace: 'normal' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ marginRight: 8 }}>{s.snapshot_type}</strong>
                      <code style={{ fontSize: 11, color: 'var(--ink3)' }}>{s.checksum_sha256?.slice(0, 12)}</code>
                    </div>
                    <Button size="sm" variant="outline" asChild>
                      <a href={`/v1/lens/snapshots/${s.id}/download`} target="_blank" rel="noreferrer">Download</a>
                    </Button>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          <SectionCard title={`Comments${item.comments?.length ? ` (${item.comments.length})` : ''}`}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 18 }}>
              {(!item.comments || item.comments.length === 0) ? (
                <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No comments yet.</div>
              ) : item.comments.map(c => (
                <div key={c.id} style={{ display: 'flex', gap: 10, borderBottom: '1px solid var(--border-light)', paddingBottom: 12 }}>
                  <PersonAvatar userId={c.author_id} name={c.author_name || 'Staff'} size={28} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 2 }}>
                      <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{c.author_name}</span>
                      <span style={{ fontSize: 11, color: 'var(--ink3)' }}>{new Date(c.created_at).toLocaleString()}</span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{c.body}</div>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddComment} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Textarea aria-label="Write a comment" value={commentText} onChange={e => setCommentText(e.target.value)} rows={3} placeholder="Write a comment" />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button type="submit" size="sm" loading={submittingComment} loadingText="Posting…" disabled={!commentText.trim()}>Post</Button>
              </div>
            </form>
          </SectionCard>

          <SectionCard title="Activity" defaultOpen={false}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {(item.events ?? []).length === 0 && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No activity.</div>}
              {(item.events ?? []).map((ev: any) => (
                <div key={ev.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 12, padding: '8px 0', borderBottom: '1px solid var(--border-light)' }}>
                  <PersonAvatar userId={ev.actor_id} name={ev.actor_name || 'System'} size={22} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 600, color: 'var(--ink)', marginRight: 6 }}>{ev.actor_name || 'System'}</span>
                    <span style={{ color: 'var(--ink2)' }}>{ev.kind === 'updated' ? ev.detail : `${ev.kind}: ${ev.detail}`}</span>
                  </div>
                  <span style={{ color: 'var(--ink3)', fontSize: 11, flexShrink: 0 }}>
                    {new Date(ev.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <SectionCard title="Attributes">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="item-status" style={label}>Status</label>
                <Select value={item.status} onValueChange={changeStatus}>
                  <SelectTrigger id="item-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Attr name="Kind · severity · priority">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Badge variant="gray">{item.kind}</Badge>
                  <Badge variant={item.severity === 'CRITICAL' ? 'error' : item.severity === 'HIGH' ? 'warning' : 'gray'}>{item.severity}</Badge>
                  <Badge variant={item.priority === 'URGENT' ? 'error' : item.priority === 'HIGH' ? 'warning' : 'gray'}>{item.priority ?? 'MEDIUM'}</Badge>
                </div>
              </Attr>
              <Attr name="Confidence">
                <Badge variant={item.confidence === 'CONFIRMED' ? 'success' : 'warning'}>{item.confidence}</Badge>
              </Attr>
              <Attr name="Assignee">
                {item.assignee_id || item.assignee_name ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <PersonAvatar userId={item.assignee_id} name={item.assignee_name || 'Assignee'} src={item.assignee_avatar_url} size={24} />
                    {item.assignee_name || 'Assignee'}
                  </span>
                ) : <span style={{ color: 'var(--ink3)' }}>Unassigned</span>}
              </Attr>
              <Attr name="Area">{item.area_name || <span style={{ color: 'var(--ink3)' }}>None</span>}</Attr>
              <Attr name="Project">{item.project_name ? `${item.project_name} (${item.project_key})` : <span style={{ color: 'var(--ink3)' }}>None</span>}</Attr>
              <Attr name="Release">{item.release_version || <span style={{ color: 'var(--ink3)' }}>None</span>}</Attr>
              <Attr name="Cycle">{item.cycle_name || <span style={{ color: 'var(--ink3)' }}>None</span>}</Attr>
              {item.parent_ref && (
                <Attr name="Parent">
                  <Link to={`/lens/items/${item.parent_ref}`} style={{ color: 'var(--teal-d)' }}>{item.parent_ref}</Link>
                  {item.parent_title ? ` ${item.parent_title}` : ''}
                </Attr>
              )}
              {item.reopen_count ? <Attr name="Reopened"><span style={{ color: 'var(--red)', fontWeight: 600 }}>{item.reopen_count}×</span></Attr> : null}
              {item.resolution && (
                <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-light)' }}>
                  <Attr name="Resolution"><span style={{ color: 'var(--green-d)', fontSize: 12, lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>{item.resolution}</span></Attr>
                </div>
              )}
            </div>
          </SectionCard>

          <SectionCard title="Links">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(!item.links || item.links.length === 0) && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>No issues or PRs linked.</div>}
              {(item.links ?? []).map((l: any) => (
                <div key={l.id || l.external_id} style={{ ...block, whiteSpace: 'normal', fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      {l.provider === 'hudumika_issue' ? `Support case ${l.external_id}` : `${String(l.provider).toUpperCase()} ${l.kind} #${l.external_id}`}
                    </strong>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {l.external_status && <Badge variant="gray">{l.external_status}</Badge>}
                      {l.id && l.provider !== 'hudumika_issue' && (
                        <Button size="sm" variant="ghost" iconOnly aria-label={`Remove link ${l.external_id}`} title="Remove" onClick={() => removeLink(l.id)}>
                          <Icon name="x" size={12} />
                        </Button>
                      )}
                    </span>
                  </div>
                  {l.url && (
                    <a href={l.url} target="_blank" rel="noreferrer"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--teal-d)', marginTop: 4 }}>
                      Open <Icon name="externalLink" size={11} />
                    </a>
                  )}
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => { setLinkError(null); setLinkModal(true); }}>
                <Icon name="plus" size={12} /> Add link
              </Button>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Close / reopen */}
      <Dialog open={statusModal} onOpenChange={setStatusModal}>
        <DialogContent>
          <DialogTitle>{CLOSED.includes(targetStatus) ? `Close as ${STATUS_LABEL[targetStatus]}` : `Reopen as ${STATUS_LABEL[targetStatus]}`}</DialogTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            {statusError && <Banner variant="error">{statusError}</Banner>}
            {CLOSED.includes(targetStatus) ? (
              <div>
                <label htmlFor="item-resolution-text" style={label}>Resolution *</label>
                <Textarea id="item-resolution-text" value={resolutionText} onChange={e => setResolutionText(e.target.value)} rows={4} required
                  placeholder="How it was settled, e.g. fixed in abc1234, verified on staging" />
              </div>
            ) : (
              <div>
                <label htmlFor="item-reopen-text" style={label}>Reason</label>
                <Textarea id="item-reopen-text" value={reopenReasonText} onChange={e => setReopenReasonText(e.target.value)} rows={3}
                  placeholder="Why it came back" />
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button variant="ghost" onClick={() => setStatusModal(false)}>Cancel</Button>
              <Button onClick={handleStatusChange}>{CLOSED.includes(targetStatus) ? 'Close item' : 'Reopen'}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Verification evidence */}
      <Dialog open={verifyModal} onOpenChange={setVerifyModal}>
        <DialogContent>
          <DialogTitle>Record evidence</DialogTitle>
          <form onSubmit={handleVerifySubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            {verifyError && <Banner variant="error">{verifyError}</Banner>}
            <div>
              <label htmlFor="verify-evidence-summary" style={label}>Evidence *</label>
              <Textarea id="verify-evidence-summary" value={verifySummary} onChange={e => setVerifySummary(e.target.value)} rows={4} required autoFocus
                placeholder="The test run or reproduction that proves the fix" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button variant="ghost" type="button" onClick={() => setVerifyModal(false)}>Cancel</Button>
              <Button type="submit" loading={verifying} loadingText="Saving…" disabled={!verifySummary.trim()}>Mark verified</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Push to tracker */}
      <Dialog open={pushModal} onOpenChange={o => { setPushModal(o); if (!o) setPushError(null); }}>
        <DialogContent>
          <DialogTitle>Push to tracker</DialogTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
            {pushError && <Banner variant="error">{pushError}</Banner>}
            <div>
              <label htmlFor="push-tracker-provider" style={label}>Tracker</label>
              <Select value={pushProvider} onValueChange={setPushProvider}>
                <SelectTrigger id="push-tracker-provider"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="github">GitHub Issues</SelectItem>
                  <SelectItem value="linear">Linear</SelectItem>
                  <SelectItem value="jira">Jira Cloud</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button variant="ghost" type="button" onClick={() => setPushModal(false)}>Cancel</Button>
              <Button type="button" loading={pushing} loadingText="Pushing…" onClick={handlePush}>Push</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Manual link */}
      <Dialog open={linkModal} onOpenChange={setLinkModal}>
        <DialogContent>
          <DialogTitle>Add link</DialogTitle>
          <form onSubmit={addLink} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 12 }}>
            {linkError && <div style={{ gridColumn: '1 / -1' }}><Banner variant="error">{linkError}</Banner></div>}
            <div><label htmlFor="link-provider" style={label}>Provider</label>
              <Pick id="link-provider" value={linkForm.provider} onChange={v => setLinkForm(f => ({ ...f, provider: v }))}
                options={[{ id: 'github', label: 'GitHub' }, { id: 'linear', label: 'Linear' }, { id: 'jira', label: 'Jira' }]} /></div>
            <div><label htmlFor="link-kind" style={label}>Type</label>
              <Pick id="link-kind" value={linkForm.kind} onChange={v => setLinkForm(f => ({ ...f, kind: v }))}
                options={[{ id: 'issue', label: 'Issue' }, { id: 'pr', label: 'Pull request' }, { id: 'commit', label: 'Commit' }]} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="link-id" style={label}>Number or ID *</label>
              <Input id="link-id" value={linkForm.external_id} onChange={e => setLinkForm(f => ({ ...f, external_id: e.target.value }))} required /></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="link-url" style={label}>URL</label>
              <Input id="link-url" type="url" value={linkForm.url} onChange={e => setLinkForm(f => ({ ...f, url: e.target.value }))} placeholder="https://" /></div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button variant="ghost" type="button" onClick={() => setLinkModal(false)}>Cancel</Button>
              <Button type="submit" disabled={!linkForm.external_id.trim()}>Add</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default LensItemDetail;
