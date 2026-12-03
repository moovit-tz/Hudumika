import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from '../../lib/router.js';
import { Bold, Italic, Link2, List } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader.js';
import { MetricsRow } from '../../components/MetricCard.js';
import { SectionCard } from '../../components/SectionCard.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { Icon } from '../../components/Icon.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Tip } from '../../components/ui/tooltip.js';
import { SwitchRow } from '../../components/ui/list-item-row.js';
import { PageLoading } from '../../components/ui/spinner.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu.js';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.js';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../../components/ui/sheet.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { useAuth } from '../../hooks/useAuth.js';
import { MGMT_ROLES } from '../../lib/permissions.js';
import { usePageSEO } from '../../hooks/usePageSEO.js';
import './BlissAnnouncements.css';

type AnnStatus = 'live' | 'scheduled' | 'draft' | 'archived';
type AnnAudience = 'all' | 'teams' | 'customers';

interface AnnComment {
  id: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string;
}

interface AnnReader {
  userId: string;
  userName: string;
  at: string;
  acked: boolean;
}

interface BlissAnnouncement {
  id: string;
  tenant_id: string | null;
  isPlatform: boolean;
  title: string;
  body: string;
  link: string | null;
  badge: string;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  created_by: string | null;
  author_name: string;
  status: AnnStatus;
  pinned: boolean;
  audience: AnnAudience;
  teams: string[];
  customerSegments: string[];
  requireAck: boolean;
  allowComments: boolean;
  showInTicker: boolean;
  reachCount: number;
  readCount: number;
  ackCount: number;
  readByMe: boolean;
  ackedByMe: boolean;
  readers: AnnReader[];
  comments: AnnComment[];
}

interface FeedStats {
  liveCount: number;
  readPct: number;
  stillToConfirm: number;
  staffCount: number;
  customerCount: number;
}

const WORKSPACE_TEAMS = [
  'Support & Service Desk',
  'Operations & Clearance',
  'Cargo & Fleet',
  'Finance & Billing',
  'Sales & CRM',
  'Warehouse (SEAL)',
  'HR & Administration',
];

const CUSTOMER_SEGMENTS = [
  'All active accounts',
  'Importers & Exporters',
  'Freight & Transit',
  'Enterprise SLA',
  'East Africa Corridor',
];

const BADGE_PRESETS = ['NOTICE', 'RELEASE', 'MAINTENANCE', 'POLICY', 'UPDATE'];

const STATUS_BADGE: Record<AnnStatus, { label: string; variant: 'success' | 'info' | 'gray' | 'warning' }> = {
  live: { label: 'Live', variant: 'success' },
  scheduled: { label: 'Scheduled', variant: 'info' },
  draft: { label: 'Draft', variant: 'gray' },
  archived: { label: 'Archived', variant: 'warning' },
};

