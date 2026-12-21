import React, { useState, useEffect, useCallback } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { apiFetch } from '../lib/api.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { FltMetricsRow, FltChartCard, FltHorizontalBars } from '../components/fleetora/FleetoraKit.js';
import { SectionLoading } from '../components/ui/spinner.js';
import './HuduBI.css';

interface Analytics {
  topCustomers: { id?: string; name: string; cases: number; cifUsd: number }[];
  cifByMode: { mode: string; cifUsd: number; cases: number }[];
  byOriginPort: { port: string; count: number }[];
}

const MODE_LABELS: Record<string, string> = { SEA_FCL: 'Sea (FCL)', SEA_LCL: 'Sea (LCL)', AIR: 'Air', ROAD: 'Road', RAIL: 'Rail' };
const usd = (v: number) => v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(2)}M` : `$${Math.round(v).toLocaleString()}`;

export function HuduBIAnalytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const res = await apiFetch('/v1/hudubi/analytics'); if (res) setData(res); }
    catch (e) { setError(e instanceof Error ? e.message : 'The figures could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const totalCif = data?.cifByMode.reduce((sum, m) => sum + m.cifUsd, 0) ?? 0;
  const totalCases = data?.cifByMode.reduce((sum, m) => sum + m.cases, 0) ?? 0;
  const modeName = (mode: string) => MODE_LABELS[mode] || mode;
  const topMode = data?.cifByMode[0];
  const topPort = data?.byOriginPort.find(p => p.port !== 'Unspecified');

  return (
    <div className="hbi-page">
      <PageHeader
        crumbs={['HuduBI', 'Analytics']}
        titlePlain="Analytics &"
        titleEm="reports"
        subtitle="Where your consignment value and volume concentrate — computed from your shipment and customer records."
      />

      {loading && <SectionLoading />}
      {error && !loading && (
        <Banner variant="error" title="Analytics unavailable">{error} <Button type="button" variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
      )}

      {data && !loading && (
        <>
          <FltMetricsRow cards={[
            { title: 'Consignment value (CIF)', value: usd(totalCif), comparisonLabel: 'All shipment cases', icon: 'package', emphasis: 'primary' },
            { title: 'Average per case', value: usd(totalCases ? totalCif / totalCases : 0), comparisonLabel: `${totalCases.toLocaleString()} cases`, icon: 'barChart', empty: totalCases === 0, emptyMessage: 'No cases yet' },
            { title: 'Highest-value mode', value: topMode ? modeName(topMode.mode) : '—', comparisonLabel: topMode ? usd(topMode.cifUsd) : undefined, icon: 'truck' },
            { title: 'Busiest origin port', value: topPort?.port ?? '—', comparisonLabel: topPort ? `${topPort.count} cases` : 'No port recorded', icon: 'anchor' },
          ]} />

          <div className="flt-grid-main-side">
            <FltChartCard title="Top customers" subtitle="By number of shipment cases, with total CIF value"
              tableColumns={[{ key: 'c', header: 'Customer' }, { key: 'n', header: 'Cases', align: 'right' }, { key: 'v', header: 'CIF value', align: 'right' }]}
              tableRows={data.topCustomers.map(c => ({ c: c.name, n: c.cases, v: usd(c.cifUsd) }))}>
              {data.topCustomers.length === 0 ? <p className="flt-card-sub">No customer activity yet.</p> : (
                <FltHorizontalBars items={data.topCustomers.map(c => ({
                  id: c.id ?? c.name, value: c.cases, valueText: `${c.cases} case${c.cases === 1 ? '' : 's'} · ${usd(c.cifUsd)}`,
                  label: <span className="hbi-customer"><CompanyAvatar id={c.id} name={c.name} size={24} /><span>{c.name}</span></span>,
                }))} />
              )}
            </FltChartCard>
            <FltChartCard title="Origin ports" subtitle="Where shipments come from">
              {data.byOriginPort.length === 0 ? <p className="flt-card-sub">No shipments yet.</p>
                : <FltHorizontalBars items={data.byOriginPort.map(p => ({ id: p.port, label: p.port === 'Unspecified' ? 'No port recorded' : p.port, value: p.count, valueText: p.count.toLocaleString(), color: p.port === 'Unspecified' ? 'var(--ink3)' : undefined }))} />}
            </FltChartCard>
          </div>

          <FltChartCard title="Consignment value by mode" subtitle="Total CIF in US dollars">
            {data.cifByMode.length === 0 ? <p className="flt-card-sub">No shipments yet.</p>
              : <FltHorizontalBars items={data.cifByMode.map(m => ({ id: m.mode, label: `${modeName(m.mode)} · ${m.cases} case${m.cases === 1 ? '' : 's'}`, value: m.cifUsd, valueText: usd(m.cifUsd) }))} />}
          </FltChartCard>
        </>
      )}
    </div>
  );
}
