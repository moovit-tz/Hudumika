import React, { useEffect, useState } from 'react';
import { Link } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { Icon, type IconName } from '../components/Icon.js';
import { Badge } from '../components/ui/badge.js';
import { FltChartCard } from '../components/fleetora/FleetoraKit.js';
import { apiFetch } from '../lib/api.js';
import { formatAmount } from '../lib/currency.js';
import { useAuth } from '../hooks/useAuth.js';
import { useFinanceCapabilities } from '../hooks/useFinanceCapabilities.js';
import type { FinanceCapabilityKey, FinanceDashboardSnapshot } from '@hudumika/types';

/**
 * The index for /finance/reports.
 *
 * `<Route path="reports">` had five children but no `index` element, so
 * /finance/reports matched the parent and rendered nothing at all — a blank
 * page, no title, no controls, while every child route worked fine. Its
 * sibling `<Route path="accounts">` does have an index, which is why that
 * branch never showed the same symptom.
 *
 * Grouped by activity and then by app: a clearance business asks "what did
 * the warehouse earn" and "what is the fleet costing" as often as it asks for
 * a P&L, and those answers live in other apps' records.
 */

type Variant = 'brand' | 'gray' | 'success' | 'warning' | 'error' | 'info';

interface ReportLink {
  to: string;
  label: string;
  blurb: string;
  icon: IconName;
  variant: Variant;
  /** Which app owns the underlying records. Shown so it is obvious when a
   *  report reads another app's data rather than FinOps' own. */
  source?: string;
  /** Cross-tenant, dbPlatform-backed pages under HuduBI's SUPER_ADMIN
   *  section — pointless (and misleading) to show a card for these to a
   *  tenant user who will just be bounced by RequireRoles on click. */
  superAdminOnly?: boolean;
  capability?: FinanceCapabilityKey;
}

const STATEMENTS: ReportLink[] = [
  { to: '/finance/accounts/chart-of-accounts', label: 'Chart of Accounts', icon: 'list',
    variant: 'gray',    blurb: 'Every account, its type, and where it sits in the tree.' },
  { to: '/finance/accounts/ledger', label: 'General Ledger', icon: 'fileText',
    variant: 'brand', capability: 'finance.accounting.advanced', blurb: 'Every posting against an account over a period.' },
  { to: '/finance/accounts/trial-balance', label: 'Trial Balance', icon: 'barChart2',
    variant: 'brand', capability: 'finance.accounting.advanced', blurb: 'Debits and credits per account, and whether they agree.' },
  { to: '/finance/accounts/balance-sheet', label: 'Balance Sheet', icon: 'layers',
    variant: 'info', capability: 'finance.accounting.advanced', blurb: 'Assets, liabilities and equity as at a date.' },
  { to: '/finance/accounts/profit-loss', label: 'Profit & Loss', icon: 'trendingUp',
    variant: 'success', blurb: 'Revenue against expenses over a period.' },
  { to: '/finance/accounts/aged-receivables', label: 'Aged Receivables', icon: 'clock',
    variant: 'warning', blurb: 'What customers owe, bucketed by how late it is.' },
  { to: '/finance/accounts/aged-payables', label: 'Aged Payables', icon: 'clock',
    variant: 'error',   blurb: 'What you owe suppliers, bucketed the same way.' },
];

const ACTIVITY: ReportLink[] = [
  { to: '/finance/reports/sales', label: 'Sales', icon: 'invoice',
    variant: 'success', blurb: 'Invoiced revenue by customer and period.' },
  { to: '/finance/reports/expenses', label: 'Expenses', icon: 'creditCard',
    variant: 'error',   blurb: 'Spend by category, supplier and period.' },
  { to: '/finance/reports/income-vs-expenses', label: 'Income vs Expenses', icon: 'barChart2',
    variant: 'brand',   blurb: 'Both sides side by side, month over month.' },
  { to: '/finance/reports/cash-flow', label: 'Cash Flow', icon: 'dollarSign',
    variant: 'info',    blurb: 'Money in, money out, and what it left behind.' },
  { to: '/finance/reports/tax', label: 'Tax / VAT', icon: 'shield',
    variant: 'warning', blurb: 'Output and input VAT for a filing period.' },
];

/**
 * Only routes that exist are listed here — each was confirmed against the
 * shell that mounts it. There is deliberately no card for landed cost or
 * demurrage: both have live APIs returning 200, but nothing posts them to the
 * ledger, so a link would promise a report that does not exist. They are
 * named in the footer instead, so the gap is visible rather than silent.
 */
const CROSS_APP: ReportLink[] = [
  { to: '/seal/metrics', label: 'Warehouse Metrics', icon: 'package',
    variant: 'brand', source: 'SEAL',
    blurb: 'Storage, throughput, and what the bonded warehouse is earning.' },
  { to: '/tracking/analytics', label: 'Fleet Analytics', icon: 'truck',
    variant: 'info', source: 'HuduFreight',
    blurb: 'Utilisation, fuel, and cost per trip.' },
  { to: '/tracking/reports', label: 'Fleet Reports', icon: 'fileText',
    variant: 'info', source: 'HuduFreight',
    blurb: 'Operational reports for vehicles, drivers and maintenance.' },
  { to: '/hudubi/trade-wizard-analytics', label: 'Trade Wizard Analytics', icon: 'search',
    variant: 'gray', source: 'HuduBI', superAdminOnly: true,
    blurb: 'What tenants search for, and the permits it resolves to.' },
];

