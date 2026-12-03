import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from '../lib/router.js';
import { validateContainerNumber } from '@hudumika/types';
import { Banner } from '../components/ui/alert.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Icon } from '../components/Icon.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Card } from '../components/ui/card.js';
import { Checkbox } from '../components/ui/checkbox.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody } from '../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../components/ui/dropdown-menu.js';
import { PageHeader } from '../components/PageHeader.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { SealDocumentPanel } from '../components/SealDocumentPanel.js';
import { ContainerTrackerCard } from '../components/container/ContainerTrackerCard.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { detectShippingLine } from '../components/container/shippingLines.js';
import type { ContainerDetails } from '../components/container/containerTypes.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { getHudumikaFooterHtml } from '../lib/watermark.js';
import { getSealCapabilities, type SealCapabilities } from '../lib/sealCapabilities.js';
import { STATUS_VARIANT, consignmentStatusLabel } from './SealConsignments.js';
import { buildSealSurveyDetails } from './seal/sealContainerSurvey.js';
import { SealContainerVisits } from './seal/SealContainerVisits.js';
import { SealHandlingCharges } from './seal/SealHandlingCharges.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, sealDate } from './seal/SealKit.js';

interface Container {
  id: string; container_number: string; container_size: string; seal_number: string | null;
  gross_weight_kg: string | null; tare_weight_kg: string | null; net_weight_kg: string | null;
  devanned_at: string | null; gate_in_at: string | null; gate_out_at: string | null; eir_reference: string | null;
  yard_slot_id: string | null; vehicle_id: string | null;
  load_status?: 'full' | 'empty'; release_reference?: string | null; gate_out_vehicle_reg?: string | null;
}
interface YardSlot { id: string; code: string; capacityTeu: number; occupiedCount: number; occupiedTeu?: number; maxTier?: number; block?: string | null }
interface Vehicle { id: string; name: string; plateNumber: string | null; driverName: string | null }
interface Consignment {
  id: string; owner_id: string; owner_name?: string; compartment_id: string; transport_doc_type: string;
  transport_doc_number: string | null; status: string; expected_arrival: string | null;
  goods_description: string | null; containers: Container[];
}
interface TallyLine {
  description: string; hsCode: string; qty: string; uom: string; customsValue: string; currency: string;
  dutyAtRisk: string; taxAtRisk: string; discrepancy: boolean; discrepancyType: string;
}

const CONTAINER_SIZES = ['20GP', '40GP', '40HC', '45HC', '20RF', '40RF', 'OTHER'];
const DISCREPANCIES = [['shortage', 'Shortage'], ['overage', 'Overage'], ['damage', 'Damage'], ['misdescription', 'Misdescription'], ['weight_variance', 'Weight variance']];
const DOC_LABEL: Record<string, string> = { BL: 'Bill of lading', AWB: 'Air waybill', CMR: 'Road consignment note', RAIL_WAYBILL: 'Rail waybill' };
const emptyLine = (): TallyLine => ({ description: '', hsCode: '', qty: '', uom: 'PCS', customsValue: '', currency: 'USD', dutyAtRisk: '', taxAtRisk: '', discrepancy: false, discrepancyType: 'shortage' });

function boxState(c: Container): { label: string; tone: 'gray' | 'info' | 'success' | 'brand' } {
  if (c.gate_out_at) return { label: 'Gated out', tone: 'gray' };
  if (c.devanned_at) return { label: 'Destuffed', tone: 'success' };
  if (c.gate_in_at) return { label: 'In yard', tone: 'brand' };
  return { label: 'Not arrived', tone: 'info' };
}

