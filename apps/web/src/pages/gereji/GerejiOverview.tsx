import { useEffect, useState } from 'react';
import { useNavigate } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { formatDate } from '../../lib/tenantLocale.js';
import {
  GerejiDemoBanner,
  GerejiKpiGrid,
  GerejiProgressBar,
  TH,
  TD,
  fmtTzs,
} from './shared.js';
import {
  DEMO_ESTIMATES,
  DEMO_JOB_CARDS,
  DEMO_VEHICLES,
  DEMO_WARRANTY_CLAIMS,
} from './demoData.js';

interface Vehicle { id: string; registration: string; make: string | null; model: string | null }
interface JobCard {
  id: string; work_id: string; vehicle_id: string; reported_fault: string;
  status: string; bay_number: string | null; estimated_hours: number | null; created_at: string;
}
interface Estimate {
  id: string; estimate_number: string; vehicle_id?: string; status: string;
  grand_total: number; currency?: string; created_at: string;
}

const EST_BADGE: Record<string, 'gray' | 'info' | 'success' | 'error' | 'warning' | 'brand'> = {
  draft: 'gray', sent: 'info', approved: 'success', rejected: 'error', expired: 'warning', converted: 'brand',
};

const JC_BADGE: Record<string, 'info' | 'warning' | 'brand' | 'success' | 'gray'> = {
  received: 'info', diagnosing: 'warning', awaiting_parts: 'warning',
  in_progress: 'brand', quality_check: 'brand', ready: 'success', delivered: 'success',
};

