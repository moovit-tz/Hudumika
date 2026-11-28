/**
 * SEAL page kit: the few layout pieces every SEAL page is built from, so the
 * whole app shares one structure. Everything here sits on components/ui
 * (Card, Badge) and the shared layout classes in index.css (detail-layout,
 * sidebar-card, ds-empty-state); styling lives in Seal.css under .sk-*.
 *
 * Page anatomy:
 *   <SealPage>
 *     <PageHeader …/>            title, crumbs, page actions
 *     <MetricsRow …/>            optional, only real figures
 *     <SealSection …>            one card per task; tables go in flush sections
 *   </SealPage>
 * Detail pages: <SealDetail main={…} side={…} /> with <SealSideCard> panels.
 */
import React from 'react';
import { Card } from '../../components/ui/card.js';
import { Badge } from '../../components/ui/badge.js';
import { Icon, type IconName } from '../../components/Icon.js';
import '../Seal.css';

export function SealPage({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`seal-page sk-page${className ? ` ${className}` : ''}`}>{children}</div>;
}

/** A titled card for one task or topic. `flush` drops body padding for tables and lists. */
export function SealSection({ title, description, actions, children, flush, id, className }: {
  title?: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode;
  children: React.ReactNode; flush?: boolean; id?: string; className?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <Card className={`sk-section${className ? ` ${className}` : ''}`} id={id} aria-labelledby={title ? headingId : undefined} role={title ? 'region' : undefined}>
      {(title || actions) && (
        <div className="sk-section-head">
          <div className="sk-section-titles">
            {title && <h2 className="sk-section-title" id={headingId}>{title}</h2>}
            {description && <p className="sk-section-desc">{description}</p>}
          </div>
          {actions && <div className="sk-section-actions">{actions}</div>}
        </div>
      )}
      <div className={flush ? 'sk-section-body sk-flush' : 'sk-section-body'}>{children}</div>
    </Card>
  );
}

/** Two-column record page: main content left, sticky facts/timeline right (stacks under 960px). */
export function SealDetail({ main, side }: { main: React.ReactNode; side: React.ReactNode }) {
  return (
    <div className="detail-layout sk-detail">
      <div className="detail-main">{main}</div>
      <aside className="detail-sidebar">{side}</aside>
    </div>
  );
}

export function SealSideCard({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="sidebar-card">
      <div className="sidebar-card-title sk-side-title"><h2>{title}</h2>{actions}</div>
      <div className="sidebar-card-body">{children}</div>
    </div>
  );
}