function Section({ title, hint, items }: { title: string; hint: string; items: ReportLink[] }) {
  return (
    <FltChartCard title={title} subtitle={hint}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
        {items.map(r => (
          <Link key={r.to} to={r.to} className="flt-alert-item" style={{ alignItems: 'flex-start' }}>
            <span className="flt-alert-left" style={{ alignItems: 'flex-start' }}>
              <span className="flt-alert-ic"><Icon name={r.icon} size={15} /></span>
              <span className="flt-alert-text" style={{ whiteSpace: 'normal' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="flt-alert-title">{r.label}</span>
                  {r.source && <Badge variant="gray">{r.source}</Badge>}
                  {r.capability && <Badge variant="gray">Advanced</Badge>}
                </span>
                <span className="flt-alert-sub" style={{ whiteSpace: 'normal' }}>{r.blurb}</span>
              </span>
            </span>
            <Icon name="arrowRight" size={13} />
          </Link>
        ))}
      </div>
    </FltChartCard>
  );
}

export const FinanceReportsHub: React.FC = () => {
  const { user } = useAuth();
  const { isEnabled } = useFinanceCapabilities();
  const [snap, setSnap] = useState<FinanceDashboardSnapshot | null>(null);
  const [snapFailed, setSnapFailed] = useState(false);
  useEffect(() => {
    let live = true;
    apiFetch<FinanceDashboardSnapshot>('/v1/finance/dashboard-snapshot').then(r => { if (live) setSnap(r); }).catch(() => { if (live) setSnapFailed(true); });
    return () => { live = false; };
  }, []);
  const crossApp = CROSS_APP.filter(r => !r.superAdminOnly || user?.role === 'SUPER_ADMIN');
  const statements = STATEMENTS.filter(report => !report.capability || isEnabled(report.capability));
  const cur = snap?.currency || 'TZS';
  const m = (v: number) => formatAmount(v, cur);

  return (
  <div className="flt-page">
    <PageHeader
      crumbs={['Finance', 'Reports']}
      titlePlain="Financial"
      titleEm="reports"
      subtitle="Statements from the ledger, activity over a period, and the operational reports that live in other apps."
    />

    <div className="flt-grid-main-side" style={{ alignItems: 'start' }}>
      <div className="flt-page">
        <Section
          title="Statements"
          hint="Straight from the general ledger — posted journal entries only."
          items={statements}
        />
        <Section
          title="Activity"
          hint="What happened across a chosen period, rather than a position at a date."
          items={ACTIVITY}
        />
        <Section
          title="Across the platform"
          hint="Operational reports owned by another app. The badge names which one."
          items={crossApp}
        />
      </div>

      <FltChartCard title="Period summary" subtitle={snap ? `Posted records as of ${snap.asOf}, in ${snap.currency}` : 'Posted ledger figures'}
        actionLabel="Dashboard" actionTo="/finance">
        {snapFailed ? <p className="flt-card-sub">The summary couldn&apos;t load. The reports still open normally.</p>
          : !snap ? <p className="flt-card-sub">Loading…</p>
          : (
            <div style={{ display: 'grid', gap: 2 }}>
              {([
                ['Revenue this month', snap.profitLoss.month.revenue],
                ['Expenses this month', snap.profitLoss.month.expenses],
                ['Net this month', snap.profitLoss.month.net],
                ['Revenue this year', snap.profitLoss.ytd.revenue],
                ['Net this year', snap.profitLoss.ytd.net],
                ['Customers owe us', snap.receivables.total],
                ['We owe suppliers', snap.payables.total],
                ['Cash available', snap.cash.total],
              ] as const).map(([label, v]) => (
                <div key={label} className="flt-donut-row" style={{ padding: '9px 0', borderTop: '1px solid var(--border)' }}>
                  <span className="flt-donut-lbl">{label}</span>
                  <span className="flt-donut-val" style={v < 0 ? { color: 'var(--red)' } : undefined}>{m(v)}</span>
                </div>
              ))}
            </div>
          )}
      </FltChartCard>
    </div>

    <div className="flt-alert-item is-warn" style={{ alignItems: 'flex-start' }}>
      <span className="flt-alert-left" style={{ alignItems: 'flex-start' }}>
        <span className="flt-alert-ic"><Icon name="alertTriangle" size={15} /></span>
        <span className="flt-alert-text" style={{ whiteSpace: 'normal' }}>
          <span className="flt-alert-title" style={{ whiteSpace: 'normal' }}>Not yet reportable: landed cost and demurrage.</span>
          <span className="flt-alert-sub" style={{ whiteSpace: 'normal' }}>
            Both have live APIs and real records, but nothing posts them to the ledger, so they cannot appear in a statement or a period report yet. They are named here rather than linked, because a card that opened an empty report would be worse than an acknowledged gap.
          </span>
        </span>
      </span>
    </div>
  </div>
  );
};
