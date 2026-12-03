import React, { useState, useEffect, useRef, useCallback } from 'react';
import { usePageSEO } from '../hooks/usePageSEO.js';
import { useNavigate, useSearchParams, Link } from '../lib/router.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { useShipments } from '../hooks/useShipments.js';
import { useAuth } from '../hooks/useAuth.js';
import { apiFetch } from '../lib/api.js';
import { TableHeader } from '../components/TableHeader.js';
import { CustomerGroup } from '../components/CustomerGroup.js';
import { PaginationBar } from '../components/PaginationBar.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Popover, PopoverAnchor, PopoverContent } from '../components/ui/popover.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog.js';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuItem, DropdownMenuCheckboxItem,
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent,
} from '../components/ui/dropdown-menu.js';
import { AiExtractedCard } from '../components/AiExtractedCard.js';
import { showAlert } from '../lib/alert.js';
import { SkeletonPage } from '../components/ui/skeleton.js';
import type { ShipmentCase, ShipmentType } from '@hudumika/types';
import { CLEARANCE_STAGES, STAGE_LABELS } from '@hudumika/types';
import type { ClearanceStage } from '@hudumika/types';
import { Icon } from '../components/Icon.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { PageHeader } from '../components/PageHeader.js';
import '../components/ui/kanban-board.css';
import { useBrowserValue } from '../lib/hydration.js';
import {
  DECLARATION_STATUSES, LANES, LANE, STATUS_VARIANT, declMoney,
} from '../lib/declarationMeta.js';

