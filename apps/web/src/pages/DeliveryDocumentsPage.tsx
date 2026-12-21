import { FinanceDocumentListExport } from '../components/FinanceDocumentListExport.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { detectShippingLine } from '../components/container/shippingLines.js';
import { useFinanceDraft, clearFinanceDrafts, hasFinanceDraft } from '../hooks/useFinanceDraft.js';
import { useFinanceDocumentRoute } from '../hooks/useFinanceDocumentRoute.js';
import { FormPage, FormPageActions } from '../components/FormPage.js';
import { FinanceDocumentActions } from '../components/FinanceDocumentActions.js';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { SectionCard } from '../components/SectionCard.js';
import { Icon } from '../components/Icon.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Badge } from '../components/ui/badge.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Banner } from '../components/ui/alert.js';
import { Combobox } from '../components/ui/combobox.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { apiFetch, apiViewBlob } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { usePageSEO } from '../hooks/usePageSEO.js';
import { getJobs } from './clearanceData.js';
import {
  DocumentDetailShell, DocumentDetailMain, DocumentDetailSidebar,
  DocumentHeaderCard, DocumentActionsCard, DocumentMetaCard, DocumentPartyCard,
  DocumentLineItemsCard, type DocumentAction,
} from '../components/DocumentDetail.js';

/**
 * Delivery Documents — the merge of ClearOS's Release/Delivery Orders
 * (customs gate-pass: container list, carrier, validity window) and
 * FinOps's Delivery Notes (proof-of-delivery: goods table, driver,
 * signatures). See migration 263 / delivery-document.service.ts for the
 * combined data model. Lives in FinOps; ClearOS's ShipmentDetail reaches it
 * by calling the API directly (see LinkedOperationalDocs there).
 */

type DocType = 'RELEASE_ORDER' | 'DELIVERY_ORDER' | 'DELIVERY_NOTE';

interface ContainerLine { number: string; size: '20FT' | '40FT' | '40HC' | 'OTHER'; seal_number?: string; weight_kg?: number; }
interface DocLine { description?: string; qty_ordered?: number; qty_delivered?: number; unit?: string; condition?: string; remarks?: string; }

interface DeliveryDocument {
  id: string; doc_type: DocType; doc_number: string | null; status: string;
  subject_type: 'shipment' | 'adhoc'; subject_id: string | null;
  customer_id: string | null; customer_name: string | null; customer_address: string | null;
  contact_person: string | null; contact_phone: string | null; contact_email: string | null;
  delivery_address: string | null; city: string | null;
  carrier_name: string | null; vessel_voyage: string | null;
  containers: ContainerLine[] | string; valid_from: string | null; valid_until: string | null;
  delivery_date: string | null; driver_name: string | null; vehicle_no: string | null; driver_contact: string | null;
  release_conditions: string | null; discrepancy_notes: string | null;
  lines?: DocLine[];
  created_at: string;
}

const DOC_TYPE_LABEL: Record<DocType, string> = {
  RELEASE_ORDER: 'Release Order', DELIVERY_ORDER: 'Delivery Order', DELIVERY_NOTE: 'Delivery Note',
};
const STATUS_VARIANT: Record<string, 'gray' | 'info' | 'success' | 'warning' | 'error'> = {
  draft: 'gray', issued: 'info', dispatched: 'info', delivered: 'success', used: 'success',
  returned: 'warning', expired: 'warning', cancelled: 'error',
};

const emptyContainer = (): ContainerLine => ({ number: '', size: '40FT', seal_number: '', weight_kg: undefined });
const emptyLine = (): DocLine => ({ description: '', qty_ordered: undefined, qty_delivered: undefined, unit: '', condition: '', remarks: '' });

function parseContainers(c: ContainerLine[] | string): ContainerLine[] {
  if (Array.isArray(c)) return c;
  try { return JSON.parse(c) ?? []; } catch { return []; }
}

