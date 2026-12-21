import React, { useState, useEffect, useMemo } from 'react';
import { Icon } from '../components/Icon.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { apiFetch } from '../lib/api.js';
import type { ExpenseListItem } from './Expenses.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { fltMoney, FltMetricsRow, FltChartCard, FltBarChart, FltHorizontalBars } from '../components/fleetora/FleetoraKit.js';
import { Tip } from '../components/ui/tooltip.js';

const fmtM = (n: number) => fltMoney(n);
const fmtFull = (n: number) => `TZS ${Math.round(n).toLocaleString()}`;

// Same real category taxonomy Expenses.tsx uses (finance_expenses.category +
// the two synthetic fleet-sourced categories, FUEL/MAINTENANCE).
const CATS: Record<string, { label: string }> = {
  PORT_CHARGES:    { label: 'Port Charges' },
  CUSTOMS_DUTY:    { label: 'Customs Duty' },
  FREIGHT:         { label: 'Freight' },
  HANDLING:        { label: 'Handling' },
  TRANSPORT:       { label: 'Transport' },
  INSPECTION_FEE:  { label: 'Inspection Fee' },
  AGENT_FEE:       { label: 'Agent Fee' },
  MISCELLANEOUS:   { label: 'Miscellaneous' },
  FUEL:            { label: 'Fuel' },
  MAINTENANCE:     { label: 'Maintenance' },
};
const PAGE_SIZE = 15;


function catLabel(cat: string) { return CATS[cat]?.label ?? cat; }

const PERIODS = ['This Month', 'Last Month', 'This Quarter', 'This Year', 'Last Year'] as const;
type Period = typeof PERIODS[number];

function periodRange(period: Period): { from: Date; to: Date } {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  switch (period) {
    case 'This Month': return { from: new Date(y, m, 1), to: new Date(y, m + 1, 1) };
    case 'Last Month': return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1) };
    case 'This Quarter': { const qStart = m - (m % 3); return { from: new Date(y, qStart, 1), to: new Date(y, qStart + 3, 1) }; }
    case 'This Year': return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1) };
    case 'Last Year': return { from: new Date(y - 1, 0, 1), to: new Date(y, 0, 1) };
  }
}

