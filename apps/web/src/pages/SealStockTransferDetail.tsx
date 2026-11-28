import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import type { SealLot } from '@hudumika/types';
import { DatePicker, toDateOnlyString, parseDateOnly } from '../components/ui/date-picker.js';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Combobox } from '../components/ui/combobox.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { TRANSFER_STATUS } from './SealStockTransfers.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, SealQty, sealDate } from './seal/SealKit.js';

interface TransferLine { id: string; lot_id: string; qty_requested: string; qty_actual: string | null; notes: string | null; lot: any | null }
interface Transfer {
  id: string; transfer_ref: string; status: string; from_compartment_id: string | null; to_compartment_id: string | null;
  from_compartment_name?: string | null; to_compartment_name?: string | null; from_zone: string | null; to_zone: string | null;
  requested_by: string | null; approved_by: string | null; executed_by: string | null;
  requested_by_name?: string | null; approved_by_name?: string | null; executed_by_name?: string | null;
  requested_at: string; approved_at: string | null; executed_at: string | null; expected_at: string | null; notes: string | null; lines: TransferLine[];
}
interface Draft { from: string; to: string; fromZone: string; toZone: string; expectedAt: string; notes: string; lines: { lotId: string; qty: string; notes: string }[] }
const blankLine = () => ({ lotId: '', qty: '', notes: '' });

