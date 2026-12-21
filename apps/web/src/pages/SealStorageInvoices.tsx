import { useEffect, useMemo, useState } from 'react';
import { Link } from '../lib/router.js';
import type { SealStockRow, SealStorageInvoice } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { CompanyAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { useSealStock } from '../hooks/useSealStock.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { SealPage, SealSection, sealDate, sealMoney } from './seal/SealKit.js';

/**
 * Storage charges built up on lots, and the draft invoices made from them.
 * Container charges from the tariff book are billed on each shipment's page.
 */
export function SealStorageInvoices() {
  const { rows, loading, error, refresh } = useSealStock();
  const [invoices, setInvoices] = useState<SealStorageInvoice[]>([]);
  const [invError, setInvError] = useState<string | null>(null);
  const [invLoading, setInvLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<'unbilled' | 'invoices'>('unbilled');

  useEffect(() => {
    let active = true;
    setInvLoading(true);
    apiFetch<SealStorageInvoice[]>('/v1/seal/storage-invoices').then(d => { if (active) { setInvoices(d); setInvError(null); } })
      .catch(e => { if (active) setInvError(e.message); }).finally(() => { if (active) setInvLoading(false); });
    return () => { active = false; };
  }, [version]);

  async function generate(r: SealStockRow) {
    setBusy(r.id);
    try {
      const res = await apiFetch<any>(`/v1/seal/lots/${r.id}/generate-storage-invoice`, { method: 'POST' });
      showAlert(`Draft ${res.invoice.invoice_number} created. Review and send it from FinOps.`, { variant: 'success' });
      refresh(); setVersion(v => v + 1);
    } catch (e) { showAlert(e instanceof Error ? e.message : 'The invoice could not be created.'); } finally { setBusy(null); }
  }

  const billable = rows.filter(r => r.onHand > 0 || (r.accrual?.amount ?? 0) > 0);
  const ready = billable.filter(r => !r.accrualError && (r.accrual?.amount ?? 0) > 0);
  const gaps = billable.filter(r => r.accrualError);
  // Totals stay per currency; amounts in different currencies are never added together.
  const unbilled = useMemo(() => Object.entries(ready.reduce<Record<string, number>>((m, r) => { m[r.accrual!.currency] = (m[r.accrual!.currency] ?? 0) + r.accrual!.amount; return m; }, {})).map(([c, v]) => sealMoney(v, c)).join(' · ') || 'Nothing yet', [ready]);

  const lotCols: TableColumn<SealStockRow>[] = [
    { key: 'lot', header: 'Lot', sortable: true, sortValue: r => r.description, render: r => <Link className="sk-link" to={`/seal/lots/${r.id}`}>{r.description}</Link> },
    { key: 'owner', header: 'Owner', hideAt: 'sm', render: r => r.ownerName ? <span className="sk-row"><CompanyAvatar name={r.ownerName} size={22} />{r.ownerName}</span> : <span className="sk-muted">—</span> },
    { key: 'fac', header: 'Facility', hideAt: 'md', render: r => r.compartmentName },
    { key: 'days', header: 'Days to bill', align: 'right', sortable: true, sortValue: r => r.accrual?.days ?? 0, render: r => r.accrual ? <span className="sk-qty">{r.accrual.days}</span> : <span className="sk-muted">—</span> },
    { key: 'amount', header: 'Charge', align: 'right', sortable: true, sortValue: r => r.accrual?.amount ?? 0, render: r => r.accrualError ? <Badge variant="warning" title={r.accrualError}>Needs billing details</Badge> : r.accrual ? <span className="sk-qty sk-strong">{sealMoney(r.accrual.amount, r.accrual.currency)}</span> : <span className="sk-muted">—</span> },
    { key: 'act', header: <span className="sr-only">Actions</span>, align: 'right', render: r => r.accrualError
      ? <Link className="sk-link" to={`/seal/lots/${r.id}`}>Fix</Link>
      : <Button size="sm" variant="outline" loading={busy === r.id} disabled={busy !== null && busy !== r.id || !r.accrual || r.accrual.amount <= 0} onClick={() => generate(r)}>Create draft invoice</Button> },
  ];
  const invCols: TableColumn<SealStorageInvoice>[] = [
    { key: 'no', header: 'Invoice', sortable: true, sortValue: i => i.invoiceNumber, render: i => <span className="sk-mono sk-strong">{i.invoiceNumber}</span> },
    { key: 'date', header: 'Date', sortable: true, sortValue: i => i.billDate, render: i => sealDate(i.billDate) },
    { key: 'amount', header: 'Amount', align: 'right', render: i => <span className="sk-stack">{i.totals.map(t => <span key={t.currency} className="sk-qty">{sealMoney(t.amount, t.currency)}</span>)}</span> },
    { key: 'status', header: 'Status', render: i => <Badge variant={i.status === 'Draft' ? 'warning' : 'info'}>{i.status}</Badge> },
    { key: 'open', header: <span className="sr-only">Open</span>, align: 'right', render: i => <Link className="sk-link" to={`/finance/invoices/${i.id}`}>Open in FinOps</Link> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Billing', 'Charges and invoices']} titlePlain="Charges and" titleEm="invoices"
        subtitle="Storage that has built up on lots, and the draft invoices made from it. Invoices are finished and sent from FinOps."
        actions={<Button variant="outline" size="icon" aria-label="Refresh" onClick={() => { refresh(); setVersion(v => v + 1); }}><Icon name="refresh" size={14} /></Button>} />
      {(error || invError) && <Banner variant="error">{error || invError}</Banner>}
      <MetricsRow cards={[
        { title: 'Ready to bill', value: String(ready.length), icon: 'fileText', emphasis: 'primary', comparisonLabel: unbilled, onClick: () => setTab('unbilled') },
        { title: 'Need billing details', value: String(gaps.length), icon: 'alertTriangle', comparisonLabel: 'Missing a rate or volume', onClick: () => setTab('unbilled') },
        { title: 'Draft invoices', value: String(invoices.filter(i => i.status === 'Draft').length), icon: 'clock', onClick: () => setTab('invoices') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <Tabs value={tab} onValueChange={v => setTab(v as typeof tab)}>
            <TabsList><TabsTrigger value="unbilled"><span>Unbilled storage</span><Badge variant="gray">{billable.length}</Badge></TabsTrigger><TabsTrigger value="invoices"><span>Invoices</span><Badge variant="gray">{invoices.length}</Badge></TabsTrigger></TabsList>
          </Tabs>
          {tab === 'unbilled' && <p className="sk-sub">Container storage and handling under a customer tariff are billed from each shipment's page.</p>}
        </div>
        {tab === 'unbilled'
          ? <DataTable columns={lotCols} rows={billable} idKey="id" loading={loading} pageSize={25} defaultSortKey="amount" defaultSortDir="desc" empty={!loading && billable.length === 0} emptyIcon="fileText" emptyTitle="Nothing to bill" emptyMessage="Storage charges appear here as lots stay in the facility." />
          : <DataTable columns={invCols} rows={invoices} idKey="id" loading={invLoading} pageSize={25} defaultSortKey="date" defaultSortDir="desc" empty={!invLoading && invoices.length === 0} emptyIcon="fileText" emptyTitle="No invoices yet" emptyMessage="Create a draft invoice from the unbilled storage list." />}
      </SealSection>
    </SealPage>
  );
}
