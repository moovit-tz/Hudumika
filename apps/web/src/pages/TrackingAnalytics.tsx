import React, { useState, useEffect } from 'react';
import { apiFetch } from '../lib/api.js';
import { Icon } from '../components/Icon.js';
import { PageHeader } from '../components/PageHeader.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import {
  FltKpiCard, FltChartCard, FltBarChart, FltAreaChart, FltDonutChart, FltSegmentBar, FltHorizontalBars,
} from '../components/fleetora/FleetoraKit.js';

interface VehicleScore { vehicle_id: string; name: string; score: number }
interface Analytics {
  fleet_health_score: number | null;
  health_breakdown: Record<string, number>;
  vehicle_scores: VehicleScore[];
  cost_breakdown: { fuel: number; maintenance: number };
  fuel_by_month: { month: string; cost: number; liters: number }[];
  on_time_trip_pct: number | null;
  documents_expiring_30d: number;
  vehicle_status_breakdown: { active: number; out_of_service: number; rented: number };
  total_cost_by_month: { month: string; fuel: number; service: number; total: number }[];
  cost_per_km_by_month: { month: string; cost_per_km: number }[];
  latest_meter_readings: { vehicle_name: string; reading_km: number; recorded_at: string; source: string }[];
  on_time_service_compliance: { all_time_pct: number | null; last_30d_pct: number | null };
  overdue_service_count: number;
  work_orders: { scheduled: number; overdue: number };
  issues_summary: {
    total: number; by_status: Record<string, number>; by_severity: Record<string, number>;
    avg_resolution_hours: number | null; overdue: number;
  };
}

const BUCKET_COLORS: Record<string, string> = {
  Excellent: 'var(--green, #16a34a)', Good: 'var(--teal)', Fair: 'var(--gold, #d97706)',
  Poor: 'color-mix(in srgb, var(--red, #dc2626) 70%, var(--gold, #d97706))', Critical: 'var(--red, #dc2626)',
};
const n0 = (n: number) => Math.round(n).toLocaleString();

function UpgradeEmptyState({ feature }: { feature: string }) {
  return (
    <div style={{ padding: '0 0 24px' }}>
      <div style={{ background: 'var(--card-bg, var(--white))', border: '1px dashed var(--border)', borderRadius: 'var(--r)', padding: '60px 20px', textAlign: 'center' }}>
        <Icon name="lock" size={28} color="var(--ink3)" />
        <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginTop: 12 }}>{feature} is an Enterprise feature</div>
        <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 6 }}>Upgrade your plan to unlock this tool.</div>
        <Button asChild className="mt-4"><a href="/subscription">View plans</a></Button>
      </div>
    </div>
  );
}

function StatRow({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'error' }) {
  return (
    <div className="flt-donut-row" style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
      <span className="flt-donut-lbl">{label}</span>
      <span className="flt-donut-val" style={tone === 'error' ? { color: 'var(--red)' } : undefined}>{value}</span>
    </div>
  );
}

