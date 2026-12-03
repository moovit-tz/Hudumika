import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Icon } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { MetricsRow } from '../components/MetricCard.js';
import { SectionCard } from '../components/SectionCard.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { apiFetch } from '../lib/api.js';
import { formatAmount } from '../lib/currency.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { detectShippingLine } from '../components/container/shippingLines.js';

import { useCargoAppName } from '../hooks/useCargoAppName.js';
interface Summary {
  shipments: number;
  containers: number;
  delayed_shipments: number;
  shipments_at_pod: number;
}

interface CarrierRow {
  carrier: string;
  shipments: number;
  on_time_pct: number | null;
  avg_deviation_days: number | null;
  avg_transit_days: number | null;
}

interface LaneRow {
  lane: string;
  shipments: number;
  avg_delay_days: number | null;
  avg_transit_days: number | null;
}

interface RegionRow {
  country: string;
  shipments: number;
  avg_delay_days: number | null;
}

interface DemurrageAnalysis {
  total_containers: number;
  active_containers: number;
  total_demurrage_cost: number;
  by_carrier: Record<string, { count: number; cost: number }>;
  monthly_trend: { month: string; cost: number; avg_days: number; containers: number }[];
}

function ReliabilityBadge({ pct }: { pct: number | null }) {
  if (pct === null) return <span style={{ color: 'var(--ink3)', fontSize: 12.5 }}>—</span>;
  const variant = pct >= 80 ? 'success' : pct >= 50 ? 'warning' : 'error';
  const label = pct >= 80 ? 'HIGH' : pct >= 50 ? 'MED' : 'LOW';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>
      <Badge variant={variant}>{label}</Badge>
    </div>
  );
}

function RankedBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div style={{ width: '100%', height: 6, borderRadius: 'var(--r-sm)', background: 'var(--bg)', overflow: 'hidden' }}>
      <div style={{ width: `${pct}%`, height: '100%', borderRadius: 'var(--r-sm)', background: color }} />
    </div>
  );
}

function EmptyPanel({ icon, title, sub }: { icon: any; title: string; sub: string }) {
  return (
    <div style={{ padding: '32px 20px', textAlign: 'center', color: 'var(--ink3)' }}>
      <Icon name={icon} size={24} color="var(--border2)" />
      <div style={{ marginTop: 10, fontSize: 13.5, fontWeight: 600, color: 'var(--ink2)' }}>{title}</div>
      <div style={{ marginTop: 4, fontSize: 12.5 }}>{sub}</div>
    </div>
  );
}

const panelSubStyle: React.CSSProperties = { fontSize: 12, color: 'var(--ink3)', marginBottom: 14 };

