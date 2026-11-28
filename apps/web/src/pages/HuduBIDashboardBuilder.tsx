import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronsLeftRight,
  ChevronsRightLeft,
  GripVertical,
  Move,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader.js';
import { Icon, type IconName } from '../components/Icon.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { Tip } from '../components/ui/tooltip.js';
import { PageLoading, SectionLoading } from '../components/ui/spinner.js';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { apiFetch } from '../lib/api.js';
import { formatAmount, formatCompactNumber, formatDisplayNumber } from '../lib/currency.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import './HuduBIBoard.css';

type ChartType = 'number' | 'bar' | 'line' | 'table';
type BiWidgetSize = 'S' | 'M' | 'Half' | 'Full' | 'Featured';

interface BiCatalogItem {
  key: string;
  label: string;
  description: string;
  formula: string;
  domain: 'operations' | 'growth' | 'support';
  icon: string;
  defaultChartType: ChartType;
  supportedChartTypes: ChartType[];
  defaultSize: BiWidgetSize;
  supportsFeatured: boolean;
  unit: 'count' | 'usd' | 'tzs' | 'percent' | 'duration_hours';
  lowerIsBetter?: boolean;
}

interface BiBoardWidget {
  id: string;
  metricKey: string;
  title: string;
  chartType: ChartType;
  size: BiWidgetSize;
  dateFrom?: string;
  dateTo?: string;
}

interface BiBoardDefinition {
  id: string;
  name: string;
  builtIn: boolean;
  customized: boolean;
  widgets: BiBoardWidget[];
}

interface BiMetricSnapshot {
  key: string;
  scalar: number;
  formattedKind: BiCatalogItem['unit'];
  deltaText: string;
  sentiment: 'positive' | 'negative' | 'neutral';
  direction: 'up' | 'down' | 'flat';
  sparkline: number[];
  rows: { label: string; value: number }[];
}

const SIZE_WEIGHT: Record<BiWidgetSize, number> = {
  S: 3,
  M: 4,
  Half: 6,
  Featured: 6,
  Full: 12,
};

const CHART_LABELS: Record<ChartType, string> = {
  number: 'KPI + Sparkline',
  bar: 'Bar breakdown',
  line: 'Trend line',
  table: 'Ranked table',
};

/**
 * Greedily packs widgets into rows of up to 12 units so every row stretches
 * proportionally (`flex: weight 1 0%`) to fill 100% of the board width.
 */
function packWidgetsIntoRows(widgets: BiBoardWidget[]): { widget: BiBoardWidget; index: number }[][] {
  const rows: { widget: BiBoardWidget; index: number }[][] = [];
  let current: { widget: BiBoardWidget; index: number }[] = [];
  let used = 0;

  widgets.forEach((widget, index) => {
    const w = SIZE_WEIGHT[widget.size] ?? 4;
    if (current.length > 0 && used + w > 12) {
      rows.push(current);
      current = [];
      used = 0;
    }
    current.push({ widget, index });
    used += w;
    if (used >= 12) {
      rows.push(current);
      current = [];
      used = 0;
    }
  });

  if (current.length > 0) rows.push(current);
  return rows;
}

function formatBiValue(value: number, unit: BiCatalogItem['unit']): string {
  if (!Number.isFinite(value)) return '0';
  if (unit === 'duration_hours') {
    const totalMins = Math.max(0, Math.round(value * 60));
    if (totalMins === 0) return '0 min';
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs === 0) return `${mins} min`;
    return mins > 0 ? `${hrs} h ${mins} min` : `${hrs} h`;
  }
  if (unit === 'percent') {
    return `${Number(value.toFixed(1))}%`;
  }
  if (unit === 'usd') {
    return value >= 1_000_000 ? `$${formatCompactNumber(value)}` : formatAmount(Math.round(value), 'USD');
  }
  if (unit === 'tzs') {
    return value >= 1_000_000 ? `TZS ${formatCompactNumber(value)}` : formatAmount(Math.round(value), 'TZS');
  }
  return formatDisplayNumber(Math.round(value));
}