function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function plainExcerpt(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/^- /gm, '• ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Safe inline Markdown renderer (**bold**, _italic_, [text](/path)) without dangerouslySetInnerHTML */
function renderInlineMd(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('_') && tok.endsWith('_') && tok.length > 2) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (href.startsWith('/')) {
        return <Link key={i} to={href}>{label}</Link>;
      }
      return <span key={i}>{label}</span>;
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function FormattedPostBody({ body }: { body: string }) {
  if (!body.trim()) {
    return <p style={{ color: 'var(--ink3)', fontSize: 13 }}>No additional message text.</p>;
  }
  const lines = body.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`}>
        {listItems.map((li, idx) => (
          <li key={idx}>{renderInlineMd(li)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('- ')) {
      listItems.push(trimmed.slice(2));
      return;
    }
    flushList(`line-${idx}`);
    if (trimmed) {
      blocks.push(<p key={`p-${idx}`}>{renderInlineMd(trimmed)}</p>);
    }
  });
  flushList('end');

  return <div className="ba-prose">{blocks}</div>;
}

export function BlissAnnouncements() {
  usePageSEO(
    'Announcements · Bliss',
    'Post team news and customer release notes, pick who sees each one, schedule it, and follow who has read and confirmed it.',
  );

  const navigate = useNavigate();
  const { id: routePostId } = useParams<{ id?: string }>();
  const { user } = useAuth();
  const canManage = Boolean(user && MGMT_ROLES.includes(user.role));

  const [posts, setPosts] = useState<BlissAnnouncement[]>([]);
  const [stats, setStats] = useState<FeedStats>({
    liveCount: 0,
    readPct: 0,
    stillToConfirm: 0,
    staffCount: 1,
    customerCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & table pagination
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AnnStatus>('all');
  const [audienceFilter, setAudienceFilter] = useState<'any' | 'staff' | 'customers'>('any');
  const [showAllRows, setShowAllRows] = useState(false);

  // Quick-view drawer
  const [drawerPostId, setDrawerPostId] = useState<string | null>(null);

  // Comments input
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [ackingId, setAckingId] = useState<string | null>(null);

  // Composer modal (create / edit / duplicate)
  const [composeOpen, setComposeOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingPost, setSavingPost] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formBadge, setFormBadge] = useState('NOTICE');
  const [formLink, setFormLink] = useState('');
  const [formAudience, setFormAudience] = useState<AnnAudience>('all');
  const [formTeams, setFormTeams] = useState<string[]>(['Support & Service Desk']);
  const [formSegments, setFormSegments] = useState<string[]>(['All active accounts']);
  const [formBody, setFormBody] = useState('');
  const [formWhen, setFormWhen] = useState<'now' | 'later' | 'draft'>('now');
  const [formScheduleDate, setFormScheduleDate] = useState('');
  const [formScheduleTime, setFormScheduleTime] = useState('09:00');
  const [formRequireAck, setFormRequireAck] = useState(false);
  const [formPinned, setFormPinned] = useState(false);
  const [formAllowComments, setFormAllowComments] = useState(true);
  const [formShowTicker, setFormShowTicker] = useState(true);

  // Hold-to-delete modal
  const [deleteTarget, setDeleteTarget] = useState<BlissAnnouncement | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);

  // Keyboard shortcuts modal
  const [keysOpen, setKeysOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadFeed = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/v1/announcements/feed');
      setPosts(res.posts ?? []);
      if (res.stats) setStats(res.stats);
    } catch (err: any) {
      setError(err?.message || 'Could not load announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const activeDetailPost = useMemo(() => {
    const targetId = routePostId || drawerPostId;
    if (!targetId) return null;
    return posts.find(p => p.id === targetId) ?? null;
  }, [posts, routePostId, drawerPostId]);

  // Mark post as read automatically when opened in drawer or full page
  useEffect(() => {
    if (!activeDetailPost || activeDetailPost.readByMe) return;
    apiFetch(`/v1/announcements/${activeDetailPost.id}/read`, { method: 'POST' })
      .then(() => void loadFeed(true))
      .catch(() => {});
  }, [activeDetailPost, loadFeed]);

  // Composer helpers
  const openCreateComposer = useCallback(() => {
    setEditingId(null);
    setFormTitle('');
    setFormBadge('NOTICE');
    setFormLink('');
    setFormAudience('all');
    setFormTeams(['Support & Service Desk']);
    setFormSegments(['All active accounts']);
    setFormBody('');
    setFormWhen('now');
    setFormScheduleDate('');
    setFormScheduleTime('09:00');
    setFormRequireAck(false);
    setFormPinned(false);
    setFormAllowComments(true);
    setFormShowTicker(true);
    setComposeOpen(true);
  }, []);

  const openEditComposer = useCallback((post: BlissAnnouncement, duplicate = false) => {
    setEditingId(duplicate ? null : post.id);
    setFormTitle(duplicate ? `${post.title} (Copy)` : post.title);
    setFormBadge(post.badge || 'NOTICE');
    setFormLink(post.link || '');
    setFormAudience(post.audience);
    setFormTeams(post.teams.length > 0 ? post.teams : ['Support & Service Desk']);
    setFormSegments(post.customerSegments.length > 0 ? post.customerSegments : ['All active accounts']);
    setFormBody(post.body || '');
    if (post.status === 'draft') {
      setFormWhen('draft');
    } else if (post.status === 'scheduled') {
      setFormWhen('later');
      setFormScheduleDate(post.starts_at.slice(0, 10));
      setFormScheduleTime(new Date(post.starts_at).toTimeString().slice(0, 5));
    } else {
      setFormWhen('now');
    }
    setFormRequireAck(post.requireAck);
    setFormPinned(duplicate ? false : post.pinned);
    setFormAllowComments(post.allowComments);
    setFormShowTicker(post.showInTicker);
    setComposeOpen(true);
  }, []);

  const togglePin = useCallback(async (post: BlissAnnouncement) => {
    if (!canManage || post.isPlatform) return;
    try {
      await apiFetch(`/v1/announcements/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !post.pinned }),
      });
      await loadFeed(true);
      showAlert(post.pinned ? 'Unpinned announcement.' : 'Pinned to the top of the list.', { variant: 'success' });
    } catch (err: any) {
      showAlert(err?.message || 'Could not update pin state.', { variant: 'error' });
    }
  }, [canManage, loadFeed]);

  const toggleArchive = useCallback(async (post: BlissAnnouncement) => {
    if (!canManage || post.isPlatform) return;
    const nextStatus = post.status === 'archived' ? 'live' : 'archived';
    try {
      await apiFetch(`/v1/announcements/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadFeed(true);
      showAlert(nextStatus === 'archived' ? 'Archived announcement.' : 'Restored announcement to live.', { variant: 'success' });
    } catch (err: any) {
      showAlert(err?.message || 'Could not update status.', { variant: 'error' });
    }
  }, [canManage, loadFeed]);

  // Global keyboard shortcuts (/, C, E, P, A, ?) matching Basalt Announcements
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );
      if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === '?') {
        e.preventDefault();
        setKeysOpen(true);
      } else if ((e.key === 'c' || e.key === 'C') && canManage && !composeOpen) {
        e.preventDefault();
        openCreateComposer();
      } else if ((e.key === 'e' || e.key === 'E') && canManage && activeDetailPost && !activeDetailPost.isPlatform) {
        e.preventDefault();
        openEditComposer(activeDetailPost);
      } else if ((e.key === 'p' || e.key === 'P') && canManage && activeDetailPost && !activeDetailPost.isPlatform) {
        e.preventDefault();
        void togglePin(activeDetailPost);
      } else if ((e.key === 'a' || e.key === 'A') && canManage && activeDetailPost && !activeDetailPost.isPlatform) {
        e.preventDefault();
        void toggleArchive(activeDetailPost);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canManage, composeOpen, activeDetailPost, openCreateComposer, openEditComposer, togglePin, toggleArchive]);

  const applyMarkdownFormat = (fmt: 'bold' | 'italic' | 'list' | 'link') => {
    const el = bodyTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? formBody.length;
    const end = el.selectionEnd ?? formBody.length;
    const selected = formBody.slice(start, end);

    let replacement = '';
    if (fmt === 'bold') replacement = `**${selected || 'bold text'}**`;
    else if (fmt === 'italic') replacement = `_${selected || 'italic text'}_`;
    else if (fmt === 'list') replacement = `\n- ${selected || 'List item'}`;
    else replacement = `[${selected || 'Open page'}](/bliss/inbox)`;

    const next = formBody.slice(0, start) + replacement + formBody.slice(end);
    setFormBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + replacement.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleSaveComposer = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!formTitle.trim()) {
      showAlert('Give the post a title.', { variant: 'error' });
      return;
    }
    if (formAudience === 'teams' && formTeams.length === 0) {
      showAlert('Pick at least one team.', { variant: 'error' });
      return;
    }
    let scheduledIso: string | null = null;
    if (formWhen === 'later') {
      if (!formScheduleDate) {
        showAlert('Pick a schedule date.', { variant: 'error' });
        return;
      }
      const dt = new Date(`${formScheduleDate}T${formScheduleTime || '09:00'}:00`);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        showAlert('Pick a schedule date and time after now.', { variant: 'error' });
        return;
      }
      scheduledIso = dt.toISOString();
    }

    setSavingPost(true);
    try {
      if (editingId) {
        await apiFetch(`/v1/announcements/posts/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: formTitle.trim(),
            body: formBody.trim() || null,
            link: formLink.trim() || null,
            badge: formBadge,
            status: formWhen === 'draft' ? 'draft' : 'live',
            scheduledAt: scheduledIso,
            audience: formAudience,
            teams: formAudience === 'teams' ? formTeams : [],
            customerSegments: formAudience === 'customers' ? formSegments : [],
            pinned: formPinned,
            requireAck: formRequireAck,
            allowComments: formAllowComments,
            showInTicker: formShowTicker,
          }),
        });
        showAlert('Saved changes to announcement.', { variant: 'success' });
      } else {
        await apiFetch('/v1/announcements/posts', {
          method: 'POST',
          body: JSON.stringify({
            title: formTitle.trim(),
            body: formBody.trim() || null,
            link: formLink.trim() || null,
            badge: formBadge,
            when: formWhen,
            scheduledAt: scheduledIso,
            audience: formAudience,
            teams: formAudience === 'teams' ? formTeams : [],
            customerSegments: formAudience === 'customers' ? formSegments : [],
            pinned: formPinned,
            requireAck: formRequireAck,
            allowComments: formAllowComments,
            showInTicker: formShowTicker,
          }),
        });
        showAlert(
          formWhen === 'draft'
            ? 'Saved draft announcement.'
            : formWhen === 'later'
              ? 'Scheduled announcement.'
              : 'Published announcement.',
          { variant: 'success' },
        );
      }
      setComposeOpen(false);
      await loadFeed(true);
    } catch (err: any) {
      showAlert(err?.message || 'Could not save announcement.', { variant: 'error' });
    } finally {
      setSavingPost(false);
    }
  };

  const handleAcknowledge = async (post: BlissAnnouncement) => {
    setAckingId(post.id);
    try {
      await apiFetch(`/v1/announcements/${post.id}/acknowledge`, { method: 'POST' });
      await loadFeed(true);
      showAlert('Confirmed that you have read this announcement.', { variant: 'success' });
    } catch (err: any) {
      showAlert(err?.message || 'Could not record confirmation.', { variant: 'error' });
    } finally {
      setAckingId(null);
    }
  };

  const handlePostComment = async (post: BlissAnnouncement) => {
    if (!commentText.trim()) return;
    setSendingComment(true);
    try {
      await apiFetch(`/v1/announcements/${post.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentText.trim() }),
      });
      setCommentText('');
      await loadFeed(true);
    } catch (err: any) {
      showAlert(err?.message || 'Could not send comment.', { variant: 'error' });
    } finally {
      setSendingComment(false);
    }
  };

  const handleDeleteComment = async (post: BlissAnnouncement, commentId: string) => {
    try {
      await apiFetch(`/v1/announcements/${post.id}/comments/${commentId}`, { method: 'DELETE' });
      await loadFeed(true);
    } catch (err: any) {
      showAlert(err?.message || 'Could not delete comment.', { variant: 'error' });
    }
  };

  // Hold-to-delete handlers (1000ms hold)
  const stopHoldDelete = () => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  };

  const executeDelete = async (target: BlissAnnouncement) => {
    stopHoldDelete();
    try {
      await apiFetch(`/v1/announcements/posts/${target.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      if (drawerPostId === target.id) setDrawerPostId(null);
      if (routePostId === target.id) navigate('/bliss/announcements');
      await loadFeed(true);
      showAlert('Deleted announcement.', { variant: 'success' });
    } catch (err: any) {
      showAlert(err?.message || 'Could not delete announcement.', { variant: 'error' });
    }
  };

  const startHoldDelete = () => {
    if (!deleteTarget || holdTimerRef.current !== null) return;
    const started = Date.now();
    const duration = 950;
    holdTimerRef.current = window.setInterval(() => {
      const pct = Math.min(100, ((Date.now() - started) / duration) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        void executeDelete(deleteTarget);
      }
    }, 30);
  };

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return posts.filter(p => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (audienceFilter === 'staff' && p.audience === 'customers') return false;
      if (audienceFilter === 'customers' && p.audience !== 'customers') return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.badge.toLowerCase().includes(q) ||
        p.author_name.toLowerCase().includes(q)
      );
    });
  }, [posts, statusFilter, audienceFilter, search]);

  const visibleRows = showAllRows ? filteredPosts : filteredPosts.slice(0, 12);

  const renderAudienceLabel = (p: BlissAnnouncement) => {
    if (p.audience === 'customers') {
      return p.customerSegments.length > 0 ? `Customers · ${p.customerSegments[0]}` : 'Customers';
    }
    if (p.audience === 'teams') {
      return p.teams.length > 0 ? p.teams.join(', ') : 'Selected teams';
    }
    return 'All staff';
  };

  const renderPostDetailContent = (post: BlissAnnouncement, isFullPage: boolean) => {
    const st = STATUS_BADGE[post.status];
    const readShare = Math.min(100, Math.round((post.readCount / Math.max(1, post.reachCount)) * 100));

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {post.pinned && <Badge variant="brand"><Icon name="pin" size={11} /> Pinned</Badge>}
          <Badge variant={st.variant}>{st.label}</Badge>
          <Badge variant="gray">{post.badge}</Badge>
          {post.isPlatform && <Badge variant="info">Platform-wide</Badge>}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div className="ba-author-chip">
            {post.created_by && !post.isPlatform ? (
              <PersonAvatar userId={post.created_by} name={post.author_name} size={28} />
            ) : (
              <PersonAvatar name={post.author_name} size={28} />
            )}
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{post.author_name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink3)' }}>
                {post.status === 'scheduled' ? `Scheduled for ${fmtDateTime(post.starts_at)}` : fmtDateTime(post.starts_at)}
                {' · '}
                {renderAudienceLabel(post)}
              </div>
            </div>
          </div>

          {canManage && !post.isPlatform && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Button variant="outline" size="xs" type="button" onClick={() => void togglePin(post)}>
                <Icon name="pin" size={12} />
                {post.pinned ? 'Unpin' : 'Pin'}
              </Button>
              <Button variant="outline" size="xs" type="button" onClick={() => openEditComposer(post)}>
                <Icon name="edit" size={12} />
                Edit
              </Button>
              <Button variant="outline" size="xs" type="button" onClick={() => openEditComposer(post, true)}>
                <Icon name="copy" size={12} />
                Duplicate
              </Button>
              <Button variant="outline" size="xs" type="button" onClick={() => void toggleArchive(post)}>
                <Icon name="archive" size={12} />
                {post.status === 'archived' ? 'Restore' : 'Archive'}
              </Button>
              <Button variant="destructive" size="xs" type="button" onClick={() => setDeleteTarget(post)}>
                <Icon name="trash" size={12} />
                Delete
              </Button>
            </div>
          )}
        </div>

        <SectionCard collapsible={false}>
          <FormattedPostBody body={post.body} />
          {post.link && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <Link
                to={post.link}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--teal)', fontSize: 13, fontWeight: 700 }}
              >
                <span>Open linked page ({post.link})</span>
                <Icon name="arrowUpRight" size={13} />
              </Link>
            </div>
          )}
        </SectionCard>

        {/* Read Confirmation Box */}
        {post.requireAck && (
          <div className={`ba-ack-box ${post.ackedByMe ? 'is-done' : ''}`}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
                {post.ackedByMe ? 'You have confirmed reading this post' : 'Please confirm you have read this announcement'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink2)', marginTop: 2 }}>
                {post.ackCount} of {post.reachCount} recipients confirmed so far.
              </div>
            </div>
            {post.ackedByMe ? (
              <Badge variant="success">
                <Icon name="check" size={12} /> Confirmed
              </Badge>
            ) : (
              <Button
                size="sm"
                type="button"
                loading={ackingId === post.id}
                loadingText="Confirming…"
                onClick={() => void handleAcknowledge(post)}
              >
                <Icon name="checkCircle" size={14} />
                I have read this
              </Button>
            )}
          </div>
        )}

        {/* Read Receipt Summary (shown inline inside drawer; in full page it lives in the sidebar) */}
        {!isFullPage && (
          <SectionCard title={`Read by ${post.readCount} of ${post.reachCount} (${readShare}%)`} collapsible={false}>
            <div className="ba-read-bar" style={{ marginBottom: 12 }}>
              <div className="ba-read-fill" style={{ width: `${readShare}%` }} />
            </div>
            {post.readers.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Nobody has opened this post yet.</div>
            ) : (
              <div className="ba-readers-list">
                {post.readers.map(r => (
                  <div key={r.userId} className="ba-reader-row">
                    <span className="ba-reader-who">
                      <PersonAvatar userId={r.userId} name={r.userName} size={22} />
                      <span>{r.userName}</span>
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink3)' }}>
                      {r.acked && <Badge variant="success">Confirmed</Badge>}
                      <span>{fmtShortDate(r.at)}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        )}

        {/* Team Comments */}
        {post.allowComments && (
          <SectionCard title={`Comments (${post.comments.length})`} collapsible={false}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {post.comments.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>No comments yet. Start the conversation below.</div>
              ) : (
                <div className="ba-comments-list">
                  {post.comments.map(c => (
                    <div key={c.id} className="ba-comment-item">
                      <PersonAvatar userId={c.userId} name={c.userName} size={26} />
                      <div className="ba-comment-body">
                        <div className="ba-comment-head">
                          <strong style={{ color: 'var(--ink)' }}>{c.userName}</strong>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink3)' }}>
                            <span>{fmtDateTime(c.createdAt)}</span>
                            {(canManage || c.userId === user?.id) && (
                              <Tip label="Delete comment">
                                <button
                                  type="button"
                                  aria-label="Delete comment"
                                  onClick={() => void handleDeleteComment(post, c.id)}
                                  style={{ border: 'none', background: 'transparent', color: 'var(--ink3)', cursor: 'pointer', padding: 2 }}
                                  data-ui-native-button=""
                                >
                                  <Icon name="trash" size={12} />
                                </button>
                              </Tip>
                            )}
                          </span>
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                          {c.body}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label htmlFor={`ba-comment-${post.id}`} className="sr-only">
                  Write a comment
                </label>
                <Textarea
                  id={`ba-comment-${post.id}`}
                  rows={2}
                  value={commentText}
                  onChange={e => setCommentText(e.target.value)}
                  placeholder="Write a comment for the team… (Ctrl+Enter to send)"
                  onKeyDown={e => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handlePostComment(post);
                    }
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    size="sm"
                    type="button"
                    loading={sendingComment}
                    loadingText="Sending…"
                    onClick={() => void handlePostComment(post)}
                  >
                    <Icon name="send" size={13} />
                    Post comment
                  </Button>
                </div>
              </div>
            </div>
          </SectionCard>
        )}
      </div>
    );
  };

  if (loading) return <PageLoading />;

  // ── Dedicated Full-Page Post View (/bliss/announcements/:id) ──
  if (routePostId) {
    const fullPost = posts.find(p => p.id === routePostId);
    if (!fullPost) {
      return (
        <div className="ba-page">
          <PageHeader
            crumbs={['Bliss', { label: 'Announcements', to: '/bliss/announcements' }, 'Not found']}
            titlePlain="Announcement"
            titleEm="details"
            backTo="/bliss/announcements"
            backLabel="All announcements"
          />
          <Banner variant="error">This announcement was not found or is no longer available.</Banner>
        </div>
      );
    }

    const readShare = Math.min(100, Math.round((fullPost.readCount / Math.max(1, fullPost.reachCount)) * 100));

    return (
      <div className="ba-page">
        <PageHeader
          crumbs={['Bliss', { label: 'Announcements', to: '/bliss/announcements' }, fullPost.badge]}
          titlePlain={fullPost.title.split(' ').slice(0, -1).join(' ')}
          titleEm={fullPost.title.split(' ').slice(-1)[0] || fullPost.title}
          backTo="/bliss/announcements"
          backLabel="All announcements"
        />

        <div className="detail-layout">
          <div className="detail-main">{renderPostDetailContent(fullPost, true)}</div>
          <aside className="detail-sidebar">
            <SectionCard title="Delivery & Reach" collapsible={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="ba-read-top">
                  <span style={{ color: 'var(--ink2)', fontWeight: 600 }}>Read progress</span>
                  <strong style={{ color: 'var(--ink)' }}>
                    {fullPost.readCount} / {fullPost.reachCount} ({readShare}%)
                  </strong>
                </div>
                <div className="ba-read-bar">
                  <div className="ba-read-fill" style={{ width: `${readShare}%` }} />
                </div>
                {fullPost.requireAck && (
                  <div style={{ fontSize: 12, color: 'var(--ink2)' }}>
                    Confirmed: <strong>{fullPost.ackCount}</strong> of {fullPost.reachCount}
                  </div>
                )}
              </div>
            </SectionCard>

            <SectionCard title={`Readers (${fullPost.readers.length})`} collapsible={false}>
              {fullPost.readers.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>No readers recorded yet.</div>
              ) : (
                <div className="ba-readers-list">
                  {fullPost.readers.map(r => (
                    <div key={r.userId} className="ba-reader-row">
                      <span className="ba-reader-who">
                        <PersonAvatar userId={r.userId} name={r.userName} size={22} />
                        <span>{r.userName}</span>
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink3)' }}>
                        {r.acked && <Badge variant="success">Confirmed</Badge>}
                        <span>{fmtShortDate(r.at)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="ba-page">
      <PageHeader
        crumbs={['Bliss', 'Comms', 'Announcements']}
        titlePlain="Company"
        titleEm="announcements"
        subtitle="Company news and release notes, who sees each post, and who has read and confirmed it."
        actions={
          <>
            <Tip label="Keyboard shortcuts (?)">
              <Button
                variant="outline"
                size="icon"
                type="button"
                aria-label="Keyboard shortcuts"
                onClick={() => setKeysOpen(true)}
              >
                <Icon name="helpCircle" size={15} />
              </Button>
            </Tip>
            {canManage && (
              <Button size="sm" type="button" onClick={openCreateComposer}>
                <Icon name="edit" size={14} />
                New announcement
              </Button>
            )}
          </>
        }
      />

      {error && (
        <Banner variant="error" action={<Button size="xs" variant="outline" onClick={() => void loadFeed()}>Retry</Button>}>
          {error}
        </Banner>
      )}

      {/* ── Three Basalt Hero Figures (Live posts · Read by the team · Still to confirm) ── */}
      <MetricsRow
        cards={[
          {
            emphasis: 'primary',
            title: 'LIVE POSTS',
            value: String(stats.liveCount),
            sub1Label: 'PINNED',
            sub1Value: String(posts.filter(p => p.pinned && p.status === 'live').length),
            sub2Label: 'TOTAL',
            sub2Value: String(posts.length),
            barHighlight: 'var(--teal)',
          },
          {
            title: 'READ BY THE TEAM',
            value: `${stats.readPct}%`,
            sub1Label: 'STAFF REACH',
            sub1Value: String(stats.staffCount),
            sub2Label: 'CUSTOMERS',
            sub2Value: String(stats.customerCount),
            barHighlight: 'var(--green)',
          },
          {
            title: 'STILL TO CONFIRM',
            value: String(stats.stillToConfirm),
            sub1Label: 'NEEDS YOUR ACK',
            sub1Value: stats.stillToConfirm > 0 ? 'Action needed' : 'All confirmed',
            barHighlight: stats.stillToConfirm > 0 ? 'var(--gold)' : 'var(--teal)',
          },
        ]}
      />

      {/* ── Posts Card, Filters & Table ── */}
      <section aria-labelledby="ba-posts-heading" className="ba-posts-card">
        <div className="ba-posts-head">
          <div className="ba-posts-title-row">
            <h2 id="ba-posts-heading" className="ba-posts-title">Posts</h2>
            <p className="ba-posts-summary">
              {filteredPosts.length} {filteredPosts.length === 1 ? 'post' : 'posts'} · pinned first, then newest
            </p>
          </div>

          <div className="ba-toolbar">
            <div className="ba-search-wrap">
              <Icon name="search" size={14} className="ba-search-icon" />
              <label htmlFor="ba-search-input" className="sr-only">
                Search announcements
              </label>
              <Input
                ref={searchInputRef}
                id="ba-search-input"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search announcements"
                className="ba-search-input"
              />
              {!search && <span className="ba-search-kbd" aria-hidden="true">/</span>}
            </div>

            <div className="ba-toolbar-filters">
              <div className="ba-filter-select">
                <Select value={statusFilter} onValueChange={v => setStatusFilter(v as 'all' | AnnStatus)}>
                  <SelectTrigger aria-label="Filter by status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All posts</SelectItem>
                    <SelectItem value="live">Live</SelectItem>
                    <SelectItem value="scheduled">Scheduled</SelectItem>
                    {canManage && <SelectItem value="draft">Drafts</SelectItem>}
                    {canManage && <SelectItem value="archived">Archived</SelectItem>}
                  </SelectContent>
                </Select>
              </div>

              <div className="ba-filter-select">
                <Select value={audienceFilter} onValueChange={v => setAudienceFilter(v as 'any' | 'staff' | 'customers')}>
                  <SelectTrigger aria-label="Filter by audience">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any audience</SelectItem>
                    <SelectItem value="staff">The team</SelectItem>
                    <SelectItem value="customers">Customers</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>

        {filteredPosts.length === 0 ? (
          <div className="ds-empty-state">
            <div className="ds-empty-state-icon">
              <Icon name="volume2" size={24} />
            </div>
            <h3>{search || statusFilter !== 'all' || audienceFilter !== 'any' ? 'No matching announcements' : 'No announcements yet'}</h3>
            <p>
              {search || statusFilter !== 'all' || audienceFilter !== 'any'
                ? 'Clear your search or audience filters to view other posts.'
                : 'Share workspace news, operational advisories, or customer release notes and track who reads them.'}
            </p>
            {search || statusFilter !== 'all' || audienceFilter !== 'any' ? (
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setAudienceFilter('any');
                }}
              >
                Clear filters
              </Button>
            ) : (
              canManage && (
                <Button type="button" onClick={openCreateComposer}>
                  <Icon name="edit" size={14} />
                  New announcement
                </Button>
              )
            )}
          </div>
        ) : (
          <>
            <div className="ba-table-wrap">
              <table className="settings-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Post</th>
                    <th>Audience</th>
                    <th>Status</th>
                    <th>Read</th>
                    <th style={{ textAlign: 'right', width: 96 }}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map(post => {
                    const st = STATUS_BADGE[post.status];
                    const pct = Math.min(100, Math.round((post.readCount / Math.max(1, post.reachCount)) * 100));

                    return (
                      <tr
                        key={post.id}
                        className={`ba-row ${post.pinned ? 'is-pinned' : ''}`}
                        onClick={() => setDrawerPostId(post.id)}
                      >
                        <td>
                          <div className="ba-post-cell">
                            <div className="ba-post-badges">
                              {!post.readByMe && post.status === 'live' && (
                                <span className="ba-unread-dot" title="Unread" />
                              )}
                              {post.pinned && (
                                <Badge variant="brand">
                                  <Icon name="pin" size={11} /> Pinned
                                </Badge>
                              )}
                              <Badge variant="gray">{post.badge}</Badge>
                              {post.requireAck && !post.ackedByMe && post.status === 'live' && (
                                <Badge variant="warning">Confirm read</Badge>
                              )}
                              {post.requireAck && post.ackedByMe && (
                                <Badge variant="success">Confirmed</Badge>
                              )}
                            </div>

                            <span className="ba-post-title">{post.title}</span>
                            {post.body && <span className="ba-post-excerpt">{plainExcerpt(post.body)}</span>}

                            <div className="ba-post-meta">
                              <span className="ba-author-chip">
                                {post.created_by && !post.isPlatform ? (
                                  <PersonAvatar userId={post.created_by} name={post.author_name} size={18} />
                                ) : (
                                  <PersonAvatar name={post.author_name} size={18} />
                                )}
                                <span>{post.author_name}</span>
                              </span>
                              <span>· {fmtShortDate(post.starts_at)}</span>
                              {post.allowComments && post.comments.length > 0 && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  · <Icon name="chatBubble" size={12} /> {post.comments.length}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td style={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'var(--ink2)' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Icon
                              name={post.audience === 'customers' ? 'building' : post.audience === 'teams' ? 'gitBranch' : 'users'}
                              size={13}
                              color="var(--ink3)"
                            />
                            <span>{renderAudienceLabel(post)}</span>
                          </span>
                        </td>

                        <td style={{ whiteSpace: 'nowrap' }}>
                          <Badge variant={st.variant}>{st.label}</Badge>
                          {post.status === 'scheduled' && (
                            <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 3 }}>
                              {fmtShortDate(post.starts_at)}
                            </div>
                          )}
                        </td>

                        <td>
                          <div className="ba-read-cell">
                            <div className="ba-read-top">
                              <strong style={{ color: 'var(--ink)' }}>
                                {post.readCount}/{post.reachCount}
                              </strong>
                              <span style={{ color: 'var(--ink3)' }}>{pct}%</span>
                            </div>
                            <div className="ba-read-bar">
                              <div className="ba-read-fill" style={{ width: `${pct}%` }} />
                            </div>
                            {post.requireAck && (
                              <span style={{ fontSize: 11, color: 'var(--ink3)' }}>
                                {post.ackCount} confirmed
                              </span>
                            )}
                          </div>
                        </td>

                        <td style={{ textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                          <div className="ba-row-actions">
                            <Tip label={`Quick view ${post.title}`}>
                              <Button
                                variant="ghost"
                                size="icon"
                                type="button"
                                aria-label={`Quick view ${post.title}`}
                                onClick={() => setDrawerPostId(post.id)}
                              >
                                <Icon name="sidebar" size={15} />
                              </Button>
                            </Tip>

                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  type="button"
                                  aria-label={`Actions for ${post.title}`}
                                >
                                  <Icon name="moreHorizontal" size={15} />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => navigate(`/bliss/announcements/${post.id}`)}>
                                  <Icon name="maximize" size={14} />
                                  <span>Open full page</span>
                                </DropdownMenuItem>
                                {canManage && !post.isPlatform && (
                                  <>
                                    <DropdownMenuItem onClick={() => void togglePin(post)}>
                                      <Icon name="pin" size={14} />
                                      <span>{post.pinned ? 'Unpin post' : 'Pin to top'}</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => openEditComposer(post)}>
                                      <Icon name="edit" size={14} />
                                      <span>Edit post</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => openEditComposer(post, true)}>
                                      <Icon name="copy" size={14} />
                                      <span>Duplicate</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => void toggleArchive(post)}>
                                      <Icon name="archive" size={14} />
                                      <span>{post.status === 'archived' ? 'Restore to live' : 'Archive post'}</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      onClick={() => setDeleteTarget(post)}
                                      style={{ color: 'var(--red)' }}
                                    >
                                      <Icon name="trash" size={14} color="var(--red)" />
                                      <span>Delete post…</span>
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredPosts.length > 12 && (
              <footer className="ba-card-foot">
                <span>
                  Showing {visibleRows.length} of {filteredPosts.length} posts
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setShowAllRows(s => !s)}
                >
                  {showAllRows ? 'Show fewer' : 'Show all'}
                </Button>
              </footer>
            )}
          </>
        )}
      </section>

      {/* ── Quick-View Side Drawer (Sheet) ── */}
      <Sheet open={Boolean(drawerPostId)} onOpenChange={open => { if (!open) setDrawerPostId(null); }}>
        <SheetContent side="right" className="sm:max-w-xl overflow-y-auto">
          {drawerPostId && activeDetailPost && (
            <>
              <SheetHeader style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingRight: 28 }}>
                  <SheetTitle style={{ fontSize: 18, lineHeight: 1.3 }}>
                    {activeDetailPost.title}
                  </SheetTitle>
                  <Button
                    size="xs"
                    variant="outline"
                    type="button"
                    onClick={() => {
                      const target = activeDetailPost.id;
                      setDrawerPostId(null);
                      navigate(`/bliss/announcements/${target}`);
                    }}
                  >
                    <Icon name="maximize" size={12} />
                    Open full page
                  </Button>
                </div>
                <SheetDescription className="sr-only">
                  Announcement message, read receipts, confirmation status and comments.
                </SheetDescription>
              </SheetHeader>

              {renderPostDetailContent(activeDetailPost, false)}
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* ── New / Edit / Duplicate Composer Modal ── */}
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit announcement' : 'New announcement'}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <form
              id="ba-compose-form"
              className="ba-compose-stack"
              onSubmit={e => void handleSaveComposer(e)}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveComposer();
                }
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 160px', gap: 12 }}>
                <div>
                  <label htmlFor="ba-form-title" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                    Title *
                  </label>
                  <Input
                    id="ba-form-title"
                    value={formTitle}
                    maxLength={80}
                    onChange={e => setFormTitle(e.target.value)}
                    placeholder="e.g. Friday customs cut-off & release window"
                    required
                  />
                  <div className="ba-field-note">
                    A few words reads best. {formTitle.length} of 80 characters.
                  </div>
                </div>

                <div>
                  <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                    Label badge
                  </span>
                  <Select value={formBadge} onValueChange={setFormBadge}>
                    <SelectTrigger aria-label="Label badge">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BADGE_PRESETS.map(b => (
                        <SelectItem key={b} value={b}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Audience Picker */}
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                  Who should see it
                </div>
                <div className="ba-aud-choices" role="radiogroup" aria-label="Who should see it">
                  {([
                    ['all', 'All staff', 'users'],
                    ['teams', 'Some teams', 'gitBranch'],
                    ['customers', 'Customers', 'building'],
                  ] as const).map(([val, lbl, ic]) => (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={formAudience === val}
                      onClick={() => setFormAudience(val)}
                      className={`ba-aud-btn ${formAudience === val ? 'is-selected' : ''}`}
                      data-ui-native-button=""
                    >
                      <Icon name={ic} size={15} />
                      <span>{lbl}</span>
                    </button>
                  ))}
                </div>

                {formAudience === 'teams' && (
                  <div className="ba-tag-picks" role="group" aria-label="Select teams">
                    {WORKSPACE_TEAMS.map(team => {
                      const active = formTeams.includes(team);
                      return (
                        <button
                          key={team}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setFormTeams(prev =>
                              prev.includes(team) ? prev.filter(x => x !== team) : [...prev, team],
                            )
                          }
                          className={`ba-tag-pill ${active ? 'is-selected' : ''}`}
                          data-ui-native-button=""
                        >
                          {team}
                        </button>
                      );
                    })}
                  </div>
                )}

                {formAudience === 'customers' && (
                  <div className="ba-tag-picks" role="group" aria-label="Select customer segments">
                    {CUSTOMER_SEGMENTS.map(seg => {
                      const active = formSegments.includes(seg);
                      return (
                        <button
                          key={seg}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setFormSegments(prev =>
                              prev.includes(seg) ? prev.filter(x => x !== seg) : [...prev, seg],
                            )
                          }
                          className={`ba-tag-pill ${active ? 'is-selected' : ''}`}
                          data-ui-native-button=""
                        >
                          {seg}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="ba-field-note" aria-live="polite">
                  {formAudience === 'all' && `Reaches all ${stats.staffCount} active staff members in this workspace.`}
                  {formAudience === 'teams' && `Targeted to ${formTeams.length} team${formTeams.length === 1 ? '' : 's'}.`}
                  {formAudience === 'customers' && `Visible to customer accounts (${stats.customerCount} registered in CRM).`}
                </div>
              </div>

              {/* Message with Markdown Toolbar */}
              <div>
                <label htmlFor="ba-form-body" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                  Message
                </label>
                <div className="ba-editor-box">
                  <div className="ba-editor-toolbar" role="toolbar" aria-label="Formatting">
                    <Tip label="Bold (**text**)">
                      <button
                        type="button"
                        aria-label="Bold"
                        className="ba-editor-fmt-btn"
                        onClick={() => applyMarkdownFormat('bold')}
                        data-ui-native-button=""
                      >
                        <Bold size={14} aria-hidden="true" />
                      </button>
                    </Tip>
                    <Tip label="Italic (_text_)">
                      <button
                        type="button"
                        aria-label="Italic"
                        className="ba-editor-fmt-btn"
                        onClick={() => applyMarkdownFormat('italic')}
                        data-ui-native-button=""
                      >
                        <Italic size={14} aria-hidden="true" />
                      </button>
                    </Tip>
                    <Tip label="Bulleted list (- item)">
                      <button
                        type="button"
                        aria-label="Bulleted list"
                        className="ba-editor-fmt-btn"
                        onClick={() => applyMarkdownFormat('list')}
                        data-ui-native-button=""
                      >
                        <List size={14} aria-hidden="true" />
                      </button>
                    </Tip>
                    <Tip label="Internal link ([text](/path))">
                      <button
                        type="button"
                        aria-label="Insert link"
                        className="ba-editor-fmt-btn"
                        onClick={() => applyMarkdownFormat('link')}
                        data-ui-native-button=""
                      >
                        <Link2 size={14} aria-hidden="true" />
                      </button>
                    </Tip>
                  </div>
                  <Textarea
                    ref={bodyTextareaRef}
                    id="ba-form-body"
                    rows={5}
                    value={formBody}
                    onChange={e => setFormBody(e.target.value)}
                    placeholder="Write the announcement… Supports **bold**, _italic_, '- ' bullet lists, and [label](/path) links."
                    className="border-0 rounded-none focus-visible:ring-0"
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                    When
                  </div>
                  <div className="ba-when-group" role="radiogroup" aria-label="Publish timing">
                    {([
                      ['now', 'Publish now'],
                      ['later', 'Schedule'],
                      ['draft', 'Save as draft'],
                    ] as const).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        role="radio"
                        aria-checked={formWhen === val}
                        onClick={() => setFormWhen(val)}
                        className={`ba-when-btn ${formWhen === val ? 'is-active' : ''}`}
                        data-ui-native-button=""
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="ba-form-link" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                    Linked app path (optional)
                  </label>
                  <Input
                    id="ba-form-link"
                    value={formLink}
                    onChange={e => setFormLink(e.target.value)}
                    placeholder="e.g. /bliss/inbox or /clearos/ops"
                  />
                </div>
              </div>

              {formWhen === 'later' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: 12, padding: 12, borderRadius: 'var(--r-sm)', background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  <div>
                    <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                      Schedule date
                    </span>
                    <DatePicker
                      date={parseDateOnly(formScheduleDate)}
                      onChange={d => setFormScheduleDate(toDateOnlyString(d))}
                      aria-label="Schedule date"
                    />
                  </div>
                  <div>
                    <label htmlFor="ba-form-time" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                      Time
                    </label>
                    <Input
                      id="ba-form-time"
                      type="time"
                      value={formScheduleTime}
                      onChange={e => setFormScheduleTime(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* Options (Hudumika canonical SwitchRow) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <SwitchRow
                  title="Ask readers to confirm they have read it"
                  description="Adds an “I have read this” button and tracks who pressed it."
                  checked={formRequireAck}
                  onCheckedChange={setFormRequireAck}
                />
                <SwitchRow
                  title="Pin to the top of the list"
                  description="Keeps this announcement above newer posts until unpinned."
                  checked={formPinned}
                  onCheckedChange={setFormPinned}
                />
                <SwitchRow
                  title="Let the team comment"
                  description="Allows workspace members to reply inside the announcement thread."
                  checked={formAllowComments}
                  onCheckedChange={setFormAllowComments}
                />
                <SwitchRow
                  title="Show in workspace header ticker"
                  description="Rotates this live announcement in the top HeaderPill across apps."
                  checked={formShowTicker}
                  onCheckedChange={setFormShowTicker}
                />
              </div>
            </form>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setComposeOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="ba-compose-form"
              loading={savingPost}
              loadingText="Saving…"
            >
              <Icon name={formWhen === 'draft' ? 'save' : 'send'} size={14} />
              {editingId
                ? 'Save changes'
                : formWhen === 'draft'
                  ? 'Save draft'
                  : formWhen === 'later'
                    ? 'Schedule post'
                    : 'Publish now'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Hold-to-Delete Confirmation Dialog ── */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={open => { if (!open) { stopHoldDelete(); setDeleteTarget(null); } }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete this post?</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p style={{ fontSize: 13.5, color: 'var(--ink2)', lineHeight: 1.55, margin: '0 0 12px' }}>
              <strong>{deleteTarget?.title}</strong> disappears from every feed, along with its comments and read history.
            </p>
            <p style={{ fontSize: 12, color: 'var(--ink3)', margin: 0 }}>
              Hold the delete button below to confirm, or archive the post instead if you might want it back.
            </p>
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              type="button"
              onClick={() => { stopHoldDelete(); setDeleteTarget(null); }}
            >
              Keep it
            </Button>
            <button
              type="button"
              className="ba-hold-btn"
              onMouseDown={startHoldDelete}
              onMouseUp={stopHoldDelete}
              onMouseLeave={stopHoldDelete}
              onTouchStart={startHoldDelete}
              onTouchEnd={stopHoldDelete}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') startHoldDelete(); }}
              onKeyUp={stopHoldDelete}
              data-ui-native-button=""
            >
              <span
                className="ba-hold-fill"
                style={{ width: `${holdProgress}%` }}
                aria-hidden="true"
              />
              <Icon name="trash" size={14} />
              <span style={{ position: 'relative' }}>
                {holdProgress > 0 ? 'Keep holding…' : 'Hold to delete'}
              </span>
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Keyboard Shortcuts Dialog (?) ── */}
      <Dialog open={keysOpen} onOpenChange={setKeysOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p style={{ fontSize: 12.5, color: 'var(--ink3)', margin: '0 0 12px' }}>
              Available anywhere on Announcements except while typing in a field.
            </p>
            <div className="ba-keys-list">
              {[
                ['/', 'Jump to the search box'],
                ['C', 'Write a new announcement'],
                ['E', 'Edit the open post'],
                ['P', 'Pin or unpin the open post'],
                ['A', 'Archive or restore the open post'],
                ['Ctrl + Enter', 'Send a comment, or save in the composer'],
                ['Esc', 'Close the open drawer or dialog'],
                ['?', 'Open this shortcuts list'],
              ].map(([keyLabel, desc]) => (
                <div key={keyLabel} className="ba-keys-row">
                  <span style={{ color: 'var(--ink2)' }}>{desc}</span>
                  <kbd className="ba-kbd">{keyLabel}</kbd>
                </div>
              ))}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setKeysOpen(false)}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
