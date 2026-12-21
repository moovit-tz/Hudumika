import React, { useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { Icon, type IconName } from '../Icon.js';
import { Badge, type BadgeProps } from '../ui/badge.js';
import { Button } from '../ui/button.js';
import { Trend, type MetricCardProps } from '../MetricCard.js';
import './FleetoraKit.css';

/** Axis figure: 950, 12.5k, 3.4M, 1.2B. */
const fltCompact = (n: number) => {
  const a = Math.abs(n);
  const at = (d: number, u: string) => `${(n / d).toFixed(1).replace(/\.0$/, '')}${u}`;
  return a >= 1e9 ? at(1e9, 'B') : a >= 1e6 ? at(1e6, 'M') : a >= 1e3 ? at(1e3, 'k') : `${Math.round(n * 10) / 10}`;
};

/** Short money for cards: millions above one million, the full figure below it, never "0.0M". */
export const fltMoney = (n: number, currency = 'TZS') => `${currency} ${Math.abs(n) >= 1e6 ? `${(n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })}M` : Math.round(n).toLocaleString('en-US')}`;

/** Real width of a chart's box, so axis text stays one size instead of shrinking with the drawing. */
function useChartWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(220, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

/* ── Sparkline ──────────────────────────────────────────────────────────── */
export function FltSparkline({
  values,
  width = 86,
  height = 28,
  color = 'var(--teal)',
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
}) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 2;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `${pad},${height - pad} ${pts.join(' ')} ${width - pad},${height - pad}`;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      style={{ flexShrink: 0, overflow: 'visible' }}
    >
      <polygon points={area} fill={color} fillOpacity="0.14" />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(' ')}
      />
    </svg>
  );
}

