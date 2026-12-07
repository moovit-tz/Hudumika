import { useEffect, useState, useCallback } from 'react';
import { Link, useParams, useNavigate } from '../lib/router.js';
import {
  CUSTOMS_STATUS_TRANSITIONS, CUSTOMS_STATUS_LABELS, type CustomsStatus, type SealLot, type SealMovement, type SealLotRevision,
} from '@hudumika/types';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs.js';
import { Combobox } from '../components/ui/combobox.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../components/ui/dropdown-menu.js';
import { Icon } from '../components/Icon.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { PageHeader } from '../components/PageHeader.js';
import { SealDocumentPanel } from '../components/SealDocumentPanel.js';
import { SealPutawayPanel } from './seal/SealPutawayPanel.js';
import { RaiseSealTicketButton } from '../components/RaiseSealTicketButton.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, sealDate } from './seal/SealKit.js';

interface Location { id: string; code: string; location_type: string }
interface ReeferReading { id: string; recordedAt: string; temperatureC: number; withinRange: boolean; note: string | null }
interface StorageAccrual {
  fromDate: string; toDate: string; days: number; billingMethod: 'flat_per_lot' | 'per_cbm';
  storageFeePerDay: number; volumeCbm: number | null; storageFeeCurrency: string;
  storageAmount: number; handlingFeeFlat: number; includesHandling: boolean; totalAmount: number;
}
type LotView = SealLot & { legalNextStatuses: CustomsStatus[]; rewarehouseCount?: number };

const ACTION_LABELS: Record<CustomsStatus, string> = {
  FOREIGN_DUTY_SUSPENDED: 'Confirm arrival under bond', FOREIGN_DUTY_PAID: 'Release for home use', TRANSIT: 'Declare transit',
  TEMPORARY_ADMISSION: 'Temporary admission', INWARD_PROCESSING: 'Start inward processing', OUTWARD_PROCESSING: 'Start outward processing',
  EXPORT_DECLARED: 'Declare for export', EXPORTED: 'Confirm export', DOMESTIC: 'Mark as local goods', ZONE_RESTRICTED: 'Move to restricted zone',
  ABANDONED: 'Mark abandoned', SEIZED: 'Record seizure', DESTROYED: 'Destroy under supervision',
};
const MOVE_LABEL: Record<string, string> = { receipt: 'Received', putaway: 'Put away', pick: 'Picked', transfer: 'Moved', adjust: 'Adjusted', release: 'Released', destroy: 'Destroyed', status_change: 'Customs status changed', return: 'Returned' };