/** Start a transfer of whole, unallocated lots from one facility to another. */
export function SealStockTransferNew() {
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [facilities, setFacilities] = useState<{ value: string; label: string }[]>([]);
  const [lots, setLots] = useState<SealLot[]>([]);
  const [d, setD] = useState<Draft>({ from: '', to: '', fromZone: '', toZone: '', expectedAt: '', notes: '', lines: [blankLine()] });

  useEffect(() => { apiFetch<any[]>('/v1/seal/compartments').then(r => setFacilities((r ?? []).map(c => ({ value: c.id, label: c.name })))).catch(() => setFacilities([])); }, []);
  useEffect(() => {
    setD(x => ({ ...x, lines: [blankLine()] }));
    if (!d.from) { setLots([]); return; }
    apiFetch<SealLot[]>(`/v1/seal/lots?compartment_id=${d.from}`).then(setLots).catch(e => showAlert(e.message));
  }, [d.from]);

  const movable = lots.filter(l => l.qtyOnHand > 0 && l.qtyAllocated === 0);
  const chosen = new Set(d.lines.map(l => l.lotId));
  const setLine = (i: number, patch: Partial<Draft['lines'][0]>) => setD(x => ({ ...x, lines: x.lines.map((l, idx) => idx === i ? { ...l, ...patch } : l) }));
  const valid = d.lines.filter(l => l.lotId && Number(l.qty) > 0);
  const sameFacility = !!d.from && d.from === d.to && !d.fromZone && !d.toZone;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid.length) { showAlert('Add at least one lot.'); return; }
    setSaving(true);
    try {
      const r = await apiFetch<{ id: string }>('/v1/seal/stock-transfers', {
        method: 'POST',
        body: JSON.stringify({ fromCompartmentId: d.from || undefined, toCompartmentId: d.to || undefined, fromZone: d.fromZone || undefined, toZone: d.toZone || undefined,
          expectedAt: d.expectedAt || undefined, notes: d.notes || undefined, lines: valid.map(l => ({ lotId: l.lotId, qtyRequested: Number(l.qty), notes: l.notes || undefined })) }),
      });
      navigate(`/seal/stock-transfers/${r.id}`);
    } catch (err: any) { showAlert(err.message || 'The transfer could not be created.'); } finally { setSaving(false); }
  }

  return (
    <SealPage>
      <PageHeader variant="create" backTo="/seal/stock-transfers" backLabel="Transfers" crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Transfers', to: '/seal/stock-transfers' }, 'New transfer']}
        titlePlain="New stock" titleEm="transfer" subtitle="Whole lots only. Allocated lots stay put until their orders release them." />
      <form onSubmit={submit} className="sk-page">
        <SealSection title="Route">
          <SealFormGrid columns={2}>
            <SealField label="From" required><Combobox options={facilities} value={d.from} onChange={v => setD({ ...d, from: v })} placeholder="Choose facility" emptyText="No facilities." aria-label="From" /></SealField>
            <SealField label="To" required error={sameFacility ? 'Choose a different facility, or give zones to move within one.' : null}><Combobox options={facilities} value={d.to} onChange={v => setD({ ...d, to: v })} placeholder="Choose facility" emptyText="No facilities." aria-label="To" /></SealField>
            <SealField label="From zone" htmlFor="tr-fz" hint="Optional."><Input id="tr-fz" value={d.fromZone} onChange={e => setD({ ...d, fromZone: e.target.value })} placeholder="RECEIVING-A" /></SealField>
            <SealField label="To zone" htmlFor="tr-tz" hint="Optional."><Input id="tr-tz" value={d.toZone} onChange={e => setD({ ...d, toZone: e.target.value })} placeholder="BULK-02" /></SealField>
            <SealField label="Expected by"><DatePicker date={parseDateOnly(d.expectedAt)} onChange={x => setD({ ...d, expectedAt: x ? toDateOnlyString(x) : '' })} triggerClassName="w-full" placeholder="No date" aria-label="Expected by" /></SealField>
            <SealField label="Reason" htmlFor="tr-notes" wide><Textarea id="tr-notes" rows={2} value={d.notes} onChange={e => setD({ ...d, notes: e.target.value })} placeholder="Why the stock is moving, special handling" /></SealField>
          </SealFormGrid>
        </SealSection>
        <SealSection title="Lots" description={d.from ? `${movable.length} lots at this facility can move.` : 'Choose where the stock is coming from first.'}
          actions={<Button type="button" variant="outline" disabled={!d.from} onClick={() => setD({ ...d, lines: [...d.lines, blankLine()] })}><Icon name="plus" size={14} /><span>Add lot</span></Button>}>
          {d.lines.map((line, i) => (
            <div key={i} className="sk-line">
              <SealField label="Lot">
                <Combobox options={movable.filter(l => l.id === line.lotId || !chosen.has(l.id)).map(l => ({ value: l.id, label: l.description, sublabel: `${l.qtyOnHand.toLocaleString()} ${l.uom}${l.currentLocationCode ? ` · ${l.currentLocationCode}` : ''}` }))}
                  value={line.lotId} disabled={!d.from} aria-label={`Lot ${i + 1}`} placeholder="Choose a lot" emptyText="No movable lots."
                  onChange={v => { const lot = lots.find(l => l.id === v); setLine(i, { lotId: v, qty: lot ? String(lot.qtyOnHand) : '' }); }} />
              </SealField>
              <SealField label="Quantity" htmlFor={`tr-q-${i}`} hint="Whole lot"><Input id={`tr-q-${i}`} type="number" value={line.qty} readOnly /></SealField>
              <SealField label="Note" htmlFor={`tr-n-${i}`}><Input id={`tr-n-${i}`} value={line.notes} onChange={e => setLine(i, { notes: e.target.value })} /></SealField>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove lot ${i + 1}`} disabled={d.lines.length === 1} onClick={() => setD({ ...d, lines: d.lines.filter((_, idx) => idx !== i) })}><Icon name="trash" size={14} /></Button>
            </div>
          ))}
          <SealFormActions>
            <Button type="button" variant="outline" onClick={() => navigate('/seal/stock-transfers')}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!valid.length || sameFacility}>Create transfer</Button>
          </SealFormActions>
        </SealSection>
      </form>
    </SealPage>
  );
}

/** One transfer: its route, its lots, and who requested, approved and carried it out. */
export function SealStockTransferDetail() {
  const { id } = useParams<{ id: string }>();
  const [t, setT] = useState<Transfer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<Transfer>(`/v1/seal/stock-transfers/${id}`).then(r => { setT(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, [id]);
  useEffect(load, [load]);

  async function act(action: 'approve' | 'execute' | 'cancel') {
    const copy = { approve: ['Approve this transfer?', 'Approve'], execute: ['Carry out this transfer now? The lots move and the ledger records it.', 'Carry out'], cancel: ['Cancel this transfer?', 'Cancel transfer'] }[action];
    if (!await showConfirm(copy[0], { title: copy[1], confirmLabel: copy[1], variant: action === 'cancel' ? 'danger' : undefined })) return;
    setBusy(action);
    try { await apiFetch(`/v1/seal/stock-transfers/${id}`, { method: 'PATCH', body: JSON.stringify({ action }) }); load(); }
    catch (err: any) { showAlert(err.message || 'That did not work.'); } finally { setBusy(null); }
  }

  if (loading && !t) return <SealPage><PageLoading /></SealPage>;
  if (!t) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Transfers', to: '/seal/stock-transfers' }]} titlePlain="Stock" titleEm="transfer" backTo="/seal/stock-transfers" />
      <Banner variant="error"><span>{error ?? 'This transfer was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const st = TRANSFER_STATUS[t.status] ?? { label: t.status, tone: 'gray' as const };
  const canApprove = ['DRAFT', 'PENDING_APPROVAL'].includes(t.status);
  const canExecute = ['APPROVED', 'IN_PROGRESS'].includes(t.status);
  const canCancel = !['COMPLETED', 'CANCELLED'].includes(t.status);
  const place = (comp?: string | null, zone?: string | null) => [comp, zone].filter(Boolean).join(' · ') || null;
  const columns: TableColumn<TransferLine>[] = [
    { key: 'lot', header: 'Lot', render: l => l.lot ? <Link className="sk-link" to={`/seal/lots/${l.lot_id}`}>{l.lot.description}</Link> : <span className="sk-muted">Lot no longer available</span> },
    { key: 'req', header: 'Requested', align: 'right', render: l => <SealQty value={parseFloat(l.qty_requested)} uom={l.lot?.uom} /> },
    { key: 'act', header: 'Moved', align: 'right', render: l => l.qty_actual ? <SealQty value={parseFloat(l.qty_actual)} uom={l.lot?.uom} strong /> : <span className="sk-muted">Not yet</span> },
    { key: 'notes', header: 'Note', hideAt: 'sm', render: l => l.notes ?? <span className="sk-muted">—</span> },
  ];
  const steps = [
    { label: 'Requested', who: t.requested_by_name, uid: t.requested_by, at: t.requested_at },
    { label: 'Approved', who: t.approved_by_name, uid: t.approved_by, at: t.approved_at },
    { label: 'Carried out', who: t.executed_by_name, uid: t.executed_by, at: t.executed_at },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Transfers', to: '/seal/stock-transfers' }, t.transfer_ref]} titlePlain="Transfer" titleEm={t.transfer_ref}
        backTo="/seal/stock-transfers" backLabel="Transfers"
        subtitle={`${place(t.from_compartment_name, t.from_zone) ?? 'Unknown origin'} → ${place(t.to_compartment_name, t.to_zone) ?? 'Unknown destination'} · ${t.lines.length} lot${t.lines.length === 1 ? '' : 's'}`}
        actions={<>
          <Badge variant={st.tone}>{st.label}</Badge>
          {canCancel && <Button variant="outline" loading={busy === 'cancel'} disabled={!!busy} onClick={() => act('cancel')}>Cancel transfer</Button>}
          {canApprove && <Button variant={canExecute ? 'outline' : 'default'} loading={busy === 'approve'} disabled={!!busy} onClick={() => act('approve')}>Approve</Button>}
          {canExecute && <Button loading={busy === 'execute'} disabled={!!busy} onClick={() => act('execute')}>Carry out transfer</Button>}
        </>} />
      <SealDetail
        main={<>
          <SealSection title="Route">
            <SealFacts columns={2} items={[
              { label: 'From', value: place(t.from_compartment_name, t.from_zone) },
              { label: 'To', value: place(t.to_compartment_name, t.to_zone) },
              { label: 'Expected by', value: t.expected_at ? sealDate(t.expected_at) : null },
              { label: 'Carried out', value: t.executed_at ? sealDate(t.executed_at, true) : null },
              { label: 'Reason', value: t.notes },
            ]} />
          </SealSection>
          <SealSection title={`Lots (${t.lines.length})`} flush>
            {t.lines.length === 0 ? <SealEmpty icon="package" title="No lots on this transfer" compact /> : <DataTable columns={columns} rows={t.lines} idKey="id" />}
          </SealSection>
        </>}
        side={<SealSideCard title="History">
          <ol className="detail-timeline sk-timeline-flush">
            {steps.map(s => (
              <li key={s.label} className="detail-timeline-item">
                <span className="detail-timeline-dot" data-done={s.at ? 'true' : 'false'} />
                <div className="detail-timeline-content">
                  <div className="detail-timeline-title">{s.label}</div>
                  {s.at ? <div className="detail-timeline-meta sk-row-wrap">{s.who && <><PersonAvatar userId={s.uid ?? undefined} name={s.who} size={18} /><span>{s.who}</span><span>·</span></>}<span>{sealDate(s.at, true)}</span></div>
                    : <div className="detail-timeline-meta">Not yet</div>}
                </div>
              </li>
            ))}
          </ol>
        </SealSideCard>} />
    </SealPage>
  );
}
