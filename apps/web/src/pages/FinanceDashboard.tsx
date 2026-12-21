import { useEffect, useState } from 'react';
import { Link } from '../lib/router.js';
import type { FinanceDashboardSnapshot } from '@hudumika/types';
import { apiFetch } from '../lib/api.js';
import { useFinanceCapabilities } from '../hooks/useFinanceCapabilities.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SkeletonPage } from '../components/ui/skeleton.js';
import { SectionLoading } from '../components/ui/spinner.js';
import {
  FltKpiCard, FltChartCard, FltBarChart, FltHorizontalBars, FltSegmentBar, FltQuickActions,
} from '../components/fleetora/FleetoraKit.js';
import { Icon } from '../components/Icon.js';
import { formatAmount } from '../lib/currency.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../components/ui/dropdown-menu.js';
import './FinanceDashboard.css';

interface MonthFigure { label: string; revenue: number; expenses: number }

/** The last six calendar months, oldest first, as from/to dates. */
function lastSixMonths(): { label: string; from: string; to: string }[] {
  const now = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return Array.from({ length: 6 }, (_, i) => {
    const first = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { label: first.toLocaleDateString('en-GB', { month: 'short' }), from: iso(first), to: iso(new Date(first.getFullYear(), first.getMonth() + 1, 0)) };
  });
}

