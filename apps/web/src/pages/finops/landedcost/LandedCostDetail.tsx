import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from '../../../lib/router.js';
import { PageHeader } from '../../../components/PageHeader.js';
import { PersonAvatar, CompanyAvatar } from '../../../components/PersonAvatar.js';
import { SectionCard } from '../../../components/SectionCard.js';
import { Icon } from '../../../components/Icon.js';
import { Badge } from '../../../components/ui/badge.js';
import { Banner } from '../../../components/ui/alert.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Textarea } from '../../../components/ui/textarea.js';
import { Label } from '../../../components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select.js';
import { apiFetch, apiViewBlob, apiDownload } from '../../../lib/api.js';
import { showAlert } from '../../../lib/alert.js';
import { LC_API, MODE_LABEL, STATUS, usd, fmtDate } from './landedCostApi.js';
import { LandedCostResults, CheckList } from './LandedCostResults.js';
import './LandedCost.css';

const crumbs = [{ label: 'FinOps', to: '/finance' }, { label: 'Landed cost', to: '/finance/landed-cost' }];

/** One estimate: its figures, its checks, and the documents built from it. */
export function LandedCostDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [e, setE] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [actuals, setActuals] = useState<Record<string, { amount: string; reference: string }>>({});
  const [advance, setAdvance] = useState({ amount: '', received_at: new Date().toISOString().slice(0, 10), reference: '' });
  const [send, setSend] = useState({ document: 'estimate', to: '', message: '' });

  const load = useCallback(() => {
    apiFetch(`${LC_API}/estimates/${id}`).then((d: any) => {
      setE(d);
      setActuals(Object.fromEntries(d.lines.filter((l: any) => l.line_class === 'statutory' || l.line_class === 'third_party').map((l: any) => [l.id, {
        amount: l.actual_amount_usd != null ? String(l.actual_amount_usd) : Number(l.amount_usd).toFixed(2), reference: l.actual_reference ?? '',
      }])));
    }).catch(err => setError(err instanceof Error ? err.message : 'Could not load the estimate.'));
  }, [id]);
  useEffect(load, [load]);

  async function act(key: string, path: string, body?: unknown, done?: (r: any) => string) {
    setBusy(key);
    try {
      const r = await apiFetch(`${LC_API}/estimates/${id}${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
      if (done) showAlert(done(r), { variant: 'success' });
      load();
    } catch (err) { showAlert(err instanceof Error ? err.message : 'That did not work.', { variant: 'error' }); }
    finally { setBusy(''); }
  }
  const [resolving, setResolving] = useState<{ id: string; text: string } | null>(null);
  async function resolve() {
    if (!resolving || resolving.text.trim().length < 3) return;
    await act('check', `/checks/${resolving.id}/resolve`, { resolution: resolving.text.trim() }, () => 'Check resolved.');
    setResolving(null);
  }
  const openPdf = (path: string) => { void apiViewBlob(`${LC_API}/estimates/${id}${path}`).catch(err => showAlert(err instanceof Error ? err.message : 'Could not open the PDF.', { variant: 'error' })); };
  const downloadXlsx = () => { void apiDownload(`${LC_API}/estimates/${id}/xlsx`, `${e?.estimate_number ?? 'estimate'}.xlsx`).catch(err => showAlert(err instanceof Error ? err.message : 'Could not download.', { variant: 'error' })); };

  if (error) return <div className="lc-page"><PageHeader crumbs={crumbs} titlePlain="Estimate not" titleEm="found" subtitle={error} onBack={() => navigate('/finance/landed-cost')} /></div>;
  if (!e) return <div className="lc-page"><PageHeader crumbs={crumbs} titlePlain="Loading" titleEm="estimate" /><div className="lc-skeleton" aria-busy="true" /></div>;

  const st = STATUS[e.status] ?? STATUS.draft;
  const superseded = e.status === 'superseded';
  const proforma = e.proformas[0];
  const disb = e.lines.filter((l: any) => (l.line_class === 'statutory' || l.line_class === 'third_party') && Math.abs(l.amount_usd) > 0.005);

  return (
    <div className="lc-page">
      <PageHeader crumbs={[...crumbs, `${e.estimate_number}${e.version > 1 ? ` v${e.version}` : ''}`]} title={e.title ?? e.estimate_number}
        onBack={() => navigate('/finance/landed-cost')}
        subtitle={<>{e.estimate_number}{e.version > 1 ? ` version ${e.version}` : ''} · {MODE_LABEL[e.mode as keyof typeof MODE_LABEL]} · {fmtDate(e.created_at)}{e.created_via === 'agent' ? ' · drafted by Hudu' : ''}</>}
        actions={<div className="lc-actions">
          <Button size="sm" variant="outline" onClick={() => openPdf('/pdf')}><Icon name="fileText" size={14} />PDF</Button>
          <Button size="sm" variant="outline" onClick={downloadXlsx}><Icon name="download" size={14} />Excel</Button>
          {!superseded && e.status !== 'invoiced' && <Button size="sm" onClick={() => navigate(`/finance/landed-cost/${e.id}/revise`)}><Icon name="edit" size={14} />Revise</Button>}
        </div>} />
      {superseded && <Banner variant="warning">This version has been superseded. <Link className="lc-link" to={`/finance/landed-cost/${e.versions[0]?.id}`}>Open the latest version</Link>.</Banner>}

      <div className="lc-detail-grid">
        <div className="lc-col">
          <SectionCard title="Document checks" collapsible={false}>
            <CheckList checks={e.checks} onResolve={cid => setResolving({ id: cid, text: '' })} />
            {resolving && (
              <div className="lc-send" style={{ marginTop: 12 }}>
                <div className="lc-field"><Label htmlFor="chk-res">How was it resolved?</Label><Textarea id="chk-res" rows={2} value={resolving.text} onChange={ev => setResolving(r => r && { ...r, text: ev.target.value })} placeholder="e.g. Supplier reissued the invoice to the correct consignee" /></div>
                <div className="lc-actions"><Button size="sm" variant="outline" onClick={() => setResolving(null)}>Cancel</Button><Button size="sm" disabled={resolving.text.trim().length < 3 || !!busy} onClick={() => void resolve()}>Mark resolved</Button></div>
              </div>
            )}
          </SectionCard>
          <LandedCostResults lines={e.lines} totals={e.totals} items={e.items.map((i: any) => ({ ...i, landed_unit_usd: i.result?.landed_unit_usd ?? 0, landed_total_usd: i.result?.landed_total_usd ?? 0 }))}
            sensitivity={e.totals.sensitivity ?? []} fxRate={e.fx_rate} />

          {!superseded && !e.invoice && disb.length > 0 && (
            <SectionCard title="What was actually paid" collapsible>
              <p className="lc-sub">Enter what TRA and each provider billed, with the TANCIS assessment or invoice number. The final invoice uses these amounts and shows the difference from the estimate.</p>
              <div className="lc-table-wrap">
                <table className="lc-table">
                  <thead><tr><th scope="col">Charge</th><th scope="col" className="r">Estimate (USD)</th><th scope="col">Actual (USD)</th><th scope="col">Receipt / reference</th></tr></thead>
                  <tbody>{disb.map((l: any) => (
                    <tr key={l.id}>
                      <td>{l.label}</td><td className="r lc-num">{Number(l.amount_usd).toFixed(2)}</td>
                      <td><Input aria-label={`Actual amount for ${l.label}`} inputMode="decimal" value={actuals[l.id]?.amount ?? ''} onChange={ev => setActuals(p => ({ ...p, [l.id]: { ...p[l.id], amount: ev.target.value.replace(/[^\d.-]/g, '') } }))} /></td>
                      <td><Input aria-label={`Reference for ${l.label}`} value={actuals[l.id]?.reference ?? ''} placeholder="TANCIS no. or invoice no." onChange={ev => setActuals(p => ({ ...p, [l.id]: { ...p[l.id], reference: ev.target.value } }))} /></td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
              <div className="lc-actions" style={{ marginTop: 12 }}>
                <Button size="sm" disabled={!!busy} onClick={() => act('actuals', '/actuals', {
                  actuals: Object.entries(actuals).filter(([, v]) => v.reference.trim() && v.amount !== '').map(([line_id, v]) => ({ line_id, amount_usd: Number(v.amount), reference: v.reference.trim() })),
                }, r => `${r.updated} line${r.updated === 1 ? '' : 's'} recorded.`)}>{busy === 'actuals' ? 'Saving…' : 'Save actual amounts'}</Button>
              </div>
            </SectionCard>
          )}
        </div>

        <div className="lc-col">
          <SectionCard title="Estimate" collapsible={false}>
            <dl className="lc-dl">
              <dt>Status</dt><dd><Badge variant={st.variant}>{st.label}</Badge></dd>
              <dt>Client</dt><dd><span className="lc-client"><CompanyAvatar id={e.customer_id} name={e.client_name ?? 'Client'} size={24} />{e.client_name ?? '—'}</span></dd>
              {e.consignee_name && <><dt>Consignee</dt><dd>{e.consignee_name}{e.consignee_tin ? ` · TIN ${e.consignee_tin}` : ''}</dd></>}
              {e.incoterm && <><dt>Incoterm</dt><dd>{e.incoterm}</dd></>}
              {(e.origin || e.destination) && <><dt>Route</dt><dd>{e.origin || '—'} → {e.destination || '—'}</dd></>}
              {e.transport_doc_no && <><dt>B/L or AWB</dt><dd>{e.transport_doc_no}</dd></>}
              <dt>Exchange rate</dt><dd>TZS {e.fx_rate.toLocaleString('en-US')}<span className="lc-sub">{e.fx_source}</span></dd>
              {e.creator && <><dt>Prepared by</dt><dd><span className="lc-client"><PersonAvatar userId={e.creator.id} name={e.creator.name} size={24} />{e.creator.name}</span></dd></>}
            </dl>
          </SectionCard>

          <SectionCard title="Documents" collapsible={false}>
            <ol className="lc-steps">
              <li>
                <div className="lc-step-name">Quotation {e.quotation && <Badge variant="info">{e.quotation.quote_number}</Badge>}</div>
                {e.quotation
                  ? <Link className="lc-link" to={`/finance/quotations/${e.quotation.id}`}>Open quotation ({e.quotation.status})</Link>
                  : <><span className="lc-sub">Disbursements at cost plus our fees with VAT, valid 14 days.</span>
                    <Button size="sm" variant="outline" disabled={!!busy || superseded} onClick={() => act('quote', '/quotation', {}, r => `Quotation ${r.quote_number} created.`)}>{busy === 'quote' ? 'Creating…' : 'Create quotation'}</Button></>}
              </li>
              <li>
                <div className="lc-step-name">Proforma (advance) {proforma && <Badge variant={proforma.status === 'paid' ? 'success' : 'warning'}>{proforma.proforma_number}</Badge>}</div>
                {proforma ? (
                  <>
                    <span className="lc-sub">Advance requested {usd(proforma.advance_requested)}{proforma.advance_received ? ` · received ${usd(proforma.advance_received)} on ${fmtDate(proforma.received_at)}` : ''}</span>
                    <Button size="sm" variant="outline" onClick={() => openPdf(`/proformas/${proforma.id}/pdf`)}><Icon name="fileText" size={14} />Proforma PDF</Button>
                    {!proforma.advance_received && (
                      <div className="lc-grid">
                        <div className="lc-field"><Label htmlFor="adv-amt">Advance received (USD)</Label><Input id="adv-amt" inputMode="decimal" value={advance.amount} onChange={ev => setAdvance(a => ({ ...a, amount: ev.target.value.replace(/[^\d.]/g, '') }))} /></div>
                        <div className="lc-field"><Label htmlFor="adv-date">Date</Label><Input id="adv-date" type="date" value={advance.received_at} onChange={ev => setAdvance(a => ({ ...a, received_at: ev.target.value }))} /></div>
                        <div className="lc-field lc-field--wide"><Label htmlFor="adv-ref">Bank reference</Label><Input id="adv-ref" value={advance.reference} onChange={ev => setAdvance(a => ({ ...a, reference: ev.target.value }))} /></div>
                        <Button size="sm" disabled={!!busy || !advance.amount || !advance.reference.trim()} onClick={() => act('advance', `/proformas/${proforma.id}/advance`, { amount: Number(advance.amount), received_at: advance.received_at, reference: advance.reference.trim() }, () => 'Advance recorded.')}>Record advance</Button>
                      </div>
                    )}
                  </>
                ) : <><span className="lc-sub">Asks for an advance covering disbursements and fees, so you never pay TRA out of pocket.</span>
                  <Button size="sm" variant="outline" disabled={!!busy || superseded} onClick={() => act('proforma', '/proforma', {}, r => `Proforma ${r.proforma_number} created.`)}>{busy === 'proforma' ? 'Creating…' : 'Create proforma'}</Button></>}
              </li>
              <li>
                <div className="lc-step-name">Final invoice {e.invoice && <Badge variant="success">{e.invoice.invoice_number}</Badge>}</div>
                {e.invoice
                  ? <Link className="lc-link" to={`/finance/invoices/${e.invoice.id}`}>Open invoice ({e.invoice.status})</Link>
                  : e.invoice_blockers.length
                    ? <ul className="lc-sub" style={{ margin: 0, paddingLeft: 18 }}>{e.invoice_blockers.map((b: string, i: number) => <li key={i}>{b}</li>)}</ul>
                    : <><span className="lc-sub">Disbursements at the actual amounts, without our VAT; our fees with VAT. Created as a draft.</span>
                      <Button size="sm" disabled={!!busy} onClick={() => act('invoice', '/invoice', {}, r => `Draft invoice ${r.invoice_number} created.`)}>{busy === 'invoice' ? 'Creating…' : 'Create final invoice'}</Button></>}
              </li>
            </ol>
          </SectionCard>

          <SectionCard title="Send to the client" collapsible>
            <div className="lc-send">
              <div className="lc-field"><Label htmlFor="snd-doc">Document</Label>
                <Select value={send.document} onValueChange={v => setSend(s => ({ ...s, document: v }))}><SelectTrigger id="snd-doc" aria-label="Document to send"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="estimate">Landed cost estimate</SelectItem>
                    {e.quotation && <SelectItem value="quotation">Quotation {e.quotation.quote_number}</SelectItem>}
                    {proforma && <SelectItem value="proforma">Proforma {proforma.proforma_number}</SelectItem>}
                    {e.invoice && <SelectItem value="invoice">Invoice {e.invoice.invoice_number}</SelectItem>}
                  </SelectContent></Select></div>
              <div className="lc-field"><Label htmlFor="snd-to">Email</Label><Input id="snd-to" type="email" value={send.to} onChange={ev => setSend(s => ({ ...s, to: ev.target.value }))} /></div>
              <div className="lc-field"><Label htmlFor="snd-msg">Message</Label><Textarea id="snd-msg" rows={3} value={send.message} placeholder="Optional covering note" onChange={ev => setSend(s => ({ ...s, message: ev.target.value }))} /></div>
              <span className="lc-sub">Sending issues the document: a quotation goes to pending, a draft invoice is issued and posted to the ledger.</span>
              <Button size="sm" disabled={!!busy || !send.to.includes('@')} onClick={() => act('send', '/send', { document: send.document, to: send.to.trim(), message: send.message.trim() || undefined }, r => `${r.number} queued for ${r.to}.`)}>
                <Icon name="send" size={14} />{busy === 'send' ? 'Sending…' : 'Issue and send'}</Button>
            </div>
          </SectionCard>

          {e.versions.length > 1 && (
            <SectionCard title="Versions" collapsible>
              <ul className="lc-steps">{e.versions.map((v: any) => (
                <li key={v.id}><div className="lc-step-name"><Link className="lc-link" to={`/finance/landed-cost/${v.id}`}>Version {v.version}</Link><span className="lc-num">{usd(v.landed_cost_usd)}</span></div>
                  <span className="lc-sub">{(STATUS[v.status] ?? STATUS.draft).label} · {fmtDate(v.created_at)}{v.created_via === 'agent' ? ' · by Hudu' : ''}</span></li>))}
              </ul>
            </SectionCard>
          )}
        </div>
      </div>
    </div>
  );
}