/** One lot: who owns it, its customs state and clock, where it is, and everything that happened to it. */
export function SealLotDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [lot, setLot] = useState<LotView | null>(null);
  const [movements, setMovements] = useState<SealMovement[]>([]);
  const [revisions, setRevisions] = useState<SealLotRevision[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [readings, setReadings] = useState<ReeferReading[]>([]);
  const [accrual, setAccrual] = useState<StorageAccrual | null>(null);
  const [accrualError, setAccrualError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [returnQty, setReturnQty] = useState('');
  const [returnRef, setReturnRef] = useState('');
  const [reading, setReading] = useState('');
  const [rewarehouseRef, setRewarehouseRef] = useState('');
  const [verify, setVerify] = useState<{ valid: boolean; checked: number } | null>(null);
  const [ops, setOps] = useState('customs');
  const [records, setRecords] = useState('history');

  const loadAccrual = useCallback(() => {
    if (!id) return;
    apiFetch<StorageAccrual>(`/v1/seal/lots/${id}/storage-accrual`).then(a => { setAccrual(a); setAccrualError(null); }).catch(err => { setAccrual(null); setAccrualError(err.message || null); });
  }, [id]);
  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    Promise.all([apiFetch<LotView>(`/v1/seal/lots/${id}`), apiFetch<SealMovement[]>(`/v1/seal/lots/${id}/movements`), apiFetch<SealLotRevision[]>(`/v1/seal/lots/${id}/revisions`)])
      .then(([l, m, r]) => {
        setLot(l); setMovements(m); setRevisions(r); setLoadError(null);
        apiFetch<Location[]>(`/v1/seal/locations?compartment_id=${l.compartmentId}`).then(setLocations).catch(() => setLocations([]));
        if (l.requiresReefer) apiFetch<ReeferReading[]>(`/v1/seal/lots/${id}/reefer-readings`).then(setReadings).catch(() => setReadings([]));
      }).catch(e => { setLot(null); setLoadError(e.message); }).finally(() => setLoading(false));
    loadAccrual();
  }, [id, loadAccrual]);
  useEffect(() => { load(); }, [load]);

  async function act(key: string, fn: () => Promise<unknown>, after?: () => void) {
    setBusy(key);
    try { await fn(); after?.(); load(); } catch (err: any) { showAlert(err.message || 'That did not work.'); } finally { setBusy(null); }
  }
  const post = (body: object) => apiFetch(`/v1/seal/lots/${id}/movements`, { method: 'POST', body: JSON.stringify(body) });

  async function invoice() {
    setBusy('invoice');
    try {
      const res = await apiFetch<any>(`/v1/seal/lots/${id}/generate-storage-invoice`, { method: 'POST' });
      showAlert(`Draft invoice ${res.invoice.invoice_number} created for ${res.accrual.totalAmount.toLocaleString()} ${res.accrual.storageFeeCurrency}. Review and send it from FinOps.`, { title: 'Storage invoice created', variant: 'success' });
      loadAccrual();
    } catch (err: any) { showAlert(err.message || 'The storage invoice could not be created.'); } finally { setBusy(null); }
  }
  async function verifyChain() {
    setRecords('history');
    try { setVerify(await apiFetch(`/v1/seal/lots/${id}/verify-chain`)); } catch (err: any) { showAlert(err.message || 'The movement chain could not be checked.'); }
  }

  if (loading && !lot) return <SealPage><PageLoading /></SealPage>;
  if (!lot) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Lots', to: '/seal/lots' }]} titlePlain="Lot" titleEm="details" backTo="/seal/lots" />
      <Banner variant="error"><span>{loadError ?? 'This lot was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const words = lot.description.trim().split(/\s+/);
  const titleEm = words.length > 1 ? words.pop()! : lot.description;
  const legal = CUSTOMS_STATUS_TRANSITIONS[lot.customsStatus] ?? [];
  const customsGoods = lot.customsStatus !== 'DOMESTIC';
  const returnable = Math.max(0, -movements.filter(m => ['pick', 'release', 'return'].includes(m.movementType)).reduce((s, m) => s + m.qtyDelta, 0));
  const canInvoice = !!accrual && accrual.days > 0 && accrual.totalAmount > 0;
  const days = lot.daysRemaining;
  const limitTone = days == null ? 'gray' : days < 0 ? 'error' : days <= 30 ? 'warning' : 'success';

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Lots', to: '/seal/lots' }, lot.description]}
        titlePlain={words.join(' ')} titleEm={titleEm} backTo="/seal/lots" backLabel="Lots"
        subtitle={<>{lot.ownerName ?? 'Owner not recorded'} · {lot.qtyOnHand.toLocaleString()} {lot.uom} on hand{lot.currentLocationCode ? ` · ${lot.currentLocationCode}` : ' · awaiting putaway'}</>}
        actions={<>
          <Badge variant={CUSTOMS_STATUS_VARIANT[lot.customsStatus]}>{CUSTOMS_STATUS_LABELS[lot.customsStatus]}</Badge>
          <Button variant="outline" onClick={() => navigate(`/seal/lots/${lot.id}/edit`)}><Icon name="edit" size={14} /><span>Edit</span></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="More lot actions"><Icon name="moreHorizontal" size={15} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={verifyChain}><Icon name="shield" size={14} /><span>Check movement chain</span></DropdownMenuItem>
              <DropdownMenuItem onClick={() => setOps('move')}><Icon name="arrowRight" size={14} /><span>Move to a location</span></DropdownMenuItem>
              <DropdownMenuItem onClick={() => setOps('return')}><Icon name="package" size={14} /><span>Record a return</span></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>} />

      <SealDetail
        main={<>
          <SealSection title="Goods">
            <SealFacts columns={3} hideEmpty items={[
              { label: 'HS code', value: lot.hsCode ? <span className="sk-mono">{lot.hsCode}</span> : null, sub: lot.countryOfOrigin ? `Origin ${lot.countryOfOrigin}` : undefined },
              { label: 'Entry reference', value: lot.entryReference ? <span className="sk-mono">{lot.entryReference}</span> : null },
              { label: 'Customs value', value: lot.customsValue != null ? `${lot.customsValue.toLocaleString()} ${lot.currency ?? ''}` : null },
              { label: 'Duty and tax at stake', value: lot.dutyAtRisk || lot.taxAtRisk ? `${(lot.dutyAtRisk + lot.taxAtRisk).toLocaleString()} ${lot.currency ?? ''}` : null, sub: 'Estimate entered at receipt', hidden: !customsGoods },
              { label: 'Batch', value: lot.batch },
              { label: 'Serial number', value: lot.serial },
              { label: 'Product expiry', value: lot.expiryDate ? sealDate(lot.expiryDate) : null },
              { label: 'Volume', value: lot.volumeCbm != null ? `${lot.volumeCbm.toLocaleString()} m³` : null },
              { label: 'Gross weight', value: lot.grossWeightKg != null ? `${lot.grossWeightKg.toLocaleString()} kg` : null },
              { label: 'Marks and numbers', value: lot.marksAndNumbers },
              { label: 'Destination', value: lot.destinationLabel },
              { label: 'Dangerous goods', value: lot.isDangerousGoods ? `Class ${lot.imdgClass ?? 'not set'}${lot.unNumber ? ` · UN ${lot.unNumber}` : ''}` : null, hidden: !lot.isDangerousGoods },
              { label: 'Catalogue item', value: lot.productId ? <Link className="sk-link" to="/seal/items">Linked</Link> : null },
            ]} />
          </SealSection>

          {lot.qtyOnHand > 0 && !lot.currentLocationCode && (
            <SealSection title="Put away" description="This lot has stock on hand and no location. Choose where it goes.">
              <SealPutawayPanel lotId={lot.id} onDone={load} />
            </SealSection>
          )}

          <SealSection title="Work on this lot">
            <Tabs value={ops} onValueChange={setOps}>
              <TabsList>
                {customsGoods && <TabsTrigger value="customs">Customs status</TabsTrigger>}
                <TabsTrigger value="move">Move</TabsTrigger>
                <TabsTrigger value="return">Return</TabsTrigger>
              </TabsList>
              {customsGoods && (
                <TabsContent value="customs" className="sk-form">
                  {legal.length === 0 ? <SealNote>{CUSTOMS_STATUS_LABELS[lot.customsStatus]} is a final status. No further customs step applies.</SealNote> : <>
                    <SealField label="Reference" htmlFor="cs-ref" required hint={`Each step needs its evidence, for example: ${legal[0].evidenceHint.toLowerCase()}.`}>
                      <Input id="cs-ref" value={reference} onChange={e => setReference(e.target.value)} placeholder="Entry, release or certificate number" />
                    </SealField>
                    <div className="sk-row-wrap">
                      {legal.map((a, i) => (
                        <Button key={a.to} variant={i === 0 ? 'default' : 'outline'} disabled={!reference.trim() || (busy !== null && busy !== a.to)} loading={busy === a.to} title={`Needs: ${a.evidenceHint}`}
                          onClick={() => act(a.to, () => post({ movementType: 'status_change', toCustomsStatus: a.to, entryReference: reference || null, reasonCode: 'MANUAL_ACTION' }), () => setReference(''))}>
                          {ACTION_LABELS[a.to]}
                        </Button>
                      ))}
                    </div>
                  </>}
                </TabsContent>
              )}
              <TabsContent value="move" className="sk-form">
                {locations.length === 0 ? <SealNote>This facility has no storage locations yet. Add them under Setup → Facilities.</SealNote> : <>
                  <SealField label="Move to" hint="Changes where the lot sits only. No customs or billing effect.">
                    <Combobox options={locations.filter(l => l.code !== lot.currentLocationCode).map(l => ({ value: l.id, label: l.code, sublabel: l.location_type.replace(/_/g, ' ') }))} value={moveTo} onChange={setMoveTo} placeholder="Choose a location" emptyText="No locations." aria-label="Move to" />
                  </SealField>
                  <SealFormActions><Button disabled={!moveTo} loading={busy === 'move'} onClick={() => act('move', () => post({ movementType: 'transfer', toLocationId: moveTo, qtyDelta: 0, reasonCode: 'RE_SLOT' }), () => setMoveTo(''))}>Move lot</Button></SealFormActions>
                </>}
              </TabsContent>
              <TabsContent value="return" className="sk-form">
                <p className="sk-sub">Up to {returnable.toLocaleString()} {lot.uom} can come back against what was issued from this lot.</p>
                <SealFormGrid columns={2}>
                  <SealField label={`Quantity (${lot.uom})`} htmlFor="rt-qty"><Input id="rt-qty" type="number" min="0" max={returnable} step="any" value={returnQty} onChange={e => setReturnQty(e.target.value)} /></SealField>
                  <SealField label="Return reference" htmlFor="rt-ref" required><Input id="rt-ref" value={returnRef} onChange={e => setReturnRef(e.target.value)} placeholder="RMA or return note" /></SealField>
                </SealFormGrid>
                <SealFormActions><Button disabled={!returnQty || Number(returnQty) <= 0 || Number(returnQty) > returnable || !returnRef.trim()} loading={busy === 'return'}
                  onClick={() => act('return', () => post({ movementType: 'return', qtyDelta: Number(returnQty), reasonCode: 'customer_return', reference: returnRef.trim() || null }), () => { setReturnQty(''); setReturnRef(''); })}>Record return</Button></SealFormActions>
              </TabsContent>
            </Tabs>
          </SealSection>

          <SealSection flush>
            <Tabs value={records} onValueChange={setRecords}>
              <div className="sk-section-head">
                <TabsList>
                  <TabsTrigger value="history">Movements ({movements.length})</TabsTrigger>
                  <TabsTrigger value="changes">Corrections ({revisions.length})</TabsTrigger>
                  <TabsTrigger value="documents">Documents</TabsTrigger>
                </TabsList>
                {records === 'history' && <Button variant="outline" size="sm" onClick={verifyChain}><Icon name="shield" size={14} /><span>Check chain</span></Button>}
              </div>
              <TabsContent value="history">
                {verify && <div className="sk-section-body"><SealNote tone={verify.valid ? 'success' : 'error'}>{verify.valid ? `The movement record is intact: ${verify.checked} entries checked against their hashes.` : 'The movement record has been altered. An entry no longer matches its hash.'}</SealNote></div>}
                {movements.length === 0 ? <SealEmpty icon="clipboard" title="No movements yet" compact /> : (
                  <ol className="detail-timeline sk-timeline">
                    {movements.map(m => (
                      <li key={m.id} className="detail-timeline-item">
                        <span className="detail-timeline-dot" />
                        <div className="detail-timeline-content">
                          <div className="detail-timeline-title">{MOVE_LABEL[m.movementType] ?? m.movementType}
                            {m.toCustomsStatus && m.fromCustomsStatus !== m.toCustomsStatus && <> · {CUSTOMS_STATUS_LABELS[m.fromCustomsStatus as CustomsStatus] ?? 'new'} → {CUSTOMS_STATUS_LABELS[m.toCustomsStatus as CustomsStatus] ?? m.toCustomsStatus}</>}
                            {m.qtyDelta !== 0 && <> · {m.qtyDelta > 0 ? '+' : ''}{m.qtyDelta.toLocaleString()} {lot.uom}</>}
                          </div>
                          <div className="detail-timeline-meta">{sealDate(m.occurredAt, true)}{m.reference ? ` · ref ${m.reference}` : ''}{m.entryReference ? ` · entry ${m.entryReference}` : ''} · <span className="sk-mono" title={m.hash}>{m.hash.slice(0, 12)}</span></div>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </TabsContent>
              <TabsContent value="changes">
                {revisions.length === 0 ? <SealEmpty icon="edit" title="No corrections" message="Edits to this lot's details are listed here with who made them and why." compact /> : (
                  <ul className="sk-list">
                    {revisions.map(r => (
                      <li key={r.id} className="sk-revision">
                        <div className="sk-row-wrap"><PersonAvatar userId={r.actorId ?? undefined} name={r.actorName ?? 'Staff'} size={24} /><strong>{r.actorName ?? 'Staff'}</strong><span className="sk-sub">{sealDate(r.createdAt, true)}</span></div>
                        <p className="sk-revision-reason">{r.reason}</p>
                        <dl className="sk-revision-changes">{Object.entries(r.changes).map(([f, c]) => <div key={f}><dt>{f.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd>{String(c.before ?? 'not set')} → {String(c.after ?? 'not set')}</dd></div>)}</dl>
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
              <TabsContent value="documents"><div className="sk-section-body"><SealDocumentPanel entityType="lot" entityId={lot.id} /></div></TabsContent>
            </Tabs>
          </SealSection>
        </>}
        side={<>
          <SealSideCard title="Owner">
            <span className="sk-row"><PersonAvatar userId={lot.ownerId} kind="customers" name={lot.ownerName ?? 'Unknown owner'} size={32} /><span className="sk-stack"><strong>{lot.ownerName ?? 'Unknown owner'}</strong><span className="sk-sub">Received {sealDate(lot.warehousedOn)}</span></span></span>
          </SealSideCard>
          <SealSideCard title={customsGoods ? 'Customs limit' : 'Storage limit'}>
            <div className="sk-stack sk-gap">
              <Badge variant={limitTone}>{days == null ? 'No limit set' : days < 0 ? `${-days} days over` : `${days} days left`}</Badge>
              {lot.expiresOn && <span className="sk-sub">Until {sealDate(lot.expiresOn)}{lot.rewarehouseCount ? ` · re-warehoused ${lot.rewarehouseCount}×` : ''}</span>}
              {lot.customsStatus === 'FOREIGN_DUTY_SUSPENDED' && days != null && days <= 30 && (
                <div className="sk-form">
                  <SealField label="Re-warehouse" htmlFor="rw-ref" hint="One further 3-month period with written customs permission.">
                    <Input id="rw-ref" value={rewarehouseRef} onChange={e => setRewarehouseRef(e.target.value)} placeholder="Approval reference" />
                  </SealField>
                  <Button variant="outline" disabled={rewarehouseRef.trim().length < 3} loading={busy === 'rewarehouse'}
                    onClick={() => act('rewarehouse', () => apiFetch(`/v1/seal/lots/${lot.id}/rewarehouse`, { method: 'POST', body: JSON.stringify({ approvalReference: rewarehouseRef.trim() }) }), () => { setRewarehouseRef(''); showAlert('Warehousing period extended.', { variant: 'success' }); })}>
                    Extend period
                  </Button>
                </div>
              )}
            </div>
          </SealSideCard>
          <SealSideCard title="Storage billing">
            {accrualError ? <SealNote tone="warning">{accrualError}</SealNote>
              : !accrual ? <span className="sk-sub">Working out charges…</span>
              : accrual.days > 0 ? (
                <div className="sk-stack sk-gap">
                  <span className="sk-amount">{accrual.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })} <span className="sk-unit">{accrual.storageFeeCurrency}</span></span>
                  <span className="sk-sub">{accrual.days} days · {sealDate(accrual.fromDate)} to {sealDate(accrual.toDate)}</span>
                  <span className="sk-sub">{accrual.storageFeePerDay}/day{accrual.billingMethod === 'per_cbm' && accrual.volumeCbm != null ? ` × ${accrual.volumeCbm} m³` : ''}{accrual.includesHandling && accrual.handlingFeeFlat > 0 ? ` + ${accrual.handlingFeeFlat} handling` : ''}</span>
                  <Button disabled={!canInvoice} loading={busy === 'invoice'} onClick={invoice}><Icon name="fileText" size={14} /><span>Create draft invoice</span></Button>
                </div>
              ) : <span className="sk-sub">Billed up to today. Nothing new has built up.</span>}
          </SealSideCard>
          {lot.requiresReefer && (
            <SealSideCard title="Reefer readings">
              <div className="sk-stack sk-gap">
                <span className="sk-sub">Set point {lot.reeferSetpointC ?? 'not set'} °C, ±2 °C allowed</span>
                <div className="sk-row">
                  <Input type="number" step="any" placeholder="°C" value={reading} onChange={e => setReading(e.target.value)} aria-label="Temperature reading in °C" />
                  <Button disabled={!reading} loading={busy === 'reading'} onClick={() => act('reading', () => apiFetch(`/v1/seal/lots/${lot.id}/reefer-readings`, { method: 'POST', body: JSON.stringify({ temperatureC: Number(reading) }) }), () => setReading(''))}>Log</Button>
                </div>
                {readings.length === 0 ? <span className="sk-sub">No readings yet.</span> : (
                  <ul className="sk-readings">
                    {readings.slice(0, 6).map(r => <li key={r.id}><span className="sk-sub">{sealDate(r.recordedAt, true)}</span><span className={r.withinRange ? 'sk-strong' : 'sk-out-of-range'}>{r.temperatureC} °C{!r.withinRange && ' · out of range'}</span></li>)}
                  </ul>
                )}
              </div>
            </SealSideCard>
          )}
          <SealSideCard title="Support">
            <RaiseSealTicketButton customerId={lot.ownerId} defaultSubject={`Warehouse issue: ${lot.description}`}
              contextNote={`Raised from SEAL lot "${lot.description}" (${lot.id}), status ${lot.customsStatus}, owner ${lot.ownerName ?? lot.ownerId}.`} />
          </SealSideCard>
        </>}
      />
    </SealPage>
  );
}