export const FinanceExpensesReport: React.FC = () => {
  const [period, setPeriod] = useState<Period>('This Year');
  const [category, setCategory] = useState('All Categories');
  const [rawExpenses, setRawExpenses] = useState<ExpenseListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    apiFetch('/v1/finance/expenses')
      .then((res: any) => setRawExpenses(Array.isArray(res?.data) ? res.data.filter((e: ExpenseListItem) => !e.is_revenue) : []))
      .catch((err: any) => setLoadError(err.message || 'Failed to load expenses'))
      .finally(() => setLoading(false));
  }, []);

  const { expenses, monthLabels, monthlyTotals, totalExpenses, thisMonthTotal, categoryBreakdown, largestCategory } = useMemo(() => {
    const { from, to } = periodRange(period);
    const withDate = rawExpenses.map(e => ({ e, date: new Date(e.date) }));
    const inPeriod = withDate.filter(x => x.date >= from && x.date < to);
    const expenses = (category === 'All Categories' ? inPeriod : inPeriod.filter(x => x.e.category === category))
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    const monthCount = period === 'This Quarter' ? 3 : (period === 'This Month' || period === 'Last Month') ? 1 : 12;
    const monthLabels: string[] = [];
    const monthlyTotals: number[] = [];
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(from.getFullYear(), from.getMonth() + i, 1);
      monthLabels.push(d.toLocaleDateString('en-GB', { month: 'short' }));
      const bucketEnd = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      monthlyTotals.push(inPeriod.filter(x => x.date >= d && x.date < bucketEnd).reduce((s, x) => s + x.e.amount, 0));
    }

    const totalExpenses = inPeriod.reduce((s, x) => s + x.e.amount, 0);
    const now = new Date();
    const curMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonthTotal = withDate.filter(x => x.date >= curMonthStart).reduce((s, x) => s + x.e.amount, 0);

    const byCat = new Map<string, number>();
    inPeriod.forEach(x => byCat.set(x.e.category, (byCat.get(x.e.category) || 0) + x.e.amount));
    const categoryBreakdown = Array.from(byCat.entries()).sort((a, b) => b[1] - a[1]);
    const largestCategory = categoryBreakdown[0] ? catLabel(categoryBreakdown[0][0]) : '—';

    return { expenses, monthLabels, monthlyTotals, totalExpenses, thisMonthTotal, categoryBreakdown, largestCategory };
  }, [rawExpenses, period, category]);

  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [period, category]);

  const pageCount = Math.max(1, Math.ceil(expenses.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const pagedExpenses = expenses.slice(offset, offset + PAGE_SIZE);

  const allCategories = useMemo(() => Array.from(new Set(rawExpenses.map(e => e.category))).sort(), [rawExpenses]);

  function exportCsv() {
    const rows = [
      ['Name', 'Category', 'Date', 'Amount'],
      ...expenses.map(x => [x.e.name, catLabel(x.e.category), x.e.date.split('T')[0], String(Math.round(x.e.amount))]),
    ];
    const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `expenses-report-${period.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', fontFamily: 'var(--font)' }}>
      <PageHeader
        crumbs={['Finance', 'Reports']}
        titlePlain="Expense"
        titleEm="report"
        subtitle="What was spent, by category and period."
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger aria-label="Category" style={{ width: 'auto', height: "var(--ctl-h)", padding: '0 10px', fontSize: "var(--text-base)", fontWeight: 600 }}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All Categories">All Categories</SelectItem>
                {allCategories.map(c => <SelectItem key={c} value={c}>{catLabel(c)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={period} onValueChange={v => setPeriod(v as Period)}>
              <SelectTrigger aria-label="Period" style={{ width: 'auto', height: "var(--ctl-h)", padding: '0 10px', fontSize: "var(--text-base)", fontWeight: 600 }}><SelectValue /></SelectTrigger>
              <SelectContent>
                {PERIODS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" onClick={exportCsv} variant="outline" size="sm">
              <Icon name="download" size={13} /> Export
            </Button>
          </div>
        }
      />

      <div className="flt-page">

        <FltMetricsRow cards={[
          { title: 'Total expenses', value: fmtM(totalExpenses), comparisonLabel: period, icon: 'receipt', emphasis: 'primary', loading, error: loadError || undefined },
          { title: 'Largest category', value: largestCategory, comparisonLabel: categoryBreakdown[0] ? fmtFull(categoryBreakdown[0][1]) : undefined, icon: 'package', loading, error: loadError || undefined },
          { title: 'This month', value: fmtM(thisMonthTotal), icon: 'calendar', loading, error: loadError || undefined },
        ]} />

        {!loading && !loadError && (
          <div className="flt-grid-main-side">
            <FltChartCard title="Expenses by month" subtitle={`${period}, all categories`}
              tableColumns={[{ key: 'm', header: 'Month' }, { key: 'a', header: 'Expenses', align: 'right' }]}
              tableRows={monthLabels.map((m, i) => ({ m, a: fmtFull(monthlyTotals[i]) }))}>
              {totalExpenses === 0 ? <p className="flt-card-sub">No expenses in this period.</p>
                : <FltBarChart data={monthLabels.map((label, i) => ({ label, primary: monthlyTotals[i], tooltip: `${label}: ${fmtFull(monthlyTotals[i])}` }))} />}
            </FltChartCard>
            <FltChartCard title="By category" subtitle={categoryBreakdown.length > 6 ? `Six largest of ${categoryBreakdown.length}` : 'Share of the total'}
              tableColumns={[{ key: 'c', header: 'Category' }, { key: 'a', header: 'Expenses', align: 'right' }]}
              tableRows={categoryBreakdown.map(([cat, amt]) => ({ c: catLabel(cat), a: fmtFull(amt) }))}>
              {categoryBreakdown.length === 0 ? <p className="flt-card-sub">No expenses in this period.</p>
                : <FltHorizontalBars items={categoryBreakdown.slice(0, 6).map(([cat, amt]) => ({ id: cat, label: catLabel(cat), value: amt, valueText: totalExpenses > 0 ? `${Math.round((amt / totalExpenses) * 100)}%` : '—' }))} />}
            </FltChartCard>
          </div>
        )}

        {/* Table Container Card */}
        <SectionCard padded={false} title={`Expense Details (${expenses.length})`}>
          <div className="rtbl-wrap" style={{ overflowX: 'auto' }}><table className="rtbl" style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
            <thead>
              <tr style={{ background: 'var(--bg)' }}>
                {['Name', 'Category', 'Date', 'Amount'].map(h => (
                  <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.07em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} style={{ padding: '32px' }}><SectionLoading style={{ padding: 0 }} /></td></tr>
              ) : loadError ? (
                <tr><td colSpan={4} style={{ padding: '32px', textAlign: 'center', color: 'var(--red)' }}>{loadError}</td></tr>
              ) : expenses.length === 0 ? (
                <tr><td colSpan={4} style={{ padding: '32px', textAlign: 'center', color: 'var(--ink3)' }}>No expenses in this period.</td></tr>
              ) : pagedExpenses.map((x, i) => (
                <tr key={x.e.id} style={{ borderBottom: i < pagedExpenses.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <td style={{ padding: '10px 16px', color: 'var(--ink)', fontWeight: 500 }}>{x.e.name}</td>
                  <td style={{ padding: '10px 16px' }}>
                    <Badge variant="gray">{catLabel(x.e.category)}</Badge>
                  </td>
                  <td style={{ padding: '10px 16px', color: 'var(--ink2)', whiteSpace: 'nowrap' }}>{x.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                  <td style={{ padding: '10px 16px', color: 'var(--ink)', fontWeight: 700, fontFamily: 'var(--font)', whiteSpace: 'nowrap' }}>{fmtFull(x.e.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>

          {/* Pagination Controls */}
          {expenses.length > PAGE_SIZE && (
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, background: 'var(--white)' }}>
              <div style={{ fontSize: 12, color: 'var(--ink3)' }}>
                Showing <strong>{offset + 1}–{Math.min(offset + PAGE_SIZE, expenses.length)}</strong> of <strong>{expenses.length}</strong> expenses
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Tip label="Previous page">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    iconOnly
                    aria-label="Previous page"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                  >
                    <Icon name="chevronLeft" size={14} />
                  </Button>
                </Tip>
                <span style={{ fontSize: 12, color: 'var(--ink2)', fontWeight: 600, padding: '0 6px' }}>
                  Page {currentPage} of {pageCount}
                </span>
                <Tip label="Next page">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    iconOnly
                    aria-label="Next page"
                    disabled={currentPage >= pageCount}
                    onClick={() => setPage(p => Math.min(pageCount, p + 1))}
                  >
                    <Icon name="chevronRight" size={14} />
                  </Button>
                </Tip>
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
};
