import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from '../../lib/router.js';
import { SEAL_DECLARATION_STATUS_LABELS, SEAL_DECLARATION_PROCEDURE_LABELS, type SealDeclarationStatus } from '@hudumika/types';
import { PageHeader } from '../../components/PageHeader.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { PageLoading } from '../../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { Icon } from '../../components/Icon.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { SealDocumentPanel } from '../../components/SealDocumentPanel.js';
import { RaiseSealTicketButton } from '../../components/RaiseSealTicketButton.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { DECLARATION_TONE } from './SealExWarehouseEntries.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealNote, sealDate } from './SealKit.js';

interface DutyLineItem { code: string; label: string; base: number; ratePct: number; amount: number }
interface Computation { hsCodeDescription: string; cifValueLocal: number; lineItems: DutyLineItem[]; totalDuty: number; totalTax: number; totalPayableLocal: number; computedAt: string }
interface Declaration {
  id: string; lotId: string; lotDescription?: string; lotOwnerId?: string; lotOwnerName?: string; procedureCode: string; declarationDate: string; hsCode: string;
  countryOfOrigin: string | null; invoiceValue: number; freight: number; insurance: number; currency: string; fxRate: number; computation: Computation | null;
  status: SealDeclarationStatus; submissionReference: string | null; paymentReference: string | null; createdAt: string; legalNextStatuses: SealDeclarationStatus[];
}
interface Examination { id: string; selectivityChannel: string; examinationType: string; status: string; outcome: string | null; findings: string | null }
const FLOW: SealDeclarationStatus[] = ['DRAFT', 'SUBMITTED', 'ASSESSED', 'PAID', 'RELEASED'];
const CHANNEL: Record<string, { label: string; tone: 'success' | 'warning' | 'error' }> = { GREEN: { label: 'Green: no examination', tone: 'success' }, YELLOW: { label: 'Yellow: document check', tone: 'warning' }, RED: { label: 'Red: physical examination', tone: 'error' } };
const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** One ex-warehouse entry, from draft through filing, assessment and payment to the lot's release from bond. */
export function SealExWarehouseEntryDetail() {
  const { id } = useParams<{ id: string }>();
  const [entry, setEntry] = useState<Declaration | null>(null);
  const [exams, setExams] = useState<Examination[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filing, setFiling] = useState({ ref: '', channel: '' });
  const [payRef, setPayRef] = useState('');
  const [recompute, setRecompute] = useState<boolean | null>(null);
  const [exam, setExam] = useState<{ id: string; outcome: string; findings: string } | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<Declaration>(`/v1/seal/customs-entries/${id}`).then(r => { setEntry(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
    apiFetch<Examination[]>(`/v1/seal/examinations?customs_entry_id=${id}`).then(setExams).catch(() => setExams([]));
  }, [id]);
  useEffect(load, [load]);

  async function call(key: string, path: string, body?: object, method = 'POST') {
    setBusy(key);
    try { await apiFetch(path, { method, body: body ? JSON.stringify(body) : undefined }); load(); return true; }
    catch (err: any) { showAlert(err.message || 'That step was not accepted.'); return false; }
    finally { setBusy(null); }
  }
  const advance = (to: SealDeclarationStatus, reference?: string) => call(to, `/v1/seal/customs-entries/${id}/advance`, { to, reference: reference ?? null });

  if (loading && !entry) return <SealPage><PageLoading /></SealPage>;
  if (!entry) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Bonded releases', to: '/seal/ex-warehouse' }]} titlePlain="Ex-warehouse" titleEm="entry" backTo="/seal/ex-warehouse" />
      <Banner variant="error"><span>{error ?? 'This entry was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const c = entry.computation;
  const step = entry.status === 'QUERIED' ? 1 : FLOW.indexOf(entry.status);
  const canCancel = ['DRAFT', 'SUBMITTED', 'QUERIED', 'ASSESSED'].includes(entry.status) && entry.legalNextStatuses.includes('CANCELLED');

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Bonded releases', to: '/seal/ex-warehouse' }, entry.lotDescription ?? 'Entry']} titlePlain="Ex-warehouse" titleEm="entry"
        backTo="/seal/ex-warehouse" backLabel="Bonded releases"
        subtitle={<>{entry.lotDescription ?? 'Lot'} · {SEAL_DECLARATION_PROCEDURE_LABELS[entry.procedureCode] ?? entry.procedureCode} · HS {entry.hsCode}</>}
        actions={<>
          <Badge variant={DECLARATION_TONE[entry.status]}>{SEAL_DECLARATION_STATUS_LABELS[entry.status]}</Badge>
          {canCancel && <Button variant="outline" loading={busy === 'CANCELLED'} onClick={async () => { if (await showConfirm('Cancel this entry? The goods stay under bond.', { title: 'Cancel entry', confirmLabel: 'Cancel entry', variant: 'danger' })) advance('CANCELLED'); }}>Cancel entry</Button>}
        </>} />
      <SealDetail
        main={<>
          <SealSection title="Next step" description={<ol className="sk-steps" aria-label="Entry steps">{['Draft', 'Filed', 'Assessed', 'Paid', 'Released'].map((s, i) => <li key={s} data-state={entry.status === 'CANCELLED' ? 'todo' : i < step ? 'done' : i === step ? 'current' : 'todo'}>{s}</li>)}</ol>}>
            {entry.status === 'DRAFT' && (
              <div className="sk-form">
                <SealNote>Lodge the entry on TANCIS or TANESW first. Then record the reference and the selectivity channel the portal returned. SEAL does not assign either.</SealNote>
                <SealFormGrid columns={2}>
                  <SealField label="Submission reference" htmlFor="ex-sub" required><Input id="ex-sub" value={filing.ref} onChange={e => setFiling({ ...filing, ref: e.target.value })} placeholder="From the portal" /></SealField>
                  <SealField label="Selectivity channel" htmlFor="ex-chan" required>
                    <Select value={filing.channel || '__none__'} onValueChange={v => setFiling({ ...filing, channel: v === '__none__' ? '' : v })}>
                      <SelectTrigger id="ex-chan" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="__none__">Choose channel</SelectItem>{Object.entries(CHANNEL).map(([v, x]) => <SelectItem key={v} value={v}>{x.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </SealField>
                </SealFormGrid>
                <SealFormActions>
                  <Button variant="outline" loading={busy === 'recompute'} onClick={async () => { setBusy('recompute'); try { const r = await apiFetch<any>(`/v1/seal/customs-entries/${id}/recompute`); setRecompute(!!r.matches); } catch (err: any) { showAlert(err.message || 'The check failed.'); } finally { setBusy(null); } }}>
                    <Icon name="refresh" size={14} /><span>Check the duty figures</span>
                  </Button>
                  <Button loading={busy === 'submit'} disabled={!filing.ref.trim() || !filing.channel}
                    onClick={() => call('submit', `/v1/seal/customs-entries/${id}/submit`, { submissionReference: filing.ref.trim(), selectivityChannel: filing.channel })}>Record filing</Button>
                </SealFormActions>
                {recompute !== null && <SealNote tone={recompute ? 'success' : 'error'}>{recompute ? 'Recomputing from the stored values gives exactly the same duty.' : 'Recomputing gives a different result from the stored figures. Check the tariff rate before filing.'}</SealNote>}
              </div>
            )}
            {(entry.status === 'SUBMITTED' || entry.status === 'QUERIED') && (
              <div className="sk-form">
                <p className="sk-sub">{entry.status === 'QUERIED' ? 'Customs raised a query. Once it is answered, record the assessment.' : 'Waiting for the customs assessment.'}</p>
                <SealFormActions>
                  {entry.legalNextStatuses.includes('QUERIED') && <Button variant="outline" loading={busy === 'QUERIED'} onClick={() => advance('QUERIED')}>Customs raised a query</Button>}
                  {entry.legalNextStatuses.includes('ASSESSED') && <Button loading={busy === 'ASSESSED'} onClick={() => advance('ASSESSED')}><Icon name="checkCircle" size={14} /><span>Mark assessed</span></Button>}
                </SealFormActions>
              </div>
            )}
            {entry.status === 'ASSESSED' && (
              <div className="sk-form">
                <SealFormGrid columns={2}><SealField label="Payment reference" htmlFor="ex-pay" required hint="The bank or portal receipt for the duty paid."><Input id="ex-pay" value={payRef} onChange={e => setPayRef(e.target.value)} /></SealField></SealFormGrid>
                <SealFormActions><Button loading={busy === 'PAID'} disabled={!payRef.trim()} onClick={() => advance('PAID', payRef.trim())}><Icon name="creditCard" size={14} /><span>Record payment</span></Button></SealFormActions>
              </div>
            )}
            {entry.status === 'PAID' && (
              <div className="sk-form">
                <p className="sk-sub">Duty is paid. Releasing moves the lot out of bond and writes the change to its ledger.</p>
                <SealFormActions><Button loading={busy === 'release'} onClick={() => call('release', `/v1/seal/customs-entries/${id}/release`)}><Icon name="unlock" size={14} /><span>Release the goods</span></Button></SealFormActions>
              </div>
            )}
            {entry.status === 'RELEASED' && <SealNote tone="success">Released. The duty is settled and the lot's customs status has moved on its ledger. <Link className="sk-link" to={`/seal/lots/${entry.lotId}`}>Open the lot</Link></SealNote>}
            {entry.status === 'CANCELLED' && <SealNote tone="warning">This entry was cancelled. The goods remain under bond.</SealNote>}
          </SealSection>

          <SealSection title="Duty and taxes" flush>
            {!c ? <div className="sk-section-body"><p className="sk-sub">No computation stored.</p></div> : (
              <div className="sk-scroll">
                <table className="settings-table">
                  <thead><tr><th>Item</th><th className="sk-num">Base</th><th className="sk-num">Rate</th><th className="sk-num">Amount</th></tr></thead>
                  <tbody>
                    <tr><td>Customs value (CIF)</td><td className="sk-num" /><td className="sk-num" /><td className="sk-num">{num(c.cifValueLocal)}</td></tr>
                    {c.lineItems.map(li => <tr key={li.code}><td>{li.label}</td><td className="sk-num">{num(li.base)}</td><td className="sk-num">{li.ratePct}%</td><td className="sk-num">{num(li.amount)}</td></tr>)}
                    <tr><td><strong>Total payable</strong></td><td /><td /><td className="sk-num"><strong>{num(c.totalPayableLocal)}</strong></td></tr>
                  </tbody>
                </table>
                <div className="sk-section-body"><p className="sk-sub">{c.hsCodeDescription} · worked out {sealDate(c.computedAt, true)} from saved tariff rates.</p></div>
              </div>
            )}
          </SealSection>

          {exams.length > 0 && (
            <SealSection title="Customs examination">
              {exams.map(ex => (
                <div key={ex.id} className="sk-box-panel">
                  <div className="sk-row-wrap">
                    <Badge variant={CHANNEL[ex.selectivityChannel]?.tone ?? 'gray'}>{CHANNEL[ex.selectivityChannel]?.label ?? `${ex.selectivityChannel} channel`}</Badge>
                    <Badge variant={['COMPLETED', 'WAIVED'].includes(ex.status) ? 'gray' : 'brand'}>{ex.status.replace(/_/g, ' ').toLowerCase()}</Badge>
                    <span className="sk-sub">{ex.examinationType.toLowerCase()} examination</span>
                  </div>
                  {ex.outcome && <p className="sk-sub">Outcome: <strong>{ex.outcome.replace(/_/g, ' ').toLowerCase()}</strong>{ex.findings ? ` · ${ex.findings}` : ''}</p>}
                  {(ex.outcome === 'DISCREPANCY_FOUND' || ex.outcome === 'SEIZURE_RECOMMENDED') && entry.lotOwnerId && (
                    <RaiseSealTicketButton customerId={entry.lotOwnerId} defaultSubject={`Customs examination: ${ex.outcome.replace(/_/g, ' ').toLowerCase()} on ${entry.lotDescription ?? 'entry'}`}
                      contextNote={`${ex.selectivityChannel} channel examination on entry ${entry.id} (lot ${entry.lotDescription ?? entry.lotId}, owner ${entry.lotOwnerName ?? entry.lotOwnerId}). Outcome: ${ex.outcome}. Findings: ${ex.findings ?? 'none recorded'}.`}
                      defaultPriority={ex.outcome === 'SEIZURE_RECOMMENDED' ? 'URGENT' : 'HIGH'} />
                  )}
                  {['REQUESTED', 'SCHEDULED', 'IN_PROGRESS'].includes(ex.status) && (exam?.id === ex.id ? (
                    <div className="sk-form">
                      <SealFormGrid columns={2}>
                        <SealField label="Outcome" htmlFor={`eo-${ex.id}`}>
                          <Select value={exam.outcome} onValueChange={v => setExam({ ...exam, outcome: v })}><SelectTrigger id={`eo-${ex.id}`} className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent><SelectItem value="CLEARED">Cleared</SelectItem><SelectItem value="DISCREPANCY_FOUND">Discrepancy found</SelectItem><SelectItem value="SEIZURE_RECOMMENDED">Seizure recommended</SelectItem></SelectContent></Select>
                        </SealField>
                        <SealField label="Officer's notes" htmlFor={`ef-${ex.id}`}><Input id={`ef-${ex.id}`} value={exam.findings} onChange={e => setExam({ ...exam, findings: e.target.value })} /></SealField>
                      </SealFormGrid>
                      <SealFormActions><Button variant="outline" onClick={() => setExam(null)}>Cancel</Button>
                        <Button loading={busy === ex.id} onClick={async () => { if (await call(ex.id, `/v1/seal/examinations/${ex.id}`, { status: 'COMPLETED', outcome: exam.outcome, findings: exam.findings.trim() || null }, 'PATCH')) setExam(null); }}>Record outcome</Button></SealFormActions>
                    </div>
                  ) : <div><Button variant="outline" onClick={() => setExam({ id: ex.id, outcome: 'CLEARED', findings: '' })}>Record outcome</Button></div>)}
                </div>
              ))}
            </SealSection>
          )}
        </>}
        side={<>
          <SealSideCard title="Entry">
            <SealFacts columns={1} items={[
              { label: 'Goods', value: <Link className="sk-link" to={`/seal/lots/${entry.lotId}`}>{entry.lotDescription ?? 'Lot'}</Link> },
              { label: 'Owner', value: entry.lotOwnerName ? <span className="sk-row"><PersonAvatar userId={entry.lotOwnerId} kind="customers" name={entry.lotOwnerName} size={22} />{entry.lotOwnerName}</span> : null },
              { label: 'Entry date', value: sealDate(entry.declarationDate) },
              { label: 'Country of origin', value: entry.countryOfOrigin },
              { label: 'Invoice value', value: `${num(entry.invoiceValue)} ${entry.currency}`, sub: `Freight ${num(entry.freight)} · insurance ${num(entry.insurance)}` },
              { label: 'Exchange rate', value: num(entry.fxRate) },
              { label: 'Submission reference', value: entry.submissionReference ? <span className="sk-mono">{entry.submissionReference}</span> : null },
              { label: 'Payment reference', value: entry.paymentReference ? <span className="sk-mono">{entry.paymentReference}</span> : null },
            ]} />
          </SealSideCard>
          <SealDocumentPanel entityType="customs_entry" entityId={entry.id} />
        </>} />
    </SealPage>
  );
}
