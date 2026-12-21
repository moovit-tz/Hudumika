import { useCallback, useEffect, useState } from 'react';
import { Link } from '../lib/router.js';
import { CUSTOMS_STATUS_LABELS, type CustomsStatus } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Icon, type IconName } from '../components/Icon.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealEmpty, SealNote } from './seal/SealKit.js';
import { FltKpiCard, FltChartCard, FltBarChart, FltDonutChart } from '../components/fleetora/FleetoraKit.js';

const PALETTE = ['var(--teal)', 'var(--blue, #2563eb)', 'var(--gold, #d97706)', 'var(--green, #16a34a)', 'var(--red, #dc2626)', 'var(--ink3)'];

interface Metrics {
  totals: { lots: number; consignments: number; pendingExams: number; activeTransfers: number; expiredLots: number; nearExpiryLots: number };
  movementsActivity: { date: string; count: string }[];
  statusBreakdown: { customs_status: string; count: string }[];
}
const dayLabel = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Workspace-wide warehouse activity: movements over 30 days, what needs attention, and stock by customs status. */
export function SealMetrics() {
  const [m, setM] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setM(await apiFetch<Metrics>('/v1/seal/analytics')); setUpdatedAt(new Date()); }
    catch (e) { setError(e instanceof Error ? e.message : 'The reports could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const activity = m?.movementsActivity.map(r => ({ date: r.date.slice(0, 10), count: Number(r.count) })) ?? [];
  const total = activity.reduce((s, r) => s + r.count, 0);
  const statusTotal = m?.statusBreakdown.reduce((s, r) => s + Number(r.count), 0) ?? 0;
  const peak = activity.reduce((b, r) => r.count > b.count ? r : b, { date: '', count: 0 });

  function exportCsv() {
    if (!m) return;
    const rows = [['Section', 'Item', 'Value'], ...Object.entries(m.totals).map(([k, v]) => ['Snapshot', k, String(v)]), ...activity.map(r => ['Movements', r.date, String(r.count)]),
      ...m.statusBreakdown.map(r => ['Customs status', CUSTOMS_STATUS_LABELS[r.customs_status as CustomsStatus] ?? r.customs_status, r.count])];
    const csv = rows.map(r => r.map(c => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `seal-operations-${(updatedAt ?? new Date()).toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const attention: { label: string; detail: string; value: number; path: string; icon: IconName }[] = m ? [
    { label: 'Customs examinations waiting', detail: 'To complete or waive', value: m.totals.pendingExams, path: '/seal/examinations', icon: 'search' },
    { label: 'Lots past their limit', detail: 'Check expiry and the next step', value: m.totals.expiredLots, path: '/seal/lots', icon: 'alertTriangle' },
    { label: 'Lots expiring within 30 days', detail: 'Plan rotation or release', value: m.totals.nearExpiryLots, path: '/seal/lots', icon: 'clock' },
  ] : [];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Reports', 'Operations']} titlePlain="Operations" titleEm="reports"
        subtitle={`Activity across all facilities.${updatedAt ? ` Updated ${updatedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.` : ''}`}
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={14} /></Button>
          <Button variant="outline" onClick={exportCsv} disabled={!m || loading}><Icon name="download" size={14} /><span>Export CSV</span></Button>
        </>} />
      {error && <Banner variant="error">{error}{m ? ' Showing the last snapshot.' : ''}</Banner>}
      {loading && !m ? <SectionLoading label="Loading reports…" /> : !m ? (
        <SealSection><SealEmpty icon="barChart" title="Reports are unavailable" message="Refresh to try again." action={<Button variant="outline" onClick={() => void load()}>Try again</Button>} /></SealSection>
      ) : <div className="flt-page">
        <div className="flt-kpi-grid">
          <FltKpiCard variant="hero" label="Movements, 30 days" value={total.toLocaleString()} icon="activity"
            spark={activity.length > 1 ? activity.map(r => r.count) : undefined}
            subText={peak.date ? `Busiest: ${dayLabel(peak.date)} (${peak.count})` : 'No movements yet'} to="/seal/movements" />
          <FltKpiCard label="Lots" value={m.totals.lots.toLocaleString()} icon="package" to="/seal/lots" subText={`${m.totals.activeTransfers.toLocaleString()} transfers under way`} />
          <FltKpiCard label="Shipments" value={m.totals.consignments.toLocaleString()} icon="truck" to="/seal/gate-receiving?view=shipments" subText="Consignments recorded" />
          <FltKpiCard variant="accent" label="Pending examinations" value={m.totals.pendingExams.toLocaleString()} icon="search" to="/seal/examinations"
            deltaText={`${m.totals.expiredLots} expired · ${m.totals.nearExpiryLots} near expiry`} deltaTone={m.totals.expiredLots > 0 ? 'neg' : m.totals.nearExpiryLots > 0 ? 'warn' : 'pos'} />
        </div>
        <div className="flt-grid-main-side">
          <FltChartCard title="Movements per day" subtitle="Receipts, putaway, picks, moves, releases and adjustments over 30 days"
            actionLabel="Movement history" actionTo="/seal/movements"
            tableColumns={[{ key: 'd', header: 'Date' }, { key: 'n', header: 'Movements', align: 'right' }]}
            tableRows={activity.map(r => ({ d: dayLabel(r.date), n: r.count }))}>
            {total > 0
              ? <FltBarChart data={activity.map(r => ({ label: dayLabel(r.date), primary: r.count, primaryTone: r.date === peak.date ? 'warning' : 'brand', tooltip: `${dayLabel(r.date)}: ${r.count}` }))} formatY={v => String(Math.round(v))} />
              : <SealEmpty icon="activity" title="No movements yet" message="Activity appears as stock is received, moved or released." compact />}
          </FltChartCard>
          <FltChartCard title="Needs attention" subtitle="Examinations and expiry are separate checks and can include the same lot">
            <div className="flt-alert-list">
              {attention.map(a => (
                <Link key={a.label} to={a.path} className={`flt-alert-item ${a.value > 0 ? (a.icon === 'alertTriangle' ? 'is-crit' : 'is-warn') : ''}`}>
                  <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name={a.icon} size={15} /></span>
                    <span className="flt-alert-text"><span className="flt-alert-title">{a.label}</span><span className="flt-alert-sub">{a.detail}</span></span></span>
                  <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{a.value.toLocaleString()}</strong>
                </Link>
              ))}
            </div>
          </FltChartCard>
        </div>
        <FltChartCard title="Stock by customs status" subtitle={`${statusTotal.toLocaleString()} lots across all facilities`}
          tableColumns={[{ key: 's', header: 'Status' }, { key: 'n', header: 'Lots', align: 'right' }, { key: 'p', header: 'Share', align: 'right' }]}
          tableRows={m.statusBreakdown.map(r => ({ s: CUSTOMS_STATUS_LABELS[r.customs_status as CustomsStatus] ?? r.customs_status, n: Number(r.count).toLocaleString(), p: `${statusTotal ? Math.round((Number(r.count) / statusTotal) * 100) : 0}%` }))}>
          {m.statusBreakdown.length ? (
            <FltDonutChart size={160} centerValue={statusTotal.toLocaleString()} centerLabel="lots"
              slices={m.statusBreakdown.map((r, i) => ({ label: CUSTOMS_STATUS_LABELS[r.customs_status as CustomsStatus] ?? r.customs_status, value: Number(r.count), color: PALETTE[i % PALETTE.length] }))} />
          ) : <p className="sk-sub">The breakdown appears once lots are recorded.</p>}
        </FltChartCard>
        <SealNote>Figures are workspace-wide and refresh on demand.</SealNote>
      </div>}
    </SealPage>
  );
}