function SparklineArea({ values }: { values: number[] }) {
  const pts = values.length >= 2 ? values : [0, values[0] ?? 0, values[0] ?? 0];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min;
  const w = 240;
  const h = 46;
  const topPad = 6;
  const botPad = 3;

  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w;
    const norm = span === 0 ? (v > 0 ? 0.55 : 0.15) : (v - min) / span;
    const y = h - botPad - norm * (h - topPad - botPad);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
  const areaPath = `${linePath} L${w},${h} L0,${h} Z`;

  return (
    <div className="bi-sparkline-wrap" aria-hidden="true">
      <svg className="bi-sparkline-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <path d={areaPath} fill="var(--teal-l)" />
        <path d={linePath} fill="none" stroke="var(--teal)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function TrendLineBody({ rows, unit }: { rows: { label: string; value: number }[]; unit: BiCatalogItem['unit'] }) {
  if (rows.length === 0) {
    return <div style={{ fontSize: 12.5, color: 'var(--ink3)', padding: '18px 0' }}>No time-series records in this period yet.</div>;
  }
  const pts = rows.length === 1 ? [rows[0], rows[0]] : rows;
  const max = Math.max(1, ...pts.map(r => r.value));
  const w = 520;
  const h = 156;
  const padX = 14;
  const padTop = 14;
  const padBot = 12;

  const coords = pts.map((r, i) => {
    const x = padX + (i / (pts.length - 1)) * (w - padX * 2);
    const y = h - padBot - (r.value / max) * (h - padTop - padBot);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), label: r.label, value: r.value };
  });

  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1].x},${h} L${coords[0].x},${h} Z`;

  return (
    <div className="bi-line-chart-wrap">
      <svg className="bi-line-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Trend line chart">
        <path d={areaD} fill="var(--teal-l)" />
        <path d={lineD} fill="none" stroke="var(--teal)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        {coords.map((c, idx) => (
          <circle key={idx} cx={c.x} cy={c.y} r="3.5" fill="var(--card-bg, var(--white))" stroke="var(--teal)" strokeWidth="2">
            <title>{`${c.label}: ${formatBiValue(c.value, unit)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="bi-line-labels">
        {rows.map(r => (
          <span key={r.label}>{r.label}</span>
        ))}
      </div>
    </div>
  );
}

