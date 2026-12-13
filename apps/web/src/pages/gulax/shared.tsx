import React from 'react';
import { Icon, type IconName } from '../../components/Icon.js';
import { Badge } from '../../components/ui/badge.js';

export const TH: React.CSSProperties = {
  padding: '10px 18px',
  textAlign: 'left',
  fontSize: 11,
  fontWeight: 600,
  color: 'var(--ink3)',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  background: 'var(--card-sunken, var(--bg))',
  borderBottom: '1px solid var(--border)',
  whiteSpace: 'nowrap',
};

export const TD: React.CSSProperties = {
  padding: '13px 18px',
  borderBottom: '1px solid var(--border)',
  verticalAlign: 'middle',
  color: 'var(--ink)',
};

export const LABEL: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--ink3)',
  display: 'block',
  marginBottom: 4,
};

export function fmtTzs(amount: number | null | undefined, currency = 'TZS'): string {
  const n = Number(amount ?? 0);
  return `${currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

export function fmtMinor(minor: number | null | undefined, currency = 'USD'): string {
  const n = Number(minor ?? 0) / 100;
  return `${currency} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export interface KpiItem {
  label: string;
  value: string | number;
  icon: IconName;
  tone?: 'teal' | 'blue' | 'green' | 'gold' | 'red';
  sub?: string;
  delta?: string;
  deltaTone?: 'pos' | 'warn' | 'neg' | 'neutral';
}

const TONE_COLOR: Record<NonNullable<KpiItem['tone']>, string> = {
  teal: 'var(--teal)',
  blue: 'var(--blue)',
  green: 'var(--green)',
  gold: 'var(--gold)',
  red: 'var(--red)',
};

export function GerejiKpiGrid({ items }: { items: KpiItem[] }) {
  return (
    <div className="g-kpi-grid">
      {items.map((item) => {
        const color = TONE_COLOR[item.tone ?? 'teal'];
        return (
          <div className="g-kpi-card" key={item.label}>
            <div className="g-kpi-head">
              <span className="g-kpi-label">{item.label}</span>
              <span
                className="g-kpi-icon"
                style={{
                  background: `color-mix(in srgb, ${color} 12%, transparent)`,
                  color,
                }}
              >
                <Icon name={item.icon} size={15} />
              </span>
            </div>
            <div className="g-kpi-value">{item.value}</div>
            {(item.sub || item.delta) && (
              <div className="g-kpi-foot">
                <span>{item.sub ?? ''}</span>
                {item.delta && (
                  <span className={`g-kpi-delta ${item.deltaTone ?? 'neutral'}`}>
                    {item.delta}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface FilterPillOption {
  value: string;
  label: string;
  count?: number;
}

export function GerejiFilterPills({
  options,
  value,
  onChange,
}: {
  options: FilterPillOption[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="g-pills" role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          className={`g-pill ${value === opt.value ? 'active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          <span>{opt.label}</span>
          {opt.count !== undefined && (
            <span className="g-pill-count">{opt.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function GerejiDemoBanner({
  visible,
  entityLabel,
}: {
  visible: boolean;
  entityLabel: string;
}) {
  if (!visible) return null;
  return (
    <div className="g-demo-strip">
      <div className="g-demo-strip-left">
        <Badge variant="brand">Demo Preview</Badge>
        <span>
          Showing production-ready sample {entityLabel}. Creating a new record saves directly to your Hudumika workspace and switches this view to live data.
        </span>
      </div>
    </div>
  );
}

export function GerejiProgressBar({
  label,
  valueText,
  percent,
  color = 'var(--teal)',
}: {
  label: string;
  valueText: string;
  percent: number;
  color?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="g-progress-wrap">
      <div className="g-progress-head">
        <span style={{ color: 'var(--ink2)', fontWeight: 500 }}>{label}</span>
        <span className="g-mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>
          {valueText}
        </span>
      </div>
      <div className="g-progress-track">
        <div
          className="g-progress-fill"
          style={{ width: `${clamped}%`, background: color }}
        />
      </div>
    </div>
  );
}

export function GerejiEmptyState({
  icon = 'clipboard',
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div style={{ padding: '44px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 'var(--r)',
          background: 'var(--card-sunken, var(--bg))',
          border: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--ink3)',
        }}
      >
        <Icon name={icon} size={20} />
      </div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--ink3)', maxWidth: 380 }}>{description}</div>
      {action && <div style={{ marginTop: 4 }}>{action}</div>}
    </div>
  );
}