/* ── Radial Ring Gauge ──────────────────────────────────────────────────── */
export function FltRingGauge({
  pct,
  size = 46,
  strokeWidth = 4.5,
  tone = 'brand',
  label,
  onHero = false,
}: {
  pct: number;
  size?: number;
  strokeWidth?: number;
  tone?: 'brand' | 'success' | 'warning' | 'error';
  label?: string;
  onHero?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const stroke =
    tone === 'success'
      ? 'var(--green, #16a34a)'
      : tone === 'warning'
        ? 'var(--gold, #d97706)'
        : tone === 'error'
          ? 'var(--red, #dc2626)'
          : 'var(--teal)';
  const track = onHero ? 'rgba(255, 255, 255, 0.16)' : 'var(--border)';
  const textCol = onHero ? '#ffffff' : 'var(--ink)';

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      aria-label={label ?? `${Math.round(clamped)}%`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={track}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span
        style={{
          position: 'absolute',
          fontSize: size >= 56 ? 13 : 10.5,
          fontWeight: 700,
          color: textCol,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {label ?? `${Math.round(clamped)}%`}
      </span>
    </div>
  );
}

/* ── 18/20-Segment Discrete Capacity / Telemetry Block Meter ───────────── */
export function FltSegmentBar({
  pct,
  segments = 18,
  label,
  valueText,
  warnAbove = 82,
  critAbove = 93,
}: {
  pct: number;
  segments?: number;
  label?: string;
  valueText?: string;
  warnAbove?: number;
  critAbove?: number;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const lit = Math.round((clamped / 100) * segments);
  const stateClass =
    clamped >= critAbove ? 'is-crit' : clamped >= warnAbove ? 'is-warn' : 'is-on';

  return (
    <div className="flt-seg-wrap">
      {(label || valueText) && (
        <div className="flt-seg-head">
          {label ? <span className="flt-seg-label">{label}</span> : <span />}
          {valueText ? <span className="flt-seg-val">{valueText}</span> : null}
        </div>
      )}
      <div
        className="flt-seg-track"
        style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))` }}
        role="progressbar"
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? 'Utilization'}
      >
        {Array.from({ length: segments }, (_, idx) => (
          <span
            key={idx}
            className={`flt-seg-cell ${idx < lit ? stateClass : ''}`}
          />
        ))}
      </div>
    </div>
  );
}

/* ── Bento KPI Card (Hero Obsidian / Clean Surface / Tinted Accent) ─────── */
export function FltKpiCard({
  variant = 'surface',
  label,
  value,
  icon,
  deltaText,
  deltaTone = 'neutral',
  subText,
  spark,
  ringPct,
  ringTone,
  to,
  onClick,
  active = false,
}: {
  variant?: 'hero' | 'surface' | 'accent';
  label: string;
  value: React.ReactNode;
  icon?: IconName;
  deltaText?: React.ReactNode;
  deltaTone?: 'pos' | 'warn' | 'neg' | 'neutral';
  subText?: React.ReactNode;
  spark?: number[];
  ringPct?: number;
  ringTone?: 'brand' | 'success' | 'warning' | 'error';
  to?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  const cls = [
    'flt-kpi-card',
    variant === 'hero' ? 'is-hero' : '',
    variant === 'accent' ? 'is-accent' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const activeStyle: React.CSSProperties | undefined = active
    ? { boxShadow: '0 0 0 2px var(--teal)' }
    : undefined;

  // Money in full ("TZS 1,234,567,890") needs a smaller figure than a count does.
  const isLong = typeof value === 'string' && value.length > 11;

  const inner = (
    <>
      <span className="flt-kpi-top">
        <span className="flt-kpi-label">{label}</span>
        {icon && (
          <span className="flt-kpi-ic">
            <Icon name={icon} size={15} />
          </span>
        )}
      </span>
      <span className="flt-kpi-mid">
        <span className={`flt-kpi-value${isLong ? ' is-long' : ''}`}>{value}</span>
        {typeof ringPct === 'number' ? (
          <FltRingGauge
            pct={ringPct}
            tone={ringTone ?? 'brand'}
            onHero={variant === 'hero'}
          />
        ) : spark && spark.length > 1 ? (
          <FltSparkline
            values={spark}
            color={variant === 'hero' ? '#38bdf8' : 'var(--teal)'}
          />
        ) : null}
      </span>
      {(deltaText || subText) && (
        <span className="flt-kpi-foot">
          {deltaText ? (
            <span className={`flt-kpi-delta is-${deltaTone}`}>{deltaText}</span>
          ) : null}
          {subText ? <span className="flt-kpi-sub">{subText}</span> : null}
        </span>
      )}
    </>
  );

  if (to) {
    return (
      <Link to={to} className={cls} style={activeStyle}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls} style={activeStyle} aria-pressed={active || undefined}>
        {inner}
      </button>
    );
  }
  return (
    <div className={cls} style={activeStyle}>
      {inner}
    </div>
  );
}

/* ── Card row for register pages: takes the same props as MetricsRow ────── */
/**
 * The page's main figure gets the dark card: the one marked `emphasis: 'primary'`, else the first.
 * Loading shows a placeholder and a failure says so; neither ever shows a zero.
 */
export function FltMetricsRow({ cards }: { cards: MetricCardProps[] }) {
  const primary = cards.findIndex(c => c.emphasis === 'primary');
  const hero = primary >= 0 ? primary : 0;
  const accent = cards.length >= 3 ? (hero === cards.length - 1 ? 0 : cards.length - 1) : -1;
  return (
    <div className="flt-kpi-grid is-row" data-cols={Math.min(cards.length, 6)}>
      {cards.map((c, i) => {
        const waiting = c.loading || Boolean(c.error) || c.empty;
        const subs = [
          c.comparisonLabel,
          c.sub1Value && `${c.sub1Label ? `${c.sub1Label}: ` : ''}${c.sub1Value}`,
          c.sub2Value && `${c.sub2Label ? `${c.sub2Label}: ` : ''}${c.sub2Value}`,
          c.updatedLabel,
        ].filter(Boolean).join(' · ');
        return (
          <FltKpiCard
            key={c.title}
            variant={i === hero ? 'hero' : i === accent ? 'accent' : 'surface'}
            label={c.title}
            icon={c.icon}
            value={c.loading ? <span className="mc-skeleton mc-skeleton-value" aria-label={`Loading ${c.title}`} /> : waiting ? '—' : c.value}
            deltaText={!waiting && c.trend ? <Trend val={c.trend} invert={c.invertTrend} /> : undefined}
            spark={waiting ? undefined : c.bars}
            ringPct={waiting ? undefined : c.progress}
            subText={c.loading ? undefined : c.error ? (
              <>{c.error}{c.onRetry && !c.onClick && <Button type="button" variant="outline" size="sm" onClick={c.onRetry}>Try again</Button>}</>
            ) : c.empty ? (c.emptyMessage ?? 'No data for this period') : subs || undefined}
            onClick={c.onClick}
          />
        );
      })}
    </div>
  );
}

/* ── Secondary 4-Column Compact Metric Strip ────────────────────────────── */
export interface FltStripItem {
  label: string;
  value: React.ReactNode;
  icon?: IconName;
  progressPct?: number;
  progressTone?: 'brand' | 'success' | 'warning' | 'error';
  badgeText?: string;
  badgeVariant?: BadgeProps['variant'];
  to?: string;
}

export function FltMetricStrip({ items }: { items: FltStripItem[] }) {
  return (
    <div className="flt-strip-grid">
      {items.map((item, i) => {
        const fillCol =
          item.progressTone === 'success'
            ? 'var(--green, #16a34a)'
            : item.progressTone === 'warning'
              ? 'var(--gold, #d97706)'
              : item.progressTone === 'error'
                ? 'var(--red, #dc2626)'
                : 'var(--teal)';
        const pct = Math.max(0, Math.min(100, item.progressPct ?? 0));
        const content = (
          <>
            <div className="flt-strip-top">
              {item.icon && <Icon name={item.icon} size={13} />}
              <span>{item.label}</span>
            </div>
            <div className="flt-strip-mid">
              <span className="flt-strip-val">{item.value}</span>
              {item.badgeText && (
                <Badge variant={item.badgeVariant ?? 'gray'}>{item.badgeText}</Badge>
              )}
            </div>
            {typeof item.progressPct === 'number' && (
              <div className="flt-strip-bar">
                <div
                  className="flt-strip-bar-fill"
                  style={{ width: `${pct}%`, background: fillCol }}
                />
              </div>
            )}
          </>
        );
        return item.to ? (
          <Link key={i} to={item.to} className="flt-strip-card">
            {content}
          </Link>
        ) : (
          <div key={i} className="flt-strip-card">
            {content}
          </div>
        );
      })}
    </div>
  );
}

/* ── Analytical / Content Card with [Chart | Table] View Toggle ─────────── */
export interface FltMiniColumn {
  key: string;
  header: string;
  align?: 'left' | 'right';
}

export function FltChartCard({
  title,
  subtitle,
  badge,
  headerRight,
  actionLabel,
  actionTo,
  onActionClick,
  flush = false,
  tableColumns,
  tableRows,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  headerRight?: React.ReactNode;
  actionLabel?: string;
  actionTo?: string;
  onActionClick?: () => void;
  flush?: boolean;
  tableColumns?: FltMiniColumn[];
  tableRows?: Record<string, React.ReactNode>[];
  children: React.ReactNode;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const hasTable = Boolean(tableColumns && tableRows && tableRows.length > 0);

  return (
    <section className="flt-card">
      <div className="flt-card-hd">
        <div className="flt-card-titles">
          <div className="flt-card-title-row">
            <h3 className="flt-card-title">{title}</h3>
            {badge}
          </div>
          {subtitle ? <p className="flt-card-sub">{subtitle}</p> : null}
        </div>
        <div className="flt-card-controls">
          {headerRight}
          {hasTable && (
            <div className="flt-view-switch" role="group" aria-label={`${title} view mode`}>
              <button
                type="button"
                className={`flt-view-btn ${view === 'chart' ? 'is-active' : ''}`}
                onClick={() => setView('chart')}
                aria-label="Chart view"
                aria-pressed={view === 'chart'}
              >
                <Icon name="barChart2" size={13} />
              </button>
              <button
                type="button"
                className={`flt-view-btn ${view === 'table' ? 'is-active' : ''}`}
                onClick={() => setView('table')}
                aria-label="Table view"
                aria-pressed={view === 'table'}
              >
                <Icon name="table" size={13} />
              </button>
            </div>
          )}
          {actionLabel && actionTo ? (
            <Link to={actionTo} className="flt-card-link">
              <span>{actionLabel}</span>
              <Icon name="arrowRight" size={12} />
            </Link>
          ) : actionLabel && onActionClick ? (
            <button type="button" onClick={onActionClick} className="flt-card-link" style={{ cursor: 'pointer' }}>
              <span>{actionLabel}</span>
              <Icon name="arrowRight" size={12} />
            </button>
          ) : null}
        </div>
      </div>
      <div className={`flt-card-body ${flush && view === 'chart' ? 'is-flush' : ''}`}>
        {view === 'table' && hasTable && tableColumns && tableRows ? (
          <div className="flt-mini-table-wrap">
            <table className="flt-mini-table">
              <thead>
                <tr>
                  {tableColumns.map(col => (
                    <th key={col.key} className={col.align === 'right' ? 'is-right' : undefined}>
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row, idx) => (
                  <tr key={idx}>
                    {tableColumns.map(col => (
                      <td key={col.key} className={col.align === 'right' ? 'is-right' : undefined}>
                        {row[col.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

/* ── Vertical Bar Chart (Single / Grouped / Stacked + Target Line) ──────── */
export interface FltBarDatum {
  label: string;
  primary: number;
  secondary?: number;
  primaryTone?: 'brand' | 'success' | 'warning' | 'error';
  tooltip?: string;
}

export function FltBarChart({
  data,
  height = 205,
  mode = 'single',
  primaryLabel,
  secondaryLabel,
  primaryColor = 'var(--teal)',
  secondaryColor = 'color-mix(in srgb, var(--ink3) 45%, var(--border))',
  targetValue,
  targetLabel,
  formatY,
}: {
  data: FltBarDatum[];
  height?: number;
  mode?: 'single' | 'grouped' | 'stacked';
  primaryLabel?: string;
  secondaryLabel?: string;
  primaryColor?: string;
  secondaryColor?: string;
  targetValue?: number;
  targetLabel?: string;
  formatY?: (n: number) => string;
}) {
  const [boxRef, w] = useChartWidth();
  if (!data.length) return null;
  const maxVal = Math.max(
    targetValue ?? 0,
    ...data.map(d =>
      mode === 'stacked'
        ? d.primary + (d.secondary ?? 0)
        : Math.max(d.primary, d.secondary ?? 0)
    ),
    1
  );
  const h = height;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const fmt = formatY ?? ((n: number) => fltCompact(n));

  const slotW = plotW / data.length;
  const labelEvery = Math.max(1, Math.ceil((Math.max(...data.map(d => Math.min(10, d.label.length))) * 6 + 6) / slotW));

  const toneColor = (tone?: FltBarDatum['primaryTone']) =>
    tone === 'success'
      ? 'var(--green, #16a34a)'
      : tone === 'warning'
        ? 'var(--gold, #d97706)'
        : tone === 'error'
          ? 'var(--red, #dc2626)'
          : primaryColor;

  return (
    <div ref={boxRef}>
      {(primaryLabel || secondaryLabel) && (
        <div className="flt-legend-row">
          {primaryLabel && (
            <span className="flt-legend-item">
              <span className="flt-legend-dot" style={{ background: primaryColor }} />
              <span>{primaryLabel}</span>
            </span>
          )}
          {secondaryLabel && (
            <span className="flt-legend-item">
              <span className="flt-legend-dot" style={{ background: secondaryColor }} />
              <span>{secondaryLabel}</span>
            </span>
          )}
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        style={{ width: '100%', height, display: 'block' }}
        role="img"
        aria-label={primaryLabel ?? 'Bar chart'}
      >
        {ticks.map((t, i) => {
          const y = padT + plotH - t * plotH;
          const v = t * maxVal;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={i === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="var(--ink3)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {fmt(v)}
              </text>
            </g>
          );
        })}

        {typeof targetValue === 'number' && targetValue > 0 && (
          <g>
            <line
              x1={padL}
              y1={padT + plotH - (Math.min(targetValue, maxVal) / maxVal) * plotH}
              x2={w - padR}
              y2={padT + plotH - (Math.min(targetValue, maxVal) / maxVal) * plotH}
              stroke="var(--gold, #d97706)"
              strokeDasharray="5 4"
              strokeWidth="1.5"
            />
            {targetLabel && (
              <text
                x={w - padR - 4}
                y={padT + plotH - (Math.min(targetValue, maxVal) / maxVal) * plotH - 5}
                textAnchor="end"
                fontSize="10"
                fontWeight="700"
                fill="var(--gold, #d97706)"
              >
                {targetLabel}
              </text>
            )}
          </g>
        )}

        {data.map((d, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const barMaxW = Math.min(34, slotW * 0.62);
          const pH = Math.max(0, (d.primary / maxVal) * plotH);
          const sH = Math.max(0, ((d.secondary ?? 0) / maxVal) * plotH);
          const showLabel = i % labelEvery === 0;

          return (
            <g key={`${d.label}-${i}`}>
              <title>{d.tooltip ?? `${d.label}: ${d.primary}`}</title>
              {mode === 'grouped' ? (
                <>
                  <rect
                    x={cx - barMaxW / 2 - 1}
                    y={padT + plotH - pH}
                    width={barMaxW / 2 - 1}
                    height={pH}
                    rx="3.5"
                    fill={toneColor(d.primaryTone)}
                  />
                  <rect
                    x={cx + 2}
                    y={padT + plotH - sH}
                    width={barMaxW / 2 - 1}
                    height={sH}
                    rx="3.5"
                    fill={secondaryColor}
                  />
                </>
              ) : mode === 'stacked' ? (
                <>
                  <rect
                    x={cx - barMaxW / 2}
                    y={padT + plotH - pH}
                    width={barMaxW}
                    height={pH}
                    rx="3"
                    fill={toneColor(d.primaryTone)}
                  />
                  {sH > 0 && (
                    <rect
                      x={cx - barMaxW / 2}
                      y={padT + plotH - pH - sH}
                      width={barMaxW}
                      height={sH}
                      rx="3"
                      fill={secondaryColor}
                    />
                  )}
                </>
              ) : (
                <rect
                  x={cx - barMaxW / 2}
                  y={padT + plotH - pH}
                  width={barMaxW}
                  height={pH}
                  rx="4"
                  fill={toneColor(d.primaryTone)}
                />
              )}
              {showLabel && (
                <text
                  x={cx}
                  y={h - 9}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--ink3)"
                >
                  {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ── Smooth Area / Multi-Line Chart ─────────────────────────────────────── */
export function FltAreaChart({
  labels,
  series,
  height = 205,
  formatY,
}: {
  labels: string[];
  series: { name: string; values: number[]; color: string; fill?: boolean }[];
  height?: number;
  formatY?: (n: number) => string;
}) {
  const [boxRef, w] = useChartWidth();
  if (!labels.length || !series.length) return null;
  const allVals = series.flatMap(s => s.values);
  const minVal = Math.min(...allVals, 0);
  const maxVal = Math.max(...allVals, minVal < 0 ? 0 : 1);
  const span = maxVal - minVal;
  const h = height;
  const padL = 46;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const fmt = formatY ?? ((n: number) => fltCompact(n));

  const xAt = (i: number) =>
    labels.length === 1 ? padL + plotW / 2 : padL + (i / (labels.length - 1)) * plotW;
  const labelEvery = Math.max(1, Math.ceil((Math.max(...labels.map(l => l.length)) * 6 + 6) / (plotW / labels.length)));
  const yAt = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;

  return (
    <div ref={boxRef}>
      {series.length > 1 && (
        <div className="flt-legend-row">
          {series.map(s => (
            <span key={s.name} className="flt-legend-item">
              <span className="flt-legend-dot" style={{ background: s.color }} />
              <span>{s.name}</span>
            </span>
          ))}
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        style={{ width: '100%', height, display: 'block' }}
        role="img"
        aria-label="Trend area chart"
      >
        {ticks.map((t, i) => {
          const y = padT + plotH - t * plotH;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={i === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--ink3)">
                {fmt(minVal + t * span)}
              </text>
            </g>
          );
        })}

        {series.map(s => {
          const pts = s.values.map((v, i) => ({ x: xAt(i), y: yAt(v), v }));
          if (!pts.length) return null;
          const linePath = pts
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');
          const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${yAt(0).toFixed(1)} L ${pts[0].x.toFixed(1)} ${yAt(0).toFixed(1)} Z`;

          return (
            <g key={s.name}>
              {s.fill !== false && <path d={areaPath} fill={s.color} fillOpacity="0.12" />}
              <path
                d={linePath}
                fill="none"
                stroke={s.color}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {pts.map((p, pi) => (
                <circle
                  key={pi}
                  cx={p.x}
                  cy={p.y}
                  r="3"
                  fill="var(--card-bg, #fff)"
                  stroke={s.color}
                  strokeWidth="1.8"
                >
                  <title>{`${labels[pi] ?? ''}: ${formatY ? formatY(p.v) : p.v.toLocaleString()}`}</title>
                </circle>
              ))}
            </g>
          );
        })}

        {labels.map((lbl, i) => {
          if (i % labelEvery !== 0) return null;
          return (
            <text
              key={`${lbl}-${i}`}
              x={i === labels.length - 1 && i > 0 ? w - 2 : xAt(i)}
              y={h - 8}
              textAnchor={i === labels.length - 1 && i > 0 ? 'end' : 'middle'}
              fontSize="10"
              fill="var(--ink3)"
            >
              {lbl}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

/* ── Multi-Segment Donut Chart + Structured Legend ──────────────────────── */
export interface FltDonutSlice {
  label: string;
  value: number;
  displayValue?: string;
  color: string;
}

export function FltDonutChart({
  slices,
  centerValue,
  centerLabel,
  size = 166,
  singleColLegend = false,
}: {
  slices: FltDonutSlice[];
  centerValue: React.ReactNode;
  centerLabel?: string;
  size?: number;
  singleColLegend?: boolean;
}) {
  const total = slices.reduce((s, d) => s + Math.max(0, d.value), 0);
  const strokeW = 20;
  const r = (size - strokeW) / 2;
  const circ = 2 * Math.PI * r;
  let acc = 0;

  return (
    <div className="flt-donut-layout">
      <div
        style={{
          position: 'relative',
          width: size,
          height: size,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--bg)"
            strokeWidth={strokeW}
          />
          {total > 0 &&
            slices.map((s, idx) => {
              const frac = Math.max(0, s.value) / total;
              const segLen = frac * circ;
              const dashOffset = -acc * circ;
              acc += frac;
              if (segLen <= 0) return null;
              return (
                <circle
                  key={`${s.label}-${idx}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={strokeW}
                  strokeDasharray={`${Math.max(0, segLen - 2)} ${circ}`}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                >
                  <title>{`${s.label}: ${s.displayValue ?? s.value}`}</title>
                </circle>
              );
            })}
        </svg>
        <div
          style={{
            position: 'absolute',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            padding: '0 10px',
          }}
        >
          <span
            style={{
              fontSize: 21,
              fontWeight: 800,
              color: 'var(--ink)',
              lineHeight: 1.1,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {centerValue}
          </span>
          {centerLabel && (
            <span style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>
              {centerLabel}
            </span>
          )}
        </div>
      </div>

      <div className={`flt-donut-list ${singleColLegend ? 'is-single-col' : ''}`}>
        {slices.map((s, idx) => {
          const pct = total > 0 ? Math.round((Math.max(0, s.value) / total) * 100) : 0;
          return (
            <div key={`${s.label}-${idx}`} className="flt-donut-row">
              <span className="flt-donut-lbl">
                <span className="flt-legend-dot" style={{ background: s.color, borderRadius: '50%' }} />
                <span>{s.label}</span>
              </span>
              <span className="flt-donut-val">
                {s.displayValue ?? s.value.toLocaleString()}
                <span className="flt-donut-pct">{pct}%</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Ranked Horizontal Bars (with Optional Secondary Comparison Track) ──── */
export interface FltHorizontalBarItem {
  id?: string;
  label: React.ReactNode;
  value: number;
  valueText: React.ReactNode;
  secondaryValue?: number;
  color?: string;
}

export function FltHorizontalBars({ items }: { items: FltHorizontalBarItem[] }) {
  const max = Math.max(
    ...items.map(i => Math.max(i.value, i.secondaryValue ?? 0)),
    1
  );
  return (
    <div className="flt-hbars">
      {items.map((item, idx) => {
        const pct = Math.max(2, Math.min(100, (item.value / max) * 100));
        const subPct =
          typeof item.secondaryValue === 'number'
            ? Math.max(0, Math.min(100, (item.secondaryValue / max) * 100))
            : null;
        return (
          <div key={item.id ?? idx} className="flt-hbar-item">
            <div className="flt-hbar-head">
              <div className="flt-hbar-title">{item.label}</div>
              <div className="flt-hbar-meta">{item.valueText}</div>
            </div>
            <div className="flt-hbar-track">
              <div
                className="flt-hbar-fill"
                style={{
                  width: `${item.value === 0 ? 0 : pct}%`,
                  background: item.color ?? 'var(--teal)',
                }}
              />
            </div>
            {subPct !== null && (
              <div className="flt-hbar-subtrack">
                <div className="flt-hbar-subfill" style={{ width: `${subPct}%` }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── Inline Table Progress Cell ─────────────────────────────────────────── */
export function FltInlineBar({
  pct,
  label,
  invertWarn = false,
}: {
  pct: number;
  label?: string;
  invertWarn?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const toneClass = invertWarn
    ? clamped < 25
      ? 'is-crit'
      : clamped < 50
        ? 'is-warn'
        : ''
    : clamped >= 93
      ? 'is-crit'
      : clamped >= 80
        ? 'is-warn'
        : '';

  return (
    <div className="flt-inline-bar">
      <div className="flt-inline-track">
        <div className={`flt-inline-fill ${toneClass}`} style={{ width: `${clamped}%` }} />
      </div>
      <span className="flt-inline-pct">{label ?? `${Math.round(clamped)}%`}</span>
    </div>
  );
}

/* ── Calendar Date Badge (`APR 20`) ─────────────────────────────────────── */
export function FltDateBadge({ iso }: { iso: string | null | undefined }) {
  if (!iso) {
    return (
      <div className="flt-date-badge">
        <span className="flt-date-mon">—</span>
        <span className="flt-date-day">—</span>
      </div>
    );
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return (
      <div className="flt-date-badge">
        <span className="flt-date-mon">DATE</span>
        <span className="flt-date-day">•</span>
      </div>
    );
  }
  const mon = d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const day = d.getDate();
  return (
    <div className="flt-date-badge">
      <span className="flt-date-mon">{mon}</span>
      <span className="flt-date-day">{day}</span>
    </div>
  );
}

/* ── Quick Actions Tile Grid ────────────────────────────────────────────── */
export function FltQuickActions({
  items,
  columns = 2,
}: {
  items: { label: string; to: string; icon: IconName; primary?: boolean }[];
  columns?: 2 | 3;
}) {
  return (
    <div
      className="flt-actions-grid"
      style={
        columns === 3
          ? { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }
          : undefined
      }
    >
      {items.map(a => (
        <Link
          key={`${a.to}-${a.label}`}
          to={a.to}
          className={`flt-action-tile ${a.primary ? 'is-primary' : ''}`}
        >
          <Icon name={a.icon} size={16} />
          <span>{a.label}</span>
        </Link>
      ))}
    </div>
  );
}