function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const emptyForm = {
  docType: 'DELIVERY_ORDER' as DocType,
  customerName: '', customerAddress: '', contactPerson: '', contactPhone: '', contactEmail: '',
  deliveryAddress: '', city: '',
  carrierName: '', vesselVoyage: '', driverName: '', vehicleNo: '', driverContact: '',
  releaseConditions: '', discrepancyNotes: '',
  validFrom: '', validUntil: '', deliveryDate: '',
};

function DeliveryDocumentDetailView({ doc, loading, busy, shipmentLabel, onBack, onIssue, onMarkUsed, onSetStatus, onOpenPdf }: {
  doc: DeliveryDocument;
  loading: boolean;
  busy: boolean;
  shipmentLabel: (id: string | null) => string | null;
  onBack: () => void;
  onIssue: () => void;
  onMarkUsed: () => void;
  onSetStatus: (status: string) => void;
  onOpenPdf: () => void;
}) {
  const isRelease = doc.doc_type !== 'DELIVERY_NOTE';
  const containers = parseContainers(doc.containers);
  const lines = doc.lines ?? [];

  const actionGroups: DocumentAction[][] = [
    [

    ],
    [
      { key: 'issue', label: 'Issue', icon: 'send', loading: busy, loadingLabel: 'Issuing…', hidden: !(isRelease && doc.status === 'draft'), onClick: onIssue },
      { key: 'markUsed', label: 'Mark Used', icon: 'checkCircle', loading: busy, loadingLabel: 'Updating…', hidden: !(isRelease && doc.status === 'issued'), onClick: onMarkUsed },
      { key: 'dispatch', label: 'Dispatch', icon: 'send', loading: busy, loadingLabel: 'Updating…', hidden: !(!isRelease && doc.status === 'draft'), onClick: () => onSetStatus('dispatched') },
      { key: 'delivered', label: 'Mark Delivered', icon: 'checkCircle', loading: busy, loadingLabel: 'Updating…', hidden: !(!isRelease && doc.status === 'dispatched'), onClick: () => onSetStatus('delivered') },
    ],
  ];

  return (
    <DocumentDetailShell backLabel="Delivery Documents" onBack={onBack} docNumber={doc.doc_number ?? 'DRAFT'}>
      <DocumentDetailMain>
        <FinanceDocumentActions kind="delivery_note" id={doc.id} label={doc.doc_number || doc.id} />
        {loading && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Refreshing…</div>}
        <DocumentHeaderCard
          eyebrow={DOC_TYPE_LABEL[doc.doc_type]}
          number={doc.doc_number ?? 'DRAFT'}
          subtitle={doc.customer_name ?? 'No customer name'}
          status={<Badge variant={STATUS_VARIANT[doc.status] ?? 'gray'}>{doc.status}</Badge>}
          meta={doc.subject_type === 'shipment' && doc.subject_id ? (
            <div style={{ marginTop: 4, fontSize: 12.5 }}>
              <Link to={`/clearance/${doc.subject_id}`} style={{ color: 'var(--teal)', fontWeight: 600 }}>
                {shipmentLabel(doc.subject_id) ?? 'View linked shipment'}
              </Link>
            </div>
          ) : undefined}
        />

        {isRelease ? (
          <DocumentLineItemsCard
            title="Containers"
            columns={[
              { key: 'n', header: '#', width: 36, render: (_c, i) => i + 1 },
              {
                key: 'num', header: 'Container Number', render: c => (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontFamily: 'var(--font)' }}>
                    {(detectShippingLine(c.number) || detectShippingLine(doc.carrier_name ?? undefined)) && <CarrierLogo containerNumber={c.number} carrier={doc.carrier_name} size={20} />}
                    <span>{c.number}</span>
                  </span>
                )
              },
              { key: 'size', header: 'Size', render: c => c.size },
              { key: 'seal', header: 'Seal Number', render: c => c.seal_number || '—' },
              { key: 'wt', header: 'Weight (kg)', align: 'right', render: c => c.weight_kg ?? '—' },
            ]}
            rows={containers}
            emptyLabel="No containers on this document."
          />
        ) : (
          <DocumentLineItemsCard
            title="Goods"
            columns={[
              { key: 'n', header: '#', width: 36, render: (_l, i) => i + 1 },
              { key: 'desc', header: 'Description', render: l => l.description || '—' },
              { key: 'sent', header: 'Qty Sent', align: 'right', render: l => l.qty_ordered ?? '—' },
              { key: 'recv', header: 'Qty Received', align: 'right', render: l => l.qty_delivered ?? '—' },
              { key: 'cond', header: 'Condition', render: l => l.condition || '—' },
              { key: 'rem', header: 'Remarks', render: l => l.remarks || '—' },
            ]}
            rows={lines}
            emptyLabel="No goods lines on this document."
          />
        )}

        {(isRelease ? doc.release_conditions : doc.discrepancy_notes) && (
          <SectionCard title={isRelease ? 'Release Conditions' : 'Discrepancy Notes'}>
            <div style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.7, whiteSpace: 'pre-line' }}>
              {isRelease ? doc.release_conditions : doc.discrepancy_notes}
            </div>
          </SectionCard>
        )}
      </DocumentDetailMain>

      <DocumentDetailSidebar>
        <DocumentActionsCard groups={actionGroups} />
        {isRelease ? (
          <DocumentMetaCard rows={[
            ['Carrier', doc.carrier_name ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><CarrierLogo carrier={doc.carrier_name} size={18} /><span>{doc.carrier_name}</span></span> : '—'],
            ['Vessel / Voyage', doc.vessel_voyage || '—'],
            ['Valid From', fmtDate(doc.valid_from)],
            ['Valid Until', fmtDate(doc.valid_until)],
            ['Created', fmtDate(doc.created_at)],
          ]} />
        ) : (
          <DocumentMetaCard rows={[
            ['Driver / Agent', doc.driver_name || '—'],
            ['Vehicle No.', doc.vehicle_no || '—'],
            ['Driver Contact', doc.driver_contact || '—'],
            ['Delivery Date', fmtDate(doc.delivery_date)],
            ['Created', fmtDate(doc.created_at)],
          ]} />
        )}
        <DocumentPartyCard
          title={isRelease ? 'Consignee' : 'Delivery To'}
          name={doc.customer_name || 'No customer name'}
          company={doc.contact_person}
          avatarKind="customers"
          avatarId={doc.customer_id}
          email={doc.contact_email}
          phone={doc.contact_phone}
        />
      </DocumentDetailSidebar>
    </DocumentDetailShell>
  );
}