/** Label/value facts. Use inside a section or side card. */
export function SealFacts({ items, columns, hideEmpty }: {
  items: { label: string; value: React.ReactNode; sub?: React.ReactNode; hidden?: boolean }[];
  columns?: 1 | 2 | 3 | 4;
  /** Leave out facts with no value instead of showing a dash. */
  hideEmpty?: boolean;
}) {
  const empty = (v: React.ReactNode) => v === null || v === undefined || v === '';
  const shown = items.filter(i => !i.hidden && !(hideEmpty && empty(i.value)));
  if (!shown.length) return <p className="sk-sub">Nothing recorded yet.</p>;
  return (
    <dl className="sk-facts" data-cols={columns ?? 3}>
      {shown.map(i => (
        <div key={i.label} className="sk-fact">
          <dt>{i.label}</dt>
          <dd>{i.value === null || i.value === undefined || i.value === '' ? <span className="sk-muted">—</span> : i.value}{i.sub && <span className="sk-fact-sub">{i.sub}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A form field with a real associated label, an optional hint and error. */
export function SealField({ label, htmlFor, hint, error, required, children, wide }: {
  label: string; htmlFor?: string; hint?: React.ReactNode; error?: string | null; required?: boolean; children: React.ReactNode; wide?: boolean;
}) {
  const LabelTag = htmlFor ? 'label' : 'span';
  return (
    <div className={`sk-field${wide ? ' sk-field-wide' : ''}`}>
      <LabelTag className="sk-label" {...(htmlFor ? { htmlFor } : {})}>{label}{required && <span aria-hidden="true" className="sk-req"> *</span>}</LabelTag>
      {children}
      {error ? <p className="sk-error" role="alert">{error}</p> : hint ? <p className="sk-hint">{hint}</p> : null}
    </div>
  );
}

export function SealFormGrid({ children, columns }: { children: React.ReactNode; columns?: 2 | 3 | 4 }) {
  return <div className="sk-form-grid" data-cols={columns ?? 3}>{children}</div>;
}

/** Right-aligned form actions (Cancel, Save). */
export function SealFormActions({ children }: { children: React.ReactNode }) {
  return <div className="sk-form-actions">{children}</div>;
}

export function SealEmpty({ icon = 'package', title, message, action, compact }: {
  icon?: IconName; title: string; message?: React.ReactNode; action?: React.ReactNode; compact?: boolean;
}) {
  return (
    <div className={`ds-empty-state${compact ? ' sk-empty-compact' : ''}`}>
      <div className="ds-empty-state-icon"><Icon name={icon} size={24} /></div>
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {action}
    </div>
  );
}

/** A short inline notice inside a section (not a page banner). */
export function SealNote({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'error' | 'success'; children: React.ReactNode }) {
  const icon: IconName = tone === 'error' || tone === 'warning' ? 'alertTriangle' : tone === 'success' ? 'checkCircle' : 'info';
  return <div className={`sk-note sk-note-${tone}`} role={tone === 'error' ? 'alert' : undefined}><Icon name={icon} size={15} /><div>{children}</div></div>;
}

/** Inline row of small controls (filters, quick actions) that wraps on phones. */
export function SealToolbar({ children, end }: { children?: React.ReactNode; end?: React.ReactNode }) {
  return <div className="sk-toolbar"><div className="sk-toolbar-start">{children}</div>{end && <div className="sk-toolbar-end">{end}</div>}</div>;
}

type Tone = 'brand' | 'success' | 'warning' | 'error' | 'info' | 'gray';
const STATUS_TONE: Record<string, Tone> = {
  // generic lifecycle
  active: 'success', inactive: 'gray', draft: 'gray', pending: 'warning', open: 'info', closed: 'gray', cancelled: 'gray', canceled: 'gray',
  completed: 'success', complete: 'success', done: 'success', failed: 'error', error: 'error', rejected: 'error', approved: 'success',
  scheduled: 'info', in_progress: 'brand', planned: 'info', accepted: 'brand', aborted: 'gray', expired: 'error', overdue: 'error', due: 'warning',
  posted: 'success', issued: 'info', paid: 'success', void: 'gray', submitted: 'info', released: 'success', received: 'success', dispatched: 'success',
  // consignments and containers
  expected: 'gray', arrived: 'info', in_yard: 'brand', devanning: 'warning', devanned: 'success', gated_out: 'gray', checked_in: 'brand', no_show: 'error',
  // customs statuses
  foreign_duty_suspended: 'warning', foreign_duty_paid: 'success', domestic: 'gray', transit: 'info', export_declared: 'info', exported: 'success',
  seized: 'error', abandoned: 'error', destroyed: 'gray', temporary_admission: 'info', inward_processing: 'info',
  // tasks and maintenance
  todo: 'gray', blocked: 'error', available: 'success', in_use: 'brand', maintenance: 'warning', out_of_service: 'error',
  raised: 'warning', investigating: 'info', resolved: 'success', selected: 'warning', waived: 'gray', urgent: 'error', normal: 'gray',
};

export function sealTone(status?: string | null): Tone {
  return STATUS_TONE[String(status ?? '').toLowerCase()] ?? 'gray';
}

export function sealStatusLabel(status?: string | null): string {
  const s = String(status ?? '').replace(/_/g, ' ').toLowerCase().trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Unknown';
}

/** Status pill with a consistent colour for the same status everywhere in SEAL. */
export function SealStatus({ status, label, tone }: { status?: string | null; label?: string; tone?: Tone }) {
  return <Badge variant={tone ?? sealTone(status)}>{label ?? sealStatusLabel(status)}</Badge>;
}

/** Number with its unit, tabular, never truncated. */
export function SealQty({ value, uom, strong }: { value: number | string | null | undefined; uom?: string | null; strong?: boolean }) {
  const n = Number(value ?? 0);
  return <span className={`sk-qty${strong ? ' sk-strong' : ''}`}>{Number.isFinite(n) ? n.toLocaleString() : String(value)}{uom ? <span className="sk-unit"> {uom}</span> : null}</span>;
}

export function sealDate(v?: string | Date | null, withTime = false): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return withTime ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : d.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export function sealMoney(amount: number | string | null | undefined, currency?: string | null): string {
  const n = Number(amount ?? 0);
  return `${currency ? `${currency} ` : ''}${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