/** One shipment: its containers through gate-in, destuffing and gate-out, its charges and its documents. */
export function SealConsignmentDetail() {
  const { id } = useParams<{ id: string }>();
  const [consignment, setConsignment] = useState<Consignment | null>(null);
  const [facilityName, setFacilityName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [yardSlots, setYardSlots] = useState<YardSlot[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [caps, setCaps] = useState<SealCapabilities | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [newNumber, setNewNumber] = useState('');
  const [newSize, setNewSize] = useState('40GP');
  const [newLoad, setNewLoad] = useState<'full' | 'empty'>('full');
  const [takesFull, setTakesFull] = useState(true);

  const [panel, setPanel] = useState<{ id: string; kind: 'gate-in' | 'gate-out' | 'tally' | 'move' } | null>(null);
  const [gateIn, setGateIn] = useState({ sealNumber: '', gross: '', tare: '' });
  const [gateOut, setGateOut] = useState({ releaseReference: '', vehicleReg: '', driverName: '', sealNumber: '' });
  const [tallyLines, setTallyLines] = useState<TallyLine[]>([emptyLine()]);
  const [tallyResults, setTallyResults] = useState<any[] | null>(null);
  const [plan, setPlan] = useState({ slot: '', urgent: false });
  const [inspecting, setInspecting] = useState<{ details: ContainerDetails; visitId: string } | null>(null);

  const check = newNumber.trim() ? validateContainerNumber(newNumber) : null;

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    apiFetch(`/v1/seal/consignments/${id}`).then((c: Consignment) => {
      setConsignment(c); setLoadError(null);
      apiFetch(`/v1/seal/yard-slots?compartment_id=${c.compartment_id}`).then(setYardSlots).catch(() => setYardSlots([]));
      apiFetch(`/v1/seal/compartments/${c.compartment_id}`).then((r: any) => {
        const next = getSealCapabilities(r.compartment);
        setCaps(next);
        setFacilityName(r.compartment?.name ?? null);
        const full = next.destuffing || (r.compartment.functions ?? []).includes('laden_containers');
        setTakesFull(full);
        setNewLoad(full ? 'full' : 'empty');
      }).catch(() => setCaps(null));
    }).catch(e => { setConsignment(null); setLoadError(e.message); }).finally(() => setLoading(false));
    apiFetch('/v1/seal/vehicles-for-assignment').then(setVehicles).catch(() => setVehicles([]));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try { await fn(); if (ok) showAlert(ok, { variant: 'success' }); load(); return true; }
    catch (err: any) { showAlert(err.message || 'That did not work. Try again.'); return false; }
    finally { setBusy(null); }
  }

  async function addContainer(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !check?.valid) return;
    const done = await run('add', () => apiFetch(`/v1/seal/consignments/${id}/containers`, { method: 'POST', body: JSON.stringify({ containerNumber: newNumber, containerSize: newSize, loadStatus: newLoad }) }));
    if (done) { setNewNumber(''); setShowAdd(false); }
  }
  async function submitGateIn(c: Container) {
    if (gateIn.gross && gateIn.tare && Number(gateIn.tare) > Number(gateIn.gross)) { showAlert('Tare weight cannot be more than gross weight.'); return; }
    const done = await run(c.id, () => apiFetch(`/v1/seal/containers/${c.id}/gate-in`, { method: 'POST', body: JSON.stringify({ sealNumber: gateIn.sealNumber.trim() || null, grossWeightKg: gateIn.gross ? Number(gateIn.gross) : null, tareWeightKg: gateIn.tare ? Number(gateIn.tare) : null }) }), `${c.container_number} gated in.`);
    if (done) { setPanel(null); setGateIn({ sealNumber: '', gross: '', tare: '' }); }
  }
  async function submitGateOut(c: Container) {
    setBusy(c.id);
    try {
      const res = await apiFetch<{ consignmentCleared: boolean }>(`/v1/seal/containers/${c.id}/gate-out`, {
        method: 'POST', body: JSON.stringify({ releaseReference: gateOut.releaseReference.trim() || null, vehicleReg: gateOut.vehicleReg.trim() || null, driverName: gateOut.driverName.trim() || null, sealNumber: gateOut.sealNumber.trim() || null }),
      });
      setPanel(null); setGateOut({ releaseReference: '', vehicleReg: '', driverName: '', sealNumber: '' });
      showAlert(res.consignmentCleared ? `${c.container_number} gated out. Every container on this shipment has now left.` : `${c.container_number} gated out.`, { variant: 'success' });
      load();
    } catch (err: any) { showAlert(err.message || 'Gate-out failed.'); } finally { setBusy(null); }
  }
  async function submitTally(c: Container) {
    if (tallyLines.some(l => !l.description.trim())) { showAlert('Describe every tally line.'); return; }
    setBusy(c.id);
    try {
      const res = await apiFetch(`/v1/seal/containers/${c.id}/devan-tally`, {
        method: 'POST', body: JSON.stringify({ lines: tallyLines.map(l => ({
          description: l.description.trim(), hsCode: l.hsCode.trim() || null, qty: Number(l.qty) || 0, uom: l.uom.trim() || 'PCS',
          customsValue: Number(l.customsValue) || 0, currency: l.currency || 'USD', dutyAtRisk: l.dutyAtRisk ? Number(l.dutyAtRisk) : null,
          taxAtRisk: l.taxAtRisk ? Number(l.taxAtRisk) : null, discrepancy: l.discrepancy, discrepancyType: l.discrepancy ? l.discrepancyType : null,
        })) }),
      });
      setTallyResults(res.results ?? []); setPanel(null); setTallyLines([emptyLine()]);
      load();
    } catch (err: any) { showAlert(err.message || 'The tally could not be recorded.'); } finally { setBusy(null); }
  }
  async function planMove(c: Container) {
    if (!plan.slot) { showAlert('Choose where the container should go.'); return; }
    const done = await run(c.id, () => apiFetch(`/v1/seal/containers/${c.id}/yard-moves`, { method: 'POST', body: JSON.stringify({ moveType: 'shift', toSlotId: plan.slot, priority: plan.urgent ? 'urgent' : 'normal' }) }),
      'Move sent to the yard queue. The position changes when the operator completes it.');
    if (done) { setPanel(null); setPlan({ slot: '', urgent: false }); }
  }
  const updateLine = (i: number, patch: Partial<TallyLine>) => setTallyLines(lines => lines.map((l, idx) => idx === i ? { ...l, ...patch } : l));

  function printEir(c: Container) {
    if (!consignment) return;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>EIR - ${c.container_number}</title>
      <style>body{font-family:sans-serif;padding:30px;font-size:13px;color:#0d1117}.hdr{border-bottom:2px solid #e1e4e8;padding-bottom:12px;margin-bottom:20px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:20px}.box{background:#f8fafc;border:1px solid #e2e8f0;padding:10px;border-radius:6px}
      .label{font-size:10px;text-transform:uppercase;color:#64748b;font-weight:700}.val{font-size:13px;font-weight:700;margin-top:2px}</style></head><body>
      <div class="hdr"><div style="font-size:20px;font-weight:800;">EQUIPMENT INTERCHANGE RECEIPT</div><div style="font-size:12px;color:#64748b;">${c.eir_reference}</div></div>
      <div class="grid"><div class="box"><div class="label">Container</div><div class="val">${c.container_number}</div></div>
      <div class="box"><div class="label">Size</div><div class="val">${c.container_size}</div></div>
      <div class="box"><div class="label">Seal</div><div class="val">${c.seal_number ?? '—'}</div></div>
      <div class="box"><div class="label">Gate-in</div><div class="val">${c.gate_in_at ? new Date(c.gate_in_at).toLocaleString() : '—'}</div></div>
      <div class="box"><div class="label">Gross / tare / net (kg)</div><div class="val">${c.gross_weight_kg ?? '—'} / ${c.tare_weight_kg ?? '—'} / ${c.net_weight_kg ?? '—'}</div></div>
      <div class="box"><div class="label">Consignee</div><div class="val">${consignment.owner_name ?? '—'}</div></div></div>${getHudumikaFooterHtml('seal')}</body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 400); }
  }

  if (loading && !consignment) return <SealPage><PageLoading /></SealPage>;
  if (!consignment) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Shipments', to: '/seal/gate-receiving?view=shipments' }]} titlePlain="Shipment" titleEm="details" backTo="/seal/gate-receiving?view=shipments" />
      <Banner variant="error"><span>{loadError ?? 'This shipment was not found.'}</span><Button variant="outline" size="sm" onClick={load}>Try again</Button></Banner>
    </SealPage>
  );

  const boxes = consignment.containers;
  const gatedIn = boxes.filter(c => c.gate_in_at).length;
  const stripped = boxes.filter(c => c.devanned_at).length;
  const gone = boxes.filter(c => c.gate_out_at).length;
  const slotOptions = yardSlots.map(s => ({ value: s.id, label: s.code, sublabel: `${s.occupiedTeu ?? s.occupiedCount} of ${s.capacityTeu} TEU used` }));

  function ContainerCard({ c }: { c: Container }) {
    const st = boxState(c);
    const open = panel?.id === c.id ? panel.kind : null;
    const canTally = !c.devanned_at && c.load_status !== 'empty' && caps?.destuffing !== false && !!c.gate_in_at && !c.gate_out_at;
    const inYard = !!c.gate_in_at && !c.gate_out_at;
    const slot = yardSlots.find(s => s.id === c.yard_slot_id);
    const steps = [
      { label: 'Gated in', at: c.gate_in_at },
      ...(c.load_status !== 'empty' && caps?.destuffing !== false ? [{ label: 'Destuffed', at: c.devanned_at }] : []),
      { label: 'Gated out', at: c.gate_out_at },
    ];
    return (
      <Card className="sk-box">
        <div className="sk-box-head">
          <div className="sk-stack">
            <span className="sk-row">
              {detectShippingLine(c.container_number) && <CarrierLogo containerNumber={c.container_number} size={20} />}
              <span className="sk-mono sk-box-number">{c.container_number}</span>
            </span>
            <span className="sk-sub">{c.container_size} · {c.load_status === 'empty' ? 'Empty' : 'Full'}{c.seal_number ? ` · seal ${c.seal_number}` : ''}{slot ? ` · ${slot.code}` : ''}</span>
          </div>
          <div className="sk-row-wrap">
            <Badge variant={st.tone}>{st.label}</Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More for ${c.container_number}`}><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setInspecting({ details: buildSealSurveyDetails(c, facilityName ?? 'SEAL facility'), visitId: c.id })}><Icon name="container" size={14} /><span>Specs and visit history</span></DropdownMenuItem>
                {c.eir_reference && <DropdownMenuItem onClick={() => printEir(c)}><Icon name="printer" size={14} /><span>Print EIR</span></DropdownMenuItem>}
                <DropdownMenuItem asChild><Link to={`/seal/terminal?tab=overview&containerId=${c.id}`}><Icon name="clock" size={14} /><span>Timeline</span></Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link to={`/seal/terminal?tab=surveys&containerId=${c.id}`}><Icon name="clipboardList" size={14} /><span>Damage and repairs</span></Link></DropdownMenuItem>
                {c.container_size.includes('RF') && <DropdownMenuItem asChild><Link to={`/seal/terminal?tab=reefer&containerId=${c.id}`}><Icon name="activity" size={14} /><span>Reefer readings</span></Link></DropdownMenuItem>}
                <DropdownMenuItem asChild><Link to={`/seal/terminal?tab=edi&containerId=${c.id}`}><Icon name="terminal" size={14} /><span>Carrier messages</span></Link></DropdownMenuItem>
                {c.vehicle_id && <DropdownMenuItem asChild><Link to={`/tracking/vehicles/${c.vehicle_id}`}><Icon name="mapPin" size={14} /><span>Track vehicle</span></Link></DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <ol className="sk-box-steps">
          {steps.map(s => (
            <li key={s.label} data-done={s.at ? 'true' : 'false'}>
              <span className="sk-box-dot" aria-hidden="true">{s.at ? <Icon name="check" size={11} /> : null}</span>
              <span className="sk-stack"><strong>{s.label}</strong><span className="sk-sub">{s.at ? sealDate(s.at, true) : 'Not yet'}</span></span>
            </li>
          ))}
        </ol>

        {c.gate_out_at && (c.release_reference || c.gate_out_vehicle_reg) && (
          <p className="sk-sub">Released on {c.release_reference ?? 'no reference'}{c.gate_out_vehicle_reg ? ` · truck ${c.gate_out_vehicle_reg}` : ''}</p>
        )}
        {c.net_weight_kg && <p className="sk-sub">Net weight {Number(c.net_weight_kg).toLocaleString()} kg</p>}

        {!c.gate_out_at && (
          <div className="sk-row-wrap">
            {!c.gate_in_at && <Button onClick={() => setPanel(open === 'gate-in' ? null : { id: c.id, kind: 'gate-in' })} aria-expanded={open === 'gate-in'}><Icon name="truck" size={14} /><span>Gate in</span></Button>}
            {canTally && <Button onClick={() => setPanel(open === 'tally' ? null : { id: c.id, kind: 'tally' })} aria-expanded={open === 'tally'}><Icon name="package" size={14} /><span>Destuff and tally</span></Button>}
            {inYard && yardSlots.length > 0 && <Button variant="outline" onClick={() => setPanel(open === 'move' ? null : { id: c.id, kind: 'move' })} aria-expanded={open === 'move'}><Icon name="grid" size={14} /><span>Plan move</span></Button>}
            {inYard && <Button variant="outline" onClick={() => setPanel(open === 'gate-out' ? null : { id: c.id, kind: 'gate-out' })} aria-expanded={open === 'gate-out'}><Icon name="logOut" size={14} /><span>Gate out</span></Button>}
            {inYard && vehicles.length > 0 && (
              <div className="sk-link-picker">
                <Combobox options={vehicles.map(v => ({ value: v.id, label: v.name, sublabel: v.plateNumber ?? undefined }))} value={c.vehicle_id ?? ''}
                  onChange={v => run(c.id, () => apiFetch(`/v1/seal/containers/${c.id}/vehicle`, { method: 'PATCH', body: JSON.stringify({ vehicleId: v || null }) }))}
                  placeholder="Assign vehicle" emptyText="No vehicles." aria-label={`Vehicle for ${c.container_number}`} />
              </div>
            )}
          </div>
        )}

        {open === 'gate-in' && (
          <div className="sk-box-panel">
            <SealFormGrid columns={3}>
              <SealField label="Seal number" htmlFor={`seal-${c.id}`}><Input id={`seal-${c.id}`} value={gateIn.sealNumber} onChange={e => setGateIn({ ...gateIn, sealNumber: e.target.value })} placeholder="SL482910" /></SealField>
              <SealField label="Gross weight (kg)" htmlFor={`gross-${c.id}`}><Input id={`gross-${c.id}`} type="number" min={0} value={gateIn.gross} onChange={e => setGateIn({ ...gateIn, gross: e.target.value })} /></SealField>
              <SealField label="Tare weight (kg)" htmlFor={`tare-${c.id}`}><Input id={`tare-${c.id}`} type="number" min={0} value={gateIn.tare} onChange={e => setGateIn({ ...gateIn, tare: e.target.value })} /></SealField>
            </SealFormGrid>
            <SealFormActions><Button variant="outline" onClick={() => setPanel(null)}>Cancel</Button><Button loading={busy === c.id} onClick={() => submitGateIn(c)}>Confirm gate-in</Button></SealFormActions>
          </div>
        )}

        {open === 'gate-out' && (
          <div className="sk-box-panel">
            <SealFormGrid columns={4}>
              <SealField label={c.load_status === 'empty' ? 'Booking or release order' : 'Customs release reference'} htmlFor={`rel-${c.id}`} required={c.load_status === 'empty' || caps?.customs}
                hint={c.load_status === 'empty' ? 'The booking this empty is issued against.' : caps?.customs ? 'Needed before a full box leaves a customs facility.' : undefined}>
                <Input id={`rel-${c.id}`} value={gateOut.releaseReference} onChange={e => setGateOut({ ...gateOut, releaseReference: e.target.value })} />
              </SealField>
              <SealField label="Truck" htmlFor={`truck-${c.id}`}><Input id={`truck-${c.id}`} value={gateOut.vehicleReg} onChange={e => setGateOut({ ...gateOut, vehicleReg: e.target.value })} placeholder="T 123 ABC" /></SealField>
              <SealField label="Driver" htmlFor={`drv-${c.id}`}><Input id={`drv-${c.id}`} value={gateOut.driverName} onChange={e => setGateOut({ ...gateOut, driverName: e.target.value })} /></SealField>
              <SealField label="Outbound seal" htmlFor={`oseal-${c.id}`}><Input id={`oseal-${c.id}`} value={gateOut.sealNumber} onChange={e => setGateOut({ ...gateOut, sealNumber: e.target.value })} /></SealField>
            </SealFormGrid>
            <SealFormActions><Button variant="outline" onClick={() => setPanel(null)}>Cancel</Button><Button loading={busy === c.id} onClick={() => submitGateOut(c)}>Confirm gate-out</Button></SealFormActions>
          </div>
        )}

        {open === 'move' && (
          <div className="sk-box-panel">
            <SealFormGrid columns={2}>
              <SealField label="Move to">
                <Combobox options={slotOptions.filter(s => s.value !== c.yard_slot_id)} value={plan.slot} onChange={v => setPlan({ ...plan, slot: v })} placeholder="Choose a yard space" emptyText="No yard spaces." aria-label="Move to" />
              </SealField>
              <SealField label="Priority">
                <label className="sk-row sk-check"><Checkbox checked={plan.urgent} onCheckedChange={v => setPlan({ ...plan, urgent: v === true })} /><span>Urgent</span></label>
              </SealField>
            </SealFormGrid>
            <SealNote>The container's position changes only when the operator completes the move. <Link className="sk-link" to="/seal/yard-moves">Open the yard queue</Link></SealNote>
            <SealFormActions><Button variant="outline" onClick={() => setPanel(null)}>Cancel</Button><Button loading={busy === c.id} disabled={!plan.slot} onClick={() => planMove(c)}>Send to yard queue</Button></SealFormActions>
          </div>
        )}

        {open === 'tally' && (
          <div className="sk-box-panel">
            <p className="sk-sub">Each line becomes a lot in stock{caps?.customs ? ' under customs control' : ''}. Tick discrepancy to raise a shortage, overage or damage instead.</p>
            <div className="sk-tally">
              {tallyLines.map((line, i) => (
                <fieldset key={i} className="sk-tally-line">
                  <legend className="sr-only">Tally line {i + 1}</legend>
                  <SealField label="Description" htmlFor={`d-${c.id}-${i}`}><Input id={`d-${c.id}-${i}`} value={line.description} onChange={e => updateLine(i, { description: e.target.value })} /></SealField>
                  {!line.discrepancy ? (<>
                    <SealField label="HS code" htmlFor={`h-${c.id}-${i}`}><Input id={`h-${c.id}-${i}`} value={line.hsCode} onChange={e => updateLine(i, { hsCode: e.target.value })} /></SealField>
                    <SealField label="Quantity" htmlFor={`q-${c.id}-${i}`}><Input id={`q-${c.id}-${i}`} type="number" min={0} value={line.qty} onChange={e => updateLine(i, { qty: e.target.value })} /></SealField>
                    <SealField label="Unit" htmlFor={`u-${c.id}-${i}`}><Input id={`u-${c.id}-${i}`} value={line.uom} onChange={e => updateLine(i, { uom: e.target.value })} /></SealField>
                    <SealField label="Value (USD)" htmlFor={`v-${c.id}-${i}`}><Input id={`v-${c.id}-${i}`} type="number" min={0} value={line.customsValue} onChange={e => updateLine(i, { customsValue: e.target.value })} /></SealField>
                  </>) : (
                    <SealField label="Discrepancy" htmlFor={`t-${c.id}-${i}`}>
                      <Select value={line.discrepancyType} onValueChange={v => updateLine(i, { discrepancyType: v })}>
                        <SelectTrigger id={`t-${c.id}-${i}`} className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>{DISCREPANCIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                      </Select>
                    </SealField>
                  )}
                  <div className="sk-tally-tail">
                    <label className="sk-row sk-check"><Checkbox checked={line.discrepancy} onCheckedChange={v => updateLine(i, { discrepancy: v === true })} /><span>Discrepancy</span></label>
                    <Button variant="ghost" size="icon" aria-label={`Remove tally line ${i + 1}`} disabled={tallyLines.length === 1} onClick={() => setTallyLines(lines => lines.filter((_, idx) => idx !== i))}><Icon name="trash" size={14} /></Button>
                  </div>
                </fieldset>
              ))}
            </div>
            <SealFormActions>
              <Button variant="outline" onClick={() => setTallyLines(lines => [...lines, emptyLine()])}><Icon name="plus" size={14} /><span>Add line</span></Button>
              <Button variant="outline" onClick={() => setPanel(null)}>Cancel</Button>
              <Button loading={busy === c.id} onClick={() => submitTally(c)}>Record tally</Button>
            </SealFormActions>
          </div>
        )}
      </Card>
    );
  }

  return (
    <SealPage>
      <PageHeader
        crumbs={['SEAL', { label: 'Shipments', to: '/seal/gate-receiving?view=shipments' }, consignment.transport_doc_number || consignment.transport_doc_type]}
        titlePlain={consignment.transport_doc_number ? (DOC_LABEL[consignment.transport_doc_type] ?? consignment.transport_doc_type) : 'Shipment'}
        titleEm={consignment.transport_doc_number || 'details'}
        backTo="/seal/gate-receiving?view=shipments" backLabel="Shipments"
        subtitle={<>{consignment.owner_name ?? 'Owner not recorded'}{facilityName ? ` · ${facilityName}` : ''}{consignment.goods_description ? ` · ${consignment.goods_description}` : ''}</>}
        actions={<Badge variant={STATUS_VARIANT[consignment.status] ?? 'gray'}>{consignmentStatusLabel(consignment.status)}</Badge>}
      />

      <SealDetail
        main={<>
          <SealSection title="Containers" description={boxes.length ? `${gatedIn} of ${boxes.length} gated in · ${stripped} destuffed · ${gone} gated out` : 'Add each container on this document.'}
            actions={<Button variant={showAdd ? 'outline' : 'default'} onClick={() => setShowAdd(v => !v)} aria-expanded={showAdd}><Icon name={showAdd ? 'close' : 'plus'} size={14} /><span>{showAdd ? 'Close' : 'Add container'}</span></Button>}>
            {showAdd && (
              <form onSubmit={addContainer} className="sk-form sk-box-panel sk-panel-first">
                <SealFormGrid columns={caps?.emptyDepot && takesFull ? 3 : 2}>
                  <SealField label="Container number" htmlFor="new-box" required error={check && !check.valid ? check.reason : null} hint={check?.valid ? `Valid ISO 6346 number · ${check.formatted}` : 'Owner code, serial and check digit, e.g. MSCU1234567.'}>
                    <Input id="new-box" className="sk-mono" value={newNumber} onChange={e => setNewNumber(e.target.value.toUpperCase())} placeholder="MSCU1234567" autoComplete="off" />
                  </SealField>
                  <SealField label="Size and type" htmlFor="new-size">
                    <Select value={newSize} onValueChange={setNewSize}><SelectTrigger id="new-size" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{CONTAINER_SIZES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
                  </SealField>
                  {caps?.emptyDepot && takesFull && (
                    <SealField label="Load" htmlFor="new-load">
                      <Select value={newLoad} onValueChange={v => setNewLoad(v as 'full' | 'empty')}><SelectTrigger id="new-load" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="full">Full</SelectItem><SelectItem value="empty">Empty</SelectItem></SelectContent></Select>
                    </SealField>
                  )}
                </SealFormGrid>
                {!takesFull && <SealNote>This facility holds empty containers only, so the box is recorded as empty.</SealNote>}
                <SealFormActions><Button type="button" variant="outline" onClick={() => setShowAdd(false)}>Cancel</Button><Button type="submit" loading={busy === 'add'} disabled={!check?.valid}>Add container</Button></SealFormActions>
              </form>
            )}
            {boxes.length === 0 && !showAdd
              ? <SealEmpty icon="container" title="No containers yet" message="Add the containers listed on the transport document, then gate each one in when it arrives." compact
                  action={<Button onClick={() => setShowAdd(true)}><Icon name="plus" size={14} /><span>Add container</span></Button>} />
              : <div className="sk-box-list">{boxes.map(c => <ContainerCard key={c.id} c={c} />)}</div>}
          </SealSection>

          {tallyResults && (
            <SealSection title="Last tally" actions={<Button variant="ghost" size="sm" onClick={() => setTallyResults(null)}>Dismiss</Button>}>
              <ul className="sk-result-list">
                {tallyResults.map((r, i) => r.kind === 'lot'
                  ? <li key={i}><Icon name="checkCircle" size={14} color="var(--green)" /><Link className="sk-link" to={`/seal/lots/${r.row.id}`}>{r.row.description}</Link><span className="sk-sub">added to stock</span></li>
                  : r.kind === 'discrepancy'
                    ? <li key={i}><Icon name="alertTriangle" size={14} color="var(--gold)" /><span>{r.row.description}</span><span className="sk-sub">discrepancy raised ({String(r.row.discrepancy_type).replace(/_/g, ' ')})</span></li>
                    : <li key={i}><Icon name="alertTriangle" size={14} color="var(--red)" /><span>{r.line}: {r.error?.detail}</span></li>)}
              </ul>
            </SealSection>
          )}

          <SealHandlingCharges consignmentId={consignment.id} containers={boxes} />
        </>}
        side={<>
          <SealSideCard title="Shipment">
            <SealFacts columns={1} items={[
              { label: 'Owner', value: consignment.owner_name ? <span className="sk-row"><PersonAvatar userId={consignment.owner_id} kind="customers" name={consignment.owner_name} size={22} />{consignment.owner_name}</span> : null },
              { label: 'Document', value: `${DOC_LABEL[consignment.transport_doc_type] ?? consignment.transport_doc_type}${consignment.transport_doc_number ? ` ${consignment.transport_doc_number}` : ''}` },
              { label: 'Facility', value: facilityName },
              { label: 'Expected arrival', value: consignment.expected_arrival ? sealDate(consignment.expected_arrival) : null },
              { label: 'Goods', value: consignment.goods_description },
            ]} />
          </SealSideCard>
          <SealSideCard title="Progress">
            <div className="sk-progress-rows">
              {[['Gated in', gatedIn], ['Destuffed', stripped], ['Gated out', gone]].map(([label, n]) => (
                <div key={label as string} className="sk-progress-row">
                  <span className="sk-row sk-between"><span>{label}</span><strong>{n} of {boxes.length}</strong></span>
                  <span className="sk-bar" aria-hidden="true"><span style={{ width: boxes.length ? `${(Number(n) / boxes.length) * 100}%` : '0%' }} /></span>
                </div>
              ))}
            </div>
          </SealSideCard>
          <SealDocumentPanel entityType="consignment" entityId={consignment.id} />
        </>}
      />

      <Dialog open={!!inspecting} onOpenChange={o => { if (!o) setInspecting(null); }}>
        <DialogContent size="xl">
          <DialogHeader><DialogTitle>Container {inspecting?.details.container_number}</DialogTitle></DialogHeader>
          <DialogBody>
            {inspecting && <>
              <ContainerTrackerCard container={inspecting.details} initialTab="details" />
              <SealContainerVisits containerNumber={inspecting.details.container_number} currentVisitId={inspecting.visitId} />
            </>}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </SealPage>
  );
}