export function DeliveryDocumentsPage() {
  const isMobile = useIsMobile();
  const documentRoute = useFinanceDocumentRoute("delivery-documents");
  usePageSEO('Delivery Documents', "Release orders, delivery orders and delivery notes — one combined document, container list or goods table, real PDF, linked to the shipment they're for.");
  const [urlParams] = useSearchParams();
  const shipmentFilter = urlParams.get('shipment');

  const [rows, setRows] = useState<DeliveryDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useFinanceDraft('form', emptyForm);
  const [containers, setContainers] = useFinanceDraft<ContainerLine[]>('containers', [emptyContainer()]);
  const [lines, setLines] = useFinanceDraft<DocLine[]>('lines', [emptyLine()]);
  const [selectedJobId, setSelectedJobId] = useFinanceDraft('selectedJobId', shipmentFilter || '');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<DeliveryDocument | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [ddStats, setDdStats] = useState<{
    total: number; inProgress: number; completed: number;
    shipmentLinked: number; shipmentLinkedPct: number;
  } | null>(null);
  const fetchStats = useCallback(() => { apiFetch('/v1/delivery-documents/stats').then(setDdStats).catch(() => { }); }, []);

  const jobs = getJobs();
  const shipmentLabel = (id: string | null) => {
    if (!id) return null;
    const job = jobs.find(j => j.id === id);
    return job ? `${job.bl ? `${job.bl} — ` : ''}${job.customer}` : id;
  };

  const load = useCallback(() => {
    setLoading(true);
    apiFetch(shipmentFilter ? `/v1/delivery-documents?shipment_id=${shipmentFilter}` : '/v1/delivery-documents')
      .then((res: any) => setRows(Array.isArray(res) ? res : []))
      .catch((err: any) => showAlert(err?.message || 'Could not load delivery documents.', { variant: 'error' }))
      .finally(() => setLoading(false));
  }, [shipmentFilter]);
  useEffect(() => { load(); fetchStats(); }, [load, fetchStats]);
  useEffect(() => { if (shipmentFilter) setShowForm(true); }, [shipmentFilter]);

  const resetForm = () => {
    setForm(emptyForm); setContainers([emptyContainer()]); setLines([emptyLine()]);
    setSelectedJobId(shipmentFilter || ''); setError(null);
  };

  const pickJob = (jobId: string) => {
    setSelectedJobId(jobId);
    const job = jobs.find(j => j.id === jobId);
    if (job) setForm(p => ({ ...p, customerName: p.customerName || job.customer }));
  };

  const isReleaseType = form.docType === 'RELEASE_ORDER' || form.docType === 'DELIVERY_ORDER';

  const submit = async () => {
    if (!form.customerName.trim()) { setError('Customer / consignee name is required.'); return; }
    setSaving(true);
    setError(null);
    try {
      const created = await apiFetch('/v1/delivery-documents', {
        method: 'POST',
        body: JSON.stringify({
          docType: form.docType,
          subjectType: selectedJobId ? 'shipment' : 'adhoc',
          subjectId: selectedJobId || undefined,
          customerName: form.customerName.trim(),
          customerAddress: form.customerAddress.trim() || undefined,
          contactPerson: form.contactPerson.trim() || undefined,
          contactPhone: form.contactPhone.trim() || undefined,
          contactEmail: form.contactEmail.trim() || undefined,
          ...(isReleaseType ? {
            containers: containers.filter(c => c.number.trim()).map(c => ({ ...c, weight_kg: c.weight_kg || undefined })),
            carrierName: form.carrierName.trim() || undefined,
            vesselVoyage: form.vesselVoyage.trim() || undefined,
            releaseConditions: form.releaseConditions.trim() || undefined,
            validFrom: form.validFrom || undefined,
            validUntil: form.validUntil || undefined,
          } : {
            deliveryAddress: form.deliveryAddress.trim() || undefined,
            city: form.city.trim() || undefined,
            driverName: form.driverName.trim() || undefined,
            vehicleNo: form.vehicleNo.trim() || undefined,
            driverContact: form.driverContact.trim() || undefined,
            discrepancyNotes: form.discrepancyNotes.trim() || undefined,
            deliveryDate: form.deliveryDate || undefined,
            lines: lines.filter(l => l.description?.trim()),
          }),
        }),
      });
      clearFinanceDrafts(); resetForm();
      setShowForm(false);
      load(); documentRoute.open('detail', created.id);
    } catch (err: any) {
      setError(err.message || 'Failed to save document');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = (id: string, syncRoute = true) => {
    if (syncRoute) documentRoute.open('detail', id);
    setDetailLoading(true);
    apiFetch(`/v1/delivery-documents/${id}`)
      .then((doc: any) => setSelected(doc))
      .catch(() => showAlert('Could not open this document.', { variant: 'error' }))
      .finally(() => setDetailLoading(false));
  };
  useEffect(() => { if (documentRoute.mode === 'new') { setSelected(null); setShowForm(true); } else if (documentRoute.id) { setShowForm(false); openDetail(documentRoute.id, false); } else { setSelected(null); setShowForm(false); } }, [documentRoute.path]);
  const refreshDetail = (id: string) => { if (selected?.id === id) openDetail(id); };

  const issue = async (id: string) => {
    setBusyId(id);
    try { await apiFetch(`/v1/delivery-documents/${id}/issue`, { method: 'PATCH' }); load(); refreshDetail(id); }
    catch (err: any) { showAlert(err.message || 'Could not issue.', { variant: 'error' }); }
    finally { setBusyId(null); }
  };
  const markUsed = async (id: string) => {
    const ok = await showConfirm('Mark this order as used? This records that the gate pass has been redeemed.', { confirmLabel: 'Mark used' });
    if (!ok) return;
    setBusyId(id);
    try { await apiFetch(`/v1/delivery-documents/${id}/mark-used`, { method: 'PATCH' }); load(); refreshDetail(id); }
    catch (err: any) { showAlert(err.message || 'Could not mark as used.', { variant: 'error' }); }
    finally { setBusyId(null); }
  };
  const setStatus = async (id: string, status: string) => {
    setBusyId(id);
    try { await apiFetch(`/v1/delivery-documents/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); load(); refreshDetail(id); }
    catch (err: any) { showAlert(err.message || 'Could not update status.', { variant: 'error' }); }
    finally { setBusyId(null); }
  };
  const openPdf = (id: string) => {
    const tab = window.open(`/finance/documents/delivery_note/${id}/preview`, '_blank'); if (tab) tab.opener = null; else showAlert('Open the delivery document and select Preview PDF, or allow pop-ups.', { variant: 'error' });
  };

  const formContent = (
    <SectionCard title="New document" collapsible={false}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 16, marginBottom: 16 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Document type *</label>
          <Select value={form.docType} onValueChange={v => setForm(p => ({ ...p, docType: v as DocType }))}>
            <SelectTrigger className="input-field" style={{ width: '100%' }}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="DELIVERY_ORDER">Delivery Order</SelectItem>
              <SelectItem value="RELEASE_ORDER">Release Order</SelectItem>
              <SelectItem value="DELIVERY_NOTE">Delivery Note</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Shipment (optional)</label>
          <Combobox
            options={jobs.map(j => ({ value: j.id, label: `${j.bl ? `BL: ${j.bl} — ` : ''}${j.customer} (${j.title})` }))}
            value={selectedJobId} onChange={pickJob} placeholder="Not linked to a shipment"
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Customer / Consignee *</label>
          <Input aria-label="Customer / Consignee" value={form.customerName} onChange={e => setForm(p => ({ ...p, customerName: e.target.value }))} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Address</label>
          <Input aria-label="Address" value={form.customerAddress} onChange={e => setForm(p => ({ ...p, customerAddress: e.target.value }))} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Contact person</label>
          <Input aria-label="Contact person" value={form.contactPerson} onChange={e => setForm(p => ({ ...p, contactPerson: e.target.value }))} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Contact phone</label>
          <Input aria-label="Contact phone" value={form.contactPhone} onChange={e => setForm(p => ({ ...p, contactPhone: e.target.value }))} />
        </div>
      </div>

      {isReleaseType ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 16, marginBottom: 16 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Carrier</label>
              <Input aria-label="Carrier" value={form.carrierName} onChange={e => setForm(p => ({ ...p, carrierName: e.target.value }))} />
              {detectShippingLine(form.carrierName) && (
                <div style={{ marginTop: 6 }}>
                  <CarrierLogo carrier={form.carrierName} size="xs" variant="badge" />
                </div>
              )}
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Vessel / Voyage</label>
              <Input aria-label="Vessel / Voyage" value={form.vesselVoyage} onChange={e => setForm(p => ({ ...p, vesselVoyage: e.target.value }))} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Valid from</label>
              <DatePicker date={parseDateOnly(form.validFrom)} onChange={d => setForm(p => ({ ...p, validFrom: toDateOnlyString(d) }))} aria-label="Valid from" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Valid until</label>
              <DatePicker date={parseDateOnly(form.validUntil)} onChange={d => setForm(p => ({ ...p, validUntil: toDateOnlyString(d) }))} aria-label="Valid until" />
            </div>
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)' }}>Containers</label>
              <Button size="xs" variant="outline" onClick={() => setContainers(p => [...p, emptyContainer()])}>Add container</Button>
            </div>
            {containers.map((c, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.5fr 1fr 1fr 1fr auto', gap: 8, marginBottom: 8 }}>
                <Input placeholder="Container number" value={c.number} onChange={e => setContainers(p => p.map((x, j) => j === i ? { ...x, number: e.target.value.toUpperCase() } : x))} />
                <Select value={c.size} onValueChange={v => setContainers(p => p.map((x, j) => j === i ? { ...x, size: v as any } : x))}>
                  <SelectTrigger className="input-field"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="20FT">20FT</SelectItem>
                    <SelectItem value="40FT">40FT</SelectItem>
                    <SelectItem value="40HC">40HC</SelectItem>
                    <SelectItem value="OTHER">Other</SelectItem>
                  </SelectContent>
                </Select>
                <Input placeholder="Seal number" value={c.seal_number || ''} onChange={e => setContainers(p => p.map((x, j) => j === i ? { ...x, seal_number: e.target.value } : x))} />
                <Input type="number" placeholder="Weight (kg)" value={c.weight_kg ?? ''} onChange={e => setContainers(p => p.map((x, j) => j === i ? { ...x, weight_kg: e.target.value ? Number(e.target.value) : undefined } : x))} />
                {containers.length > 1 && (
                  <Button size="icon" variant="ghost" aria-label={`Remove container ${i + 1}`} onClick={() => setContainers(p => p.filter((_, j) => j !== i))}><Icon name="close" size={14} /></Button>
                )}
              </div>
            ))}
          </div>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Release conditions</label>
            <Textarea value={form.releaseConditions} onChange={e => setForm(p => ({ ...p, releaseConditions: e.target.value }))} rows={2} placeholder="e.g. Subject to payment of outstanding demurrage." aria-label="Release conditions" />
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 16, marginBottom: 16 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Delivery address</label>
              <Input value={form.deliveryAddress} onChange={e => setForm(p => ({ ...p, deliveryAddress: e.target.value }))} aria-label="Delivery address" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>City</label>
              <Input value={form.city} onChange={e => setForm(p => ({ ...p, city: e.target.value }))} aria-label="City" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Driver name</label>
              <Input value={form.driverName} onChange={e => setForm(p => ({ ...p, driverName: e.target.value }))} aria-label="Driver name" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Vehicle no.</label>
              <Input value={form.vehicleNo} onChange={e => setForm(p => ({ ...p, vehicleNo: e.target.value }))} aria-label="Vehicle no." />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Delivery date</label>
              <DatePicker date={parseDateOnly(form.deliveryDate)} onChange={d => setForm(p => ({ ...p, deliveryDate: toDateOnlyString(d) }))} aria-label="Delivery date" />
            </div>
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink2)' }}>Goods</label>
              <Button size="xs" variant="outline" onClick={() => setLines(p => [...p, emptyLine()])}>Add line</Button>
            </div>
            <div className="mb-3"><FinanceCatalogPicker onSelect={product => setLines(previous => [...previous.filter(line => line.description?.trim()), { description: [`${product.name} (${product.unit})`, product.billing_description].filter(Boolean).join('\n'), qty_ordered: 1 }])} /></div>
            {lines.map((l, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2fr 1fr 1fr 1fr auto', gap: 8, marginBottom: 8 }}>
                <Input placeholder="Description" value={l.description || ''} onChange={e => setLines(p => p.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} />
                <Input type="number" placeholder="Qty sent" value={l.qty_ordered ?? ''} onChange={e => setLines(p => p.map((x, j) => j === i ? { ...x, qty_ordered: e.target.value ? Number(e.target.value) : undefined } : x))} />
                <Input type="number" placeholder="Qty received" value={l.qty_delivered ?? ''} onChange={e => setLines(p => p.map((x, j) => j === i ? { ...x, qty_delivered: e.target.value ? Number(e.target.value) : undefined } : x))} />
                <Input placeholder="Condition" value={l.condition || ''} onChange={e => setLines(p => p.map((x, j) => j === i ? { ...x, condition: e.target.value } : x))} />
                {lines.length > 1 && (
                  <Button size="icon" variant="ghost" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(p => p.filter((_, j) => j !== i))}><Icon name="close" size={14} /></Button>
                )}
              </div>
            ))}
          </div>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Discrepancy notes</label>
            <Textarea value={form.discrepancyNotes} onChange={e => setForm(p => ({ ...p, discrepancyNotes: e.target.value }))} rows={2} placeholder="Describe any discrepancies, damages or missing items…" aria-label="Discrepancy notes" />
          </div>
        </>
      )}

      {error && <Banner variant="error" className="mb-3">{error}</Banner>}

    </SectionCard>
  );
  if (showForm) return <FormPage title="New delivery document" subtitle="Create a delivery note, release order or delivery order." onCancel={() => documentRoute.open('list')} actions={<FormPageActions onCancel={() => documentRoute.open('list')} onSave={submit} saving={saving} saveLabel="Save draft" />}>{formContent}</FormPage>;

  if (selected) {
    return (
      <DeliveryDocumentDetailView
        doc={selected}
        loading={detailLoading}
        busy={busyId === selected.id}
        shipmentLabel={shipmentLabel}
        onBack={() => documentRoute.open('list')}
        onIssue={() => issue(selected.id)}
        onMarkUsed={() => markUsed(selected.id)}
        onSetStatus={(s) => setStatus(selected.id, s)}
        onOpenPdf={() => openPdf(selected.id)}
      />
    );
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <FinanceDocumentListExport kind="delivery_note" />
      <PageHeader
        crumbs={['FINANCE', 'DELIVERY DOCUMENTS']}
        titlePlain="Delivery"
        titleEm="documents"
        subtitle="Release orders, delivery orders and delivery notes — linked to shipments and logistics cases."
      />

      <MetricsRow cards={[
        {
          emphasis: 'primary', title: 'TOTAL DOCUMENTS', value: String(ddStats?.total ?? rows.length), loading: !ddStats,
          barHighlight: 'var(--teal)',
        },
        {
          title: 'IN PROGRESS', value: String(ddStats?.inProgress ?? rows.filter(r => ['draft', 'issued', 'dispatched'].includes(r.status)).length), loading: !ddStats,
          barHighlight: 'var(--gold)',
        },
        {
          title: 'COMPLETED', value: String(ddStats?.completed ?? rows.filter(r => ['delivered', 'used'].includes(r.status)).length), loading: !ddStats,
          barHighlight: 'var(--green)',
        },
        {
          title: 'SHIPMENT LINKED', value: `${ddStats?.shipmentLinkedPct ?? 0}%`, loading: !ddStats,
          sub1Label: 'LINKED', sub1Value: String(ddStats?.shipmentLinked ?? 0),
          sub2Label: 'TOTAL', sub2Value: String(ddStats?.total ?? rows.length), barHighlight: 'var(--blue)',
        },
      ]} />

      <div style={{ padding: '16px 0', display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" onClick={() => { resetForm(); documentRoute.open('new'); }}
          style={{ padding: 'var(--ds-btn-py) 16px', background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))', border: 'none', borderRadius: 'var(--r)', fontSize: "var(--text-base)", fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 7, fontFamily: 'var(--font)', whiteSpace: 'nowrap', minHeight: 'var(--ctl-h)', boxSizing: 'border-box', lineHeight: 1.25 }} data-ui-native-button="">
          <Icon name={showForm ? 'x' : 'plus'} size={14} color="hsl(var(--primary-foreground))" /> {showForm ? 'Cancel' : 'New Document'}
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {shipmentFilter && (
          <Banner variant="brand" icon="package" action={<Link to="/finance/delivery-documents" style={{ color: 'var(--teal)', fontWeight: 600, fontSize: 12 }}>View all documents</Link>}>
            Showing documents for shipment <strong>{shipmentLabel(shipmentFilter) ?? shipmentFilter}</strong>.
          </Banner>
        )}

        {showForm && formContent}

        <SectionCard title="Documents" padded={false} collapsible={false}>
          {loading ? (
            <SectionLoading />
          ) : rows.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--ink3)' }}>No delivery documents yet.</div>
          ) : (
            <div className="rtbl-wrap"><table className="rtbl" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Type', 'Customer', 'Shipment', 'Detail', 'Status', ''].map(h => (
                    <th key={h} style={{ padding: '10px 16px', textAlign: 'left', fontSize: 10.5, fontWeight: 700, color: 'var(--ink3)', background: 'var(--bg)', borderBottom: '1px solid var(--border)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const cs = parseContainers(row.containers);
                  const isRelease = row.doc_type !== 'DELIVERY_NOTE';
                  return (
                    <tr key={row.id} onClick={() => documentRoute.open('detail', row.id)} tabIndex={0} role="button"
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(row.id); } }}
                      style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
                      <td style={{ padding: '12px 16px', fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                        {DOC_TYPE_LABEL[row.doc_type]}
                        {row.doc_number && <div style={{ fontSize: 11, color: 'var(--ink3)', fontWeight: 400 }}><Link to={`/finance/delivery-documents/${row.id}`} onClick={e => e.stopPropagation()}>{row.doc_number}</Link></div>}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: 12.5, color: 'var(--ink2)' }}>{row.customer_name || '—'}</td>
                      <td style={{ padding: '12px 16px', fontSize: 12.5 }} onClick={e => e.stopPropagation()}>
                        {row.subject_type === 'shipment' && row.subject_id
                          ? <Link to={`/clearance/${row.subject_id}`} style={{ color: 'var(--teal)', fontWeight: 600 }}>{shipmentLabel(row.subject_id) ?? 'View shipment'}</Link>
                          : <span style={{ color: 'var(--ink3)' }}>—</span>}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--ink3)' }}>
                        {isRelease
                          ? `${cs.length} container${cs.length === 1 ? '' : 's'}`
                          : (row.driver_name || row.vehicle_no ? `${row.driver_name || ''}${row.vehicle_no ? ` · ${row.vehicle_no}` : ''}` : '—')}
                      </td>
                      <td style={{ padding: '12px 16px' }}><Badge variant={STATUS_VARIANT[row.status] ?? 'gray'}>{row.status}</Badge></td>
                      <td style={{ padding: '12px 16px', textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          {isRelease && row.status === 'draft' && <Button size="xs" disabled={busyId === row.id} onClick={() => issue(row.id)}>Issue</Button>}
                          {isRelease && row.status === 'issued' && <Button size="xs" variant="outline" disabled={busyId === row.id} onClick={() => markUsed(row.id)}>Mark used</Button>}
                          {!isRelease && row.status === 'draft' && <Button size="xs" disabled={busyId === row.id} onClick={() => setStatus(row.id, 'dispatched')}>Dispatch</Button>}
                          {!isRelease && row.status === 'dispatched' && <Button size="xs" variant="outline" disabled={busyId === row.id} onClick={() => setStatus(row.id, 'delivered')}>Mark delivered</Button>}
                          <Button size="xs" variant="outline" onClick={() => openPdf(row.id)}>PDF</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
import { FinanceCatalogPicker } from '../components/FinanceCatalogPicker.js';
