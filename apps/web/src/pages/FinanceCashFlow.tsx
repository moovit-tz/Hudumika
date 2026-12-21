import React, { useState, useEffect } from 'react';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { useCompany } from '../data/companyStore.js';
import type { CashFlowReport } from '@hudumika/types';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { fltMoney, FltMetricsRow as MetricsRow, FltChartCard, FltBarChart, FltAreaChart } from '../components/fleetora/FleetoraKit.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Button } from '../components/ui/button.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Banner } from '../components/ui/alert.js';

const YEARS = ['2026', '2025', '2024'];
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function monthRangeInYear(year: number, monthIndex: number) {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const from = `${year}-${mm}-01`;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const to = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
  return { from, to };
}

interface MonthRow { month: string; open: number; cashIn: number; cashOut: number; net: number; close: number }

export const FinanceCashFlow: React.FC = () => {
  const co = useCompany();
  const cur = co.currency ?? 'TZS';
  const fmtFull = (n: number) => `${cur} ${n.toLocaleString()}`;
  const fmtM = (n: number) => fltMoney(n, cur);

  const [year, setYear] = useState('2026');
  const [rows, setRows] = useState<MonthRow[]>([]);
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
        return apiFetch(`/v1/finance/cash-flow?from=${from}&to=${to}`).then((res: CashFlowReport) => {
          const cashIn = res.items.filter(it => it.amount > 0).reduce((s, it) => s + it.amount, 0);
          const cashOut = res.items.filter(it => it.amount < 0).reduce((s, it) => s - it.amount, 0);
          return {
            month: MONTH_NAMES[i],
            open: res.opening_cash,
            cashIn,
            cashOut,
            net: res.totals.net,
            close: res.closing_cash,
          } as MonthRow;
        });
      })
    )
      .then(monthRows => { if (alive) setRows(monthRows); })
      .catch((err: any) => { if (alive) setError(err?.message ?? 'Failed to load cash flow'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [year]);

  const totalIn = rows.reduce((a, b) => a + b.cashIn, 0);
  const totalOut = rows.reduce((a, b) => a + b.cashOut, 0);
  const totalNet = rows.reduce((a, b) => a + b.net, 0);
  const closing = rows.length ? rows[rows.length - 1].close : 0;

  // Months that have not started yet have no balance to draw.
  const now = new Date();
  const pastRows = rows.filter((_, i) => new Date(Number(year), i, 1) <= now);

  const columns: TableColumn<MonthRow>[] = [
    { key: 'month', header: 'Month', accessor: 'month', render: row => <span className="font-semibold text-foreground">{row.month} {year}</span> },
    { key: 'open', header: 'Opening balance', accessor: 'open', sortable: true, align: 'right', hideAt: 'sm', render: row => fmtFull(row.open) },
    { key: 'cashIn', header: 'Cash inflows', accessor: 'cashIn', sortable: true, align: 'right', render: row => <span className="font-semibold text-foreground">{fmtFull(row.cashIn)}</span> },
    { key: 'cashOut', header: 'Cash outflows', accessor: 'cashOut', sortable: true, align: 'right', render: row => <span className="font-semibold text-foreground">{fmtFull(row.cashOut)}</span> },
    { key: 'net', header: 'Net change', accessor: 'net', sortable: true, align: 'right', render: row => <span className={row.net < 0 ? 'font-bold text-[var(--red)]' : 'font-bold text-foreground'}>{row.net >= 0 ? '+' : ''}{fmtFull(row.net)}</span> },
    { key: 'close', header: 'Closing balance', accessor: 'close', sortable: true, align: 'right', render: row => <span className="font-bold text-foreground">{fmtFull(row.close)}</span> },
  ];

  function exportCsv() {
    const csvRows = [
      ['Month', 'Opening', 'Cash In', 'Cash Out', 'Net', 'Closing'],
      ...rows.map(r => [r.month, String(r.open), String(r.cashIn), String(r.cashOut), String(r.net), String(r.close)]),
    ];
    const csv = csvRows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `cash-flow-${year}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', fontFamily: 'var(--font)' }}>
      <PageHeader
        crumbs={['Finance', 'Cash Flow']}
        titlePlain="Cash"
        titleEm="flow"
        subtitle="Monthly cash inflows and outflows."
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
        <SectionLoading label="Loading cash flow…" />
      ) : error ? (
        <Banner variant="error" title="Cash flow unavailable">{error}</Banner>
      ) : (
      <div className="flt-page">

        <MetricsRow cards={[
          { title: 'Total cash in', value: fmtM(totalIn), comparisonLabel: `${year} customer and other receipts`, barHighlight: 'var(--teal)' },
          { title: 'Total cash out', value: fmtM(totalOut), comparisonLabel: `${year} supplier and operating payments`, barHighlight: 'var(--red)' },
          { title: 'Net cash flow', value: fmtM(totalNet), comparisonLabel: 'Inflows less outflows', barHighlight: totalNet >= 0 ? 'var(--green)' : 'var(--red)' },
          { emphasis: 'primary', title: 'Closing balance', value: fmtM(closing), comparisonLabel: `End of ${year}`, barHighlight: 'var(--blue)' },
        ]} />

        <div className="flt-grid-2">
          <FltChartCard title="Cash in and out" subtitle={`Each month of ${year}`}>
            {totalIn === 0 && totalOut === 0 ? <p className="flt-card-sub">No cash moved in {year}.</p> : (
              <FltBarChart mode="grouped" primaryLabel="Cash in" secondaryLabel="Cash out"
                data={rows.map(r => ({ label: r.month.slice(0, 3), primary: r.cashIn, secondary: r.cashOut, tooltip: `${r.month}: in ${fmtFull(r.cashIn)}, out ${fmtFull(r.cashOut)}` }))} />
            )}
          </FltChartCard>
          <FltChartCard title="Closing balance" subtitle="Cash held at the end of each month">
            {pastRows.length === 0 ? <p className="flt-card-sub">{year} has not started.</p>
              : <FltAreaChart labels={pastRows.map(r => r.month.slice(0, 3))} series={[{ name: 'Closing balance', values: pastRows.map(r => r.close), color: 'var(--teal)' }]} />}
          </FltChartCard>
        </div>

        {/* Cash Flow table */}
        <SectionCard padded={false} title={`Monthly Cash Flow — ${year}`}>
          <DataTable
            columns={columns}
            rows={rows}
            empty={rows.length === 0}
            emptyIcon="activity"
            emptyTitle={`No cash flow activity for ${year}`}
            emptyMessage="Monthly movements appear after cash transactions are posted."
            pageSize={12}
          />
        </SectionCard>

      </div>
      )}
    </div>
  );
};
