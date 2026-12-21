import React, { useState, useEffect, useMemo } from 'react';
import { Icon } from '../components/Icon.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { apiFetch } from '../lib/api.js';
import { mapApiInvoice, invoiceTotals, STATUS_STYLE } from './Billing.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { fltMoney, FltMetricsRow, FltChartCard, FltAreaChart, FltDonutChart, FltHorizontalBars } from '../components/fleetora/FleetoraKit.js';
import './FinanceSalesReport.css';

const fmtM = (n: number) => fltMoney(n);
const fmtFull = (n: number) => `TZS ${Math.round(n).toLocaleString()}`;

const PERIODS = ['This Month', 'Last Month', 'This Quarter', 'This Year', 'Last Year'] as const;
type Period = typeof PERIODS[number];

const PAGE_SIZE = 15;

type InvoiceBadgeVariant = 'success' | 'error' | 'warning' | 'info' | 'gray';
function invoiceStatusVariant(status: string): InvoiceBadgeVariant {
  if (status === 'Paid')     return 'success';
  if (status === 'Overdue')  return 'error';
  if (status === 'Unpaid')   return 'warning';
  if (status === 'Partial')  return 'info';
  if (status === 'Credited') return 'info';
  return 'gray';
}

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

export const FinanceSalesReport: React.FC = () => {
  const [period, setPeriod] = useState<Period>('This Year');
  const [rawInvoices, setRawInvoices] = useState<any[]>([]);
  const [rawPosSales, setRawPosSales] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    Promise.all([apiFetch('/v1/invoices'), apiFetch('/v1/finance/pos/sales-report')])
      .then(([invoiceData, posData]: any[]) => {
        setRawInvoices(Array.isArray(invoiceData) ? invoiceData : []);
        setRawPosSales(Array.isArray(posData) ? posData : []);
      })
      .catch((err: any) => setLoadError(err.message || 'Failed to load sales data'))
      .finally(() => setLoading(false));
  }, []);

  const { invoices, monthLabels, monthlyTotals, totalSales, paid, notDue, overdue, openCount, salesCount, topClients } = useMemo(() => {
    const { from, to } = periodRange(period);
    const invoiceRows = rawInvoices.map(d => {
      const mapped = mapApiInvoice(d);
      const total = invoiceTotals(mapped).grandTotalTZS;
      const date = d.bill_date ? new Date(d.bill_date) : null;
      return { mapped, total, date, dueAmt: Math.max(0, total - mapped.received), source: 'Invoice' as const };
    });
    const posRows = rawPosSales.map(sale => {
      const date = sale.sold_at ? new Date(sale.sold_at) : null;
      return {
        mapped: { id:sale.sale_number, client:sale.customer_name ?? 'Walk-in customer',
          billDate:date?.toISOString().slice(0, 10) ?? '', dueDate:'', received:Number(sale.grand_total), status:'Paid' },
        total:Number(sale.grand_total), date, dueAmt:0, source:'POS' as const,
      };
    });
    const all = [...invoiceRows, ...posRows];
    const invoices = all.filter(i => i.date && i.date >= from && i.date < to)
      .sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0));

    // Drafts and voided invoices are listed below but are not sales (normalizeStatus reads 'Void' as Draft).
    const sales = invoices.filter(i => i.mapped.status !== 'Draft');

    const monthCount = period === 'This Quarter' ? 3 : (period === 'This Month' || period === 'Last Month') ? 1 : 12;
    const monthLabels: string[] = [];
    const monthlyTotals: number[] = [];
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(from.getFullYear(), from.getMonth() + i, 1);
      monthLabels.push(d.toLocaleDateString('en-GB', { month: 'short' }));
      const bucketEnd = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      monthlyTotals.push(sales.filter(i => i.date && i.date >= d && i.date < bucketEnd).reduce((s, i) => s + i.total, 0));
    }

    const totalSales = sales.reduce((s, i) => s + i.total, 0);
    // Part payments count as collected, and the rest of a part-paid invoice as outstanding.
    const isOpen = (status: string) => status === 'Unpaid' || status === 'Partial' || status === 'Overdue';
    const paid = sales.reduce((s, i) => s + (i.mapped.status === 'Paid' ? i.total : isOpen(i.mapped.status) ? i.total - i.dueAmt : 0), 0);
    const overdue = sales.filter(i => i.mapped.status === 'Overdue').reduce((s, i) => s + i.dueAmt, 0);
    const notDue = sales.filter(i => isOpen(i.mapped.status) && i.mapped.status !== 'Overdue').reduce((s, i) => s + i.dueAmt, 0);
    const openCount = sales.filter(i => isOpen(i.mapped.status)).length;
    const clientTotals = new Map<string, { id?: string; total: number; invoices: number }>();
    sales.forEach(invoice => {
      const name = invoice.mapped.client || 'Unassigned customer';
      const current = clientTotals.get(name) || { id: undefined, total: 0, invoices: 0 };
      clientTotals.set(name, { id: current.id ?? ('customerId' in invoice.mapped ? invoice.mapped.customerId : undefined), total: current.total + invoice.total, invoices: current.invoices + 1 });
    });
    const topClients = [...clientTotals.entries()]
      .map(([name, data]) => ({ name, ...data }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    return { invoices, monthLabels, monthlyTotals, totalSales, paid, notDue, overdue, openCount, salesCount: sales.length, topClients };
  }, [rawInvoices, rawPosSales, period]);

  const outstanding = notDue + overdue;
  const collectionRate = paid + outstanding > 0 ? (paid / (paid + outstanding)) * 100 : 0;
  const averageInvoice = salesCount ? totalSales / salesCount : 0;
  const cardState = { loading, error: loadError || undefined };

  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [period]);

  const pageCount = Math.max(1, Math.ceil(invoices.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const pagedInvoices = invoices.slice(offset, offset + PAGE_SIZE);

  function exportCsv() {
    const rows = [
      ['Document #', 'Customer', 'Source', 'Date', 'Due Date', 'Total', 'Amount Due', 'Status'],
      ...invoices.map(i => [
        i.mapped.id, i.mapped.client, i.source, i.mapped.billDate, i.mapped.dueDate || '',
        String(Math.round(i.total)), String(Math.round(i.dueAmt)), i.mapped.status,
      ]),
    ];
    const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `sales-report-${period.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }

  return (
    <div className="finance-sales-report">
      <PageHeader
        crumbs={['Finance', 'Reports']}
        titlePlain="Sales"
        titleEm="report"
        subtitle="Invoice and point-of-sale revenue, collections and customer performance."
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select value={period} onValueChange={v => setPeriod(v as Period)}>
              <SelectTrigger aria-label="Period" style={{ width: 'auto', height: "var(--ctl-h)", padding: '0 10px', fontSize: "var(--text-base)", fontWeight: 600 }}><SelectValue /></SelectTrigger>
              <SelectContent>
                {PERIODS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" onClick={exportCsv} variant="outline" size="sm"><Icon name="download" size={14} /> Export report</Button>
          </div>
        }
      />

      <div className="fsr-body flt-page">

        <FltMetricsRow cards={[
          { title: 'Gross sales', value: fmtM(totalSales), icon: 'trendingUp', comparisonLabel: `${salesCount} sale${salesCount === 1 ? '' : 's'}, drafts and voids left out`, emphasis: 'primary', ...cardState },
          { title: 'Collected', value: fmtM(paid), icon: 'checkCircle', comparisonLabel: `${collectionRate.toFixed(1)}% of what is owed`, ...cardState },
          { title: 'Average sale', value: fmtM(averageInvoice), icon: 'receipt', comparisonLabel: 'Per sale', ...cardState },
          { title: 'Outstanding', value: fmtM(outstanding), icon: 'clock', comparisonLabel: `${openCount} open invoice${openCount === 1 ? '' : 's'}`, ...cardState },
        ]} />

        {!loading && !loadError && (
          <div className="flt-grid-3 fsr-insights">
            <FltChartCard title="Sales by month" subtitle={period}
              tableColumns={[{ key: 'm', header: 'Month' }, { key: 's', header: 'Sales', align: 'right' }]}
              tableRows={monthLabels.map((m, i) => ({ m, s: fmtFull(monthlyTotals[i]) }))}>
              {totalSales === 0 ? <p className="flt-card-sub">No sales in this period.</p>
                : <FltAreaChart height={250} labels={monthLabels} series={[{ name: 'Sales', values: monthlyTotals, color: 'var(--teal)' }]} />}
            </FltChartCard>

            <FltChartCard title="Collection" subtitle="What has been paid, and what hasn't">
              <FltDonutChart singleColLegend size={150} centerValue={`${collectionRate.toFixed(0)}%`} centerLabel="collected" slices={[
                { label: 'Paid', value: paid, displayValue: fmtM(paid), color: 'var(--teal)' },
                { label: 'Not yet due', value: notDue, displayValue: fmtM(notDue), color: 'var(--gold)' },
                { label: 'Overdue', value: overdue, displayValue: fmtM(overdue), color: 'var(--red)' },
              ]} />
            </FltChartCard>

            <FltChartCard title="Top customers" subtitle="By sales in this period">
              {topClients.length === 0 ? <p className="flt-card-sub">No customer sales in this period.</p> : (
                <FltHorizontalBars items={topClients.map(c => ({
                  id: c.name, value: c.total, valueText: fmtM(c.total),
                  label: <span className="fsr-client"><CompanyAvatar id={c.id} name={c.name} size={22} /><span className="fsr-client-name">{c.name}</span></span>,
                }))} />
              )}
            </FltChartCard>
          </div>
        )}

        {/* Table */}
        <SectionCard padded={false} collapsible={false} title={`Sales ledger (${invoices.length})`}>
          <div className="rtbl-wrap" style={{ overflowX: 'auto' }}><table className="rtbl" style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
            <thead>
              <tr style={{ background: 'var(--bg)' }}>
                {['Document #', 'Customer', 'Source', 'Date', 'Total', 'Amount Due', 'Status'].map(h => (
                  <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.07em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ padding: '32px' }}><SectionLoading style={{ padding: 0 }} /></td></tr>
              ) : loadError ? (
                <tr><td colSpan={7} style={{ padding: '32px', textAlign: 'center', color: 'var(--red)' }}>{loadError}</td></tr>
              ) : invoices.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: '32px', textAlign: 'center', color: 'var(--ink3)' }}>No invoices in this period.</td></tr>
              ) : pagedInvoices.map((i, idx) => {
                return (
                  <tr key={i.mapped.id + idx} style={{ borderBottom: idx < pagedInvoices.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <td style={{ padding: '10px 16px', color: 'var(--teal)', fontWeight: 600, fontFamily: 'var(--font)', fontSize: 11 }}>{i.mapped.id}</td>
                    <td style={{ padding: '10px 16px', color: 'var(--ink)', fontWeight: 500 }}>{i.mapped.client}</td>
                    <td style={{ padding: '10px 16px' }}><Badge variant={i.source === 'POS' ? 'brand' : 'gray'}>{i.source}</Badge></td>
                    <td style={{ padding: '10px 16px', color: 'var(--ink2)', whiteSpace: 'nowrap' }}>{i.mapped.billDate || '—'}</td>
                    <td style={{ padding: '10px 16px', color: 'var(--ink)', fontWeight: 600, fontFamily: 'var(--font)', whiteSpace: 'nowrap' }}>{fmtFull(i.total)}</td>
                    <td style={{ padding: '10px 16px', color: i.dueAmt > 0 && i.mapped.status !== 'Draft' ? 'var(--red)' : 'var(--ink3)', fontWeight: i.dueAmt > 0 ? 600 : 400, fontFamily: 'var(--font)', whiteSpace: 'nowrap' }}>{fmtFull(i.dueAmt)}</td>
                    <td style={{ padding: '10px 16px' }}>
                      <Badge variant={invoiceStatusVariant(i.mapped.status)}>{STATUS_STYLE[i.mapped.status as keyof typeof STATUS_STYLE]?.label ?? i.mapped.status}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>

          {/* Pagination Controls */}
          {invoices.length > PAGE_SIZE && (
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, background: 'var(--white)' }}>
              <div style={{ fontSize: 12, color: 'var(--ink3)' }}>
                Showing <strong>{offset + 1}–{Math.min(offset + PAGE_SIZE, invoices.length)}</strong> of <strong>{invoices.length}</strong> sales documents
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                >
                  <Icon name="chevronLeft" size={13} /> Previous
                </Button>
                <span style={{ fontSize: 12, color: 'var(--ink2)', fontWeight: 600, padding: '0 6px' }}>
                  Page {currentPage} of {pageCount}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage(p => Math.min(pageCount, p + 1))}
                >
                  Next <Icon name="chevronRight" size={13} />
                </Button>
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
};
