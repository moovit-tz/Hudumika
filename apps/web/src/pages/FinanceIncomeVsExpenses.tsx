import React, { useState, useEffect } from 'react';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { useCompany } from '../data/companyStore.js';
import type { ProfitLossReport } from '@hudumika/types';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { fltMoney, FltMetricsRow as MetricsRow, FltChartCard, FltBarChart, FltInlineBar } from '../components/fleetora/FleetoraKit.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Button } from '../components/ui/button.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Banner } from '../components/ui/alert.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YEARS = ['2026', '2025', '2024'];

// Built from the numbers, not through toISOString(): that converts to UTC, which
// in Tanzania moved both ends of every month back a day.
function monthRangeInYear(year: number, monthIndex: number) {
  const month = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

export const FinanceIncomeVsExpenses: React.FC = () => {
  const co = useCompany();
  const cur = co.currency ?? 'TZS';
  const fmtM = (n: number) => fltMoney(n, cur);
  const fmtFull = (n: number) => `${cur} ${n.toLocaleString()}`;

  const [year, setYear] = useState('2026');
  const [income, setIncome] = useState<number[]>(Array(12).fill(0));
  const [expenses, setExpenses] = useState<number[]>(Array(12).fill(0));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const y = Number(year);
    Promise.all(
      Array.from({ length: 12 }, (_, i) => {
        const { from, to } = monthRangeInYear(y, i);
        return apiFetch(`/v1/finance/profit-loss?from=${from}&to=${to}`) as Promise<ProfitLossReport>;
      })
    )
      .then(reports => {
        if (!alive) return;
        setIncome(reports.map(r => Number(r.totals.revenue)));
        setExpenses(reports.map(r => Number(r.totals.expenses)));
      })
      .catch((err: any) => { if (alive) setError(err?.message ?? 'Failed to load income vs expenses'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [year]);

  const totalIncome   = income.reduce((a, b) => a + b, 0);
  const totalExpenses = expenses.reduce((a, b) => a + b, 0);
  const netProfit     = totalIncome - totalExpenses;
  const profitMargin  = totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : '0.0';

  const monthlyRows = MONTHS
    .map((m, i) => ({ month: m, income: income[i], expense: expenses[i], net: income[i] - expenses[i] }))
    .filter(row => row.income !== 0 || row.expense !== 0);

  const columns: TableColumn<(typeof monthlyRows)[number]>[] = [
    { key: 'month', header: 'Month', accessor: 'month', sortable: true, render: row => <span className="font-semibold text-foreground">{row.month} {year}</span> },
    { key: 'income', header: 'Income', accessor: 'income', sortable: true, align: 'right', render: row => <span className="font-semibold text-foreground">{fmtFull(row.income)}</span> },
    { key: 'expense', header: 'Expenses', accessor: 'expense', sortable: true, align: 'right', render: row => <span className="font-semibold text-foreground">{fmtFull(row.expense)}</span> },
    { key: 'net', header: 'Net profit', accessor: 'net', sortable: true, align: 'right', render: row => <span className={row.net < 0 ? 'font-bold text-[var(--red)]' : 'font-bold text-foreground'}>{fmtFull(row.net)}</span> },
    {
      key: 'margin', header: 'Margin', align: 'right',
      render: row => row.income > 0 ? <FltInlineBar pct={(row.net / row.income) * 100} label={`${((row.net / row.income) * 100).toFixed(1)}%`} invertWarn /> : '—',
    },
  ];

  function exportCsv() {
    const rows = [
      ['Month', 'Income', 'Expenses', 'Net'],
      ...monthlyRows.map(r => [r.month, String(r.income), String(r.expense), String(r.net)]),
    ];
    const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `income-vs-expenses-${year}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', fontFamily: 'var(--font)' }}>
      <PageHeader
        crumbs={['Finance', 'Reports']}
        titlePlain="Income vs"
        titleEm="expenses"
        subtitle="Comparative revenue and cost analysis."
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select value={year} onValueChange={setYear}>
              <SelectTrigger aria-label="Year" style={{ width: 'auto', height: "var(--ctl-h)", padding: '0 10px', fontSize: "var(--text-base)", fontWeight: 600 }}><SelectValue /></SelectTrigger>
              <SelectContent>
                {YEARS.map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" size="sm" onClick={exportCsv}>
              <Icon name="download" size={13} /> Export
            </Button>
          </div>
        }
      />

      {loading ? (
        <SectionLoading label="Loading income vs expenses…" />
      ) : error ? (
        <Banner variant="error">{error}</Banner>
      ) : (
      <div className="flt-page">

        <MetricsRow cards={[
          { title: 'Total income', value: fmtM(totalIncome), comparisonLabel: `${year} recorded revenue`, barHighlight: 'var(--teal)' },
          { title: 'Total expenses', value: fmtM(totalExpenses), comparisonLabel: `${year} recorded costs`, barHighlight: 'var(--red)' },
          { emphasis: 'primary', title: 'Net profit', value: fmtM(netProfit), comparisonLabel: netProfit >= 0 ? 'Income less expenses' : 'Expenses exceed income', barHighlight: netProfit >= 0 ? 'var(--green)' : 'var(--red)' },
          { title: 'Profit margin', value: totalIncome > 0 ? `${Number(profitMargin).toLocaleString('en-US')}%` : '—', comparisonLabel: 'Net profit ÷ income', barHighlight: netProfit >= 0 ? 'var(--purple)' : 'var(--red)' },
        ]} />

        {/* Chart */}
        <FltChartCard title="Month by month" subtitle={`Income and expenses posted in ${year}`}>
          {monthlyRows.length === 0 ? <p className="flt-card-sub">Nothing was posted in {year}.</p> : (
            <FltBarChart mode="grouped" primaryLabel="Income" secondaryLabel="Expenses"
              data={MONTHS.map((label, i) => ({ label, primary: income[i], secondary: expenses[i], tooltip: `${label} ${year}: income ${fmtFull(income[i])}, expenses ${fmtFull(expenses[i])}` }))} />
          )}
        </FltChartCard>

        {/* Monthly breakdown table */}
        <SectionCard padded={false} title="Monthly Breakdown">
          <DataTable
            columns={columns}
            rows={monthlyRows}
            empty={monthlyRows.length === 0}
            emptyIcon="barChart2"
            emptyTitle={`No activity for ${year}`}
            emptyMessage="Income and expense months appear here after transactions are posted."
            defaultSortKey="month"
            defaultSortDir="asc"
            pageSize={12}
          />
        </SectionCard>
      </div>
      )}
    </div>
  );
};
