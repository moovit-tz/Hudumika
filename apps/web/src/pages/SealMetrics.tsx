import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CUSTOMS_STATUS_LABELS, type CustomsStatus } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { MetricsRow } from '../components/MetricCard.js';
import { Icon, type IconName } from '../components/Icon.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Progress } from '../components/ui/progress.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { apiFetch } from '../lib/api.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { SealPage, SealSection, SealEmpty, SealNote } from './seal/SealKit.js';

interface Metrics {
  totals: { lots: number; consignments: number; pendingExams: number; activeTransfers: number; expiredLots: number; nearExpiryLots: number };
  movementsActivity: { date: string; count: string }[];
  statusBreakdown: { customs_status: string; count: string }[];
}
const dayLabel = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Workspace-wide warehouse activity: movements over 30 days, what needs attention, and stock by customs status. */
export function SealMetrics() {
  const navigate = useNavigate();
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
      ) : <>
        <MetricsRow cards={[
          { title: 'Lots', value: m.totals.lots.toLocaleString(), icon: 'package', onClick: () => navigate('/seal/lots') },
          { title: 'Shipments', value: m.totals.consignments.toLocaleString(), icon: 'truck', onClick: () => navigate('/seal/gate-receiving?view=shipments') },
          { title: 'Transfers under way', value: m.totals.activeTransfers.toLocaleString(), icon: 'arrowRight', onClick: () => navigate('/seal/stock-transfers') },
          { title: 'Movements, 30 days', value: total.toLocaleString(), icon: 'activity', emphasis: 'primary', comparisonLabel: peak.date ? `Busiest: ${dayLabel(peak.date)} (${peak.count})` : undefined },
        ]} />
        <div className="sk-grid-2 sk-grid-wide">
          <SealSection title="Movements per day" description="Receipts, putaway, picks, moves, releases and adjustments over the last 30 days."
            actions={<Link className="sk-link" to="/seal/movements">Movement history</Link>}>
            {total > 0 ? (
              <div className="sk-chart" role="img" aria-label={`${total} movements in 30 days. Busiest day ${dayLabel(peak.date)} with ${peak.count}.`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activity} margin={{ top: 8, right: 4, bottom: 0, left: -20 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="date" tickFormatter={dayLabel} tick={{ fill: 'var(--ink3)', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={32} />
                    <YAxis allowDecimals={false} tick={{ fill: 'var(--ink3)', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip labelFormatter={l => dayLabel(String(l))} cursor={{ fill: 'var(--teal-l)' }} contentStyle={{ background: 'var(--card-bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', color: 'var(--ink)' }} />
                    <Bar dataKey="count" name="Movements" fill="var(--teal)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <SealEmpty icon="activity" title="No movements yet" message="Activity appears as stock is received, moved or released." compact />}
          </SealSection>
          <SealSection title="Needs attention" flush>
            <ul className="sk-list">
              {attention.map(a => (
                <li key={a.label}>
                  <span className="sk-row"><Icon name={a.icon} size={16} color="var(--ink3)" /><span className="sk-stack"><strong>{a.label}</strong><span className="sk-sub">{a.detail}</span></span></span>
                  <Link className="sk-link sk-qty" to={a.path}>{a.value.toLocaleString()}</Link>
                </li>
              ))}
            </ul>
            <div className="sk-section-body"><SealNote>Examinations and expiry are separate checks and can include the same lot.</SealNote></div>
          </SealSection>
        </div>
        <SealSection title="Stock by customs status" actions={<Badge variant="gray">{statusTotal.toLocaleString()} lots</Badge>}>
          {m.statusBreakdown.length ? (
            <div className="sk-status-grid">
              {m.statusBreakdown.map(r => {
                const n = Number(r.count); const pct = statusTotal ? (n / statusTotal) * 100 : 0; const s = r.customs_status as CustomsStatus;
                return (
                  <div key={s} className="sk-status-tile">
                    <div className="sk-row sk-between"><Badge variant={CUSTOMS_STATUS_VARIANT[s] ?? 'gray'}>{CUSTOMS_STATUS_LABELS[s] ?? s}</Badge><span className="sk-sub">{pct.toFixed(pct > 0 && pct < 1 ? 1 : 0)}%</span></div>
                    <strong className="sk-amount">{n.toLocaleString()} <span className="sk-unit">lots</span></strong>
                    <Progress value={pct} aria-label={`${CUSTOMS_STATUS_LABELS[s] ?? s}: ${pct.toFixed(0)}% of lots`} />
                  </div>
                );
              })}
            </div>
          ) : <p className="sk-sub">The breakdown appears once lots are recorded.</p>}
        </SealSection>
      </>}
    </SealPage>
  );
}