export function FinanceDashboard() {
  const [data, setData] = useState<FinanceDashboardSnapshot>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [periodTab, setPeriodTab] = useState<'month' | 'ytd'>('month');
  const { isEnabled } = useFinanceCapabilities();
  const [trend, setTrend] = useState<MonthFigure[] | null>(null);
  const [trendError, setTrendError] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    apiFetch<FinanceDashboardSnapshot>('/v1/finance/dashboard-snapshot')
      .then(result => {
        if (live) setData(result);
      })
      .catch(err => {
        if (live) {
          setData(undefined);
          setError(err instanceof Error ? err.message : 'Unable to load finance dashboard.');
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [revision]);

  useEffect(() => {
    let live = true;
    setTrend(null);
    setTrendError(false);
    Promise.all(lastSixMonths().map(m =>
      apiFetch<{ totals: { revenue: number; expenses: number } }>(`/v1/finance/profit-loss?from=${m.from}&to=${m.to}`)
        .then(r => ({ label: m.label, revenue: Number(r.totals.revenue), expenses: Number(r.totals.expenses) }))))
      .then(rows => { if (live) setTrend(rows); })
      .catch(() => { if (live) setTrendError(true); });
    return () => { live = false; };
  }, [revision]);

  if (loading) {
    return <SkeletonPage variant="dashboard" />;
  }

  const currency = data?.currency || 'TZS';
  const money = (value: number | undefined) => formatAmount(value ?? 0, currency);

  const pl = data?.profitLoss[periodTab];
  const marginPct = pl && pl.revenue > 0 ? (pl.net / pl.revenue) * 100 : null;
  const ytdMargin = data && data.profitLoss.ytd.revenue > 0 ? (data.profitLoss.ytd.net / data.profitLoss.ytd.revenue) * 100 : null;
  const share = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0);

  const approvals = data?.approvals;
  const approvalsCount = approvals ? approvals.billsPendingApproval.count + approvals.expensesPendingApproval.count : 0;
  const netDue = data ? data.receivables.total - data.payables.total : 0;
  const activeTrend = trend?.filter(m => m.revenue !== 0 || m.expenses !== 0) ?? [];

  return (
    <div className="fin-dashboard flt-page">
      <PageHeader
        crumbs={['Finance', 'Dashboard']}
        titlePlain="Finance"
        titleEm="overview"
        subtitle={
          data
            ? `Posted accounting records as of ${data.asOf}, in ${data.currency}.`
            : 'Review recorded financial balances, cash liquidity, and pending approvals.'
        }
        actions={
          <div className="fin-header-actions">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="default">
                  <Icon name="plus" size={14} />
                  <span>New</span>
                  <Icon name="chevronDown" size={12} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <Link to="/finance/invoices">
                    <Icon name="invoice" size={15} />
                    <span>Create Customer Invoice</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/finance/quotations">
                    <Icon name="fileText" size={15} />
                    <span>Create Commercial Quote</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/finance/bills">
                    <Icon name="receipt" size={15} />
                    <span>Record Supplier Bill</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/finance/expenses">
                    <Icon name="creditCard" size={15} />
                    <span>Record Operating Expense</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/finance/accounts/bank-reconciliation">
                    <Icon name="refresh" size={15} />
                    <span>Reconcile Bank Statement</span>
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {isEnabled('finance.pos') && (
              <Button asChild variant="outline" iconOnly aria-label="POS counter">
                <Link to="/finance/pos">
                  <Icon name="shoppingCart" size={14} />
                </Link>
              </Button>
            )}

            <Button
              variant="outline"
              iconOnly
              aria-label="Refresh"
              onClick={() => setRevision(v => v + 1)}
            >
              <Icon name="refresh" size={14} />
            </Button>
          </div>
        }
      />

      {error && (
        <Banner variant="info" onDismiss={() => setError('')}>
          <div className="fin-error-banner-content">
            <span>{error} — Balances are temporarily unavailable. Retry before making financial decisions.</span>
            <Button size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
              Retry Sync
            </Button>
          </div>
        </Banner>
      )}

      {data && (
        <>
          {/* ── Cash + the four figures that answer "how are we doing?" ── */}
          <div className="flt-bento-hero">
            <div className="flt-live-panel">
              <div className="flt-live-top">
                <div>
                  <div className="flt-kpi-label">Cash available</div>
                  <div className="fin-cash-total">{money(data.cash.total)}</div>
                  <p className="flt-card-sub">Local bank account and cash on hand, posted to {data.asOf}</p>
                </div>
                <Link to="/finance/reports/cash-flow" className="flt-card-link"><span>Cash flow</span><Icon name="arrowRight" size={12} /></Link>
              </div>
              <div className="fin-cash-split">
                <FltSegmentBar pct={share(data.cash.tzs, data.cash.total)} segments={20} label="Local bank account" valueText={money(data.cash.tzs)} warnAbove={101} critAbove={101} />
                <FltSegmentBar pct={share(data.cash.onHand, data.cash.total)} segments={20} label="Cash on hand and till" valueText={money(data.cash.onHand)} warnAbove={101} critAbove={101} />
              </div>
              <div className="flt-donut-row">
                <span className="flt-donut-lbl">USD account, not included in the total</span>
                <span className="flt-donut-val">{money(data.cash.usd)}</span>
              </div>
            </div>

            <div className="flt-kpi-grid cols-2">
              <FltKpiCard variant="hero" label="Revenue this month" value={money(data.profitLoss.month.revenue)} icon="trendingUp"
                subText={`Net ${money(data.profitLoss.month.net)}`} to="/finance/accounts/profit-loss" />
              <FltKpiCard label="Revenue this year" value={money(data.profitLoss.ytd.revenue)} icon="barChart"
                deltaText={ytdMargin == null ? undefined : ytdMargin < 0 ? 'Loss so far' : `${ytdMargin.toFixed(1)}% margin`} deltaTone={ytdMargin != null && ytdMargin < 0 ? 'neg' : 'neutral'}
                subText={`Net ${money(data.profitLoss.ytd.net)}`} to="/finance/reports/income-vs-expenses" />
              <FltKpiCard label="Customers owe us" value={money(data.receivables.total)} icon="invoice"
                deltaText={data.receivables.overdue > 0 ? `${Math.round(share(data.receivables.overdue, data.receivables.total))}% overdue` : 'None overdue'}
                deltaTone={data.receivables.overdue > 0 ? 'warn' : 'neutral'}
                to="/finance/accounts/aged-receivables" />
              <FltKpiCard variant="accent" label="We owe suppliers" value={money(data.payables.total)} icon="receipt"
                deltaText={data.payables.overdue > 0 ? `${Math.round(share(data.payables.overdue, data.payables.total))}% overdue` : 'None overdue'}
                deltaTone={data.payables.overdue > 0 ? 'neg' : 'neutral'}
                to="/finance/accounts/aged-payables" />
            </div>
          </div>

          {/* ── Income and spending · money owed ── */}
          <div className="flt-grid-main-side">
            <FltChartCard title="Income and expenses" subtitle="Posted to the ledger, last six months"
              actionLabel="Profit & loss" actionTo="/finance/accounts/profit-loss"
              tableColumns={[{ key: 'm', header: 'Month' }, { key: 'r', header: 'Income', align: 'right' }, { key: 'e', header: 'Expenses', align: 'right' }, { key: 'n', header: 'Net', align: 'right' }]}
              tableRows={activeTrend.map(m => ({ m: m.label, r: money(m.revenue), e: money(m.expenses), n: <strong>{money(m.revenue - m.expenses)}</strong> }))}>
              {trendError ? <Banner variant="error">The monthly figures couldn&apos;t load. Use Refresh to try again.</Banner>
                : !trend ? <SectionLoading label="Loading monthly figures…" />
                : activeTrend.length === 0 ? <p className="flt-card-sub">Nothing was posted in the last six months.</p>
                : (
                  <FltBarChart mode="grouped" primaryLabel="Income" secondaryLabel="Expenses"
                    data={trend.map(m => ({ label: m.label, primary: m.revenue, secondary: m.expenses, tooltip: `${m.label}: income ${money(m.revenue)}, expenses ${money(m.expenses)}` }))} />
                )}
            </FltChartCard>

            <FltChartCard title="Where the money went" subtitle={marginPct == null ? 'No income posted in this period' : marginPct < 0 ? 'More was spent than came in' : `${marginPct.toFixed(1)}% of income kept`}
              headerRight={(
                <div className="flt-pill-tabs" role="tablist" aria-label="Period">
                  {([['month', 'Month'], ['ytd', 'Year']] as const).map(([value, label]) => (
                    <button key={value} type="button" role="tab" className={`flt-pill-tab${periodTab === value ? ' is-active' : ''}`} aria-selected={periodTab === value} onClick={() => setPeriodTab(value)}>{label}</button>
                  ))}
                </div>
              )}>
              {pl && (
                <FltHorizontalBars items={[
                  { id: 'r', label: 'Income', value: Math.max(0, pl.revenue), valueText: money(pl.revenue) },
                  { id: 'e', label: 'Expenses', value: Math.max(0, pl.expenses), valueText: money(pl.expenses), color: 'color-mix(in srgb, var(--ink3) 55%, var(--border))' },
                  { id: 'n', label: pl.net < 0 ? 'Loss' : 'Net profit', value: Math.abs(pl.net), valueText: money(pl.net), color: pl.net < 0 ? 'var(--red)' : 'var(--gold)' },
                ]} />
              )}
            </FltChartCard>
          </div>

          {/* ── What needs doing ── */}
          <div className="flt-grid-3">
            <FltChartCard title="Owed and owing" subtitle="Overdue share of each balance">
              <div className="fin-stack">
                <FltSegmentBar pct={share(data.receivables.overdue, data.receivables.total)} label="Customers overdue" valueText={money(data.receivables.overdue)} warnAbove={0.01} critAbove={50} />
                <FltSegmentBar pct={share(data.payables.overdue, data.payables.total)} label="Suppliers overdue" valueText={money(data.payables.overdue)} warnAbove={0.01} critAbove={50} />
                <div className="flt-donut-row">
                  <span className="flt-donut-lbl">Owed to us, less what we owe</span>
                  <span className="flt-donut-val" style={netDue < 0 ? { color: 'var(--red)' } : undefined}>{money(netDue)}</span>
                </div>
              </div>
            </FltChartCard>

            <FltChartCard title="Waiting for approval" badge={<Badge variant={approvalsCount > 0 ? 'warning' : 'gray'}>{approvalsCount > 0 ? `${approvalsCount} waiting` : 'All clear'}</Badge>}>
              <div className="flt-alert-list">
                {([['Supplier bills', 'receipt', '/finance/bills', data.approvals.billsPendingApproval], ['Expenses', 'creditCard', '/finance/expenses', data.approvals.expensesPendingApproval]] as const).map(([label, icon, to, a]) => (
                  <Link key={to} to={to} className={`flt-alert-item${a.count > 0 ? ' is-warn' : ''}`}>
                    <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name={icon} size={15} /></span>
                      <span className="flt-alert-text"><span className="flt-alert-title">{label}</span>
                        <span className="flt-alert-sub">{a.count > 0 ? `${a.count} waiting · ${money(a.amount)}` : 'None waiting'}</span></span></span>
                    <Icon name="chevronRight" size={14} />
                  </Link>
                ))}
                <Link to={isEnabled('finance.accounting.advanced') ? '/finance/accounts/gl-periods' : '/finance/vat-periods'} className="flt-alert-item">
                  <span className="flt-alert-left"><span className="flt-alert-ic"><Icon name="calendar" size={15} /></span>
                    <span className="flt-alert-text"><span className="flt-alert-title">Accounting periods</span>
                      <span className="flt-alert-sub">{data.glPeriod ? `Last closed: ${data.glPeriod.name}` : 'No period closed yet'}</span></span></span>
                  <Icon name="chevronRight" size={14} />
                </Link>
              </div>
            </FltChartCard>

            <FltChartCard title="Start work" subtitle="Common finance tasks">
              <FltQuickActions items={[
                { label: 'Invoices', to: '/finance/invoices', icon: 'invoice', primary: true },
                { label: 'Bank reconciliation', to: '/finance/accounts/bank-reconciliation', icon: 'refresh' },
                { label: 'VAT returns', to: '/finance/vat-periods', icon: 'fileText' },
                { label: 'Balance sheet', to: '/finance/accounts/balance-sheet', icon: 'layers' },
              ]} />
            </FltChartCard>
          </div>
        </>
      )}
    </div>
  );
}