/* ── @ Mention Officer Picker ─────────────────────────────────────────────── */
function OfficerMentionInput({
  officers,
  value,
  onChange,
}: {
  officers: any[];
  value: { id: string; name: string };
  onChange: (id: string, name: string) => void;
}) {
  const [query, setQuery]     = useState('');
  const [open, setOpen]       = useState(false);
  const inputRef              = useRef<HTMLInputElement>(null);

  const q = query.replace(/^@/, '').toLowerCase();
  const filtered = officers.filter(o =>
    !q || o.name.toLowerCase().includes(q) || (o.role || '').toLowerCase().includes(q)
  );

  const select = (o: any) => {
    onChange(o.user_id || o.id, o.name);
    setQuery('');
    setOpen(false);
  };

  const clear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('', '');
    setQuery('');
    setTimeout(() => inputRef.current?.focus(), 10);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          onClick={() => { setOpen(true); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
            border: `1px solid ${open ? 'var(--teal)' : 'var(--border)'}`,
            borderRadius: 'var(--r-sm)', background: 'var(--white)', cursor: 'text',
            boxShadow: open ? '0 0 0 2px var(--teal-l)' : 'none', transition: 'border-color .15s, box-shadow .15s',
            minHeight: 'var(--ctl-h-sm)',
          }}
        >
          {value.id ? (
            <>
              <PersonAvatar userId={value.id} name={value.name} size={22} />
              <span style={{ fontSize: 13, color: 'var(--ink)', flex: 1, fontWeight: 600 }}>{value.name}</span>
              <button type="button" onClick={clear} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink3)', fontSize: "var(--text-base)", padding: '0 2px', lineHeight: 1, flexShrink: 0 }} data-ui-native-button="">×</button>
            </>
          ) : (
            <input data-field-appearance="bare" data-ui-field="input"
              ref={inputRef}
              type="text"
              placeholder="Type @ to search staff…"
              value={query}
              onChange={e => { setQuery(e.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              style={{ border: 'none', outline: 'none', fontSize: "var(--text-base)", color: 'var(--ink)', background: 'transparent', flex: 1, fontFamily: 'var(--font)', padding: 0 }}
            />
          )}
        </div>
      </PopoverAnchor>

      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-1.5 max-h-[220px] overflow-y-auto" onOpenAutoFocus={e => e.preventDefault()} onCloseAutoFocus={e => e.preventDefault()}>
        {filtered.length === 0 ? (
          <div style={{ padding: '12px 14px', fontSize: 12, color: 'var(--ink3)' }}>No staff found</div>
        ) : filtered.slice(0, 8).map(o => (
          <button
            key={o.user_id || o.id}
            type="button"
            onClick={() => select(o)}
            className="rounded-lg hover:bg-accent hover:text-accent-foreground"
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: 'var(--ds-btn-py) 12px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font)', minHeight: 'var(--ctl-h)', boxSizing: 'border-box', lineHeight: 1.25}}
           data-ui-native-button="">
            <PersonAvatar userId={o.user_id || o.id} name={o.name} size={30} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{o.name}</div>
              <div style={{ fontSize: 11, color: 'var(--ink3)' }}>
                {(o.role || '').replace(/_/g, ' ')}{o.department ? ` · ${o.department}` : ''}
              </div>
            </div>
            <span style={{ fontSize: 10, color: 'var(--teal)', fontWeight: 700, background: 'var(--teal-l)', padding: '1px 7px', borderRadius: 'var(--badge-radius)', flexShrink: 0 }}>
              @{o.name.split(' ')[0].toLowerCase()}
            </span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

type Metric = 'active' | 'demurrage' | 'overdue' | 'sla' | 'delivered' | 'checked_in' | 'pending' | 'ontime' | 'month' | null;

/* Shipment type, for the "Filter by" menu. Was seven chips in the toolbar. */
const SHIPMENT_TYPES: { value: ShipmentType | 'ALL'; label: string }[] = [
  { value: 'ALL',     label: 'All types' },
  { value: 'SEA_FCL', label: 'Sea — FCL' },
  { value: 'SEA_LCL', label: 'Sea — LCL' },
  { value: 'AIR',     label: 'Air' },
  { value: 'ROAD',    label: 'Road' },
  { value: 'RAIL',    label: 'Rail' },
  { value: 'BULK',    label: 'Bulk' },
];

/* ── Stage colour for board columns — column order + label already carry
   "which stage", so this isn't a per-stage hue anymore, just two states:
   still in the customs process (brand teal) vs. released/completed (green). */
const STAGE_COLORS: Partial<Record<ClearanceStage, string>> = {
  DOCS_RECEIVED:      'var(--teal)', VALIDATION:   'var(--teal)', PERMITS:       'var(--teal)',
  ENTRY_PREP:         'var(--teal)', TANCIS_REG:   'var(--teal)', ASSESSMENT:    'var(--teal)',
  TAX_PAYMENT:        'var(--teal)', DO_APPLICATION:'var(--teal)', INSPECTION_BOOKING:'var(--teal)',
  INSPECTION:         'var(--teal)', GOV_REMARKS:  'var(--teal)', RELEASE:       'var(--green)',
  ICD_PAYMENT:        'var(--green)', GATE_PASS:    'var(--green)', TRANSPORT:     'var(--green)',
  DELIVERY:           'var(--green)', EMPTY_RETURN: 'var(--green)', INVOICING:     'var(--green)',
  CLOSED:             'var(--green)',
};

/* ── Risk label config (Trello-style) — only red (blocking/costly) and gold
   (actionable, not blocking) are used; keeps the board to 3 status colors
   (red/gold/green) plus the brand teal, instead of a distinct hue per risk.
   `variant` maps straight onto the shared `Badge` component's soft-tint
   variants (ui/badge.tsx) so risk chips render via the design system's
   status-pill primitive instead of a hand-rolled inline-styled <span>. */
const RISK_META: Record<string, { label: string; variant: 'error' | 'warning'; urgent: boolean }> = {
  SLA_BREACH:  { label: 'SLA Breach',   variant: 'error',   urgent: true },
  DEMURRAGE:   { label: 'Demurrage',    variant: 'error',   urgent: true },
  MISSING_DOC: { label: 'Missing Docs', variant: 'warning', urgent: false },
  CUSTOMS:     { label: 'Customs Hold', variant: 'error',   urgent: true },
};

const TYPE_SHORT: Record<string, string> = {
  SEA_FCL: 'FCL', SEA_LCL: 'LCL', AIR: 'AIR', ROAD: 'RD', RAIL: 'RAIL', BULK: 'BULK',
};

/* ── Enterprise Kanban Board ── fixed CLEARANCE_STAGES columns, drag-to-move. */
function KanbanBoard({ groups, refresh, sortBy }: { groups: any[], refresh: () => void, sortBy: 'urgency' | 'created' | 'eta' | 'days' }) {
  const navigate = useNavigate();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('shipment_id', id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(id);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setOverStage(null);
  };

  const handleDragOver = (e: React.DragEvent, stage: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (overStage !== stage) setOverStage(stage);
  };

  const handleDrop = async (e: React.DragEvent, newStage: string) => {
    e.preventDefault();
    setDraggingId(null);
    setOverStage(null);
    const id = e.dataTransfer.getData('shipment_id');
    if (!id) return;
    try {
      await apiFetch(`/v1/shipments/${id}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({ stage: newStage }),
      });
      refresh();
    } catch (err: any) {
      const message = err.message || 'Unknown error';
      // The backend's "Prerequisite not met: X, Y, Z" is a single comma-joined
      // sentence — break it into a scannable list instead of a wall of text.
      const prereqMatch = message.match(/^Prerequisite not met: (.+)$/);
      if (prereqMatch) {
        showAlert("This shipment can't move to that stage yet — the following are still required:", {
          title: 'Missing Prerequisites',
          // The API names prerequisites with the enum token it stores
          // ("PACKING_LIST document"). Shown verbatim that reads as a system
          // error rather than a thing to go and fetch, so the token is
          // humanised — never translated, only re-cased.
          items: prereqMatch[1]
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
            .map((s: string) => s.replace(/\b[A-Z][A-Z0-9_]{1,}\b/g, tok =>
              tok.length <= 3 ? tok                       // BL, DO, TIN stay as-is
                : tok.charAt(0) + tok.slice(1).toLowerCase().replace(/_/g, ' '))),
        });
      } else {
        showAlert('Failed to move shipment: ' + message);
      }
    }
  };

  // All ships from all customer groups, all shown on the legacy board.
  const allShips = [...groups.flatMap((g: any) =>
    (g.shipments || []).map((s: any) => ({
      ...s,
      _customer: g.customer.name,
      _customerId: g.customer.id,
      _avatarColor: g.customer.avatar_color || '#0b7264',
    }))
  )].sort((a: any, b: any) => {
    if (sortBy === 'urgency') {
      const score = (s: any) =>
        s.active_risk_types?.includes('DEMURRAGE') ? 3 :
        s.active_risk_types?.includes('SLA_BREACH') ? 2 : 1;
      return score(b) - score(a);
    }
    if (sortBy === 'created') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (sortBy === 'eta') {
      if (!a.eta) return 1;
      if (!b.eta) return -1;
      return new Date(a.eta).getTime() - new Date(b.eta).getTime();
    }
    if (sortBy === 'days') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return 0;
  });

  const columns = CLEARANCE_STAGES.map(st => ({ key: st, label: STAGE_LABELS[st] || st, color: STAGE_COLORS[st] || 'var(--teal)' }));

  const byStage = new Map<string, any[]>();
  for (const col of columns) byStage.set(col.key, []);
  for (const s of allShips) {
    const col = byStage.get(s.stage);
    if (col) col.push(s);
  }

  return (
    <div style={{ flex: 1, overflowX: 'auto', overflowY: 'hidden', padding: '14px 0 16px', display: 'flex', gap: 14, alignItems: 'flex-start' }}>
      {columns.map(col => {
        const ships = byStage.get(col.key) || [];
        const color = col.color;

        return (
          <div key={col.key}
            onDragOver={(e) => handleDragOver(e, col.key)}
            onDragLeave={() => setOverStage(cur => (cur === col.key ? null : cur))}
            onDrop={(e) => handleDrop(e, col.key)}
            className={`kb-column${overStage === col.key ? ' kb-column--over' : ''}`}
            style={{
            flexShrink: 0, width: 302,
            display: 'flex', flexDirection: 'column',
            maxHeight: '100%',
          }}>
            {/* ── Column header: ring icon + label + count pill ── */}
            <div style={{
              padding: '12px 18px 10px',
              flexShrink: 0,
              borderBottom: '1px solid var(--cos-column-border)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="kb-col-ring" style={{ color }} />
                <span className="kb-col-label">{col.label}</span>
                <span className="kb-col-count">{ships.length}</span>
              </div>
            </div>

            {/* ── Card list — horizontal padding keeps each card comfortably inset inside its column ── */}
            <div style={{ overflowY: 'auto', padding: '10px 16px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {ships.map((ship: any) => {
                const risks = (ship.active_risk_types || []) as string[];
                const urgent = risks.some(r => RISK_META[r]?.urgent);
                const createdDate = new Date(ship.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                const docCount = ship.document_count ?? 0;
                const msgCount = ship.message_count ?? 0;

                return (
                  <Link
                    key={ship.id}
                    to={`/clearos/clearance/${ship.id}`}
                    draggable
                    onDragStart={(e) => handleDragStart(e, ship.id)}
                    onDragEnd={handleDragEnd}
                    className={`kb-card${draggingId === ship.id ? ' kb-card--dragging' : ''}`}
                    style={{
                      display: 'block',
                      overflow: 'hidden',
                      fontFamily: 'var(--font)',
                      textDecoration: 'none',
                      color: 'inherit',
                      padding: '14px 18px',
                    }}
                  >
                    {/* Top line: flag (urgent only) + ref number + DG badge + type badge */}
                    <div className="kb-card-topline">
                      {urgent && <Icon name="flag" size={12} color="var(--red)" strokeWidth={2} />}
                      <span style={{ fontFamily: 'var(--font)', fontSize: 10.5, fontWeight: 700, color: 'var(--ink2)', letterSpacing: '0.01em' }}>
                        {ship.ref_number}
                      </span>
                      {ship.has_dangerous_goods && (
                        <span
                          title="Carries a dangerous-goods declaration"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 9, fontWeight: 700, color: 'var(--gold)', background: 'var(--gold-l)', borderRadius: 'var(--r-sm)', padding: '1px 5px', letterSpacing: '0.02em', flexShrink: 0 }}
                        >
                          <Icon name="alertTriangle" size={9} color="var(--gold)" /> DG
                        </span>
                      )}
                      <span style={{ marginLeft: 'auto', fontSize: 9.5, fontWeight: 700, color: 'var(--ink3)', background: 'var(--bg)', borderRadius: 'var(--r-sm)', padding: '1px 5px', letterSpacing: '0.04em' }}>
                        {TYPE_SHORT[ship.type as string] || ship.type}
                      </span>
                    </div>

                    {/* Title */}
                    <div className="kb-card-title">{ship.goods_desc}</div>

                    {/* Subtitle: customer name */}
                    <div className="kb-card-subtitle">{ship._customer}</div>

                    {/* Risk chips — shared Badge component (soft-tint variants),
                        not a hand-rolled inline-styled span. */}
                    {risks.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 9 }}>
                        {risks.map(r => {
                          const rm = RISK_META[r];
                          return (
                            <Badge key={r} variant={rm?.variant ?? 'gray'} className="px-1.5 py-0 text-[10px] font-bold leading-[1.6] tracking-[0.02em]">
                              {rm?.label ?? r}
                            </Badge>
                          );
                        })}
                      </div>
                    )}

                    {/* Meta row: date + attachments + comments + avatar */}
                    <div className="kb-card-meta">
                      <span className="kb-meta-item">
                        <Icon name="calendar" size={12} color="var(--ink3)" strokeWidth={1.75} />
                        {createdDate}
                      </span>
                      {docCount > 0 && (
                        <span className="kb-meta-item">
                          <Icon name="paperclip" size={12} color="var(--ink3)" strokeWidth={1.75} />
                          {docCount}
                        </span>
                      )}
                      {msgCount > 0 && (
                        <span className="kb-meta-item">
                          <Icon name="messageSquare" size={12} color="var(--ink3)" strokeWidth={1.75} />
                          {msgCount}
                        </span>
                      )}
                      <PersonAvatar userId={ship._customerId} kind="customers" name={ship._customer} size={26} title={ship._customer} />
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function fmt(n: number | undefined | null) {
  return (n ?? 0).toLocaleString();
}
export const CommandCenter: React.FC = () => {
  usePageSEO('Shipment Operations', 'Manage active shipments and operational work.');
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { user } = useAuth();
  const [urlParams] = useSearchParams();
  const [searchQuery, setSearchQuery]     = useState(() => urlParams.get('search') || '');
  const [selectedType, setSelectedType]   = useState<ShipmentType | 'ALL'>('ALL');
  const [showOnlyMyCases, setShowOnlyMyCases] = useState(false);
  const [selectedRiskOnly, setSelectedRiskOnly] = useState(false);

  const [selectedMetric, setSelectedMetric] = useState<Metric>(null);
  const [sortBy, setSortBy] = useState<'urgency' | 'created' | 'eta' | 'days'>('urgency');
  /**
   * Board is the default. Ops Command is a "what is stuck and who is on it"
   * screen, and the board answers that at a glance — a column per stage, with
   * the pile-ups visible as column height — where the list answers "find me
   * this one shipment", which is the rarer question here.
   *
   * A stored choice still wins: this only decides what someone sees who has
   * never touched the toggle. Anyone who has picked List keeps List.
   */
  const [viewMode, setViewMode] = useBrowserValue<'list' | 'board'>(() => {
    const saved = localStorage.getItem('ops_viewMode');
    return saved === 'list' || saved === 'board' ? saved : 'board';
  }, 'board');
  const [expanded, setExpanded] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);


  /**
   * Declaration filters, folded in from /clearos/declarations.
   *
   * Every one of these is resolved by the API, which is what that page did and
   * Ops did not — Ops filtered whatever it had already loaded. `__all__` is the
   * Radix sentinel (SelectItem cannot take an empty-string value) and is
   * translated to "no filter" here rather than sent.
   */
  const [declStatus, setDeclStatus] = useState(() => urlParams.get('declaration_status') || '__all__');
  const [lane, setLane] = useState(() => urlParams.get('lane') || '__all__');
  // `?declared=1` is what /clearos/declarations redirects to, so an old
  // bookmark lands on the lodged shipments rather than on everything.
  const [declPresence, setDeclPresence] = useState(() =>
    urlParams.get('declared') === '1' ? 'yes'
      : urlParams.get('declared') === '0' ? 'no'
      : '__all__');   // __all__ | yes | no

  /**
   * The existing FilterBar search is promoted to the server rather than a
   * second box being added. It used to filter the loaded array on ref, goods
   * and BL only; the API now also matches AWB, the TANCIS ref, the TANSAD
   * number and the importer name — the identifiers /clearos/declarations
   * searched, and the ones a customs officer actually has to hand.
   *
   * Debounced, because it is a request per change now rather than a filter.
   */
  const [serverSearch, setServerSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setServerSearch(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);
  // The box is gone from the toolbar, but /clearos/ops?search=… still works —
  // it is what the global header search links to.

  const declFiltersActive = declStatus !== '__all__' || lane !== '__all__'
    || declPresence !== '__all__' || selectedType !== 'ALL';

  const { groupedShipments, kpis, pagination, loading, loadingMore, hasMore, loadMore, refresh } = useShipments({
    ...(showOnlyMyCases ? { assigned_to: user?.id } : {}),
    ...(declStatus !== '__all__' ? { declaration_status: declStatus } : {}),
    ...(lane !== '__all__' ? { selectivity_channel: lane } : {}),
    ...(declPresence !== '__all__' ? { has_declaration: declPresence === 'yes' } : {}),
    ...(serverSearch ? { search: serverSearch } : {}),
    ...(selectedMetric === 'checked_in' ? { checked_in: true } : {}),
    ...(selectedMetric === 'pending' ? { pending: true } : {}),
    limit: 1000,
  });

  // Auto-refresh data every 15 seconds. Silent: this used to call the same
  // refresh() a filter change does, which set `loading`, which the render
  // below turns into a full-page skeleton (line ~704) — so every 15s the
  // whole board unmounted and remounted, dropping scroll position, open
  // customer groups, and anything mid-interaction. The data still needs to
  // stay fresh for a live ops board; only the disruptive remount was the bug.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (!timer) timer = setInterval(() => refresh({ silent: true }), 15000); };
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    const onVisibility = () => { document.hidden ? stop() : start(); };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [refresh]);

  const [opsSummary, setOpsSummary] = useState<{ checked_in: number; active_shipments: number; pending_tasks: number } | null>(null);

  useEffect(() => {
    apiFetch('/v1/hr/ops-summary')
      .then((d: any) => setOpsSummary(d))
      .catch(() => {});
  }, []);

  // Old modal logic removed - handled by CreateShipmentPage



  const filteredGroupedShipments = groupedShipments
    .map(group => {
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      let ships = group.shipments.filter((s: ShipmentCase) => {
        // No search test here — the API resolves it now, over a wider set of
        // fields than this could see (AWB, TANCIS ref, TANSAD number, importer
        // name). Re-filtering the response would only be able to narrow it.
        if (selectedType !== 'ALL' && s.type !== selectedType) return false;
        if (selectedRiskOnly && (!s.active_risk_types || s.active_risk_types.length === 0)) return false;
        if (selectedMetric === 'demurrage' && (!s.free_time_end || new Date(s.free_time_end) < now || new Date(s.free_time_end) > new Date(now.getTime() + 48 * 60 * 60 * 1000) || s.stage === 'CLOSED' || s.stage === 'DELIVERY')) return false;
        if (selectedMetric === 'overdue' && (!s.free_time_end || new Date(s.free_time_end) >= now || s.stage === 'CLOSED' || s.stage === 'DELIVERY')) return false;
        if (selectedMetric === 'sla' && !s.active_risk_types?.includes('SLA_BREACH')) return false;
        if (selectedMetric === 'active' && (s.stage === 'CLOSED' || s.stage === 'DELIVERY')) return false;
        // Matches the KPI's own definition (analytics.routes.ts): delivered
        // or closed, and moved into that state today — not just "delivered
        // at some point", which is what this used to show.
        if (selectedMetric === 'delivered' && (
          (s.stage !== 'DELIVERY' && s.stage !== 'CLOSED') ||
          new Date(s.updated_at) < todayStart
        )) return false;
        // SLA-compliant close rate is measured over closed cases — clicking it shows
        // the population the rate is computed from.
        if (selectedMetric === 'ontime' && s.stage !== 'CLOSED') return false;
        if (selectedMetric === 'month' && new Date(s.created_at) < monthStart) return false;
        return true;
      });

      ships = [...ships].sort((a: ShipmentCase, b: ShipmentCase) => {
        if (sortBy === 'urgency') {
          const score = (s: ShipmentCase) =>
            s.active_risk_types?.includes('DEMURRAGE') ? 3 :
            s.active_risk_types?.includes('SLA_BREACH') ? 2 : 1;
          return score(b) - score(a);
        }
        if (sortBy === 'created') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        if (sortBy === 'eta') {
          if (!a.eta) return 1;
          if (!b.eta) return -1;
          return new Date(a.eta).getTime() - new Date(b.eta).getTime();
        }
        if (sortBy === 'days') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        return 0;
      });

      return { ...group, shipments: ships, shipment_count: ships.length };
    })
    .filter(g => g.shipment_count > 0);

  // Reset to page 1 whenever filters / sort change
  useEffect(() => setPage(1), [searchQuery, selectedType, selectedRiskOnly, selectedMetric, sortBy]);

  // Sort customer groups themselves based on their highest priority/sorted shipment
  const sortedGroupedShipments = [...filteredGroupedShipments].sort((gA, gB) => {
    const a = gA.shipments[0];
    const b = gB.shipments[0];
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;

    if (sortBy === 'urgency') {
      const score = (s: ShipmentCase) =>
        s.active_risk_types?.includes('DEMURRAGE') ? 3 :
        s.active_risk_types?.includes('SLA_BREACH') ? 2 : 1;
      return score(b) - score(a);
    }
    if (sortBy === 'created') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (sortBy === 'eta') {
      if (!a.eta) return 1;
      if (!b.eta) return -1;
      return new Date(a.eta).getTime() - new Date(b.eta).getTime();
    }
    if (sortBy === 'days') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return 0;
  });

  const totalGroups = sortedGroupedShipments.length;
  const pagedGroups = sortedGroupedShipments.slice((page - 1) * pageSize, page * pageSize);

  // Sort is a shared toolbar control now, so it works in Board view too — the
  // List view could only sort by clicking a column header, which the board has
  // none of.
  const SORT_OPTIONS: { value: typeof sortBy; label: string }[] = [
    { value: 'urgency', label: 'Urgency' },
    { value: 'created', label: 'Newest' },
    { value: 'eta',     label: 'ETA' },
    { value: 'days',    label: 'Days open' },
  ];

  const canCreate = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'SENIOR', 'JUNIOR', 'OFFICER'].includes(user?.role || '');
  const isJunior  = user?.role === 'JUNIOR' || user?.role === 'OFFICER';

  // AI Document Scan Dialog State
  const [aiScanOpen, setAiScanOpen] = useState(false);
  const [aiScanning, setAiScanning] = useState(false);
  const [aiFile, setAiFile] = useState<File | null>(null);
  const [aiPreview, setAiPreview] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<any | null>(null);
  const [aiSimulated, setAiSimulated] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleAiScanFile = async (file: File) => {
    setAiFile(file);
    setAiScanning(true);
    setAiError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = e => resolve(e.target?.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      setAiPreview(dataUrl);
      const image_base64 = dataUrl.split(',')[1];
      const res = await apiFetch('/v1/ocr/scan', {
        method: 'POST',
        body: JSON.stringify({ image_base64, media_type: file.type }),
      });
      setAiResult(res.result);
      setAiSimulated(!!res.simulated);
    } catch (err: any) {
      setAiError(err?.message || 'Document scan failed.');
    } finally {
      setAiScanning(false);
    }
  };

  // KPI cells config — restyled as individual design-system cards
  const kpiCells = [
    { key: 'active',    label: 'Active Shipments',   value: loading ? '—' : fmt(kpis?.active_cases),           icon: 'package',       color: 'var(--teal)',  bg: 'var(--teal-l)',  metric: 'active' as Metric },
    { key: 'dem',       label: 'Free Time Due ≤48h',   value: loading ? '—' : fmt(kpis?.free_time_due_48h),       icon: 'alertTriangle', color: 'var(--gold)',  bg: 'var(--gold-l)',  cell: 'alert', metric: 'demurrage' as Metric },
    { key: 'overdue',   label: 'Free Time Overdue',    value: loading ? '—' : fmt(kpis?.free_time_overdue),       icon: 'clock',         color: 'var(--red)',   bg: 'var(--red-l)',   cell: 'alert', metric: 'overdue' as Metric },
    { key: 'sla',       label: 'SLA Breached',        value: loading ? '—' : fmt(kpis?.sla_breached),            icon: 'clock',         color: 'var(--red)',   bg: 'var(--red-l)',   cell: 'alert', metric: 'sla' as Metric },
    { key: 'del',       label: 'Delivered Today',     value: loading ? '—' : fmt(kpis?.delivered_today),         icon: 'checkCircle',   color: 'var(--green)', bg: 'var(--green-l)',        metric: 'delivered' as Metric },
    { key: 'ontime',    label: 'SLA-Compliant Close Rate', value: loading || kpis?.on_time_rate_pct == null ? '—' : `${kpis.on_time_rate_pct}%`, icon: 'trendingUp', color: 'var(--blue)',  bg: 'var(--blue-l)',  metric: (kpis?.on_time_rate_pct == null ? null : 'ontime') as Metric },
    { key: 'month',     label: 'This Month',          value: loading ? '—' : fmt(kpis?.cases_this_month),        icon: 'calendar',      color: 'var(--ink)',  bg: 'var(--bg)',      metric: 'month' as Metric },
  ];

  // Renders one KPI card — interactive button for filter metrics or div for informational numbers.
  const kpiCell = (cell: (typeof kpiCells)[number]) => {
    const clickable = cell.metric !== null;
    const active = clickable && selectedMetric === cell.metric;
    // Raised = one of the two risk figures, and only while it is non-zero.
    const raised = cell.cell === 'alert' && cell.value !== '0' && cell.value !== '—';
    const cls = [
      'cc-pipeline-step',
      clickable ? 'cc-pipeline-step--clickable' : '',
      active ? 'cc-pipeline-step--active' : '',
      cell.cell === 'alert' ? 'r' : '',
      raised ? 'cc-pipeline-step--raised' : '',
    ].filter(Boolean).join(' ');

    const inner = (
      <>
        <span className="cc-pipeline-num">{cell.value}</span>
        <span className="cc-pipeline-label">{cell.label}</span>
      </>
    );

    return clickable ? (
      <button data-ui-native-button=""
        key={cell.key}
        type="button"
        className={cls}
        aria-pressed={active}
        onClick={() => setSelectedMetric(m => (m === cell.metric ? null : cell.metric))}
        title={active ? 'Filtering — click to clear' : 'Click to filter'}
       >
        {inner}
      </button>
    ) : (
      <div key={cell.key} className={cls} title={cell.label}>{inner}</div>
    );
  };

  const fld = (label: string, value: string, onChange: (v: string) => void, rest?: any) => (
    <div className="cc-fld">
      <label>{label}</label>
      <input data-ui-field="input" type="text" className="input-field" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
    </div>
  );

  // Today's date label
  const todayLabel = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

  if (loading) return <SkeletonPage variant="dashboard" />;

  return (
    <div className="cc-frame">
    <div className="cc-shell">

      {/* Primary ops column */}
      <div className="cc-main">

        {/* ── Page Header ── */}
        <PageHeader
          crumbs={['ClearOS', 'Shipments']}
          titlePlain={isJunior ? 'My' : 'Shipment'}
          titleEm={isJunior ? 'cases' : 'operations'}
          subtitle={isJunior ? 'Shipments assigned to you, across every stage.' : 'Every shipment in the pipeline — filter by stage or switch to the board below.'}
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                title={expanded ? 'Collapse summary' : 'Expand summary'}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: "var(--action-py) var(--space-md)", display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)' }}
               data-ui-native-button="">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  {expanded ? <polyline points="6 9 12 15 18 9"></polyline> : <polyline points="18 15 12 9 6 15"></polyline>}
                </svg>
              </button>
              <div className="cc-view-toggle">
                {(['list', 'board'] as const).map(m => (
                  <button key={m} type="button"
                    title={m === 'list' ? 'List view' : 'Board view'}
                    className={`cc-view-btn${viewMode === m ? ' active' : ''}`}
                    onClick={() => { setViewMode(m); localStorage.setItem('ops_viewMode', m); }} data-ui-native-button="">
                    {m === 'list'
                      ? <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>List</>
                      : <><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>Board</>
                    }
                  </button>
                ))}
              </div>

              {canCreate && (
                <Button size="sm" style={{ background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))' }} onClick={() => navigate('/clearos/ops/new')}>
                  <Icon name="plus" size={13} color="currentColor" />
                  {isMobile ? 'New' : 'New Shipment'}
                </Button>
              )}
            </div>
          }
        />

        {/* ── KPI Strip — click a cell to filter the list/board below to that
            metric (toggles off on a second click of the same cell); cells with
            no `metric` (penalty exposure, on-time rate, this month) are
            informational only. Always visible, independent of the collapsible
            toolbar below, since these are the primary at-a-glance numbers. */}
        <div className="cc-pipeline" style={{ marginLeft: 0, marginRight: 0 }}>
          {kpiCells.map(kpiCell)}
        </div>

        {/* Collapsible Ops Summary & Filters — one row, wraps as a unit on narrow screens */}
        {expanded && (
          <div className="cc-toolbar-row" style={{ paddingLeft: 0, paddingRight: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap', width: '100%' }}>
              <div className="cc-toolbar-buttons" style={{ flexShrink: 0, overflowX: 'auto', maxWidth: '100%' }}>
                {opsSummary && (
                  <>
                    <Button variant="outline" size="sm"
                      className="cc-toolbar-button"
                      aria-pressed={selectedMetric === 'active'}
                      onClick={() => setSelectedMetric(m => m === 'active' ? null : 'active')}
                    >
                      Active
                      <span style={{
                        fontSize: 10,
                        padding: '0 5px',
                        borderRadius: 'var(--r)',
                        background: selectedMetric === 'active' ? 'var(--teal-l)' : 'var(--border)',
                        color: selectedMetric === 'active' ? 'var(--teal)' : 'var(--ink3)',
                        fontWeight: 700
                      }}>
                        {opsSummary.active_shipments}
                      </span>
                    </Button>

                    <Button variant="outline" size="sm"
                      className="cc-toolbar-button"
                      aria-pressed={selectedMetric === 'checked_in'}
                      onClick={() => setSelectedMetric(m => m === 'checked_in' ? null : 'checked_in')}
                    >
                      Checked In
                      <span style={{
                        fontSize: 10,
                        padding: '0 5px',
                        borderRadius: 'var(--r)',
                        background: selectedMetric === 'checked_in' ? 'var(--teal-l)' : 'var(--border)',
                        color: selectedMetric === 'checked_in' ? 'var(--teal)' : 'var(--ink3)',
                        fontWeight: 700
                      }}>
                        {opsSummary.checked_in}
                      </span>
                    </Button>

                    <Button variant="outline" size="sm"
                      className="cc-toolbar-button"
                      aria-pressed={selectedMetric === 'pending'}
                      onClick={() => setSelectedMetric(m => m === 'pending' ? null : 'pending')}
                    >
                      Pending
                      <span style={{
                        fontSize: 10,
                        padding: '0 5px',
                        borderRadius: 'var(--r)',
                        background: selectedMetric === 'pending' ? 'var(--teal-l)' : 'var(--border)',
                        color: selectedMetric === 'pending' ? 'var(--teal)' : 'var(--ink3)',
                        fontWeight: 700
                      }}>
                        {opsSummary.pending_tasks}
                      </span>
                    </Button>

                    <div style={{ width: 1, height: 16, background: 'var(--ink3)', opacity: 0.2, alignSelf: 'center', margin: '0 4px' }} />
                  </>
                )}

                <Button variant="outline" size="sm"
                      className="cc-toolbar-button"
                  aria-pressed={showOnlyMyCases}
                  onClick={() => setShowOnlyMyCases(!showOnlyMyCases)}
                >
                  My Cases
                </Button>

                <Button variant="outline" size="sm"
                      className="cc-toolbar-button"
                  aria-pressed={selectedRiskOnly}
                  onClick={() => setSelectedRiskOnly(!selectedRiskOnly)}
                  style={selectedRiskOnly ? { color: 'var(--red)' } : {}}
                >
                  At Risk
                </Button>
              </div>

              {/* Filter bar */}
              <div className="cc-toolbar-filters" style={{ minWidth: 'auto', flex: 'none' }}>
                <div className="filter-chips">
                  {/* Search across ALL shipments — not the loaded page. It sets
                      `searchQuery`, which is debounced into `serverSearch` and
                      resolved by the API over ref/goods/BL/AWB/TANCIS/TANSAD/
                      importer, so a match on any shipment surfaces even when it
                      isn't in the current view. */}
                  <div className="cc-search" role="search">
                    <Icon name="search" size={13} />
                    <input data-ui-field="input"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setSearchQuery(''); }}
                      placeholder="Search all shipments…"
                      aria-label="Search all shipments"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="cc-search-clear"
                        aria-label="Clear search"
                        onClick={() => setSearchQuery('')}
                       data-ui-native-button="">
                        <Icon name="x" size={12} />
                      </button>
                    )}
                  </div>

                  {/* Sort — shared so it works on Board and List alike. */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="cc-toolbar-button">
                        <Icon name="arrowUpDown" size={12} />
                        {SORT_OPTIONS.find(o => o.value === sortBy)?.label ?? 'Sort'}
                        <Icon name="chevronDown" size={11} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      {SORT_OPTIONS.map(o => (
                        <DropdownMenuCheckboxItem key={o.value} checked={sortBy === o.value}
                          onCheckedChange={() => setSortBy(o.value)}>{o.label}</DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="cc-toolbar-button" aria-pressed={declFiltersActive}>
                        <Icon name="sliders" size={12} />
                        Filter by
                        {declFiltersActive && (
                          <span className="fc-count">
                            {[declPresence, declStatus, lane, selectedType].filter(v => v !== '__all__' && v !== 'ALL').length}
                          </span>
                        )}
                        <Icon name="chevronDown" size={11} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <span className="flex-1">Shipment type</span>
                          <span className="text-[11px] text-muted-foreground mr-1">
                            {SHIPMENT_TYPES.find(t => t.value === selectedType)?.label ?? 'All types'}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-48">
                          {SHIPMENT_TYPES.map(t => (
                            <DropdownMenuCheckboxItem key={t.value} checked={selectedType === t.value}
                              onCheckedChange={() => setSelectedType(t.value)}>{t.label}</DropdownMenuCheckboxItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>

                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <span className="flex-1">Declaration</span>
                          <span className="text-[11px] text-muted-foreground mr-1">
                            {declPresence === 'no' ? 'Not declared' : declPresence === 'yes' ? 'Declared' : 'Any'}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-48">
                          {[
                            { v: '__all__', l: 'Any declaration' },
                            { v: 'no',      l: 'Not declared' },
                            { v: 'yes',     l: 'Declared' },
                          ].map(o => (
                            <DropdownMenuCheckboxItem key={o.v} checked={declPresence === o.v}
                              onCheckedChange={() => setDeclPresence(o.v)}>{o.l}</DropdownMenuCheckboxItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>

                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <span className="flex-1">Filing status</span>
                          <span className="text-[11px] text-muted-foreground mr-1">
                            {DECLARATION_STATUSES.find(x => x.value === declStatus)?.label ?? 'All'}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-48 max-h-[60vh] overflow-y-auto">
                          <DropdownMenuCheckboxItem checked={declStatus === '__all__'}
                            onCheckedChange={() => setDeclStatus('__all__')}>All statuses</DropdownMenuCheckboxItem>
                          {DECLARATION_STATUSES.map(x => (
                            <DropdownMenuCheckboxItem key={x.value} checked={declStatus === x.value}
                              onCheckedChange={() => setDeclStatus(x.value)}>{x.label}</DropdownMenuCheckboxItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>

                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <span className="flex-1">TRA lane</span>
                          <span className="text-[11px] text-muted-foreground mr-1">
                            {LANES.find(l => l.value === lane)?.label ?? 'Any'}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-44">
                          <DropdownMenuCheckboxItem checked={lane === '__all__'}
                            onCheckedChange={() => setLane('__all__')}>Any lane</DropdownMenuCheckboxItem>
                          {LANES.map(l => (
                            <DropdownMenuCheckboxItem key={l.value} checked={lane === l.value}
                              onCheckedChange={() => setLane(l.value)}>{l.label}</DropdownMenuCheckboxItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>

                      {declFiltersActive && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => {
                            setDeclStatus('__all__'); setLane('__all__');
                            setDeclPresence('__all__'); setSelectedType('ALL');
                          }}>Clear all filters</DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </div>
          )}

        {/* Board view */}
        {viewMode === 'board' && (
          <div style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
            {loading ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)', fontSize: 13 }}>
                Syncing shipment data…
              </div>
            ) : (
              <KanbanBoard groups={sortedGroupedShipments} refresh={refresh} sortBy={sortBy} />
            )}
          </div>
        )}

        {/* List view: Table header + paginated list */}
        {viewMode === 'list' && (
          <>
            <div
              style={{
                marginTop: 14,
                border: '1px solid var(--border)',
                borderRadius: 'var(--card-radius, var(--r))',
                background: 'var(--white)',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
              }}
            >
              <TableHeader sortBy={sortBy} setSortBy={setSortBy} />
              <div className="scroll-body">
                {loading && (
                  <div style={{ padding: '32px', textAlign: 'center', fontSize: '13px', color: 'var(--ink3)' }}>
                    Syncing shipment data…
                  </div>
                )}
                {!loading && totalGroups === 0 && (
                  <div style={{ padding: '48px', textAlign: 'center', color: 'var(--ink3)', fontSize: '13px' }}>
                    No shipments match the current filters.
                  </div>
                )}
                {!loading && pagedGroups.map((group: any) => (
                  <CustomerGroup
                    key={group.customer.id}
                    group={group}
                    shipmentHref={(ship: ShipmentCase) => `/clearos/clearance/${ship.id}`}
                  />
                ))}
              </div>
            </div>

            {/* Truncation warning + Load more when server has more than we loaded */}
            {!loading && hasMore && pagination && (
              <div style={{ padding: '8px 16px', margin: '8px 0', background: 'var(--gold-l, #fffbeb)', border: '1px solid var(--gold, #f59e0b)', borderRadius: 'var(--r-sm, 6px)', fontSize: '12px', color: 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <span>Showing {groupedShipments.reduce((sum: number, g: any) => sum + (g.shipment_count || g.shipments?.length || 0), 0)} of {pagination.total} matching shipments.</span>
                <button data-ui-native-button="" onClick={loadMore} disabled={loadingMore} style={{ padding: "var(--action-py) var(--space-md)", fontSize: "var(--text-base)", borderRadius: 'var(--r-sm, 6px)', border: '1px solid var(--gold, #f59e0b)', background: 'var(--white, #fff)', cursor: loadingMore ? 'wait' : 'pointer', whiteSpace: 'nowrap' }}>
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            )}

            {/* Pagination bar */}
            {!loading && totalGroups > 0 && (
              <PaginationBar
                page={page}
                pageSize={pageSize}
                total={totalGroups}
                itemLabel="customer group"
                onPageChange={setPage}
                onPageSizeChange={n => { setPageSize(n); setPage(1); }}
              />
            )}
          </>
        )}
      </div>

      {/* AI Document Scan Dialog Modal */}
      <Dialog open={aiScanOpen} onOpenChange={open => { setAiScanOpen(open); if (!open) { setAiFile(null); setAiPreview(null); setAiResult(null); setAiError(null); } }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-[var(--ink)]">
              <Icon name="sparkle" size={18} color="var(--teal)" />
              AI Document Scanner &amp; OCR
            </DialogTitle>
          </DialogHeader>

          <div className="py-2 space-y-4">
            {aiError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex justify-between items-center">
                <span>{aiError}</span>
                <button type="button" onClick={() => setAiError(null)} className="font-bold" data-ui-native-button="">×</button>
              </div>
            )}

            {!aiFile && !aiScanning && (
              <div
                className="border-2 border-dashed border-border hover:border-[var(--teal)] rounded-xl p-10 text-center bg-muted/20 hover:bg-[var(--teal-l)]/20 cursor-pointer transition-colors"
                onClick={() => {
                  const inp = document.createElement('input');
                  inp.type = 'file';
                  inp.accept = 'image/*,.pdf';
                  inp.onchange = (ev: any) => { const f = ev.target.files?.[0]; if (f) void handleAiScanFile(f); };
                  inp.click();
                }}
              >
                <Icon name="fileText" size={42} className="mx-auto mb-3 text-[var(--ink3)]" />
                <div className="font-bold text-sm text-[var(--ink)] mb-1">
                  Upload Payment Receipt, Invoice, B/L, or TANSAD
                </div>
                <p className="text-xs text-[var(--ink3)]">
                  Supports CRDB / NMB Mobile Payment receipts, Bills of Lading, Commercial Invoices, Air Waybills, and TANSAD declarations (PNG, JPG, WEBP, PDF)
                </p>
              </div>
            )}

            {aiScanning && (
              <div className="text-center py-10 space-y-3">
                <div className="w-10 h-10 border-3 border-[var(--teal-l)] border-t-[var(--teal)] rounded-full animate-spin mx-auto" />
                <div className="font-bold text-sm text-[var(--ink)]">Analyzing document with AI…</div>
                <p className="text-xs text-[var(--ink3)]">Extracting structured transaction fields and line data.</p>
              </div>
            )}

            {aiResult && !aiScanning && (
              <AiExtractedCard
                ocrResult={aiResult}
                previewUrl={aiPreview}
                simulated={aiSimulated}
                onRescan={() => { setAiFile(null); setAiPreview(null); setAiResult(null); }}
                onApply={() => {
                  setAiScanOpen(false);
                  navigate('/clearos/ops/new');
                }}
                applyLabel="Create Shipment from Scan"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </div>
  );
};
