import { useCallback, useEffect, useState } from 'react';
import { SEAL_LICENCE_AUTHORITIES, sealFacilityInfo } from '@hudumika/types';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Badge } from '../../components/ui/badge.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { SealSection, SealField, SealFormGrid, SealFormActions, SealNote, sealDate } from './SealKit.js';

interface Licence { id: string; authority: string; category: string; licence_number: string | null; issued_on: string | null; expires_on: string | null; conditions: string | null }
type Draft = { authority: string; category: string; licenceNumber: string; issuedOn: string; expiresOn: string; conditions: string };
const EMPTY: Draft = { authority: 'TRA', category: '', licenceNumber: '', issuedOn: '', expiresOn: '', conditions: '' };
const d = (v: string | null) => (v ? String(v).slice(0, 10) : '');

export function licenceState(expiresOn: string | null): { label: string; variant: 'success' | 'warning' | 'error' | 'gray' } {
  if (!expiresOn) return { label: 'No expiry recorded', variant: 'gray' };
  const days = Math.floor((new Date(expiresOn).getTime() - Date.now()) / 86400000);
  if (days < 0) return { label: `Expired ${-days} d ago`, variant: 'error' };
  if (days <= 60) return { label: `Expires in ${days} d`, variant: 'warning' };
  return { label: 'Valid', variant: 'success' };
}

/** The licences a facility holds, one row per authority. An ICD usually holds a customs licence and a dry-port licence. */
export function SealFacilityLicences({ compartmentId, warehouseType }: { compartmentId: string; warehouseType: string }) {
  const [rows, setRows] = useState<Licence[] | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const info = sealFacilityInfo(warehouseType);

  const load = useCallback(() => { apiFetch<Licence[]>(`/v1/seal/compartments/${compartmentId}/licences`).then(setRows).catch(e => { setRows([]); showAlert(e.message); }); }, [compartmentId]);
  useEffect(load, [load]);

  const start = (l?: Licence) => {
    setEditing(l ? l.id : 'new');
    setDraft(l ? { authority: l.authority, category: l.category, licenceNumber: l.licence_number ?? '', issuedOn: d(l.issued_on), expiresOn: d(l.expires_on), conditions: l.conditions ?? '' }
      : { ...EMPTY, category: info.licences.find(x => !rows?.some(r => r.category === x)) ?? '' });
  };
  async function save() {
    if (draft.category.trim().length < 2) { showAlert('Say what the licence is for.'); return; }
    if (draft.issuedOn && draft.expiresOn && draft.expiresOn < draft.issuedOn) { showAlert('The expiry date is before the issue date.'); return; }
    setSaving(true);
    try {
      const body = JSON.stringify({ authority: draft.authority, category: draft.category.trim(), licenceNumber: draft.licenceNumber.trim() || null, issuedOn: draft.issuedOn || null, expiresOn: draft.expiresOn || null, conditions: draft.conditions.trim() || null });
      if (editing === 'new') await apiFetch(`/v1/seal/compartments/${compartmentId}/licences`, { method: 'POST', body });
      else await apiFetch(`/v1/seal/licences/${editing}`, { method: 'PATCH', body });
      setEditing(null); load();
    } catch (e: any) { showAlert(e.message || 'The licence could not be saved.'); } finally { setSaving(false); }
  }
  async function remove(l: Licence) {
    if (!await showConfirm(`Remove the ${l.category} record?`, { variant: 'danger', confirmLabel: 'Remove' })) return;
    try { await apiFetch(`/v1/seal/licences/${l.id}`, { method: 'DELETE' }); load(); } catch (e: any) { showAlert(e.message || 'The licence could not be removed.'); }
  }

  const missing = info.licences.filter(x => !(rows ?? []).some(r => r.category.toLowerCase() === x.toLowerCase()));
  const columns: TableColumn<Licence>[] = [
    { key: 'lic', header: 'Licence', render: l => <span className="sk-stack"><strong>{l.category}</strong>{l.conditions && <span className="sk-sub">{l.conditions}</span>}</span> },
    { key: 'auth', header: 'Issued by', render: l => l.authority },
    { key: 'num', header: 'Number', hideAt: 'sm', render: l => l.licence_number ? <span className="sk-mono">{l.licence_number}</span> : <span className="sk-muted">—</span> },
    { key: 'exp', header: 'Expires', sortable: true, sortValue: l => l.expires_on ?? '9999', render: l => l.expires_on ? sealDate(l.expires_on) : <span className="sk-muted">—</span> },
    { key: 'state', header: 'Status', render: l => { const s = licenceState(l.expires_on); return <Badge variant={s.variant}>{s.label}</Badge>; } },
  ];

  return (
    <SealSection title="Licences" flush description={`A ${info.short} usually holds: ${info.licences.join(' + ')}.`}
      actions={editing === null && <Button onClick={() => start()}><Icon name="plus" size={14} /><span>Add licence</span></Button>}>
      {editing !== null && (
        <div className="sk-section-body sk-form">
          <SealFormGrid columns={3}>
            <SealField label="Issued by" htmlFor="lic-auth">
              <Select value={draft.authority} onValueChange={v => setDraft({ ...draft, authority: v })}><SelectTrigger id="lic-auth" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{SEAL_LICENCE_AUTHORITIES.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent></Select>
            </SealField>
            <SealField label="Licence" htmlFor="lic-cat" required><Input id="lic-cat" value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} placeholder="Customs ICD licence" /></SealField>
            <SealField label="Number" htmlFor="lic-num"><Input id="lic-num" value={draft.licenceNumber} onChange={e => setDraft({ ...draft, licenceNumber: e.target.value })} /></SealField>
            <SealField label="Issued"><DatePicker date={parseDateOnly(draft.issuedOn)} onChange={x => setDraft({ ...draft, issuedOn: toDateOnlyString(x) })} placeholder="Not recorded" triggerClassName="w-full" aria-label="Issued" /></SealField>
            <SealField label="Expires"><DatePicker date={parseDateOnly(draft.expiresOn)} onChange={x => setDraft({ ...draft, expiresOn: toDateOnlyString(x) })} placeholder="Not recorded" triggerClassName="w-full" aria-label="Expires" /></SealField>
            <SealField label="Conditions" htmlFor="lic-cond"><Input id="lic-cond" value={draft.conditions} onChange={e => setDraft({ ...draft, conditions: e.target.value })} placeholder="Approved capacity 1,200 TEU" /></SealField>
          </SealFormGrid>
          <SealFormActions><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button loading={saving} onClick={save}>Save licence</Button></SealFormActions>
        </div>
      )}
      <DataTable columns={columns} rows={rows ?? []} idKey="id" loading={rows === null}
        empty={rows !== null && rows.length === 0 && editing === null} emptyIcon="shield" emptyTitle="No licences recorded" emptyMessage={`Add the ${info.licences.join(' and ')}.`}
        rowActions={l => [{ label: 'Edit', icon: 'edit', onClick: () => start(l) }, { label: 'Remove', icon: 'trash', variant: 'danger', separator: true, onClick: () => remove(l) }]} />
      {rows && rows.length > 0 && missing.length > 0 && <div className="sk-section-body"><SealNote>Not recorded yet: {missing.join(', ')}.</SealNote></div>}
    </SealSection>
  );
}