function BarBreakdownBody({ rows, unit }: { rows: { label: string; value: number }[]; unit: BiCatalogItem['unit'] }) {
  if (rows.length === 0) {
    return <div style={{ fontSize: 12.5, color: 'var(--ink3)', padding: '18px 0' }}>No records recorded for this breakdown yet.</div>;
  }
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <div className="bi-bar-list">
      {rows.slice(0, 7).map(r => (
        <div key={r.label}>
          <div className="bi-bar-row-top">
            <span className="bi-bar-label">{r.label}</span>
            <span className="bi-bar-val">{formatBiValue(r.value, unit)}</span>
          </div>
          <div className="bi-bar-track">
            <div className="bi-bar-fill" style={{ width: `${Math.max(3, Math.round((r.value / max) * 100))}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function RankedTableBody({ rows, unit }: { rows: { label: string; value: number }[]; unit: BiCatalogItem['unit'] }) {
  if (rows.length === 0) {
    return <div style={{ fontSize: 12.5, color: 'var(--ink3)', padding: '18px 0' }}>No records recorded for this table yet.</div>;
  }
  const total = Math.max(1, rows.reduce((s, r) => s + r.value, 0));
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="settings-table" style={{ width: '100%' }}>
        <thead>
          <tr>
            <th style={{ width: 36 }}>#</th>
            <th>Segment / Entity</th>
            <th style={{ textAlign: 'right' }}>Value</th>
            <th style={{ textAlign: 'right', width: 72 }}>Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 7).map((r, i) => {
            const share = Math.round((r.value / total) * 100);
            return (
              <tr key={r.label}>
                <td style={{ color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</td>
                <td><span className="settings-name">{r.label}</span></td>
                <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {formatBiValue(r.value, unit)}
                </td>
                <td style={{ textAlign: 'right', color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>
                  {share}%
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function HuduBIBoard() {
  const [catalog, setCatalog] = useState<BiCatalogItem[]>([]);
  const [boards, setBoards] = useState<BiBoardDefinition[]>([]);
  const [savedSnapshots, setSavedSnapshots] = useState<Record<string, BiBoardWidget[]>>({});
  const [metricData, setMetricData] = useState<Record<string, BiMetricSnapshot>>({});
  const [activeBoardId, setActiveBoardId] = useState<string>('support');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [savingBoard, setSavingBoard] = useState(false);
  const [resettingBoard, setResettingBoard] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  // Add Widget Dialog state
  const [addOpen, setAddOpen] = useState(false);
  const [domainFilter, setDomainFilter] = useState<'all' | 'operations' | 'growth' | 'support'>('all');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [newMetricKey, setNewMetricKey] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newChartType, setNewChartType] = useState<ChartType>('number');
  const [newSize, setNewSize] = useState<BiWidgetSize>('M');
  const [newDateFrom, setNewDateFrom] = useState('');
  const [newDateTo, setNewDateTo] = useState('');
  const [previewSnap, setPreviewSnap] = useState<BiMetricSnapshot | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // New Board Dialog state
  const [newBoardOpen, setNewBoardOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');

  const applyServerPayload = useCallback((res: { catalog: BiCatalogItem[]; boards: BiBoardDefinition[]; snapshots: Record<string, BiMetricSnapshot> }) => {
    setCatalog(res.catalog ?? []);
    setBoards(res.boards ?? []);
    setMetricData(prev => ({ ...prev, ...(res.snapshots ?? {}) }));
    const snapMap: Record<string, BiBoardWidget[]> = {};
    for (const b of res.boards ?? []) {
      snapMap[b.id] = b.widgets;
    }
    setSavedSnapshots(snapMap);
  }, []);

  const loadBoards = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch('/v1/hudubi/boards');
      applyServerPayload(res);
      if (res?.boards?.length && !res.boards.some((b: BiBoardDefinition) => b.id === activeBoardId)) {
        setActiveBoardId(res.boards[0].id);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Could not load BI boards.');
    } finally {
      setLoading(false);
    }
  }, [activeBoardId, applyServerPayload]);

  useEffect(() => {
    void loadBoards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeBoard = useMemo(
    () => boards.find(b => b.id === activeBoardId) ?? boards[0] ?? null,
    [boards, activeBoardId],
  );

  const isDirty = useMemo(() => {
    if (!activeBoard) return false;
    const saved = savedSnapshots[activeBoard.id];
    if (!saved) return true;
    return JSON.stringify(activeBoard.widgets) !== JSON.stringify(saved);
  }, [activeBoard, savedSnapshots]);

  const packedRows = useMemo(
    () => packWidgetsIntoRows(activeBoard?.widgets ?? []),
    [activeBoard],
  );

  const mutateActiveWidgets = (updater: (prev: BiBoardWidget[]) => BiBoardWidget[]) => {
    if (!activeBoard) return;
    setBoards(prev =>
      prev.map(b => (b.id === activeBoard.id ? { ...b, widgets: updater(b.widgets) } : b)),
    );
  };

  const moveWidget = (fromIdx: number, toIdx: number) => {
    if (!activeBoard) return;
    if (toIdx < 0 || toIdx >= activeBoard.widgets.length || fromIdx === toIdx) return;
    mutateActiveWidgets(prev => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const getSizeScale = (widget: BiBoardWidget, def?: BiCatalogItem): BiWidgetSize[] => {
    if (widget.chartType === 'number' && (def?.supportsFeatured ?? true)) {
      return ['S', 'M', 'Half', 'Featured'];
    }
    return ['M', 'Half', 'Full'];
  };

  const stepWidgetSize = (index: number, delta: -1 | 1) => {
    mutateActiveWidgets(prev =>
      prev.map((w, i) => {
        if (i !== index) return w;
        const def = catalog.find(c => c.key === w.metricKey);
        const scale = getSizeScale(w, def);
        const curIdx = Math.max(0, scale.indexOf(w.size));
        const nextIdx = Math.min(scale.length - 1, Math.max(0, curIdx + delta));
        return { ...w, size: scale[nextIdx] };
      }),
    );
  };

  const setWidgetSize = (index: number, size: BiWidgetSize) => {
    mutateActiveWidgets(prev => prev.map((w, i) => (i === index ? { ...w, size } : w)));
  };

  const removeWidget = (index: number) => {
    mutateActiveWidgets(prev => prev.filter((_, i) => i !== index));
  };

  const handleSaveBoard = async () => {
    if (!activeBoard) return;
    setSavingBoard(true);
    try {
      const res = await apiFetch(`/v1/hudubi/boards/${activeBoard.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: activeBoard.name,
          widgets: activeBoard.widgets,
        }),
      });
      applyServerPayload(res);
      setEditing(false);
      showAlert(`Saved “${activeBoard.name}” board.`, { variant: 'success' });
    } catch (err: any) {
      showAlert(err?.message || 'Could not save board.', { variant: 'error' });
    } finally {
      setSavingBoard(false);
    }
  };

  const handleResetBoard = async () => {
    if (!activeBoard) return;
    const confirmed = await showConfirm(
      activeBoard.builtIn
        ? `Reset “${activeBoard.name}” back to its default widgets and sizes?`
        : `Delete custom board “${activeBoard.name}”?`,
      { confirmLabel: activeBoard.builtIn ? 'Reset board' : 'Delete board', variant: 'warning' },
    );
    if (!confirmed) return;

    setResettingBoard(true);
    try {
      const res = await apiFetch(`/v1/hudubi/boards/${activeBoard.id}`, {
        method: 'DELETE',
      });
      applyServerPayload(res);
      if (!activeBoard.builtIn && res?.boards?.length) {
        setActiveBoardId(res.boards[0].id);
      }
      showAlert(
        activeBoard.builtIn ? `Reset “${activeBoard.name}” to default layout.` : 'Removed custom board.',
        { variant: 'success' },
      );
    } catch (err: any) {
      showAlert(err?.message || 'Could not reset board.', { variant: 'error' });
    } finally {
      setResettingBoard(false);
    }
  };

  // Add Widget Dialog logic
  const selectCatalogMetric = (item: BiCatalogItem) => {
    setNewMetricKey(item.key);
    setNewTitle(item.label);
    setNewChartType(item.defaultChartType);
    setNewSize(item.defaultSize);
  };

  const openAddDialog = () => {
    const first = catalog[0];
    if (first && !newMetricKey) {
      selectCatalogMetric(first);
    }
    setAddOpen(true);
  };

  const selectedCatalogItem = useMemo(
    () => catalog.find(c => c.key === newMetricKey) ?? null,
    [catalog, newMetricKey],
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalog.filter(item => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q)
      );
    });
  }, [catalog, domainFilter, catalogSearch]);

  useEffect(() => {
    if (!addOpen || !newMetricKey) {
      setPreviewSnap(null);
      return;
    }
    let live = true;
    setPreviewLoading(true);
    const params = new URLSearchParams();
    if (newDateFrom) params.set('date_from', newDateFrom);
    if (newDateTo) params.set('date_to', newDateTo);
    apiFetch(`/v1/hudubi/boards/preview/${newMetricKey}?${params.toString()}`)
      .then((snap: BiMetricSnapshot) => {
        if (live) setPreviewSnap(snap);
      })
      .catch(() => {
        if (live) setPreviewSnap(null);
      })
      .finally(() => {
        if (live) setPreviewLoading(false);
      });
    return () => {
      live = false;
    };
  }, [addOpen, newMetricKey, newDateFrom, newDateTo]);

  const handleAddWidgetConfirm = async () => {
    if (!activeBoard || !selectedCatalogItem) return;
    const title = newTitle.trim() || selectedCatalogItem.label;
    const widget: BiBoardWidget = {
      id: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      metricKey: selectedCatalogItem.key,
      title,
      chartType: newChartType,
      size: newSize,
      ...(newDateFrom ? { dateFrom: newDateFrom } : {}),
      ...(newDateTo ? { dateTo: newDateTo } : {}),
    };

    if (previewSnap) {
      setMetricData(prev => ({ ...prev, [selectedCatalogItem.key]: previewSnap }));
    } else if (!metricData[selectedCatalogItem.key]) {
      apiFetch(`/v1/hudubi/boards/preview/${selectedCatalogItem.key}`)
        .then((s: BiMetricSnapshot) => setMetricData(prev => ({ ...prev, [selectedCatalogItem.key]: s })))
        .catch(() => {});
    }

    mutateActiveWidgets(prev => [...prev, widget]);
    setEditing(true);
    setAddOpen(false);
    setNewDateFrom('');
    setNewDateTo('');
  };

  const handleCreateNewBoard = async () => {
    const cleanName = newBoardName.trim();
    if (!cleanName) return;
    const slug = `board_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28)}_${Date.now().toString(36).slice(-4)}`;
    const starter = catalog.slice(0, 3).map((item, idx) => ({
      id: `${slug}_${idx + 1}`,
      metricKey: item.key,
      title: item.label,
      chartType: item.defaultChartType,
      size: 'M' as BiWidgetSize,
    }));

    setSavingBoard(true);
    try {
      const res = await apiFetch(`/v1/hudubi/boards/${slug}`, {
        method: 'PUT',
        body: JSON.stringify({ name: cleanName, widgets: starter }),
      });
      applyServerPayload(res);
      setActiveBoardId(slug);
      setEditing(true);
      setNewBoardName('');
      setNewBoardOpen(false);
    } catch (err: any) {
      showAlert(err?.message || 'Could not create board.', { variant: 'error' });
    } finally {
      setSavingBoard(false);
    }
  };

  if (loading) return <PageLoading />;

  return (
    <div className="bi-board-page">
      <PageHeader
        crumbs={['HuduBI', 'Dashboards', 'BI Board']}
        titlePlain="BI"
        titleEm="board"
        subtitle="Build your own board from widgets: add, resize, drag into place and save it."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setEditing(e => !e)}
            >
              <Icon name={editing ? 'check' : 'edit'} size={14} />
              {editing ? 'Done editing' : 'Edit board'}
            </Button>
            <Button size="sm" type="button" onClick={openAddDialog}>
              <Icon name="plus" size={14} />
              Add widget
            </Button>
          </>
        }
      />

      {loadError && (
        <Banner variant="error" action={<Button size="xs" variant="outline" onClick={() => void loadBoards()}>Retry</Button>}>
          {loadError}
        </Banner>
      )}

      {/* ── Board Switcher Strip ── */}
      {boards.length > 0 && (
        <div className="bi-board-tabs-bar">
          <Tabs value={activeBoard?.id ?? ''} onValueChange={val => { setActiveBoardId(val); setDragIndex(null); setDropIndex(null); }}>
            <TabsList wrap aria-label="BI boards">
              {boards.map(b => (
                <TabsTrigger key={b.id} value={b.id}>
                  <span className="ds-tabs-trigger-label">{b.name}</span>
                  <span className="bi-board-tab-count">{b.widgets.length}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <Button variant="ghost" size="sm" type="button" onClick={() => setNewBoardOpen(true)}>
            <Icon name="plus" size={13} />
            New board
          </Button>
        </div>
      )}

      {/* ── Edit Mode / Unsaved Changes Banner (Matches Basalt BI Board Strip) ── */}
      {(editing || isDirty) && activeBoard && (
        <div className="bi-edit-banner" role="region" aria-label="Board layout controls">
          <div className="bi-edit-banner-copy">
            <Move size={16} style={{ color: 'var(--teal)', flexShrink: 0 }} aria-hidden="true" />
            <span>
              Drag a widget by its handle, or use the arrows. Pick a size on each widget; when you finish, each row stretches to fill the board.
            </span>
          </div>
          <div className="bi-edit-banner-actions">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={handleResetBoard}
              loading={resettingBoard}
              loadingText="Resetting…"
            >
              {activeBoard.builtIn ? 'Reset board' : 'Delete board'}
            </Button>
            <Button
              size="sm"
              type="button"
              onClick={handleSaveBoard}
              loading={savingBoard}
              loadingText="Saving…"
            >
              <Icon name="check" size={14} />
              Save board
            </Button>
          </div>
        </div>
      )}

      {/* ── Widget Board Rows ── */}
      {!activeBoard || activeBoard.widgets.length === 0 ? (
        <div className="ds-empty-state">
          <div className="ds-empty-state-icon">
            <Icon name="layoutDashboard" size={24} />
          </div>
          <h3>No widgets on this board</h3>
          <p>Add KPI sparklines, pipeline bars, trend lines or ranked tables from your live workspace metrics.</p>
          <Button type="button" onClick={openAddDialog}>
            <Icon name="plus" size={14} />
            Add widget
          </Button>
        </div>
      ) : (
        <div className="bi-board-rows">
          {packedRows.map((row, rowIdx) => (
            <div key={rowIdx} className="bi-board-row">
              {row.map(({ widget, index }) => {
                const def = catalog.find(c => c.key === widget.metricKey);
                const snap = metricData[widget.metricKey];
                const unit = def?.unit ?? snap?.formattedKind ?? 'count';
                const weight = SIZE_WEIGHT[widget.size] ?? 4;
                const sizeOptions = getSizeScale(widget, def);
                const sizeIdx = sizeOptions.indexOf(widget.size);
                const isScalar = widget.chartType === 'number';
                const isFeatured = widget.size === 'Featured';
                const arrowGlyph = snap?.direction === 'up' ? '↗' : snap?.direction === 'down' ? '↘' : '→';

                return (
                  <article
                    key={widget.id}
                    data-size={widget.size}
                    style={{ '--bi-col-grow': weight } as React.CSSProperties}
                    draggable={editing}
                    onDragStart={e => {
                      if (!editing) return;
                      setDragIndex(index);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(index));
                    }}
                    onDragOver={e => {
                      if (!editing || dragIndex === null || dragIndex === index) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropIndex !== index) setDropIndex(index);
                    }}
                    onDragLeave={() => {
                      if (dropIndex === index) setDropIndex(null);
                    }}
                    onDrop={e => {
                      e.preventDefault();
                      if (dragIndex !== null && dragIndex !== index) {
                        moveWidget(dragIndex, index);
                      }
                      setDragIndex(null);
                      setDropIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDropIndex(null);
                    }}
                    className={[
                      'bi-widget-card',
                      isScalar ? 'has-sparkline' : '',
                      isFeatured ? 'is-featured' : '',
                      editing ? 'is-editing' : '',
                      dragIndex === index ? 'is-dragging' : '',
                      dropIndex === index ? 'is-drop-target' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="bi-widget-inner">
                      {/* Header */}
                      <div className="bi-widget-head">
                        <div className="bi-widget-title-group">
                          <Icon
                            name={(def?.icon as IconName) || 'barChart2'}
                            size={15}
                            color="var(--teal)"
                          />
                          <span className="bi-widget-title">{widget.title}</span>
                          {def && (
                            <Tip label={`${def.description} (${def.formula})`}>
                              <Icon name="info" size={13} color="var(--ink3)" />
                            </Tip>
                          )}
                        </div>
                        {isFeatured && <Badge variant="brand">Featured</Badge>}
                      </div>

                      {/* Edit Mode Handle, Reorder Arrows, Expand/Shrink & Size Pills */}
                      {editing && (
                        <div className="bi-widget-edit-bar">
                          <div className="bi-widget-edit-top">
                            <span className="bi-drag-handle" title="Drag widget to reorder">
                              <GripVertical size={15} aria-hidden="true" />
                            </span>

                            <div className="bi-widget-ctrl-group">
                              <Tip label={`Move ${widget.title} earlier`}>
                                <button
                                  type="button"
                                  className="bi-widget-icon-btn"
                                  aria-label={`Move ${widget.title} earlier`}
                                  disabled={index === 0}
                                  onClick={() => moveWidget(index, index - 1)}
                                  data-ui-native-button=""
                                >
                                  <Icon name="arrowLeft" size={14} />
                                </button>
                              </Tip>

                              <Tip label={`Move ${widget.title} later`}>
                                <button
                                  type="button"
                                  className="bi-widget-icon-btn"
                                  aria-label={`Move ${widget.title} later`}
                                  disabled={index === activeBoard.widgets.length - 1}
                                  onClick={() => moveWidget(index, index + 1)}
                                  data-ui-native-button=""
                                >
                                  <Icon name="arrowRight" size={14} />
                                </button>
                              </Tip>

                              <Tip label={`Shrink ${widget.title}`}>
                                <button
                                  type="button"
                                  className="bi-widget-icon-btn"
                                  aria-label={`Shrink ${widget.title}`}
                                  disabled={sizeIdx <= 0}
                                  onClick={() => stepWidgetSize(index, -1)}
                                  data-ui-native-button=""
                                >
                                  <ChevronsRightLeft size={14} aria-hidden="true" />
                                </button>
                              </Tip>

                              <Tip label={`Expand ${widget.title}`}>
                                <button
                                  type="button"
                                  className="bi-widget-icon-btn"
                                  aria-label={`Expand ${widget.title}`}
                                  disabled={sizeIdx === -1 || sizeIdx >= sizeOptions.length - 1}
                                  onClick={() => stepWidgetSize(index, 1)}
                                  data-ui-native-button=""
                                >
                                  <ChevronsLeftRight size={14} aria-hidden="true" />
                                </button>
                              </Tip>

                              <Tip label={`Remove ${widget.title}`}>
                                <button
                                  type="button"
                                  className="bi-widget-icon-btn is-danger"
                                  aria-label={`Remove ${widget.title}`}
                                  onClick={() => removeWidget(index)}
                                  data-ui-native-button=""
                                >
                                  <Icon name="x" size={14} />
                                </button>
                              </Tip>
                            </div>
                          </div>

                          <div
                            className="bi-size-pill-group"
                            role="group"
                            aria-label={`Size for ${widget.title}`}
                          >
                            {sizeOptions.map(sz => (
                              <button
                                key={sz}
                                type="button"
                                aria-pressed={widget.size === sz}
                                onClick={() => setWidgetSize(index, sz)}
                                className={`bi-size-pill-btn ${widget.size === sz ? 'is-active' : ''}`}
                                data-ui-native-button=""
                              >
                                {sz}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Widget Visualization Body */}
                      {!snap ? (
                        <SectionLoading />
                      ) : isScalar ? (
                        <div className="bi-kpi-body">
                          <div className="bi-kpi-value">{formatBiValue(snap.scalar, unit)}</div>
                          <div className="bi-kpi-delta" data-sentiment={snap.sentiment}>
                            <span aria-hidden="true">{arrowGlyph}</span>
                            <span>{snap.deltaText}</span>
                          </div>
                        </div>
                      ) : widget.chartType === 'line' ? (
                        <TrendLineBody rows={snap.rows} unit={unit} />
                      ) : widget.chartType === 'table' ? (
                        <RankedTableBody rows={snap.rows} unit={unit} />
                      ) : (
                        <BarBreakdownBody rows={snap.rows} unit={unit} />
                      )}
                    </div>

                    {snap && isScalar && <SparklineArea values={snap.sparkline} />}
                  </article>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* ── Add Widget Dialog ── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Add widget to {activeBoard?.name ?? 'board'}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="bi-catalog-toolbar">
              <div className="bi-domain-pills" role="group" aria-label="Filter metrics by domain">
                {([
                  ['all', 'All metrics'],
                  ['support', 'Support & SLA'],
                  ['growth', 'Growth & Finance'],
                  ['operations', 'Operations & Customs'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDomainFilter(key)}
                    className={`bi-domain-pill ${domainFilter === key ? 'is-active' : ''}`}
                    data-ui-native-button=""
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="bi-catalog-search" className="sr-only">
                  Search metrics
                </label>
                <Input
                  id="bi-catalog-search"
                  value={catalogSearch}
                  onChange={e => setCatalogSearch(e.target.value)}
                  placeholder="Search workspace metrics (e.g. tickets, revenue, CIF, turnaround)…"
                />
              </div>
            </div>

            <div className="bi-catalog-grid" role="radiogroup" aria-label="Available widgets">
              {filteredCatalog.map(item => {
                const isSelected = newMetricKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => selectCatalogMetric(item)}
                    className={`bi-catalog-tile ${isSelected ? 'is-selected' : ''}`}
                    data-ui-native-button=""
                  >
                    <span className="bi-catalog-tile-head">
                      <span className="bi-catalog-tile-title">
                        <Icon name={(item.icon as IconName) || 'barChart2'} size={15} color="var(--teal)" />
                        <span>{item.label}</span>
                      </span>
                      {isSelected && <Badge variant="brand">Selected</Badge>}
                    </span>
                    <span className="bi-catalog-tile-desc">{item.description}</span>
                  </button>
                );
              })}
            </div>

            {selectedCatalogItem && (
              <div className="bi-config-grid">
                <div>
                  <label
                    htmlFor="bi-new-widget-title"
                    style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}
                  >
                    Widget title
                  </label>
                  <Input
                    id="bi-new-widget-title"
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    placeholder={selectedCatalogItem.label}
                  />
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)' }}>Widget size</div>
                  <div className="bi-choice-pills" role="group" aria-label="Initial widget size">
                    {(newChartType === 'number' && selectedCatalogItem.supportsFeatured
                      ? (['S', 'M', 'Half', 'Featured'] as BiWidgetSize[])
                      : (['M', 'Half', 'Full'] as BiWidgetSize[])
                    ).map(sz => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setNewSize(sz)}
                        className={`bi-domain-pill ${newSize === sz ? 'is-active' : ''}`}
                        data-ui-native-button=""
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>

                {selectedCatalogItem.supportedChartTypes.length > 1 && (
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)' }}>Display format</div>
                    <div className="bi-choice-pills" role="group" aria-label="Display format">
                      {selectedCatalogItem.supportedChartTypes.map(ct => (
                        <button
                          key={ct}
                          type="button"
                          onClick={() => {
                            setNewChartType(ct);
                            if (ct !== 'number' && (newSize === 'S' || newSize === 'Featured')) {
                              setNewSize('Half');
                            }
                          }}
                          className={`bi-domain-pill ${newChartType === ct ? 'is-active' : ''}`}
                          data-ui-native-button=""
                        >
                          {CHART_LABELS[ct]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>
                    Date window (optional)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <DatePicker
                      date={parseDateOnly(newDateFrom)}
                      onChange={d => setNewDateFrom(toDateOnlyString(d))}
                      placeholder="From"
                      aria-label="Filter from date"
                    />
                    <DatePicker
                      date={parseDateOnly(newDateTo)}
                      onChange={d => setNewDateTo(toDateOnlyString(d))}
                      placeholder="To"
                      aria-label="Filter to date"
                    />
                  </div>
                </div>

                <div style={{ gridColumn: '1 / -1', padding: '12px 14px', borderRadius: 'var(--r-sm)', background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Live workspace preview
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--ink3)' }}>{selectedCatalogItem.formula}</span>
                  </div>
                  {previewLoading ? (
                    <SectionLoading />
                  ) : previewSnap ? (
                    newChartType === 'number' ? (
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                        <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>
                          {formatBiValue(previewSnap.scalar, selectedCatalogItem.unit)}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{previewSnap.deltaText}</span>
                      </div>
                    ) : (
                      <BarBreakdownBody rows={previewSnap.rows.slice(0, 4)} unit={selectedCatalogItem.unit} />
                    )
                  ) : null}
                </div>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={handleAddWidgetConfirm} disabled={!selectedCatalogItem}>
              <Icon name="plus" size={14} />
              Add to board
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Create Custom Board Dialog ── */}
      <Dialog open={newBoardOpen} onOpenChange={setNewBoardOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Create new BI board</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <label
              htmlFor="bi-new-board-name"
              style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}
            >
              Board name
            </label>
            <Input
              id="bi-new-board-name"
              value={newBoardName}
              onChange={e => setNewBoardName(e.target.value)}
              placeholder="e.g. Customs leadership, Q4 operations"
              onKeyDown={e => {
                if (e.key === 'Enter' && newBoardName.trim()) void handleCreateNewBoard();
              }}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setNewBoardOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleCreateNewBoard}
              loading={savingBoard}
              loadingText="Creating…"
            >
              Create board
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export const HuduBIDashboardBuilder = HuduBIBoard;
