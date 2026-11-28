import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select.js';
import { DataTable, type TableColumn, type RowAction } from './ui/DataTable.js';
import { apiFetch, apiViewBlob } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { showConfirm } from '../lib/confirm.js';
import { SealSection, SealNote, sealDate } from '../pages/seal/SealKit.js';

interface SealDoc { id: string; doc_type: string; filename: string; size_bytes: number | null; status: string; notes: string | null; created_at: string }

const DOC_TYPE_LABELS: Record<string, string> = {
  bill_of_lading: 'Bill of lading', commercial_invoice: 'Commercial invoice', packing_list: 'Packing list',
  certificate_of_origin: 'Certificate of origin', import_permit: 'Import permit',
  phytosanitary_certificate: 'Phytosanitary certificate', warehousing_entry: 'Warehousing entry',
  customs_declaration: 'Customs declaration', examination_report: 'Examination report',
  stock_account_report: 'Stock account report', other: 'Other',
};
const STATUS: Record<string, { label: string; variant: 'success' | 'error' | 'gray' }> = {
  VERIFIED: { label: 'Verified', variant: 'success' }, REJECTED: { label: 'Rejected', variant: 'error' }, UPLOADED: { label: 'To check', variant: 'gray' },
};
const size = (b: number | null) => !b ? '' : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

/**
 * The documents filed against one lot, shipment, container, declaration or facility.
 * Uploads for a lot, shipment or container are also copied into the owner's Drive
 * folder; a declaration or facility has no customer owner, so it has no folder.
 */
export function SealDocumentPanel({ entityType, entityId }: { entityType: 'lot' | 'consignment' | 'container' | 'customs_entry' | 'compartment'; entityId: string }) {
  const [docs, setDocs] = useState<SealDoc[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [docType, setDocType] = useState('other');
  const [uploading, setUploading] = useState(false);
  const [resolvingFolder, setResolvingFolder] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cloudLinked = entityType === 'lot' || entityType === 'consignment' || entityType === 'container';

  const load = useCallback(() => {
    apiFetch<SealDoc[]>(`/v1/seal/documents?entity_type=${entityType}&entity_id=${entityId}`).then(r => { setDocs(r); setLoadError(null); }).catch(e => { setDocs([]); setLoadError(e.message); });
  }, [entityType, entityId]);
  useEffect(load, [load]);

  async function openCloudFolder() {
    setResolvingFolder(true);
    try {
      const folder = await apiFetch<any>(`/v1/files/seal-folder/${entityType}/${entityId}`);
      const qs = new URLSearchParams({ drive: folder.drive_id, folder: folder.id, name: folder.name });
      if (folder.parent) { qs.set('parentId', folder.parent.id); qs.set('parentName', folder.parent.name); }
      window.open(`/cloud?${qs.toString()}`, '_blank', 'noopener');
    } catch (err: any) { showAlert(err.message || "This record's Drive folder could not be opened."); } finally { setResolvingFolder(false); }
  }
  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('entityType', entityType); fd.append('entityId', entityId); fd.append('docType', docType); fd.append('file', file);
      await apiFetch('/v1/seal/documents/upload', { method: 'POST', body: fd });
      load();
    } catch (err: any) { showAlert(err.message || 'The upload failed.'); } finally { setUploading(false); }
  }
  async function setStatus(d: SealDoc, status: 'VERIFIED' | 'REJECTED') {
    try { await apiFetch(`/v1/seal/documents/${d.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); load(); } catch (err: any) { showAlert(err.message || 'The document could not be updated.'); }
  }
  async function remove(d: SealDoc) {
    if (!await showConfirm(`Delete ${d.filename}?`, { variant: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiFetch(`/v1/seal/documents/${d.id}`, { method: 'DELETE' }); load(); } catch (err: any) { showAlert(err.message || 'The document could not be deleted.'); }
  }
  async function open(d: SealDoc) {
    try { await apiViewBlob(`/v1/seal/documents/${d.id}/download`); } catch (err: any) { showAlert(err.message || 'The document could not be opened.'); }
  }

  const columns: TableColumn<SealDoc>[] = [
    { key: 'file', header: 'Document', render: d => (
      <span className="sk-row"><Icon name="fileText" size={16} className="sk-muted" />
        <span className="sk-stack"><strong className="sk-ellipsis">{d.filename}</strong><span className="sk-sub">{DOC_TYPE_LABELS[d.doc_type] ?? d.doc_type}{d.size_bytes ? ` · ${size(d.size_bytes)}` : ''}</span></span>
      </span>) },
    { key: 'date', header: 'Added', hideAt: 'sm', sortable: true, sortValue: d => d.created_at, render: d => sealDate(d.created_at) },
    { key: 'status', header: 'Status', render: d => { const s = STATUS[d.status] ?? { label: d.status, variant: 'gray' as const }; return <Badge variant={s.variant}>{s.label}</Badge>; } },
  ];

  return (
    <SealSection title="Documents" flush
      actions={<>
        {cloudLinked && <Button variant="outline" loading={resolvingFolder} onClick={openCloudFolder}><Icon name="externalLink" size={14} /><span>Drive folder</span></Button>}
        <div className="sk-select-md">
          <Select value={docType} onValueChange={setDocType}><SelectTrigger className="w-full" aria-label="Document type"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(DOC_TYPE_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
        </div>
        <Button loading={uploading} loadingText="Uploading…" onClick={() => fileRef.current?.click()}><Icon name="upload" size={14} /><span>Upload</span></Button>
        <input ref={fileRef} type="file" hidden onChange={handleUpload} aria-label="Choose a file to upload" />
      </>}>
      {loadError && <div className="sk-section-body"><SealNote tone="error">{loadError}</SealNote></div>}
      <DataTable columns={columns} rows={docs ?? []} idKey="id" loading={docs === null} compact defaultSortKey="date" defaultSortDir="desc"
        empty={docs !== null && docs.length === 0} emptyIcon="fileText" emptyTitle="No documents yet"
        emptyMessage={cloudLinked ? 'Choose a type and upload. A copy goes to the owner’s Drive folder.' : 'Choose a type and upload.'}
        onRowClick={open}
        rowActions={(d): RowAction<SealDoc>[] => [
          { label: 'Open', icon: 'eye', onClick: () => open(d) },
          ...(d.status === 'UPLOADED' ? [{ label: 'Mark verified', icon: 'checkCircle' as const, onClick: () => setStatus(d, 'VERIFIED') }, { label: 'Reject', icon: 'xCircle' as const, onClick: () => setStatus(d, 'REJECTED') }] : []),
          { label: 'Delete', icon: 'trash', variant: 'danger' as const, separator: true, onClick: () => remove(d) },
        ]} />
    </SealSection>
  );
}
