import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from '../lib/router.js';
import { apiFetch } from '../lib/api.js';
import { Icon } from '../components/Icon.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { PageHeader } from '../components/PageHeader.js';
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { FltKpiCard, FltChartCard, FltBarChart, FltDonutChart, FltHorizontalBars, FltMetricStrip } from '../components/fleetora/FleetoraKit.js';
import './HuduBI.css';

interface Dashboard {
  period: string;
  generatedAt: string;
  dataLayer: { totalRecords: number; tables: number };
  kpis: { consignmentValueUsd: number; activeCases: number; customers: number; declarations: number; revenueTzs: number; expensesTzs: number };
  shipmentPipeline: { label: string; count: number }[];
  shipmentsByMode: { mode: string; label: string; count: number }[];
  customersBySegment: { segment: string; count: number }[];
  monthlyVolume: { month: string; count: number }[];
}

const usd = (v: number) => v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(2)}M` : `$${Math.round(v).toLocaleString()}`;
const tzs = (v: number) => v >= 1_000_000 ? `TZS ${(v / 1_000_000).toFixed(1)}M` : `TZS ${Math.round(v).toLocaleString()}`;
const monthLabel = (m: string) => { const [y, mo] = m.split('-'); return new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString('en-US', { month: 'short' }); };

const MIX_COLORS = ['var(--teal)', 'var(--gold)', 'var(--blue)', 'var(--purple)', 'var(--ink3)'];
const titleCase = (v: string) => v === 'unset' ? 'No category' : v.charAt(0).toUpperCase() + v.slice(1);

export function HuduBIDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [explain, setExplain] = useState<any | null>(null);
  const [showExplain, setShowExplain] = useState(false);

  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const res = await apiFetch('/v1/hudubi/dashboard'); if (res) setData(res); }
    catch (e) { setError(e instanceof Error ? e.message : 'The figures could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const openExplain = async () => {
    setShowExplain(true);
    if (!explain) { try { setExplain(await apiFetch('/v1/hudubi/explain')); } catch { /* ignore */ } }
  };

  const k = data?.kpis;
  const list = (items: { label: string; count: number }[], none: string) => items.length === 0
    ? <p className="flt-card-sub">{none}</p>
    : <FltHorizontalBars items={items.slice(0, 7).map(i => ({ id: i.label, label: i.label, value: i.count, valueText: i.count.toLocaleString() }))} />;

  return (
    <div className="hbi-page">
      <PageHeader
        crumbs={['HuduBI', 'Overview']}
        titlePlain="Executive"
        titleEm="overview"
        subtitle="Live figures aggregated directly from your operational and finance data."
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={openExplain}>
              <Icon name="info" size={14} /> How this is computed
            </Button>
            <Button type="button" size="sm" onClick={() => navigate('/hudubi/board')}>
              <Icon name="layoutDashboard" size={14} /> BI Board
            </Button>
          </>
        }
      />

      {loading && <SectionLoading label="Loading your data…" />}
      {error && !loading && (
        <Banner variant="error" title="Overview unavailable">{error} <Button type="button" variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
      )}

      {data && k && !loading && (
        <>
          <div className="flt-kpi-grid">
            <FltKpiCard variant="hero" label="Invoiced revenue" value={tzs(k.revenueTzs)} icon="dollarSign" subText="All invoices, tax included" />
            <FltKpiCard label="Recorded expenses" value={tzs(k.expensesTzs)} icon="trendingDown" subText="Shipment and finance expenses" />
            <FltKpiCard label="Consignment value (CIF)" value={usd(k.consignmentValueUsd)} icon="package" subText="All shipment cases" />
            <FltKpiCard variant="accent" label="Shipment cases" value={k.activeCases.toLocaleString()} icon="truck" subText="Open and closed"
              spark={data.monthlyVolume.map(m => m.count)} />
          </div>

          <FltMetricStrip items={[
            { label: 'Customers', value: k.customers.toLocaleString(), icon: 'users' },
            { label: 'Declarations', value: k.declarations.toLocaleString(), icon: 'fileText' },
            { label: 'Records read', value: data.dataLayer.totalRecords.toLocaleString(), icon: 'layers' },
            { label: 'Tables read', value: data.dataLayer.tables, icon: 'table' },
          ]} />

          <div className="flt-grid-main-side">
            <FltChartCard title="New shipment cases" subtitle="Opened in each of the latest active months"
              tableColumns={[{ key: 'm', header: 'Month' }, { key: 'n', header: 'Cases', align: 'right' }]}
              tableRows={data.monthlyVolume.map(m => ({ m: monthLabel(m.month), n: m.count }))}>
              {data.monthlyVolume.length === 0 ? <p className="flt-card-sub">No cases yet.</p>
                : <FltBarChart data={data.monthlyVolume.map(m => ({ label: monthLabel(m.month), primary: m.count, tooltip: `${monthLabel(m.month)}: ${m.count} cases` }))} />}
            </FltChartCard>
            <FltChartCard title="Transport modes" subtitle="Share of shipment cases">
              {data.shipmentsByMode.length === 0 ? <p className="flt-card-sub">No cases yet.</p> : (
                <FltDonutChart singleColLegend size={150} centerValue={k.activeCases.toLocaleString()} centerLabel="cases"
                  slices={data.shipmentsByMode.map((m, i) => ({ label: m.label, value: m.count, color: MIX_COLORS[Math.min(i, MIX_COLORS.length - 1)] }))} />
              )}
            </FltChartCard>
          </div>

          <div className="flt-grid-2">
            <FltChartCard title="Cases by stage" subtitle={data.shipmentPipeline.length > 7 ? `Seven fullest of ${data.shipmentPipeline.length} stages` : 'Where each case stands'}>
              {list(data.shipmentPipeline, 'No cases yet.')}
            </FltChartCard>
            <FltChartCard title="Customers by category" subtitle="From the customer register">
              {list(data.customersBySegment.map(s => ({ label: titleCase(s.segment), count: s.count })), 'No customers yet.')}
            </FltChartCard>
          </div>
        </>
      )}

      {/* Explain drawer */}
      <Sheet open={showExplain} onOpenChange={o => { if (!o) setShowExplain(false); }}>
        <SheetContent className="w-105 sm:max-w-105 flex flex-col p-0 gap-0">
          <div style={{ padding: 24, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <SheetTitle style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>How this is computed</SheetTitle>
            {explain ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {([['Method', explain.modelName], ['What it does', explain.description], ['Basis', explain.rationale], ['Note', explain.note]] as const).map(([label, val]) => val && (
                  <div key={label} style={{ border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: 14 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>{label}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink)', lineHeight: 1.5 }}>{val}</div>
                  </div>
                ))}
              </div>
            ) : <SectionLoading />}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
