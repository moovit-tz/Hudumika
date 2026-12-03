import React, { useCallback, useEffect, useState } from 'react';
import { Link } from '../lib/router.js';
import { CUSTOMS_STATUS_LABELS, type CustomsStatus } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, SealFacts, sealDate } from './seal/SealKit.js';

interface Period {
  id: string; compartmentId: string; compartmentName?: string; periodStart: string; periodEnd: string; status: string; openingLotCount: number; closingLotCount: number;
  totalDutyAtRisk: number; totalTaxAtRisk: number; generatedAt: string | null; submissionReference: string | null; submittedAt: string | null;
}
interface Line {
  id: string; lotId: string; lotDescription?: string; openingQty: number; receivedQty: number; releasedQty: number; adjustedQty: number; closingQty: number;
  closingCustomsStatus: string | null; dutyAtRisk: number; taxAtRisk: number; valuationBasis: 'ledger' | 'current_value';
}
const n = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The periodic stock account for customs: opening, in, out and closing per lot, rebuilt from the movement ledger. */
export function SealStockAccount() {
  const [compartmentId] = useSealCompartmentId();
  const [compartments, setCompartments] = useState<{ id: string; name: string }[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [facility, setFacility] = useState(compartmentId ?? '');
  const [start, setStart] = useState<Date | undefined>(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [end, setEnd] = useState<Date | undefined>(new Date());
  const [open, setOpen] = useState<Period | null>(null);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [submitRef, setSubmitRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Period[]>(`/v1/seal/stock-account/periods${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setPeriods(r); setError(null); setOpen(o => o ? r.find(p => p.id === o.id) ?? null : null); })
      .catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => { apiFetch<any[]>('/v1/seal/compartments').then(r => { setCompartments(r); if (r.length === 1) setFacility(r[0].id); }).catch(() => setCompartments([])); }, []);
  useEffect(() => { if (compartmentId) setFacility(compartmentId); }, [compartmentId]);
  useEffect(() => {
    if (!open) { setLines(null); return; }
    setLines(null);
    apiFetch<any>(`/v1/seal/stock-account/periods/${open.id}`).then(d => setLines(d.lines ?? [])).catch(() => setLines([]));
  }, [open?.id]);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    if (!facility || !start || !end) return;
    if (end < start) { showAlert('The period ends before it starts.'); return; }
    setGenerating(true);
    try {
      await apiFetch('/v1/seal/stock-account/periods', { method: 'POST', body: JSON.stringify({ compartmentId: facility, periodStart: toDateOnlyString(start), periodEnd: toDateOnlyString(end) }) });
      setShowNew(false); load();
    } catch (err: any) { showAlert(err.message || 'The statement could not be generated.'); } finally { setGenerating(false); }
  }
  async function submit() {
    if (!open || !submitRef.trim()) return;
    setSubmitting(true);
    try { await apiFetch(`/v1/seal/stock-account/periods/${open.id}/submit`, { method: 'POST', body: JSON.stringify({ submissionReference: submitRef.trim() }) }); setSubmitRef(''); load(); }
    catch (err: any) { showAlert(err.message || 'The filing could not be recorded.'); } finally { setSubmitting(false); }
  }

  const periodCols: TableColumn<Period>[] = [
    { key: 'fac', header: 'Facility', render: p => <strong>{p.compartmentName ?? 'Facility'}</strong> },
    { key: 'period', header: 'Period', sortable: true, sortValue: p => p.periodEnd, render: p => `${sealDate(p.periodStart)} to ${sealDate(p.periodEnd)}` },
    { key: 'lots', header: 'Lots', align: 'right', hideAt: 'sm', render: p => <span className="sk-qty">{p.openingLotCount} → {p.closingLotCount}</span> },
    { key: 'risk', header: 'Duty and tax at stake', align: 'right', hideAt: 'sm', render: p => <span className="sk-qty">{n(p.totalDutyAtRisk + p.totalTaxAtRisk)}</span> },
    { key: 'status', header: 'Status', render: p => <Badge variant={p.status === 'SUBMITTED' ? 'success' : 'gray'}>{p.status === 'SUBMITTED' ? 'Filed' : 'Draft'}</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Customs', 'Stock statement']} titlePlain="Customs stock" titleEm="statement"
        subtitle="Opening, received, released and closing quantities per lot for a period, rebuilt from the movement ledger."
        actions={<Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>New statement</span></Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="Generate a statement">
          <form onSubmit={generate} className="sk-form">
            <SealFormGrid columns={3}>
              <SealField label="Facility" htmlFor="sa-fac" required>
                <Select value={facility} onValueChange={setFacility}><SelectTrigger id="sa-fac" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                  <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="From" required><DatePicker date={start} onChange={setStart} triggerClassName="w-full" aria-label="From" /></SealField>
              <SealField label="To" required><DatePicker date={end} onChange={setEnd} triggerClassName="w-full" aria-label="To" /></SealField>
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={generating} disabled={!facility}>Generate</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      <SealSection title="Statements" flush>
        <DataTable columns={periodCols} rows={periods} idKey="id" loading={loading} pageSize={25} defaultSortKey="period" defaultSortDir="desc"
          empty={!loading && periods.length === 0} emptyIcon="clipboard" emptyTitle="No statements yet" emptyMessage="Generate one for the period customs asks for, usually a month." emptyAction={{ label: 'New statement', onClick: () => setShowNew(true) }}
          onRowClick={p => setOpen(o => o?.id === p.id ? null : p)} />
      </SealSection>
      {open && (
        <SealSection id="sa-detail" title={`${open.compartmentName ?? 'Facility'}, ${sealDate(open.periodStart)} to ${sealDate(open.periodEnd)}`}
          actions={<Button variant="ghost" size="icon" aria-label="Close statement" onClick={() => setOpen(null)}><Icon name="close" size={16} /></Button>}>
          <SealFacts columns={4} items={[
            { label: 'Lots at start', value: String(open.openingLotCount) },
            { label: 'Lots at end', value: String(open.closingLotCount) },
            { label: 'Duty and tax at stake', value: n(open.totalDutyAtRisk + open.totalTaxAtRisk) },
            { label: 'Filed', value: open.submittedAt ? sealDate(open.submittedAt) : null, sub: open.submissionReference ?? undefined },
          ]} />
          {lines === null ? <SectionLoading label="Loading lots…" /> : lines.length === 0 ? <SealEmpty icon="clipboard" title="No lot activity in this period" compact /> : (
            <div className="sk-scroll">
              <table className="settings-table">
                <thead><tr><th>Lot</th><th className="sk-num">Opening</th><th className="sk-num">In</th><th className="sk-num">Out</th><th className="sk-num">Adjusted</th><th className="sk-num">Closing</th><th>Status at end</th><th className="sk-num">Duty and tax</th></tr></thead>
                <tbody>
                  {lines.map(l => (
                    <tr key={l.id}>
                      <td><Link className="sk-link" to={`/seal/lots/${l.lotId}`}>{l.lotDescription ?? 'Lot'}</Link></td>
                      <td className="sk-num">{n(l.openingQty)}</td><td className="sk-num">{n(l.receivedQty)}</td><td className="sk-num">{n(l.releasedQty)}</td><td className="sk-num">{n(l.adjustedQty)}</td>
                      <td className="sk-num"><strong>{n(l.closingQty)}</strong></td>
                      <td>{l.closingCustomsStatus ? CUSTOMS_STATUS_LABELS[l.closingCustomsStatus as CustomsStatus] ?? l.closingCustomsStatus : '—'}</td>
                      <td className="sk-num">{n(l.dutyAtRisk + l.taxAtRisk)}{l.valuationBasis === 'current_value' && <span className="sk-sub sk-block">Value when generated</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <SealNote>Quantities and duty come from the movement ledger as at the end of the period. Lots received before the ledger recorded duty show the value at the time the statement was generated.</SealNote>
          {open.status === 'DRAFT' && (
            <div className="sk-form">
              <SealFormGrid columns={2}><SealField label="Customs filing reference" htmlFor="sa-ref" hint="Record this after lodging the statement with customs."><Input id="sa-ref" value={submitRef} onChange={e => setSubmitRef(e.target.value)} /></SealField></SealFormGrid>
              <SealFormActions><Button loading={submitting} disabled={!submitRef.trim()} onClick={submit}><Icon name="send" size={14} /><span>Record filing</span></Button></SealFormActions>
            </div>
          )}
        </SealSection>
      )}
    </SealPage>
  );
}