export const TrackingAnalytics: React.FC = () => {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<Analytics>('/v1/tracking/analytics')
      .then(setData)
      .catch((e: Error) => { if (e.message?.includes('plan')) setLocked(true); else setError(e.message || 'Unable to load analytics.'); })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <PageLoading label="Loading fleet analytics…" />;
  if (locked) return <UpgradeEmptyState feature="Fleet Analytics" />;
  if (!data) return <div role="alert"><p>{error || 'No analytics available.'}</p><Button onClick={() => window.location.reload()}>Retry</Button></div>;

  const score = data.fleet_health_score;
  const totalSpend = data.cost_breakdown.fuel + data.cost_breakdown.maintenance;
  const spendSpark = data.total_cost_by_month.map(c => c.total);
  const statusTotal = data.vehicle_status_breakdown.active + data.vehicle_status_breakdown.out_of_service + data.vehicle_status_breakdown.rented;
  const healthSlices = Object.entries(data.health_breakdown).map(([k, v]) => ({ label: k, value: v, color: BUCKET_COLORS[k] ?? 'var(--ink3)' }));
  const healthCount = healthSlices.reduce((a, b) => a + b.value, 0);

  return (
    <div className="flt-page">
      <PageHeader
        crumbs={['HuduFreight', 'Analytics']}
        titlePlain="Fleet"
        titleEm="analytics"
        subtitle="Fleet health, operating cost, service compliance and on-time performance"
      />

      <div className="flt-kpi-grid">
        <FltKpiCard variant="hero" label="Fleet health score" icon="activity"
          value={score == null ? '—' : score} ringPct={score ?? 0}
          ringTone={score == null ? 'brand' : score >= 80 ? 'success' : score >= 60 ? 'brand' : 'warning'}
          subText="Rule-based; not mechanical diagnostics" />
        <FltKpiCard label="On-time trips" icon="clock"
          value={data.on_time_trip_pct != null ? `${data.on_time_trip_pct}%` : '—'}
          ringPct={data.on_time_trip_pct ?? undefined}
          subText={data.on_time_trip_pct != null ? 'Completed on schedule' : 'No completed-trip timing data'} />
        <FltKpiCard label="Service compliance (30d)" icon="checkCircle"
          value={data.on_time_service_compliance.last_30d_pct != null ? `${data.on_time_service_compliance.last_30d_pct}%` : '—'}
          deltaText={`${data.overdue_service_count} overdue`} deltaTone={data.overdue_service_count > 0 ? 'neg' : 'pos'}
          subText={data.on_time_service_compliance.all_time_pct != null ? `${data.on_time_service_compliance.all_time_pct}% all time` : undefined} />
        <FltKpiCard variant="accent" label="Fuel & maintenance (90d)" icon="wallet"
          value={n0(totalSpend)} spark={spendSpark.length > 1 ? spendSpark : undefined}
          deltaText={`${data.documents_expiring_30d} docs expiring`} deltaTone={data.documents_expiring_30d > 0 ? 'warn' : 'neutral'} />
      </div>

      <FltChartCard title="Health score by vehicle" subtitle="Each vehicle's rule-based score; dashed line is the 80-point target"
        tableColumns={[{ key: 'v', header: 'Vehicle' }, { key: 's', header: 'Score', align: 'right' }]}
        tableRows={data.vehicle_scores.map(v => ({ v: v.name, s: v.score }))}>
        {data.vehicle_scores.length === 0 ? <p className="flt-card-sub">No vehicles to score.</p> : (
          <FltBarChart
            data={data.vehicle_scores.map(v => ({ label: v.name, primary: v.score, primaryTone: v.score >= 80 ? 'success' : v.score >= 60 ? 'brand' : v.score >= 40 ? 'warning' : 'error', tooltip: `${v.name}: ${v.score}` }))}
            targetValue={80} targetLabel="Target 80" formatY={n => String(Math.round(n))} />
        )}
      </FltChartCard>

      <div className="flt-grid-main-side">
        <FltChartCard title="Operating cost by month" subtitle="Fuel and service spend, stacked"
          tableColumns={[{ key: 'm', header: 'Month' }, { key: 'f', header: 'Fuel', align: 'right' }, { key: 's', header: 'Service', align: 'right' }, { key: 't', header: 'Total', align: 'right' }]}
          tableRows={data.total_cost_by_month.map(c => ({ m: c.month, f: n0(c.fuel), s: n0(c.service), t: <strong>{n0(c.total)}</strong> }))}>
          {data.total_cost_by_month.length === 0 ? <p className="flt-card-sub">No cost data yet.</p> : (
            <FltBarChart mode="stacked" primaryLabel="Fuel" secondaryLabel="Service"
              secondaryColor="var(--gold, #d97706)"
              data={data.total_cost_by_month.map(c => ({ label: c.month, primary: c.fuel, secondary: c.service, tooltip: `${c.month}: fuel ${n0(c.fuel)}, service ${n0(c.service)}` }))} />
          )}
        </FltChartCard>

        <FltChartCard title="Health breakdown" subtitle="Vehicles by score band"
          tableColumns={[{ key: 'b', header: 'Band' }, { key: 'n', header: 'Vehicles', align: 'right' }]}
          tableRows={healthSlices.map(h => ({ b: h.label, n: h.value }))}>
          {healthCount === 0 ? <p className="flt-card-sub">No vehicles to score.</p> : (
            <FltDonutChart slices={healthSlices} centerValue={healthCount} centerLabel="vehicles" size={150} />
          )}
        </FltChartCard>
      </div>

      <div className="flt-grid-2">
        <FltChartCard title="Fuel consumption trend" subtitle="Monthly fuel cost and litres"
          tableColumns={[{ key: 'm', header: 'Month' }, { key: 'c', header: 'Cost', align: 'right' }, { key: 'l', header: 'Litres', align: 'right' }]}
          tableRows={data.fuel_by_month.map(f => ({ m: f.month, c: n0(f.cost), l: n0(f.liters) }))}>
          {data.fuel_by_month.length === 0 ? <p className="flt-card-sub">No fuel fills logged yet.</p> : (
            <FltAreaChart labels={data.fuel_by_month.map(f => f.month)}
              series={[{ name: 'Fuel cost', values: data.fuel_by_month.map(f => f.cost), color: 'var(--teal)' }]} height={180} />
          )}
        </FltChartCard>
        <FltChartCard title="Cost per km" subtitle="Total operating cost divided by trip distance"
          tableColumns={[{ key: 'm', header: 'Month' }, { key: 'c', header: 'Cost / km', align: 'right' }]}
          tableRows={data.cost_per_km_by_month.map(c => ({ m: c.month, c: c.cost_per_km.toFixed(2) }))}>
          {data.cost_per_km_by_month.length === 0 ? <p className="flt-card-sub">Not enough trip distance data yet.</p> : (
            <FltAreaChart labels={data.cost_per_km_by_month.map(c => c.month)} formatY={n => n.toFixed(1)}
              series={[{ name: 'Cost / km', values: data.cost_per_km_by_month.map(c => c.cost_per_km), color: 'var(--gold, #d97706)' }]} height={180} />
          )}
        </FltChartCard>
      </div>

      <div className="flt-grid-3">
        <FltChartCard title="Vehicle status" subtitle={`${statusTotal} vehicles`}>
          <div style={{ display: 'grid', gap: 12 }}>
            <FltSegmentBar pct={statusTotal ? (data.vehicle_status_breakdown.active / statusTotal) * 100 : 0} label="Active" valueText={String(data.vehicle_status_breakdown.active)} warnAbove={101} critAbove={101} />
            <FltSegmentBar pct={statusTotal ? (data.vehicle_status_breakdown.rented / statusTotal) * 100 : 0} label="Rented" valueText={String(data.vehicle_status_breakdown.rented)} warnAbove={101} critAbove={101} />
            <FltSegmentBar pct={statusTotal ? (data.vehicle_status_breakdown.out_of_service / statusTotal) * 100 : 0} label="Out of service" valueText={String(data.vehicle_status_breakdown.out_of_service)} warnAbove={0.01} critAbove={30} />
            <StatRow label="Work orders scheduled" value={data.work_orders.scheduled} />
            <StatRow label="Work orders overdue" value={data.work_orders.overdue} tone={data.work_orders.overdue > 0 ? 'error' : undefined} />
          </div>
        </FltChartCard>

        <FltChartCard title="Issues & resolution" subtitle={`${data.issues_summary.total} issues logged`}
          badge={data.issues_summary.overdue > 0 ? <Badge variant="error">{data.issues_summary.overdue} overdue</Badge> : undefined}>
          {Object.keys(data.issues_summary.by_status).length === 0 ? <p className="flt-card-sub">No issues logged.</p> : (
            <FltHorizontalBars items={Object.entries(data.issues_summary.by_status).map(([k, v]) => ({ id: k, label: k.replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase()), value: v, valueText: v }))} />
          )}
          <div style={{ marginTop: 12 }}>
            <StatRow label="Avg. resolution time" value={data.issues_summary.avg_resolution_hours != null ? `${data.issues_summary.avg_resolution_hours} h` : '—'} />
            {Object.entries(data.issues_summary.by_severity).map(([k, v]) => <StatRow key={k} label={`${k.charAt(0)}${k.slice(1).toLowerCase()} priority`} value={v} />)}
          </div>
        </FltChartCard>

        <FltChartCard title="Latest meter readings" subtitle="Most recent odometer per vehicle"
          tableColumns={[{ key: 'v', header: 'Vehicle' }, { key: 'k', header: 'Km', align: 'right' }, { key: 'd', header: 'Date', align: 'right' }]}
          tableRows={data.latest_meter_readings.map(r => ({ v: r.vehicle_name, k: n0(r.reading_km), d: new Date(r.recorded_at).toLocaleDateString() }))}>
          {data.latest_meter_readings.length === 0 ? <p className="flt-card-sub">No meter readings logged yet.</p> : (
            <FltHorizontalBars items={data.latest_meter_readings.slice(0, 6).map((r, i) => ({ id: `${r.vehicle_name}-${i}`, label: r.vehicle_name, value: r.reading_km, valueText: `${n0(r.reading_km)} km` }))} />
          )}
        </FltChartCard>
      </div>
    </div>
  );
};
