import { QRCodeSVG } from 'qrcode.react';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Card, CardContent } from '../../components/ui/card.js';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/table.js';
import { useInvoiceTemplate, useDocumentBankDetails, documentLogo, type DocumentTemplateId } from '../../lib/documentTemplates.js';
import { getCompany } from '../../data/companyStore.js';
import { invoiceTotals, type Invoice } from './shared.js';

/** Invoice dates arrive as dd-mm-yyyy (editor) or yyyy-mm-dd (API). */
function parseDocDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const dmy = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  const ymd = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = dmy ? new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])) : ymd ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}
function docDate(value: string | null | undefined): string {
  const date = parseDocDate(value);
  return date ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : (value || '');
}
/** "Net 30" from the issue and due dates; never a figure the dates don't support. */
function paymentTerms(billDate: string, dueDate: string | null): string {
  const issued = parseDocDate(billDate), due = parseDocDate(dueDate);
  if (!due) return 'On receipt';
  if (!issued) return '—';
  const days = Math.round((due.getTime() - issued.getTime()) / 86_400_000);
  return days <= 0 ? 'On receipt' : `Net ${days}`;
}

function useInvoiceFigures(inv: Invoice) {
  const currency = inv.documentCurrency || 'TZS';
  const totals = invoiceTotals(inv);
  const documentMoney = (amount: number, code = currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  const balance = Math.max(0, totals.documentTotal - inv.received);
  const subtotal = inv.items.reduce((sum, item) => {
    const net = Math.round(item.qty * item.rate * 100) / 100;
    return sum + ((item.currency || currency) === currency ? net : Math.round(item.qty * item.rate * inv.exchangeRate * 100) / 100);
  }, 0);
  return { currency, totals, documentMoney, money: (amount: number) => documentMoney(amount), balance, subtotal };
}

export function InvoiceDocument({ inv, layout: layoutOverride }: { inv: Invoice; layout?: DocumentTemplateId }) {
  const selected = useInvoiceTemplate();
  const layout = layoutOverride ?? selected;
  if (layout === 'signature') return <SignatureInvoice inv={inv} />;
  return <StandardInvoice inv={inv} layout={layout} />;
}

function StandardInvoice({ inv, layout }: { inv: Invoice; layout: DocumentTemplateId }) {
  const company = getCompany();
  const logo = documentLogo(company, layout);
  const { currency, totals, documentMoney, money, balance, subtotal } = useInvoiceFigures(inv);
  return <Card data-invoice-document={inv.id} data-document-template={layout} className="mx-auto w-full max-w-5xl"><CardContent className="p-5 sm:p-8 lg:p-12">
    <div className="grid gap-8 border-b pb-8 sm:grid-cols-2">
      <div className={`flex items-start gap-4 ${layout === 'compact' ? 'invoice-company-dark rounded-lg p-5' : ''}`}><CompanyAvatar name={company.name} logoUrl={logo} size={layout === 'modern' ? 80 : 56} shape="square" /><div><div className="font-semibold">{company.name}</div><div className="mt-2 whitespace-pre-line text-sm leading-6 text-muted-foreground">{[company.address, [company.city, company.country].filter(Boolean).join(', '), company.email, company.phone, company.taxId ? `Tax ID: ${company.taxId}` : ''].filter(Boolean).join('\n')}</div></div></div>
      <div className="sm:text-right"><div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Invoice</div><div className="mt-2 break-words text-2xl font-semibold">{inv.id}</div><dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm"><dt className="text-muted-foreground">Issued</dt><dd>{inv.billDate}</dd><dt className="text-muted-foreground">Due</dt><dd>{inv.dueDate || 'Upon receipt'}</dd><dt className="text-muted-foreground">Currency</dt><dd>{currency}</dd></dl></div>
    </div>
    <div className="my-8 grid gap-6 sm:grid-cols-2"><div><div className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bill to</div><div className="font-semibold">{inv.client}</div><div className="mt-2 whitespace-pre-line text-sm leading-6 text-muted-foreground">{inv.clientAddress.join('\n')}</div></div>{(inv.shipmentRef || inv.blNumber) && <div><div className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Shipment reference</div><div className="text-sm leading-6">{inv.shipmentRef || inv.blNumber}<br />{[inv.origin, inv.destination].filter(Boolean).join(' → ')}</div></div>}</div>
    <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Tax</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader><TableBody>{inv.items.map((item, index) => {
      const gross = Math.round(item.qty * item.rate * (1 + item.taxPct / 100) * 100) / 100;
      return <TableRow key={index}><TableCell className="min-w-44 whitespace-pre-line py-5 font-medium">{item.name}{item.description && <div className="mt-1 whitespace-pre-line text-sm font-normal text-muted-foreground">{item.description}</div>}</TableCell><TableCell className="text-right">{item.qty}</TableCell><TableCell>{item.unit}</TableCell><TableCell className="text-right tabular-nums">{documentMoney(item.rate, item.currency || currency)}</TableCell><TableCell className="text-right">{item.taxPct}%</TableCell><TableCell className="text-right font-medium tabular-nums">{documentMoney(gross, item.currency || currency)}</TableCell></TableRow>;
    })}</TableBody></Table></div>
    <dl className="ml-auto mt-8 grid w-full max-w-sm grid-cols-[auto_1fr] gap-y-4 text-sm"><dt className="text-muted-foreground">Subtotal</dt><dd className="text-right tabular-nums">{money(subtotal)}</dd><dt className="text-muted-foreground">Tax</dt><dd className="text-right tabular-nums">{money(totals.documentTotal - subtotal)}</dd><dt className="border-t pt-4 font-semibold">Total</dt><dd className="border-t pt-4 text-right font-semibold tabular-nums">{money(totals.documentTotal)}</dd><dt className="text-muted-foreground">Paid</dt><dd className="text-right tabular-nums">{money(inv.received)}</dd><dt className="border-t pt-4 text-base font-semibold">Amount due</dt><dd className="border-t pt-4 text-right text-base font-semibold text-primary tabular-nums">{money(balance)}</dd></dl>
    <DocumentExtras inv={inv} />
    {inv.terms && <section className="mt-10 border-t pt-6"><h3 className="font-semibold">Terms and payment instructions</h3><p className="mt-3 whitespace-pre-line text-sm leading-6 text-muted-foreground">{inv.terms}</p></section>}
  </CardContent></Card>;
}

/** Conversion note, fiscal receipt, emissions and payments: the same on every layout. */
function DocumentExtras({ inv }: { inv: Invoice }) {
  const { currency, documentMoney, money } = useInvoiceFigures(inv);
  return <>
    {inv.items.some(item => item.currency && item.currency !== currency) && <p className="mt-4 text-sm text-muted-foreground">Converted at 1 {inv.items.find(i => i.currency && i.currency !== currency)?.currency} = {documentMoney(inv.exchangeRate, currency)}</p>}
    {inv.traStatus === 'submitted' && inv.traAckCode === 0 && <section className="mt-8 flex flex-wrap items-center gap-4 border-t pt-6">{inv.traQrUrl && <QRCodeSVG value={inv.traQrUrl} size={80} />}<div><h3 className="font-semibold">Fiscal receipt</h3><p className="text-sm text-muted-foreground">Verification: {inv.traRctvnum}</p></div></section>}
    {inv.shipmentCarbon && <section className="mt-8 border-t pt-6"><h3 className="font-semibold">Shipment emissions estimate</h3><p className="mt-2 text-sm text-muted-foreground">{Number(inv.shipmentCarbon.co2_emissions_kg).toLocaleString()} kg CO₂ · GLEC / ISO 14083 methodology. Internal estimate, not a registry-issued carbon credit.</p></section>}
    {!!inv.payments?.length && <section className="mt-8 border-t pt-6"><h3 className="mb-4 font-semibold">Payments</h3><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Method</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader><TableBody>{inv.payments.map(payment => <TableRow key={payment.id}><TableCell>{payment.date}</TableCell><TableCell>{payment.method}</TableCell><TableCell className="text-right">{money(payment.amount)}</TableCell></TableRow>)}</TableBody></Table></section>}
  </>;
}

const label = 'text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground';

/** Bold title, billed-to beside the terms grid, dark balance-due bar, payment details and a sign-off.
 *  Container queries, not viewport breakpoints, so it reads the same in a narrow live-preview column. */
function SignatureInvoice({ inv }: { inv: Invoice }) {
  const company = getCompany();
  const bank = useDocumentBankDetails();
  const logo = documentLogo(company, 'signature');
  const { currency, totals, documentMoney, money, balance, subtotal } = useInvoiceFigures(inv);
  // A bare shipment UUID means nothing to the customer; the B/L or a readable reference does.
  const shipment = inv.blNumber || (inv.shipmentRef && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(inv.shipmentRef) ? inv.shipmentRef : '');
  const contact = [company.email, company.phone, company.taxId ? `Tax ID ${company.taxId}` : ''].filter(Boolean).join(' · ');
  const address = [company.address, [company.city, company.country].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  const meta: [string, string][] = [
    ['Issued', docDate(inv.billDate) || '—'],
    ['Due', inv.dueDate ? docDate(inv.dueDate) : 'On receipt'],
    ['Terms', paymentTerms(inv.billDate, inv.dueDate)],
    ...(shipment ? [['Shipment', shipment] as [string, string]] : []),
    ['Currency', currency],
  ];
  const bankRows = bank ? ([['Bank', bank.bankName], ['Account name', bank.accountName], ['Account number', bank.accountNo], ['Branch', bank.branch], ['SWIFT', bank.swiftCode]] as const).filter(([, v]) => v) : [];
  const hasBank = bankRows.length > 0 || !!bank?.instructions;
  return <Card data-invoice-document={inv.id} data-document-template="signature" className="@container mx-auto w-full max-w-5xl">
    <CardContent className="p-5 @min-[36rem]:p-10 @min-[56rem]:p-14">
      <header className="grid items-start gap-6 border-b-2 border-foreground pb-8 @min-[44rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 items-start gap-4">
          <CompanyAvatar name={company.name} logoUrl={logo} size={56} shape="square" />
          <div className="min-w-0">
            <div className="break-words text-xl font-extrabold tracking-tight">{company.name}</div>
            {address && <div className="mt-1.5 text-sm leading-6 text-muted-foreground">{address}</div>}
            {contact && <div className="text-sm leading-6 text-muted-foreground">{contact}</div>}
          </div>
        </div>
        <div className="@min-[44rem]:text-right">
          <div className="text-4xl font-extrabold leading-none tracking-tight @min-[36rem]:text-5xl">Invoice</div>
          <div className="mt-3 break-words text-base font-bold text-muted-foreground">{inv.id ? `#${inv.id}` : 'Number assigned on save'}</div>
        </div>
      </header>

      <div className="grid gap-8 py-8 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="min-w-0">
          <div className={label}>Billed to</div>
          <div className="mt-3 break-words text-lg font-bold">{inv.client || 'No customer'}</div>
          {!!inv.clientAddress.length && <div className="mt-1.5 whitespace-pre-line break-words leading-7 text-muted-foreground">{inv.clientAddress.filter(line => line !== inv.client).join('\n')}</div>}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-6 gap-y-3">
          {meta.map(([term, value]) => <div key={term} className="contents"><dt className="text-muted-foreground">{term}</dt><dd className="break-words text-right font-semibold">{value}</dd></div>)}
        </dl>
      </div>

      {/* Narrow documents (phones, slim preview columns) stack each line instead of scrolling a table sideways. */}
      <ul className="border-t text-sm @min-[30rem]:hidden">
        {inv.items.length === 0 && <li className="py-8 text-center text-muted-foreground">Add at least one line with an item and an amount.</li>}
        {inv.items.map((item, index) => {
          const gross = Math.round(item.qty * item.rate * (1 + item.taxPct / 100) * 100) / 100;
          return <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b py-4">
            <div className="break-words font-bold">{item.name || 'Untitled item'}</div>
            <div className="text-right font-semibold tabular-nums">{documentMoney(gross, item.currency || currency)}</div>
            {item.description && <div className="col-span-2 whitespace-pre-line text-muted-foreground">{item.description}</div>}
            <div className="col-span-2 text-muted-foreground tabular-nums">{item.qty}{item.unit ? ` ${item.unit}` : ''} × {documentMoney(item.rate, item.currency || currency)} · Tax {item.taxPct}%</div>
          </li>;
        })}
      </ul>
      <div className="hidden overflow-x-auto @min-[30rem]:block">
        <table className="w-full min-w-[28rem] text-sm">
          <thead><tr className="border-y text-left"><th className={`${label} py-3 font-bold`}>Item</th><th className={`${label} py-3 pl-3 text-right font-bold`}>Qty</th><th className={`${label} py-3 pl-3 text-right font-bold`}>Unit price</th><th className={`${label} py-3 pl-3 text-right font-bold`}>Tax</th><th className={`${label} py-3 pl-3 text-right font-bold`}>Amount</th></tr></thead>
          <tbody>
            {inv.items.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">Add at least one line with an item and an amount.</td></tr>}
            {inv.items.map((item, index) => {
              const gross = Math.round(item.qty * item.rate * (1 + item.taxPct / 100) * 100) / 100;
              return <tr key={index} className="border-b align-top">
                <td className="py-5 pr-4"><div className="break-words font-bold">{item.name || 'Untitled item'}</div>{item.description && <div className="mt-1 whitespace-pre-line text-muted-foreground">{item.description}</div>}</td>
                <td className="whitespace-nowrap py-5 pl-3 text-right tabular-nums">{item.qty}{item.unit ? <span className="text-muted-foreground"> {item.unit}</span> : null}</td>
                <td className="whitespace-nowrap py-5 pl-3 text-right tabular-nums">{documentMoney(item.rate, item.currency || currency)}</td>
                <td className="whitespace-nowrap py-5 pl-3 text-right tabular-nums">{item.taxPct}%</td>
                <td className="whitespace-nowrap py-5 pl-3 text-right font-semibold tabular-nums">{documentMoney(gross, item.currency || currency)}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>

      <div className="grid items-start gap-8 pt-8 @min-[40rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <p className="rounded-[var(--r)] border-l-[3px] border-[var(--teal)] bg-muted/50 px-5 py-4 text-sm leading-6 text-muted-foreground">Please quote {inv.id ? <strong className="text-foreground">#{inv.id}</strong> : 'the invoice number'} on every payment so it is matched without a query.</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-y-3">
          <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right font-semibold tabular-nums">{money(subtotal)}</dd>
          <dt className="text-muted-foreground">Tax</dt><dd className="text-right font-semibold tabular-nums">{money(totals.documentTotal - subtotal)}</dd>
          <dt className="border-t pt-4 font-bold">Total</dt><dd className="border-t pt-4 text-right font-bold tabular-nums">{money(totals.documentTotal)}</dd>
          <dt className="text-muted-foreground">Paid</dt><dd className="text-right font-semibold tabular-nums">−{money(inv.received)}</dd>
          <div className="col-span-2 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--r)] bg-foreground px-5 py-4 text-background">
            <dt className="font-extrabold">{inv.status === 'Paid' ? 'Paid in full' : 'Balance due'}</dt>
            <dd className="break-all text-xl font-extrabold tabular-nums">{money(balance)}</dd>
          </div>
        </dl>
      </div>

      <DocumentExtras inv={inv} />

      {(hasBank || inv.terms || company.email || inv.saleAgent) && <div className={`mt-10 grid gap-10 border-t pt-8 ${hasBank ? '@min-[40rem]:grid-cols-2' : ''}`}>
        {hasBank && <section className="min-w-0">
          <>
            <h3 className={label}>How to pay</h3>
            {bankRows.length > 0 && <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2.5 text-sm">
              {bankRows.map(([term, value]) => <div key={term} className="contents"><dt className="text-muted-foreground">{term}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
            </dl>}
            {bank?.instructions && <p className="mt-4 whitespace-pre-line text-sm leading-6 text-muted-foreground">{bank.instructions}</p>}
          </>
        </section>}
        <section className="min-w-0">
          {(inv.terms || company.email) && <>
            <h3 className={label}>Terms</h3>
            {inv.terms && <p className="mt-4 whitespace-pre-line text-sm leading-6 text-muted-foreground">{inv.terms}</p>}
            {company.email && <p className="mt-3 text-sm leading-6 text-muted-foreground">Questions about any line go to <strong className="break-words text-foreground">{company.email}</strong>.</p>}
          </>}
          {inv.saleAgent && <div className="mt-8 max-w-xs">
            <div className="border-b pb-1 text-3xl leading-tight" style={{ fontFamily: "'Segoe Script', 'Brush Script MT', 'Snell Roundhand', cursive" }}>{inv.saleAgent}</div>
            <div className="mt-2 text-sm text-muted-foreground">Prepared by {inv.saleAgent}{inv.billDate ? ` · ${docDate(inv.billDate)}` : ''}</div>
          </div>}
        </section>
      </div>}

      <p className="mt-10 border-t pt-8 text-center text-sm text-muted-foreground">We appreciate your business.</p>
    </CardContent>
  </Card>;
}
