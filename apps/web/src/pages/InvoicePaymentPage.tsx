import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from '../lib/router.js';
import type { InvoicePaymentSummary } from '@hudumika/types';
import { useAuth } from '../hooks/useAuth.js';
import { apiFetch, apiDownload } from '../lib/api.js';
import { formatAmount } from '../lib/currency.js';
import { PageHeader } from '../components/PageHeader.js';
import { Card, CardContent } from '../components/ui/card.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';

interface HuduPayReq {
  id: string;
  reference: string;
  amount: number;
  currency: string;
  msisdn: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  failure_message: string | null;
  simulated: boolean;
}

/** `initialInvoice` is the invoice the Next server already read with the
 *  visitor's session (apps/next/app/pay/invoice); the page then skips its
 *  first fetch. It refetches when the invoice or the signed-in account
 *  changes — not when the same account's details are refreshed. */
export function InvoicePaymentPage({ initialInvoice }: { initialInvoice?: InvoicePaymentSummary | null } = {}) {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const preferredMethod = searchParams.get('method') || '';
  const preferredGateway = searchParams.get('gateway') || '';
  const { user } = useAuth();
  const [invoice, setInvoice] = useState<InvoicePaymentSummary | null>(initialInvoice ?? null);
  const seeded = useRef(!!initialInvoice);
  const userId = user?.id;
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  const [hpPhone, setHpPhone] = useState('');
  const [hpBusy, setHpBusy] = useState(false);
  const [hpStatus, setHpStatus] = useState<HuduPayReq | null>(null);
  const [gwBusy, setGwBusy] = useState<string | null>(null);

  const loadSummary = useCallback(() => {
    if (!userId || !id) return Promise.resolve();
    return apiFetch<InvoicePaymentSummary>(`/v1/invoice-payment/${encodeURIComponent(id)}`)
      .then((data) => setInvoice(data))
      .catch((e) => setError(e.message));
  }, [id, userId]);

  useEffect(() => {
    if (seeded.current) {
      seeded.current = false;
      return;
    }
    let live = true;
    setInvoice(null);
    setError('');
    if (userId) {
      apiFetch<InvoicePaymentSummary>(`/v1/invoice-payment/${encodeURIComponent(id)}`)
        .then((data) => { if (live) setInvoice(data); })
        .catch((e) => { if (live) setError(e.message); });
      apiFetch<{ requests?: HuduPayReq[]; customer_phone?: string | null }>(`/v1/invoice-payment/${encodeURIComponent(id)}/hudupay`)
        .then((hp) => {
          if (!live) return;
          if (hp.customer_phone) setHpPhone((p) => p || hp.customer_phone || '');
          const pending = hp.requests?.find((r) => r.status === 'PENDING');
          if (pending) setHpStatus(pending);
        })
        .catch(() => {});
    }
    return () => { live = false; };
  }, [id, userId]);

  useEffect(() => {
    if (!hpStatus || hpStatus.status !== 'PENDING' || !userId || !id) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const hp = await apiFetch<{ requests?: HuduPayReq[] }>(`/v1/invoice-payment/${encodeURIComponent(id)}/hudupay`);
        if (!live) return;
        const match = hp.requests?.find((r) => r.id === hpStatus.id);
        if (match) {
          setHpStatus(match);
          if (match.status === 'SUCCESS') void loadSummary();
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);
    return () => { live = false; clearTimeout(t); };
  }, [hpStatus, id, userId, loadSummary]);

  async function download() {
    setDownloading(true);
    try {
      await apiDownload(`/v1/invoice-payment/${encodeURIComponent(id)}/pdf`, `${invoice?.invoice_number || 'invoice'}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  }

  async function startHuduPay(e: React.FormEvent) {
    e.preventDefault();
    if (!hpPhone.trim()) return;
    setHpBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ request: HuduPayReq }>(`/v1/invoice-payment/${encodeURIComponent(id)}/hudupay`, {
        method: 'POST',
        body: JSON.stringify({ phone: hpPhone.trim() }),
      });
      setHpStatus(res.request);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send HuduPay prompt.');
    } finally {
      setHpBusy(false);
    }
  }

  async function launchGateway(gatewayId: string) {
    setGwBusy(gatewayId);
    setError('');
    try {
      const res = await apiFetch<{ checkout_url: string }>(`/v1/invoice-payment/${encodeURIComponent(id)}/gateway-checkout`, {
        method: 'POST',
        body: JSON.stringify({ gateway_id: gatewayId }),
      });
      if (res.checkout_url) {
        window.location.href = res.checkout_url;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start online checkout.');
    } finally {
      setGwBusy(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <PageHeader crumbs={['Invoice']} titlePlain="Invoice" titleEm="payment" subtitle={invoice?.company_name || 'View your invoice and outstanding balance.'} />
      {!user && (
        <Card>
          <CardContent className="space-y-4 p-6">
            <p>Sign in with your customer account to view this invoice.</p>
            <Button asChild><a href="/login" target="_blank" rel="noreferrer">Sign in</a></Button>
            <Button variant="outline" onClick={() => window.location.reload()}>Continue after sign-in</Button>
          </CardContent>
        </Card>
      )}
      {error && <Banner variant="error">{error}</Banner>}
      {user && !invoice && !error && <p role="status">Loading invoice…</p>}
      {invoice && (
        <Card>
          <CardContent className="space-y-6 p-5 sm:p-8">
            <div>
              <h2 className="break-words text-xl font-semibold">{invoice.invoice_number}</h2>
              <p className="mt-2 text-muted-foreground">{invoice.customer_name}</p>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <dt>Total</dt><dd className="text-right">{formatAmount(invoice.total, invoice.currency)}</dd>
              <dt>Paid</dt><dd className="text-right">{formatAmount(invoice.received, invoice.currency)}</dd>
              <dt className="border-t pt-4 font-semibold">Amount due</dt>
              <dd className="border-t pt-4 text-right text-lg font-semibold">{formatAmount(invoice.balance, invoice.currency)}</dd>
            </dl>
            {invoice.balance === 0 ? (
              <Banner variant="success">This invoice has no outstanding balance.</Banner>
            ) : (
              <>
                {invoice.hudupay?.available && invoice.currency === 'TZS' && (
                  <div className="rounded-lg border p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">Pay with HuduPay (Petti / Mobile Money)</div>
                        <p className="text-xs text-muted-foreground">
                          {preferredMethod === 'hudupay' ? 'Recommended for this order — enter your mobile number to approve payment on your phone.' : 'Send a mobile money payment prompt to your phone.'}
                          {invoice.hudupay.mode === 'simulated' ? ' (Simulated mode active on this server)' : ''}
                        </p>
                      </div>
                    </div>
                    {hpStatus ? (
                      <Banner variant={hpStatus.status === 'SUCCESS' ? 'success' : hpStatus.status === 'FAILED' ? 'error' : 'info'}>
                        {hpStatus.status === 'PENDING' && `Waiting for approval on ${hpStatus.msisdn} (${hpStatus.reference})…`}
                        {hpStatus.status === 'SUCCESS' && (hpStatus.failure_message || `Payment of ${formatAmount(hpStatus.amount, hpStatus.currency)} confirmed.`)}
                        {hpStatus.status === 'FAILED' && (hpStatus.failure_message || 'HuduPay prompt was not completed.')}
                      </Banner>
                    ) : (
                      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={startHuduPay}>
                        <input
                          type="tel"
                          required
                          value={hpPhone}
                          onChange={(e) => setHpPhone(e.target.value)}
                          placeholder="0712 345 678"
                          className="h-10 flex-1 rounded-md border bg-background px-3 text-sm"
                        />
                        <Button type="submit" disabled={hpBusy}>
                          {hpBusy ? 'Sending…' : `Pay ${formatAmount(invoice.balance, invoice.currency)}`}
                        </Button>
                      </form>
                    )}
                    {hpStatus?.status === 'FAILED' && (
                      <Button variant="outline" size="sm" onClick={() => setHpStatus(null)}>Try again</Button>
                    )}
                  </div>
                )}

                {invoice.providers.some((p) => p.available) ? (
                  <Banner variant="info">
                    Online checkout is enabled via {invoice.providers.filter((p) => p.available).map((p) => p.name).join(', ')}.
                  </Banner>
                ) : (
                  <Banner variant="info">
                    Additional online card gateways can be enabled by {invoice.company_name} in Payment Gateways settings.
                  </Banner>
                )}
              </>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              {invoice.providers.map((provider) => {
                const isPreferred = preferredGateway && provider.id === preferredGateway;
                return (
                  <div key={provider.id} className={`rounded-lg border p-4 ${isPreferred ? 'border-primary ring-1 ring-primary' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="font-medium">{provider.name}</div>
                        {provider.available && <span className="inline-block h-2 w-2 rounded-full bg-[var(--green)]" />}
                      </div>
                      {provider.available && invoice.balance > 0 && (
                        <Button
                          size="sm"
                          disabled={gwBusy === provider.id}
                          onClick={() => launchGateway(provider.id)}
                        >
                          {gwBusy === provider.id ? 'Opening…' : 'Pay online'}
                        </Button>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{provider.available ? 'Connected' : 'Not connected'}</p>
                  </div>
                );
              })}
            </div>

            <Button className="w-full sm:w-auto" disabled={downloading} onClick={download}>
              {downloading ? 'Downloading…' : 'Download PDF'}
            </Button>
            <p className="text-xs text-muted-foreground">Invoice access is restricted to its customer and authorised finance staff.</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
