import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../components/ui/dropdown-menu.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { formatDate } from '../../lib/tenantLocale.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import {
  DEMO_ANGA_LOCATIONS,
  DEMO_ANGA_PARTS,
  DEMO_ANGA_RECEIPTS,
  DEMO_ANGA_SUPPLIERS,
} from './demoData.js';

interface Receipt { id: string; supplier_id: string | null; po_reference: string | null; received_at: string; lines?: ReceiptLine[] }
interface ReceiptLine { id: string; stock_unit_id: string; inspection_outcome: string; inspected_at: string | null; serial: string | null; condition: string; availability: string; pn: string }
interface Part { id: string; pn: string }
interface Supplier { id: string; name: string }
interface Location { id: string; warehouse: string; zone: string | null; rack: string | null; shelf: string | null; bin: string | null }
interface DraftLine { part_id: string; serial: string }

const OUTCOME_BADGE: Record<string, 'gray' | 'success' | 'warning' | 'error'> = { pending: 'gray', accepted: 'success', quarantined: 'warning', rejected: 'error' };

export function GerejiAngaGoodsReceipts() {
  const [rows, setRows] = useState<Receipt[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [inspectDialog, setInspectDialog] = useState<{ receiptId: string; lineId: string } | null>(null);
  const [outcome, setOutcome] = useState<'accepted' | 'quarantined' | 'rejected'>('accepted');

  const [supplierId, setSupplierId] = useState('');
  const [poReference, setPoReference] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([{ part_id: '', serial: '' }]);

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/anga/goods-receipts').catch(() => ({ receipts: [] })),
      apiFetch('/v1/gereji/anga/parts').catch(() => ({ parts: [] })),
      apiFetch('/v1/gereji/anga/suppliers').catch(() => ({ suppliers: [] })),
      apiFetch('/v1/gereji/anga/locations').catch(() => ({ locations: [] })),
    ]).then(([r, p, s, l]) => {
      const liveRec: Receipt[] = r.receipts ?? [];
      const liveParts: Part[] = p.parts ?? [];
      const liveSup: Supplier[] = s.suppliers ?? [];
      const liveLoc: Location[] = l.locations ?? [];
      if (liveRec.length > 0) {
        setIsDemo(false);
        setRows(liveRec);
        setParts(liveParts);
        setSuppliers(liveSup);
        setLocations(liveLoc);
      } else {
        setIsDemo(true);
        setRows(DEMO_ANGA_RECEIPTS);
        setParts(liveParts.length > 0 ? liveParts : DEMO_ANGA_PARTS);
        setSuppliers(liveSup.length > 0 ? liveSup : DEMO_ANGA_SUPPLIERS);
        setLocations(liveLoc.length > 0 ? liveLoc : DEMO_ANGA_LOCATIONS);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetForm() { setSupplierId(''); setPoReference(''); setDraftLines([{ part_id: '', serial: '' }]); }

  async function create() {
    if (draftLines.some((l) => !l.part_id)) { showAlert('Select a part for every line.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: supplierId || undefined, po_reference: poReference.trim() || undefined,
          lines: draftLines.map((l) => ({ part_id: l.part_id, serial: l.serial.trim() || undefined })),
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create receipt.'); }
    finally { setSaving(false); }
  }

  async function expand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setLines(found?.lines ?? []);
      return;
    }
    const d = await apiFetch(`/v1/gereji/anga/goods-receipts/${id}`).catch(() => ({ lines: [] }));
    setLines(d.lines ?? []);
  }

  async function inspect() {
    if (!inspectDialog) return;
    if (isDemo) {
      setLines((prev) => prev.map((l) => (l.id === inspectDialog.lineId ? {
        ...l,
        inspection_outcome: outcome,
        condition: outcome === 'accepted' ? 'SV' : l.condition,
        availability: outcome === 'accepted' ? 'AVAILABLE' : 'QUARANTINE',
      } : l)));
      setInspectDialog(null);
      showAlert(`Demo line marked ${outcome}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/goods-receipts/${inspectDialog.receiptId}/lines/${inspectDialog.lineId}/inspect`, {
        method: 'POST', body: JSON.stringify({ outcome }),
      });
      setInspectDialog(null);
      const d = await apiFetch(`/v1/gereji/anga/goods-receipts/${inspectDialog.receiptId}`);
      setLines(d.lines ?? []);
    } catch (e: any) { showAlert(e.message || 'Inspection failed.'); }
  }

  async function putaway(receiptId: string, lineId: string, locationId: string) {
    if (isDemo) {
      showAlert('Demo preview: unit assigned to warehouse bin.', { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/goods-receipts/${receiptId}/lines/${lineId}/putaway`, {
        method: 'POST', body: JSON.stringify({ location_id: locationId }),
      });
      showAlert('Unit placed in bin.', { variant: 'success' });
    } catch (e: any) { showAlert(e.message || 'Putaway failed.'); }
  }

  const allDemoLines = rows.flatMap((r) => r.lines ?? []);
  const pendingLines = allDemoLines.filter((l) => l.inspection_outcome === 'pending').length;
  const acceptedLines = allDemoLines.filter((l) => l.inspection_outcome === 'accepted').length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Goods"
        titleEm="receipts"
        subtitle="Receiving intake — automatic quarantine on arrival, QA inspection disposition and bin putaway."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> Receive Shipment</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="goods receipts & receiving inspections" />

      <GerejiKpiGrid
        items={[
          { label: 'Goods Receipts', value: rows.length, icon: 'package', tone: 'teal', sub: 'Inbound PO deliveries', delta: 'Logged', deltaTone: 'neutral' },
          { label: 'Pending QA Inspection', value: isDemo ? pendingLines : 'Expand row', icon: 'clock', tone: 'gold', sub: 'Held in QUARANTINE', delta: pendingLines > 0 ? 'Inspect' : 'Clear', deltaTone: pendingLines > 0 ? 'warn' : 'pos' },
          { label: 'Accepted to Stock', value: isDemo ? acceptedLines : 'Live', icon: 'checkCircle', tone: 'green', sub: 'Cleared as SV / AVAILABLE', delta: 'Airworthy', deltaTone: 'pos' },
          { label: 'Putaway Locations', value: locations.length, icon: 'mapPin', tone: 'blue', sub: 'Active storage bins', delta: 'Ready', deltaTone: 'neutral' },
        ]}
      />

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {rows.length === 0 ? (
            <GerejiEmptyState
              icon="package"
              title="No goods receipts yet"
              description="Record an inbound supplier shipment to auto-create quarantined stock units for QA inspection."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> Receive Shipment</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['PO Reference', 'Supplier', 'Received', 'Lines'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const sup = suppliers.find((s) => s.id === r.supplier_id);
                    return (
                      <React.Fragment key={r.id}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => expand(r.id)}>
                          <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{r.po_reference ?? r.id.slice(0, 8)}</td>
                          <td style={TD}>
                            {sup ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <CompanyAvatar name={sup.name} size={24} />
                                <span style={{ fontWeight: 500 }}>{sup.name}</span>
                              </div>
                            ) : <span style={{ color: 'var(--ink3)' }}>—</span>}
                          </td>
                          <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.received_at)}</td>
                          <td style={TD}>
                            <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); expand(r.id); }}>
                              {expanded === r.id ? 'Hide lines' : `Inspect lines${r.lines ? ` (${r.lines.length})` : ''}`}
                            </Button>
                          </td>
                        </tr>
                        {expanded === r.id && (
                          <tr>
                            <td colSpan={4} style={{ padding: 0 }}>
                              <div className="g-expand-box">
                                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                  Receiving Inspection &amp; Bin Putaway
                                </div>
                                <table className="g-table" style={{ background: 'var(--card, #fff)', borderRadius: 'var(--r-sm)', overflow: 'hidden', border: '1px solid var(--border)' }}>
                                  <thead>
                                    <tr>
                                      {['PN', 'Serial / Lot', 'Condition', 'Availability', 'Inspection', 'Actions'].map((h) => (
                                        <th key={h} style={{ ...TH, fontSize: 10.5, padding: '8px 12px' }}>{h}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {lines.map((l) => (
                                      <tr key={l.id}>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', fontWeight: 600 }} className="g-mono">{l.pn}</td>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', color: 'var(--ink3)' }} className="g-mono">{l.serial ?? '—'}</td>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)' }}><Badge variant="gray">{l.condition}</Badge></td>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)' }}><Badge variant={l.availability === 'AVAILABLE' ? 'success' : 'warning'}>{l.availability}</Badge></td>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)' }}><Badge variant={OUTCOME_BADGE[l.inspection_outcome] ?? 'gray'}>{l.inspection_outcome}</Badge></td>
                                        <td style={{ padding: '9px 12px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 6 }}>
                                          {l.inspection_outcome === 'pending' && (
                                            <Button size="sm" variant="outline" onClick={() => setInspectDialog({ receiptId: r.id, lineId: l.id })}>Inspect</Button>
                                          )}
                                          {locations.length > 0 && (
                                            <DropdownMenu>
                                              <DropdownMenuTrigger asChild><Button size="sm" variant="ghost">Putaway</Button></DropdownMenuTrigger>
                                              <DropdownMenuContent align="end">
                                                {locations.map((loc) => (
                                                  <DropdownMenuItem key={loc.id} onClick={() => putaway(r.id, l.id, loc.id)}>
                                                    {loc.warehouse} {[loc.zone, loc.rack, loc.bin].filter(Boolean).join('-')}
                                                  </DropdownMenuItem>
                                                ))}
                                              </DropdownMenuContent>
                                            </DropdownMenu>
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>Receive inbound shipment</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Supplier</label>
                  <Select value={supplierId} onValueChange={setSupplierId}>
                    <SelectTrigger aria-label="Supplier"><SelectValue placeholder="Select supplier" /></SelectTrigger>
                    <SelectContent>{suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <label style={LABEL}>PO Reference</label>
                  <Input value={poReference} onChange={(e) => setPoReference(e.target.value)} placeholder="PO-ANGA-2026-..." aria-label="PO Reference" />
                </div>
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ ...LABEL, marginBottom: 0 }}>Received Units</label>
                  <Button variant="ghost" size="sm" onClick={() => setDraftLines((p) => [...p, { part_id: '', serial: '' }])}>
                    <Icon name="plus" size={12} /> Add Line
                  </Button>
                </div>
                {draftLines.map((l, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 32px', gap: 8, marginBottom: 8 }}>
                    <Select value={l.part_id} onValueChange={(v) => setDraftLines((p) => p.map((x, i) => (i === idx ? { ...x, part_id: v } : x)))}>
                      <SelectTrigger aria-label="Part"><SelectValue placeholder="Select PN" /></SelectTrigger>
                      <SelectContent>{parts.map((pt) => <SelectItem key={pt.id} value={pt.id}>{pt.pn}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input value={l.serial} onChange={(e) => setDraftLines((p) => p.map((x, i) => (i === idx ? { ...x, serial: e.target.value } : x)))} placeholder="Serial / Lot #" aria-label="Serial" />
                    {draftLines.length > 1 ? (
                      <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setDraftLines((p) => p.filter((_, i) => i !== idx))}><Icon name="x" size={14} /></Button>
                    ) : <span />}
                  </div>
                ))}
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Receiving...' : 'Create Receipt'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(inspectDialog)} onOpenChange={(v) => { if (!v) setInspectDialog(null); }}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>QA Receiving Inspection</DialogTitle></DialogHeader>
          <DialogBody>
            <label style={LABEL}>Inspection Disposition</label>
            <Select value={outcome} onValueChange={(v) => setOutcome(v as 'accepted' | 'quarantined' | 'rejected')}>
              <SelectTrigger aria-label="Outcome"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="accepted">Accepted (SV / AVAILABLE)</SelectItem>
                <SelectItem value="quarantined">Hold in Quarantine</SelectItem>
                <SelectItem value="rejected">Rejected (Return to Vendor)</SelectItem>
              </SelectContent>
            </Select>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInspectDialog(null)}>Cancel</Button>
            <Button onClick={inspect}>Confirm Disposition</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