export function CargoDashboard() {
  const appName = useCargoAppName();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [carriers, setCarriers] = useState<CarrierRow[]>([]);
  const [lanes, setLanes] = useState<LaneRow[]>([]);
  const [regions, setRegions] = useState<RegionRow[]>([]);
  const [demurrage, setDemurrage] = useState<DemurrageAnalysis | null>(null);
  const [demurrageEnabled, setDemurrageEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const loadDashboard = useCallback(() => {
    (async () => {
      setLoading(true);
      setSummaryError(null);
      const [s, c, l, r] = await Promise.all([
        apiFetch('/v1/cargotracker/dashboard/summary').catch(() => {
          setSummaryError('Could not load the cargo summary.');
          return null;
        }),
        apiFetch('/v1/cargotracker/dashboard/carrier-analysis').catch(() => []),
        apiFetch('/v1/cargotracker/dashboard/lane-analysis').catch(() => []),
        apiFetch('/v1/cargotracker/dashboard/regional-analysis').catch(() => []),
      ]);
      setSummary(s);
      setCarriers(Array.isArray(c) ? c : []);
      setLanes(Array.isArray(l) ? l : []);
      setRegions(Array.isArray(r) ? r : []);

      try {
        setDemurrage(await apiFetch('/v1/cargotracker/dashboard/demurrage-analysis'));
      } catch {
        setDemurrageEnabled(false);
      }
      setLoading(false);
    })();
  }, []);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);

  const formatCurrency = (amount: number) => formatAmount(amount, 'USD');

  const maxLaneShipments = Math.max(1, ...lanes.map(l => l.shipments));
  const maxRegionShipments = Math.max(1, ...regions.map(r => r.shipments));
  const maxCarrierCost = Math.max(1, ...Object.values(demurrage?.by_carrier ?? {}).map(v => v.cost));
  const carrierColumns: TableColumn<CarrierRow>[] = [
    {
      key: 'carrier',
      header: 'Carrier',
      accessor: 'carrier',
      sortable: true,
      render: row => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          {detectShippingLine(row.carrier) && <CarrierLogo carrier={row.carrier} size={24} />}
          <span>{row.carrier}</span>
        </span>
      ),
    },
    { key: 'shipments', header: 'Shipments', accessor: 'shipments', sortable: true, width: 120 },
    { key: 'onTime', header: 'ETA unchanged/earlier', render: row => <ReliabilityBadge pct={row.on_time_pct} />, width: 160 },
    { key: 'deviation', header: 'Avg deviation', render: row => row.avg_deviation_days === null ? '—' : <span style={{ color: row.avg_deviation_days > 0 ? 'var(--red)' : 'var(--ink2)', fontVariantNumeric: 'tabular-nums' }}>{row.avg_deviation_days > 0 ? '+' : ''}{row.avg_deviation_days}d</span>, width: 150 },
    { key: 'transit', header: 'Avg transit', render: row => row.avg_transit_days === null ? '—' : `${row.avg_transit_days}d`, width: 140 },
  ];

  if (loading) {
    return <SectionLoading label="Loading dashboard…" />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHeader
        crumbs={[{ label: appName, to: '/cargotracker' }, 'Dashboard']}
        titlePlain="Cargo"
        titleEm="overview"
        subtitle="Shipments, containers, carrier ETA changes and demurrage — across every lane you track."
        actions={
          <Button size="sm" onClick={() => navigate('/cargotracker/track')}>
            <Icon name="search" size={14} color="hsl(var(--primary-foreground))" /> Track a shipment
          </Button>
        }
      />

      <MetricsRow cards={[
        {
          title: 'Shipments tracked',
          value: summary ? String(summary.shipments) : '—',
          barHighlight: 'var(--blue)',
          icon: 'map',
          error: summaryError ?? undefined,
          onRetry: loadDashboard,
        },
        {
          title: 'Containers',
          value: summary ? String(summary.containers) : '—',
          barHighlight: 'var(--teal)',
          icon: 'package',
          error: summaryError ?? undefined,
          onRetry: loadDashboard,
        },
        {
          title: 'Delayed shipments',
          value: summary ? String(summary.delayed_shipments) : '—',
          invertTrend: true, barHighlight: 'var(--red)',
          icon: 'alertTriangle',
          error: summaryError ?? undefined,
          onRetry: loadDashboard,
        },
        {
          title: 'Shipments at POD',
          value: summary ? String(summary.shipments_at_pod) : '—',
          barHighlight: 'var(--green)',
          icon: 'checkCircle',
          error: summaryError ?? undefined,
          onRetry: loadDashboard,
        },
      ]} />

      {/* Carrier reliability */}
      <SectionCard title="Carrier Analysis">
        <div style={panelSubStyle}>ETA unchanged/earlier %, ETA revisions and observed event span; these are not verified delivery punctuality metrics</div>
        <DataTable
          columns={carrierColumns}
          rows={carriers}
          idKey="carrier"
          compact
          defaultSortKey="shipments"
          defaultSortDir="desc"
          empty={carriers.length === 0}
          emptyIcon="ship"
          emptyTitle="No carrier data yet"
          emptyMessage="Save a few tracked shipments to see ETA changes by carrier."
        />
      </SectionCard>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 20 }}>
        {/* Lane performance */}
        <SectionCard title="Lane Performance">
          <div style={panelSubStyle}>Busiest origin → destination lanes</div>
          {lanes.length === 0 ? (
            <EmptyPanel icon="mapPin" title="No lane data yet" sub="Lanes appear once you've tracked shipments with known ports." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {lanes.slice(0, 8).map(l => (
                <div key={l.lane}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                    <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{l.lane}</span>
                    <span style={{ color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>
                      {l.shipments} shipment{l.shipments === 1 ? '' : 's'}
                      {l.avg_delay_days !== null && ` · ${l.avg_delay_days > 0 ? '+' : ''}${l.avg_delay_days}d delay`}
                    </span>
                  </div>
                  <RankedBar value={l.shipments} max={maxLaneShipments} color="var(--blue)" />
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        {/* Regional performance */}
        <SectionCard title="Regional Analysis">
          <div style={panelSubStyle}>Destination country, from your own shipment history</div>
          {regions.length === 0 ? (
            <EmptyPanel icon="globe" title="No regional data yet" sub="Regions are grouped from destination port codes." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {regions.slice(0, 8).map(r => (
                <div key={r.country}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                    <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{r.country}</span>
                    <span style={{ color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>
                      {r.shipments} shipment{r.shipments === 1 ? '' : 's'}
                      {r.avg_delay_days !== null && ` · ${r.avg_delay_days > 0 ? '+' : ''}${r.avg_delay_days}d delay`}
                    </span>
                  </div>
                  <RankedBar value={r.shipments} max={maxRegionShipments} color="var(--teal)" />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Demurrage & Detention */}
      <SectionCard
        title="Demurrage & Detention"
        action={demurrageEnabled && (
          <Button variant="outline" size="sm" onClick={() => navigate('/cargotracker/demurrage')}>
            Open Demurrage <Icon name="arrowRight" size={13} color="var(--ink3)" />
          </Button>
        )}
      >
        <div style={panelSubStyle}>Cost exposure by carrier and month</div>
        {!demurrageEnabled ? (
          <EmptyPanel icon="lock" title="Demurrage tracking isn't enabled" sub="This tenant doesn't have the Demurrage entitlement — contact your administrator to turn it on." />
        ) : !demurrage || demurrage.total_containers === 0 ? (
          <EmptyPanel icon="package" title="No containers tracked yet" sub="Add containers under Demurrage & Detention to see cost trends here." />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 24 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>Cost by carrier</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {Object.entries(demurrage.by_carrier).sort((a, b) => b[1].cost - a[1].cost).slice(0, 6).map(([carrier, v]) => (
                  <div key={carrier}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, marginBottom: 4 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--ink)' }}>
                        {detectShippingLine(carrier) && <CarrierLogo carrier={carrier} size={20} />}
                        <span>{carrier}</span>
                      </span>
                      <span style={{ color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>{`${v.cost.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`} · {v.count} box{v.count === 1 ? '' : 'es'}</span>
                    </div>
                    <RankedBar value={v.cost} max={maxCarrierCost} color="var(--gold)" />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>Monthly trend</div>
              {demurrage.monthly_trend.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Not enough discharge-date history yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {demurrage.monthly_trend.slice(-6).map(m => (
                    <div key={m.month} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                      <span style={{ color: 'var(--ink2)' }}>{m.month}</span>
                      <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: 'var(--ink)' }}>{`${m.cost.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