export function GerejiOverview() {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [jobCards, setJobCards] = useState<JobCard[]>([]);
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [activeClaims, setActiveClaims] = useState(0);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiFetch('/v1/gereji/vehicles').catch(() => ({ vehicles: [] })),
      apiFetch('/v1/gereji/job-cards').catch(() => ({ jobCards: [] })),
      apiFetch('/v1/gereji/estimates').catch(() => ({ estimates: [] })),
      apiFetch('/v1/gereji/warranty').catch(() => ({ claims: [] })),
    ]).then(([v, j, e, w]) => {
      const liveVehicles: Vehicle[] = v.vehicles ?? [];
      const liveJobs: JobCard[] = j.jobCards ?? [];
      const liveEst: Estimate[] = e.estimates ?? [];
      const liveClaims: any[] = w.claims ?? [];

      const hasLive = liveVehicles.length > 0 || liveJobs.length > 0 || liveEst.length > 0 || liveClaims.length > 0;
      if (hasLive) {
        setIsDemo(false);
        setVehicles(liveVehicles);
        setJobCards(liveJobs);
        setEstimates(liveEst);
        setActiveClaims(liveClaims.filter((c) => !['settled', 'rejected'].includes(c.status)).length);
      } else {
        setIsDemo(true);
        setVehicles(DEMO_VEHICLES);
        setJobCards(DEMO_JOB_CARDS);
        setEstimates(DEMO_ESTIMATES);
        setActiveClaims(DEMO_WARRANTY_CLAIMS.filter((c) => !['settled', 'rejected'].includes(c.status)).length);
      }
    }).finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="page-layout gereji-page">
        <PageHeader crumbs={['Gereji']} titlePlain="Workshop" titleEm="command" subtitle="Garage operations, vehicle registry, estimates, insurance and ANGA aviation parts." />
        <SectionLoading />
      </div>
    );
  }

  const openJobs = jobCards.filter((c) => !['delivered', 'ready'].includes(c.status));
  const readyToBill = jobCards.filter((c) => c.status === 'ready').length;
  const pendingEst = estimates.filter((r) => ['draft', 'sent'].includes(r.status));
  const quotedValue = estimates.reduce((s, r) => s + Number(r.grand_total || 0), 0);

  const hour = (new Date().getUTCHours() + 3) % 24;
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const todayLabel = new Date().toLocaleDateString('en-TZ', { weekday: 'long', day: 'numeric', month: 'long' });

  const modules: { title: string; desc: string; icon: IconName; color: string; status: string; path: string; stat: string }[] = [
    {
      title: 'Garage Management',
      desc: 'Job cards, bay scheduling, vehicle VIN registry, repair estimates and FinOps billing.',
      icon: 'clipboard',
      color: 'var(--teal)',
      status: 'Active',
      path: '/gereji/job-cards',
      stat: `${openJobs.length} open jobs`,
    },
    {
      title: 'ANGA PartsOS & AOG',
      desc: 'Aviation spares catalogue, 24/7 AOG SLA desk, cost-buildup quotes and serialised stock.',
      icon: 'package',
      color: 'var(--blue)',
      status: 'Active',
      path: '/gereji/anga/aog',
      stat: 'Parts & AOG Desk',
    },
    {
      title: 'Motor Insurance & Warranty',
      desc: 'Comprehensive policies, accident claims adjudication and OEM parts/labour recovery.',
      icon: 'shield',
      color: 'var(--green)',
      status: 'Active',
      path: '/gereji/insurance',
      stat: `${activeClaims} open claims`,
    },
    {
      title: 'FinOps Workshop Billing',
      desc: 'One-click job card invoicing, AR ledger postings, parts margin and tax reconciliation.',
      icon: 'invoice',
      color: 'var(--gold)',
      status: 'Connected',
      path: '/finops/invoices',
      stat: `${readyToBill} ready to bill`,
    },
  ];

  const bays = ['Bay 01', 'Bay 02', 'Bay 03', 'Bay 04 (Heavy)', 'Bay 05', 'Bay 06 (Express)'].map((bayName) => {
    const job = openJobs.find((j) => (j.bay_number ?? '').toLowerCase() === bayName.toLowerCase());
    const veh = job ? vehicles.find((v) => v.id === job.vehicle_id) : null;
    return { bayName, job, veh };
  });
  const occupiedCount = bays.filter((b) => b.job).length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji']}
        titlePlain="Workshop"
        titleEm="command"
        subtitle="Unified garage operations, estimates, after-sales claims and ANGA aviation parts inside Hudumika."
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="outline" onClick={() => navigate('/gereji/estimates')}>
              <Icon name="fileText" size={14} /> New Estimate
            </Button>
            <Button onClick={() => navigate('/gereji/job-cards')}>
              <Icon name="plus" size={14} /> New Job Card
            </Button>
          </div>
        }
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="workshop & fleet overview metrics" />

      {/* Standalone Gereji Welcome Strip — Beautified Buildora Style */}
      <div className="g-hero-card">
        <div>
          <div className="g-hero-status">
            <span>Gereji Operations</span>
            <span className="g-live-dot" />
            <span>Live in Hudumika</span>
            <span aria-hidden>·</span>
            <span>{todayLabel}</span>
          </div>
          <h2 className="g-hero-title">{greeting} — workshop floor is running smoothly.</h2>
          <p className="g-hero-sub">
            {openJobs.length} active bay jobs, {readyToBill} vehicles ready for handover &amp; FinOps invoicing, and {pendingEst.length} estimates awaiting customer sign-off.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="outline" size="sm" onClick={() => navigate('/gereji/vehicles')}>
            <Icon name="truck" size={14} /> Fleet Registry
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/gereji/anga/aog')}>
            <Icon name="alertTriangle" size={14} /> ANGA AOG Desk
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <GerejiKpiGrid
        items={[
          {
            label: 'Registered Vehicles',
            value: vehicles.length,
            icon: 'truck',
            tone: 'blue',
            sub: 'Active service history',
            delta: '+12% MoM',
            deltaTone: 'pos',
          },
          {
            label: 'Open Job Cards',
            value: openJobs.length,
            icon: 'clipboard',
            tone: 'teal',
            sub: `${readyToBill} ready for billing`,
            delta: `${occupiedCount}/${bays.length} bays`,
            deltaTone: 'neutral',
          },
          {
            label: 'Quoted Pipeline',
            value: fmtTzs(quotedValue),
            icon: 'fileText',
            tone: 'gold',
            sub: `${pendingEst.length} awaiting approval`,
            delta: `${estimates.length} quotes`,
            deltaTone: 'warn',
          },
          {
            label: 'Active Warranty Claims',
            value: activeClaims,
            icon: 'shield',
            tone: 'red',
            sub: 'Parts & labour recovery',
            delta: 'SLA tracked',
            deltaTone: activeClaims > 0 ? 'warn' : 'pos',
          },
        ]}
      />

      {/* 4 Standalone Gereji Service Modules */}
      <div className="g-module-grid">
        {modules.map((m) => (
          <button
            key={m.title}
            type="button"
            className="g-module-card"
            onClick={() => navigate(m.path)}
          >
            <div className="g-module-top">
              <div
                className="g-module-icon"
                style={{
                  background: `color-mix(in srgb, ${m.color} 12%, transparent)`,
                  color: m.color,
                }}
              >
                <Icon name={m.icon} size={18} />
              </div>
              <Badge variant={m.status === 'Connected' ? 'info' : 'success'}>{m.status}</Badge>
            </div>
            <div className="g-module-title">{m.title}</div>
            <div className="g-module-desc">{m.desc}</div>
            <div className="g-module-foot">
              <span>{m.stat}</span>
              <Icon name="chevronRight" size={14} />
            </div>
          </button>
        ))}
      </div>

      {/* Split Workspace: Active Job Cards + Bay Capacity */}
      <div className="g-split-2">
        <SectionCard
          title="Active Workshop Floor"
          action={
            <Button variant="ghost" size="sm" onClick={() => navigate('/gereji/job-cards')}>
              View all <Icon name="chevronRight" size={14} />
            </Button>
          }
        >
          <div style={{ overflowX: 'auto' }}>
            <table className="g-table">
              <thead>
                <tr>
                  {['Vehicle', 'Reported Fault', 'Bay', 'Status'].map((h) => (
                    <th key={h} style={TH}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobCards.slice(0, 5).map((j) => {
                  const veh = vehicles.find((v) => v.id === j.vehicle_id);
                  return (
                    <tr key={j.id} style={{ cursor: 'pointer' }} onClick={() => navigate('/gereji/job-cards')}>
                      <td style={TD}>
                        <span className="g-plate">{veh ? veh.registration : j.vehicle_id.slice(0, 8)}</span>
                        {veh?.make && <div className="g-subtext">{veh.make} {veh.model ?? ''}</div>}
                      </td>
                      <td style={{ ...TD, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {j.reported_fault}
                      </td>
                      <td style={{ ...TD, color: 'var(--ink3)' }}>{j.bay_number ?? 'Unassigned'}</td>
                      <td style={TD}>
                        <Badge variant={JC_BADGE[j.status] ?? 'gray'}>{j.status.replace(/_/g, ' ')}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>

        <SectionCard title="Bay Capacity & Utilisation">
          <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <GerejiProgressBar
              label="Current Floor Utilisation"
              valueText={`${occupiedCount} / ${bays.length} bays (${Math.round((occupiedCount / bays.length) * 100)}%)`}
              percent={(occupiedCount / bays.length) * 100}
              color="var(--teal)"
            />
            <div className="g-bay-grid">
              {bays.map((b) => (
                <div key={b.bayName} className={`g-bay-card ${b.job ? 'occupied' : ''}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{b.bayName}</span>
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: b.job ? 'var(--teal)' : 'var(--border)',
                      }}
                    />
                  </div>
                  <div className="g-mono" style={{ fontSize: 11.5, color: b.veh ? 'var(--ink)' : 'var(--ink3)' }}>
                    {b.veh ? b.veh.registration : 'Available'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink3)' }}>
                    {b.job ? b.job.status.replace(/_/g, ' ') : 'Ready for intake'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Recent Estimates */}
      <SectionCard
        title="Recent Repair Estimates"
        action={
          <Button variant="ghost" size="sm" onClick={() => navigate('/gereji/estimates')}>
            All estimates <Icon name="chevronRight" size={14} />
          </Button>
        }
      >
        <div style={{ overflowX: 'auto' }}>
          <table className="g-table">
            <thead>
              <tr>
                {['Estimate #', 'Vehicle', 'Status', 'Grand Total', 'Created'].map((h) => (
                  <th key={h} style={TH}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {estimates.slice(0, 6).map((e) => {
                const veh = e.vehicle_id ? vehicles.find((v) => v.id === e.vehicle_id) : null;
                return (
                  <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => navigate('/gereji/estimates')}>
                    <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{e.estimate_number}</td>
                    <td style={TD}>
                      {veh ? <span className="g-plate">{veh.registration}</span> : '—'}
                    </td>
                    <td style={TD}><Badge variant={EST_BADGE[e.status] ?? 'gray'}>{e.status}</Badge></td>
                    <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{fmtTzs(e.grand_total, e.currency ?? 'TZS')}</td>
                    <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(e.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}
