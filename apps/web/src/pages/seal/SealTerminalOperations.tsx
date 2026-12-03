import { useState, useEffect, useCallback } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from '../../lib/router.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { PageHeader } from '../../components/PageHeader.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { CarrierLogo } from '../../components/container/CarrierLogo.js';
import { detectShippingLine } from '../../components/container/shippingLines.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Badge } from '../../components/ui/badge.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { Slider } from '../../components/ui/slider.js';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { Icon } from '../../components/Icon.js';
import { useSealCompartmentId } from '../../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, SealStatus, SealFacts, sealDate, sealMoney } from './SealKit.js';
import './SealTerminalOperations.css';

type TerminalTab = 'overview' | 'gate-ocr' | 'yard-map' | 'surveys' | 'reefer' | 'rail' | 'handling-units' | 'edi' | 'tariffs';

const PATH_TO_TAB: Record<string, TerminalTab> = {
  '/seal/surveys': 'surveys', '/seal/reefer': 'reefer', '/seal/rail': 'rail', '/seal/handling-units': 'handling-units', '/seal/edi': 'edi',
};
const TABS: { id: TerminalTab; label: string; icon: string }[] = [
  { id: 'overview', label: 'Timeline', icon: 'clock' },
  { id: 'gate-ocr', label: 'Gate scans', icon: 'camera' },
  { id: 'yard-map', label: 'Yard spaces', icon: 'grid' },
  { id: 'surveys', label: 'Damage & repairs', icon: 'clipboardList' },
  { id: 'reefer', label: 'Reefers', icon: 'activity' },
  { id: 'rail', label: 'Rail', icon: 'train' },
  { id: 'handling-units', label: 'Cargo units', icon: 'package' },
  { id: 'edi', label: 'Carrier messages', icon: 'terminal' },
  { id: 'tariffs', label: 'Charge estimate', icon: 'tag' },
];
const TAB_IDS = new Set(TABS.map(t => t.id));
const FACES = ['FRONT', 'REAR_DOOR', 'LEFT', 'RIGHT', 'ROOF', 'UNDER_FLOOR'] as const;
type Face = typeof FACES[number];
const FACE_LABEL: Record<Face, string> = { FRONT: 'Front', REAR_DOOR: 'Doors', LEFT: 'Left side', RIGHT: 'Right side', ROOF: 'Roof', UNDER_FLOOR: 'Floor' };
const CONDITION_LABEL: Record<string, string> = { SOUND: 'Sound', MINOR_DAMAGE: 'Minor damage', MAJOR_DAMAGE: 'Major damage', TOTAL_LOSS: 'Total loss', SCRAP: 'Scrap' };
const SCAN_STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'info' | 'error' | 'gray' }> = {
  PENDING_REVIEW: { label: 'To review', tone: 'warning' }, CONFIRMED_AUTOMATIC: { label: 'Confirmed', tone: 'success' },
  REVIEWED_CORRECTED: { label: 'Checked by clerk', tone: 'info' }, REJECTED_UNREADABLE: { label: 'Rejected', tone: 'error' },
};
const EDI_STATUS: Record<string, { label: string; tone: 'success' | 'error' | 'info' | 'gray' }> = {
  ACCEPTED: { label: 'Accepted', tone: 'success' }, REJECTED: { label: 'Rejected', tone: 'error' }, TRANSMITTED: { label: 'Sent', tone: 'info' },
  QUEUED: { label: 'Queued', tone: 'gray' }, REPLAYED: { label: 'Queued again', tone: 'gray' },
};
const UNIT_TYPES: Record<string, string> = {
  PALLET: 'Pallet', CRATE: 'Crate', BUNDLE: 'Bundle', DRUM: 'Drum', COIL: 'Coil', BAG: 'Bag', VEHICLE_RORO: 'Vehicle (Ro-Ro)', OVERSIZED_OOG: 'Out of gauge',
};
/** Types the split route accepts; a vehicle or an out-of-gauge piece is not repacked. */
const SPLITTABLE = new Set(['PALLET', 'CRATE', 'BUNDLE', 'DRUM', 'COIL', 'BAG']);
/** Child codes stay within the 50-character column. */
const childCode = (parent: string, n: number) => `${parent.slice(0, 44)}-${n}`;

interface VisitOption { id: string; container_number: string; container_size?: string; transport_doc_type?: string; transport_doc_number?: string | null; gate_in_at: string | null; gate_out_at: string | null }
const visitState = (v: { gate_in_at?: string | null; gate_out_at?: string | null }) => v.gate_out_at ? 'Gated out' : v.gate_in_at ? 'In yard' : 'Expected';
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

/** One run-and-report wrapper for every action on the page, so failures always surface and the busy state always clears. */
function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    try { const ok = await fn(); if (ok) showAlert(ok, { variant: 'success' }); return true; }
    catch (e: any) { showAlert(e?.message || 'That did not work.'); return false; }
    finally { setBusy(null); }
  }, []);
  return { busy, run };
}

export function SealTerminalOperations() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const fromQuery = searchParams.get('tab') as TerminalTab | null;
  const currentTab: TerminalTab = (fromQuery && TAB_IDS.has(fromQuery) ? fromQuery : null) || PATH_TO_TAB[location.pathname] || 'overview';
  const urlContainerId = searchParams.get('containerId') || '';
  const { busy, run } = useAction();

  const setTab = (tab: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('tab', tab);
    if (location.pathname !== '/seal/terminal') navigate(`/seal/terminal?${p.toString()}`); else setSearchParams(p);
  };

  const [loadError, setLoadError] = useState<string | null>(null);
  const [globalCompartmentId, setGlobalCompartmentId] = useSealCompartmentId();
  const [compartments, setCompartments] = useState<any[]>([]);
  const activeCompartmentId = globalCompartmentId || compartments[0]?.id || '';
  const activeFacility = compartments.find(c => c.id === activeCompartmentId);

  // Container visit lookup, shared by the tabs that act on one box.
  const [selectedContainerId, setSelectedContainerId] = useState(urlContainerId);
  const [lookupBoxNumber, setLookupBoxNumber] = useState('');
  const [lookupVisits, setLookupVisits] = useState<VisitOption[]>([]);
  const [consignments, setConsignments] = useState<any[]>([]);
  const [selectedConsignmentId, setSelectedConsignmentId] = useState('');
  const [consignmentContainers, setConsignmentContainers] = useState<VisitOption[]>([]);
  const [timeline, setTimeline] = useState<any | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);

  const [ocrScans, setOcrScans] = useState<any[] | null>(null);
  const [ocr, setOcr] = useState({ candidate: '', imageUrl: '', confidence: 95 });
  const [reviewScan, setReviewScan] = useState<any | null>(null);
  const [correctedNumber, setCorrectedNumber] = useState('');

  const [yardSlots, setYardSlots] = useState<any[] | null>(null);
  const [rec, setRec] = useState({ size: '40GP', reefer: false });
  const [recommendation, setRecommendation] = useState<any | null>(null);

  const [survey, setSurvey] = useState({ face: 'REAR_DOOR' as Face, condition: 'MINOR_DAMAGE', inspector: '', component: '', damageType: '', lengthCm: '', cedex: '' });
  const [activeSurveyId, setActiveSurveyId] = useState('');
  const [estimate, setEstimate] = useState({ hours: '', rate: '', material: '' });
  const [approverName, setApproverName] = useState('');
  const [technicianName, setTechnicianName] = useState('');

  const [reeferAlerts, setReeferAlerts] = useState<any[] | null>(null);
  const [reefer, setReefer] = useState({ setpoint: '', supply: '', ret: '' });

  const [railTrains, setRailTrains] = useState<any[] | null>(null);
  const [train, setTrain] = useState({ number: '', operator: '' });
  const [consistTrainId, setConsistTrainId] = useState('');
  const [consistReason, setConsistReason] = useState('');

  const [handlingUnits, setHandlingUnits] = useState<any[] | null>(null);
  const [splitUnitId, setSplitUnitId] = useState('');
  const [split, setSplit] = useState({ a: '', b: '' });
  const [newUnit, setNewUnit] = useState({ code: '', type: 'PALLET', qty: '', uom: 'PCS' });

  const [ediMessages, setEdiMessages] = useState<any[] | null>(null);
  const [edi, setEdi] = useState({ event: 'GATE_IN' as 'GATE_IN' | 'GATE_OUT', partner: '' });
  const [payload, setPayload] = useState<{ ref: string; text: string } | null>(null);

  const [calc, setCalc] = useState({ size: '40GP', days: '', freeDays: '', benchmark: 'AFRI_ICD', dg: false });
  const [calcResult, setCalcResult] = useState<any | null>(null);

  useEffect(() => { if (urlContainerId && urlContainerId !== selectedContainerId) setSelectedContainerId(urlContainerId); }, [urlContainerId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { apiFetch<any[]>('/v1/seal/compartments').then(setCompartments).catch(() => setCompartments([])); }, []);
  useEffect(() => {
    const q = activeCompartmentId ? `?compartment_id=${activeCompartmentId}` : '';
    apiFetch<any[]>(`/v1/seal/consignments${q}`).then(rows => setConsignments(Array.isArray(rows) ? rows.slice(0, 30) : [])).catch(() => setConsignments([]));
  }, [activeCompartmentId]);
  useEffect(() => {
    if (!selectedConsignmentId) { setConsignmentContainers([]); return; }
    apiFetch<any>(`/v1/seal/consignments/${selectedConsignmentId}`).then(r => setConsignmentContainers(r.containers ?? [])).catch(() => setConsignmentContainers([]));
  }, [selectedConsignmentId]);

  const loadTimeline = useCallback((containerId: string) => {
    if (!containerId) { setTimeline(null); return; }
    setTimelineLoading(true);
    apiFetch<any>(`/v1/seal/containers/${containerId}/timeline`)
      .then(res => { setTimeline(res); setActiveSurveyId(res.surveys?.length ? res.surveys[res.surveys.length - 1].survey_id : ''); })
      .catch(err => { setTimeline(null); showAlert(err.message || 'The container history could not be loaded.'); })
      .finally(() => setTimelineLoading(false));
  }, []);
  useEffect(() => { if (selectedContainerId) loadTimeline(selectedContainerId); }, [selectedContainerId, loadTimeline]);

  const selectVisit = (containerId: string) => {
    setSelectedContainerId(containerId);
    const p = new URLSearchParams(searchParams);
    if (containerId) p.set('containerId', containerId); else p.delete('containerId');
    setSearchParams(p);
  };

  const findByNumber = () => run('find', async () => {
    const clean = lookupBoxNumber.trim().toUpperCase();
    if (!clean) return;
    const res = await apiFetch<any>(`/v1/seal/containers/by-number/${encodeURIComponent(clean)}/visits`);
    const visits: VisitOption[] = (res.visits ?? []).map((v: any) => ({ ...v, container_number: res.containerNumber || clean }));
    setLookupVisits(visits);
    if (visits.length === 0) throw new Error(`No visits found for ${clean}.`);
    selectVisit(visits[0].id);
  });

  const refresh = useCallback(() => {
    setLoadError(null);
    const q = activeCompartmentId ? `?compartment_id=${activeCompartmentId}` : '';
    const fail = (e: any) => setLoadError(e.message || 'This list could not be loaded.');
    if (currentTab === 'gate-ocr') apiFetch<any[]>(`/v1/seal/gate/ocr${q}`).then(setOcrScans).catch(e => { setOcrScans([]); fail(e); });
    else if (currentTab === 'yard-map') { if (activeCompartmentId) apiFetch<any[]>(`/v1/seal/yard-slots?compartment_id=${activeCompartmentId}`).then(setYardSlots).catch(e => { setYardSlots([]); fail(e); }); else setYardSlots([]); }
    else if (currentTab === 'reefer') apiFetch<any[]>(`/v1/seal/reefer/alerts${q}`).then(setReeferAlerts).catch(e => { setReeferAlerts([]); fail(e); });
    else if (currentTab === 'rail') apiFetch<any[]>(`/v1/seal/rail/trains${q}`).then(setRailTrains).catch(e => { setRailTrains([]); fail(e); });
    else if (currentTab === 'handling-units') apiFetch<any[]>(`/v1/seal/handling-units${q}`).then(setHandlingUnits).catch(e => { setHandlingUnits([]); fail(e); });
    else if (currentTab === 'edi') apiFetch<any[]>('/v1/seal/edi/messages').then(setEdiMessages).catch(e => { setEdiMessages([]); fail(e); });
  }, [currentTab, activeCompartmentId]);
  useEffect(refresh, [refresh]);
  const refreshAll = () => { refresh(); if (selectedContainerId) loadTimeline(selectedContainerId); };

  // ── actions (same endpoints as before) ──
  const ingestScan = () => run('ocr', async () => {
    const candidate = ocr.candidate.trim().toUpperCase();
    if (!activeCompartmentId || !candidate) throw new Error('Enter the container number the camera read.');
    await apiFetch('/v1/seal/gate/ocr/ingest', { method: 'POST', body: JSON.stringify({ compartmentId: activeCompartmentId, cameraSource: 'GATE_LANE_1_CAM', imageUrl: ocr.imageUrl.trim() || undefined, candidateNumber: candidate, confidenceScore: ocr.confidence }) });
    setOcr(o => ({ ...o, candidate: '' })); refresh();
    return 'Scan saved and its check digit tested.';
  });
  const reviewOcr = (decision: 'APPROVE' | 'CORRECT' | 'REJECT') => run('review', async () => {
    if (!reviewScan) return;
    await apiFetch(`/v1/seal/gate/ocr/${reviewScan.id}/review`, { method: 'PATCH', body: JSON.stringify({ decision, correctedNumber: decision === 'CORRECT' ? correctedNumber.trim().toUpperCase() : reviewScan.candidate_number, notes: `Reviewed at the gate (${decision.toLowerCase()})` }) });
    setReviewScan(null); refresh();
    return decision === 'REJECT' ? 'Scan rejected.' : decision === 'CORRECT' ? 'Number corrected.' : 'Scan confirmed.';
  });
  const suggestSlot = () => run('rec', async () => {
    if (!activeCompartmentId) throw new Error('Choose a facility first.');
    setRecommendation(await apiFetch<any>('/v1/seal/yard-slots/recommend', { method: 'POST', body: JSON.stringify({ compartmentId: activeCompartmentId, containerSize: rec.size, isReefer: rec.reefer }) }));
  });
  const recordSurvey = () => run('survey', async () => {
    if (!activeCompartmentId || !selectedContainerId) throw new Error('Choose a container first.');
    const damaged = survey.condition !== 'SOUND';
    if (damaged && (!survey.component.trim() || !survey.damageType.trim())) throw new Error('Say which part is damaged and how.');
    const res = await apiFetch<any>(`/v1/seal/containers/${selectedContainerId}/surveys`, { method: 'POST', body: JSON.stringify({
      compartmentId: activeCompartmentId, surveyType: 'YARD_ROUTINE', overallCondition: survey.condition, inspectorName: survey.inspector.trim() || undefined,
      damages: damaged ? [{ face: survey.face, component: survey.component.trim(), damageType: survey.damageType.trim(), lengthCm: Number(survey.lengthCm) || undefined, cedexCode: survey.cedex.trim() || undefined }] : [],
    }) });
    setActiveSurveyId(res.id); loadTimeline(selectedContainerId);
    return 'Survey saved.';
  });
  const estHours = num(estimate.hours), estRate = num(estimate.rate), estMaterial = num(estimate.material || '0');
  const estValid = Number.isFinite(estHours) && estHours >= 0 && Number.isFinite(estRate) && estRate >= 0 && Number.isFinite(estMaterial) && estMaterial >= 0;
  const submitEstimate = () => run('estimate', async () => {
    if (!activeSurveyId) throw new Error('Record or choose a survey first.');
    if (!estValid) throw new Error('Enter labour hours, the hourly rate and material cost.');
    const est = await apiFetch<any>(`/v1/seal/surveys/${activeSurveyId}/estimates`, { method: 'POST', body: JSON.stringify({ laborHours: estHours, laborRatePerHour: estRate, materialCost: estMaterial, currency: 'USD' }) });
    if (selectedContainerId) loadTimeline(selectedContainerId);
    return `Estimate version ${est.estimate_version} saved. It waits for the owner's decision.`;
  });
  const decideEstimate = (estimateId: string, decision: 'APPROVED' | 'REJECTED') => run(`decide-${estimateId}`, async () => {
    if (!approverName.trim()) throw new Error('Enter who approved or rejected it for the owner.');
    await apiFetch(`/v1/seal/estimates/${estimateId}/decision`, { method: 'PATCH', body: JSON.stringify({ decision, approverName: approverName.trim() }) });
    if (selectedContainerId) loadTimeline(selectedContainerId);
    return decision === 'APPROVED' ? 'Estimate approved.' : 'Estimate rejected.';
  });
  const completeRepair = (estimateId: string) => run(`complete-${estimateId}`, async () => {
    await apiFetch(`/v1/seal/estimates/${estimateId}/complete`, { method: 'POST', body: JSON.stringify({ technicianName: technicianName.trim() || undefined, completionNotes: 'Repair completed and checked.' }) });
    if (selectedContainerId) loadTimeline(selectedContainerId);
    return 'Repair marked complete.';
  });
  const recordReefer = () => run('reefer', async () => {
    if (!activeCompartmentId || !selectedContainerId) throw new Error('Choose a container first.');
    const [sp, sa, ra] = [num(reefer.setpoint), num(reefer.supply), num(reefer.ret)];
    if (![sp, sa, ra].every(Number.isFinite)) throw new Error('Enter the setpoint, supply air and return air temperatures.');
    await apiFetch('/v1/seal/reefer/readings', { method: 'POST', body: JSON.stringify({ compartmentId: activeCompartmentId, containerId: selectedContainerId, setpointC: sp, supplyAirC: sa, returnAirC: ra }) });
    setReefer({ setpoint: reefer.setpoint, supply: '', ret: '' }); refresh();
    return 'Reading saved and checked for an excursion.';
  });
  const ackAlert = (id: string) => run(`ack-${id}`, async () => { await apiFetch(`/v1/seal/reefer/alerts/${id}/acknowledge`, { method: 'PATCH' }); refresh(); return 'Alert acknowledged.'; });
  const scheduleTrain = () => run('train', async () => {
    if (!activeCompartmentId) throw new Error('Choose a facility first.');
    if (!train.number.trim() || !train.operator.trim()) throw new Error('Enter the train number and the rail operator.');
    await apiFetch('/v1/seal/rail/trains', { method: 'POST', body: JSON.stringify({ compartmentId: activeCompartmentId, trainNumber: train.number.trim(), railOperator: train.operator.trim(), serviceType: 'INBOUND' }) });
    setTrain({ number: '', operator: train.operator }); refresh();
    return 'Train scheduled.';
  });
  const changeConsist = () => run('consist', async () => {
    if (!consistTrainId) return;
    if (consistReason.trim().length < 3) throw new Error('Say what changed in the train.');
    const res = await apiFetch<any>(`/v1/seal/rail/trains/${consistTrainId}/consist`, { method: 'PATCH', body: JSON.stringify({ reason: consistReason.trim() }) });
    setConsistTrainId(''); setConsistReason(''); refresh();
    return `Train updated. ${res.invalidatedPlans} load plan${res.invalidatedPlans === 1 ? '' : 's'} must be redone.`;
  });
  const splittable = (handlingUnits ?? []).filter(u => Number(u.quantity) > 0 && SPLITTABLE.has(u.unit_type) && !(handlingUnits ?? []).some(c => c.parent_unit_id === u.id));
  const parentUnit = splittable.find(u => u.id === splitUnitId);
  const splitA = num(split.a), splitB = num(split.b);
  const splitSum = (Number.isFinite(splitA) ? splitA : 0) + (Number.isFinite(splitB) ? splitB : 0);
  const splitOk = !!parentUnit && splitA > 0 && splitB > 0 && splitSum === Number(parentUnit.quantity);
  const splitUnit = () => run('split', async () => {
    if (!parentUnit) throw new Error('Choose the unit to split.');
    if (!splitOk) throw new Error(`The two parts must add up to ${parentUnit.quantity} ${parentUnit.uom}.`);
    const codes = [childCode(parentUnit.unit_code, 1), childCode(parentUnit.unit_code, 2)];
    await apiFetch(`/v1/seal/handling-units/${splitUnitId}/split`, { method: 'POST', body: JSON.stringify({ splits: [
      { unitCode: codes[0], unitType: parentUnit.unit_type, quantity: splitA, uom: parentUnit.uom || 'PCS' },
      { unitCode: codes[1], unitType: parentUnit.unit_type, quantity: splitB, uom: parentUnit.uom || 'PCS' },
    ] }) });
    setSplitUnitId(''); setSplit({ a: '', b: '' }); refresh();
    return `Split into ${codes.join(' and ')}.`;
  });
  const newQty = num(newUnit.qty);
  const addUnit = () => run('unit', async () => {
    if (!activeCompartmentId) throw new Error('Choose a facility first.');
    if (newUnit.code.trim().length < 2 || !(newQty > 0) || !newUnit.uom.trim()) throw new Error('Enter a unit code, a quantity and its unit.');
    await apiFetch('/v1/seal/handling-units', { method: 'POST', body: JSON.stringify({ compartmentId: activeCompartmentId, unitCode: newUnit.code.trim().toUpperCase(), unitType: newUnit.type, quantity: newQty, uom: newUnit.uom.trim().toUpperCase() }) });
    setNewUnit({ code: '', type: newUnit.type, qty: '', uom: newUnit.uom }); refresh();
    return 'Unit recorded.';
  });
  const queueCodeco = () => run('edi', async () => {
    if (!selectedContainerId) throw new Error('Choose a container first.');
    if (!edi.partner.trim()) throw new Error("Enter the shipping line's partner code.");
    const res = await apiFetch<any>('/v1/seal/edi/codeco', { method: 'POST', body: JSON.stringify({ containerId: selectedContainerId, eventType: edi.event, partnerCode: edi.partner.trim().toUpperCase(), isTest: false }) });
    refresh();
    return `Message ${res.interchange_control_ref} queued. It is not delivered until the line acknowledges it.`;
  });
  const replayEdi = (id: string) => run(`replay-${id}`, async () => { await apiFetch(`/v1/seal/edi/messages/${id}/replay`, { method: 'POST' }); refresh(); return 'Message queued again.'; });
  const estimateCharges = () => run('calc', async () => {
    const days = num(calc.days), free = num(calc.freeDays || '0');
    if (!Number.isFinite(days) || days < 0 || !Number.isFinite(free) || free < 0) throw new Error('Enter the days in the yard and the free days.');
    setCalcResult(await apiFetch<any>('/v1/seal/tariffs/calculate-icd', { method: 'POST', body: JSON.stringify({ containerSize: calc.size, daysInYard: days, freeDays: free, icdBenchmark: calc.benchmark, isDangerousGoods: calc.dg }) }));
  });

  const needsContainer = currentTab === 'overview' || currentTab === 'surveys' || currentTab === 'reefer' || currentTab === 'edi';
  const box = timeline?.container;
  const visitOptions: VisitOption[] = [...lookupVisits, ...consignmentContainers.filter(c => !lookupVisits.some(v => v.id === c.id))];
  const noBox = <SealEmpty icon="container" title="Choose a container" message="Find it by number or pick it from a shipment above." compact />;

  // ── tables ──
  const scanCols: TableColumn<any>[] = [
    { key: 'num', header: 'Container', render: s => <span className="sk-mono sk-strong">{s.corrected_number || s.candidate_number}</span> },
    { key: 'conf', header: 'Confidence', align: 'right', sortable: true, sortValue: s => Number(s.confidence_score), render: s => `${Number(s.confidence_score).toFixed(1)}%` },
    { key: 'check', header: 'Check digit', render: s => s.check_digit_valid ? <Badge variant="success">Valid</Badge> : <Badge variant="error">Does not match</Badge> },
    { key: 'status', header: 'Review', render: s => { const st = SCAN_STATUS[s.review_status]; return <SealStatus status={s.review_status} label={st?.label} tone={st?.tone} />; } },
    { key: 'at', header: 'Recorded', hideAt: 'sm', sortable: true, sortValue: s => s.created_at ?? '', render: s => sealDate(s.created_at, true) },
  ];
  const unitCode = (id: string | null) => !id ? null : (handlingUnits ?? []).find(u => u.id === id)?.unit_code ?? null;
  const unitCols: TableColumn<any>[] = [
    { key: 'code', header: 'Unit', render: u => <span className="sk-mono sk-strong">{u.unit_code}</span> },
    { key: 'type', header: 'Type', render: u => UNIT_TYPES[u.unit_type] ?? u.unit_type },
    { key: 'qty', header: 'Quantity', align: 'right', sortable: true, sortValue: u => Number(u.quantity), render: u => Number(u.quantity) > 0
      ? <span className="sk-qty">{Number(u.quantity).toLocaleString()} <span className="sk-unit">{u.uom}</span></span>
      : <Badge variant="gray">Split up</Badge> },
    { key: 'parent', header: 'Split from', hideAt: 'sm', render: u => u.parent_unit_id ? <span className="sk-mono">{unitCode(u.parent_unit_id) ?? 'Another unit'}</span> : <span className="sk-muted">Original</span> },
  ];
  const ediCols: TableColumn<any>[] = [
    { key: 'ref', header: 'Reference', render: m => <span className="sk-mono sk-strong">{m.interchange_control_ref}</span> },
    { key: 'box', header: 'Container', render: m => <span className="sk-row">{detectShippingLine(m.container_number) && <CarrierLogo containerNumber={m.container_number} size={20} />}<span className="sk-mono">{m.container_number}</span></span> },
    { key: 'partner', header: 'Line', hideAt: 'sm', render: m => <span className="sk-row"><CarrierLogo carrier={m.partner_code} size={20} /><span>{m.partner_code}</span></span> },
    { key: 'status', header: 'Status', render: m => { const st = EDI_STATUS[m.transmission_status]; return <SealStatus status={m.transmission_status} label={st?.label} tone={st?.tone} />; } },
    { key: 'when', header: 'Sent or accepted', hideAt: 'md', render: m => m.acknowledged_at ? `Accepted ${sealDate(m.acknowledged_at, true)}` : m.transmitted_at ? `Sent ${sealDate(m.transmitted_at, true)}` : <span className="sk-muted">Not sent yet</span> },
  ];
  const trainCols: TableColumn<any>[] = [
    { key: 'num', header: 'Train', render: t => <span className="sk-mono sk-strong">{t.train_number}</span> },
    { key: 'op', header: 'Operator', render: t => t.carrier_operator ?? t.rail_operator ?? '—' },
    { key: 'dir', header: 'Direction', hideAt: 'sm', render: t => String(t.direction ?? t.service_type ?? 'INBOUND').toLowerCase() },
    { key: 'status', header: 'Status', render: t => <SealStatus status={t.train_status ?? t.status ?? 'scheduled'} /> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Terminal', to: '/seal/terminal' }, TABS.find(t => t.id === currentTab)?.label ?? '']}
        titlePlain="Terminal" titleEm="operations"
        subtitle={activeFacility ? `${activeFacility.name}: gate, yard, repairs, reefers, rail and carrier messages.` : 'Choose a facility to work in.'}
        actions={<>
          {compartments.length > 1 && (
            <div className="sk-select-md">
              <Select value={activeCompartmentId || undefined} onValueChange={v => setGlobalCompartmentId(v)}>
                <SelectTrigger className="w-full" aria-label="Facility"><SelectValue placeholder="Facility" /></SelectTrigger>
                <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}><span className="sk-row"><CompanyAvatar name={c.name} logoUrl={c.logo_url} size={18} />{c.name}</span></SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={refreshAll}><Icon name="refresh" size={14} /></Button>
        </>} />

      <div className="tm-tabs">
        <Tabs value={currentTab} onValueChange={setTab}>
          <TabsList aria-label="Terminal sections">
            {TABS.map(t => <TabsTrigger key={t.id} value={t.id}><Icon name={t.icon as any} size={14} /><span>{t.label}</span></TabsTrigger>)}
          </TabsList>
        </Tabs>
      </div>

      {loadError && <SealNote tone="error">{loadError}</SealNote>}

      {needsContainer && (
        <SealSection title="Container">
          <div className="tm-picker">
            <SealField label="Container number" htmlFor="tm-find">
              <div className="tm-find">
                <Input id="tm-find" placeholder="MSCU1234567" value={lookupBoxNumber} onChange={e => setLookupBoxNumber(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter') findByNumber(); }} />
                <Button variant="outline" loading={busy === 'find'} onClick={findByNumber} disabled={!lookupBoxNumber.trim()}>Find</Button>
              </div>
            </SealField>
            <SealField label="Or from a shipment" htmlFor="tm-ship">
              <Select value={selectedConsignmentId || undefined} onValueChange={setSelectedConsignmentId}>
                <SelectTrigger id="tm-ship" className="w-full"><SelectValue placeholder={consignments.length ? 'Choose a shipment' : 'No shipments'} /></SelectTrigger>
                <SelectContent>{consignments.map(c => (
                  <SelectItem key={c.id} value={c.id}><span className="sk-row"><CompanyAvatar name={c.owner_name || 'Owner'} size={18} />{c.transport_doc_type} {c.transport_doc_number || '(no reference)'} · {c.owner_name || 'Owner not recorded'}</span></SelectItem>
                ))}</SelectContent>
              </Select>
            </SealField>
            <SealField label="Visit" htmlFor="tm-visit">
              <Select value={selectedContainerId || undefined} onValueChange={selectVisit} disabled={visitOptions.length === 0}>
                <SelectTrigger id="tm-visit" className="w-full"><SelectValue placeholder={visitOptions.length ? 'Choose a visit' : 'Find a container first'} /></SelectTrigger>
                <SelectContent>{visitOptions.map(v => <SelectItem key={v.id} value={v.id}>{v.container_number}{v.container_size ? ` · ${v.container_size}` : ''}{v.transport_doc_number ? ` · ${v.transport_doc_number}` : ''} ({visitState(v)})</SelectItem>)}</SelectContent>
              </Select>
            </SealField>
          </div>
          {box && (
            <div className="tm-box">
              <span className="sk-row-wrap">
                {detectShippingLine(box.container_number) && <CarrierLogo containerNumber={box.container_number} size={22} />}
                <span className="tm-box-number">{box.container_number}</span>
                <Badge variant="gray">{box.container_size}</Badge>
                <SealStatus status={box.gate_out_at ? 'gated_out' : box.gate_in_at ? 'in_yard' : 'expected'} label={visitState(box)} />
                {box.owner_name && <span className="sk-row"><CompanyAvatar name={box.owner_name} size={18} /><span className="sk-sub">{box.owner_name}</span></span>}
                <span className="sk-sub">{box.transport_doc_type} {box.transport_doc_number ?? '—'}{box.yard_slot_code ? ` · slot ${box.yard_slot_code}, tier ${box.yard_tier ?? 1}` : ''}</span>
              </span>
              <Link className="sk-link" to={`/seal/consignments/${box.consignment_id}`}>Open shipment</Link>
            </div>
          )}
        </SealSection>
      )}

      {currentTab === 'overview' && (
        <SealSection title="Visit history" description="Booking, gate-in, yard moves, surveys, devanning and gate-out, in order." flush>
          {!selectedContainerId ? noBox : timelineLoading && !timeline ? <SealEmpty icon="clock" title="Loading the history…" compact /> : !timeline?.milestones?.length ? (
            <SealEmpty icon="clock" title="Nothing recorded yet" message="Events appear here as the box moves through the facility." compact />
          ) : (
            <ol className="detail-timeline sk-timeline">
              {timeline.milestones.map((m: any, i: number) => (
                <li key={i} className="detail-timeline-item">
                  <span className="detail-timeline-dot" />
                  <div className="detail-timeline-content">
                    <div className="detail-timeline-title">{m.milestone}</div>
                    <div className="detail-timeline-meta">{sealDate(m.timestamp, true)}{(m.detail ?? m.reference) ? ` · ${m.detail ?? m.reference}` : ''}{m.actor ? ` · ${m.actor}` : ''}</div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </SealSection>
      )}

      {currentTab === 'gate-ocr' && (
        <div className="tm-split">
          <SealSection title="Record a scan" description="Enter what the gate camera or clerk read. The ISO 6346 check digit is tested on save.">
            <div className="sk-form">
              <SealField label="Container number" htmlFor="ocr-num" required><Input id="ocr-num" placeholder="MSCU1234567" value={ocr.candidate} onChange={e => setOcr({ ...ocr, candidate: e.target.value.toUpperCase() })} /></SealField>
              <SealField label={`Camera confidence: ${ocr.confidence}%`} hint="Leave at 100% for a number typed by a clerk.">
                <Slider min={50} max={100} step={1} value={[ocr.confidence]} onValueChange={v => setOcr({ ...ocr, confidence: v[0] })} aria-label="Camera confidence" />
              </SealField>
              <SealField label="Photo link" htmlFor="ocr-img" hint="Optional. The camera's snapshot URL."><Input id="ocr-img" type="url" value={ocr.imageUrl} onChange={e => setOcr({ ...ocr, imageUrl: e.target.value })} /></SealField>
              <SealFormActions><Button loading={busy === 'ocr'} onClick={ingestScan} disabled={!ocr.candidate.trim()}>Save scan</Button></SealFormActions>
            </div>
          </SealSection>
          <div className="sk-stack sk-gap">
            {reviewScan && (
              <SealSection title={`Review ${reviewScan.candidate_number}`} actions={<Button variant="ghost" size="icon" aria-label="Close review" onClick={() => setReviewScan(null)}><Icon name="x" size={14} /></Button>}>
                <div className="sk-form">
                  {reviewScan.image_url && <img src={reviewScan.image_url} alt={`Gate photo of ${reviewScan.candidate_number}`} className="tm-scan-photo" />}
                  {!reviewScan.check_digit_valid && <SealNote tone="warning">The check digit does not match. Compare the number painted on the box before confirming.</SealNote>}
                  <SealField label="Number on the box" htmlFor="ocr-fix"><Input id="ocr-fix" value={correctedNumber} onChange={e => setCorrectedNumber(e.target.value.toUpperCase())} /></SealField>
                  <SealFormActions>
                    <Button variant="outline" loading={busy === 'review'} onClick={() => reviewOcr('REJECT')}>Reject</Button>
                    <Button loading={busy === 'review'} onClick={() => reviewOcr(correctedNumber.trim().toUpperCase() === reviewScan.candidate_number ? 'APPROVE' : 'CORRECT')}>
                      {correctedNumber.trim().toUpperCase() === reviewScan.candidate_number ? 'Confirm' : 'Save correction'}
                    </Button>
                  </SealFormActions>
                </div>
              </SealSection>
            )}
            <SealSection title="Scans" flush>
              <DataTable columns={scanCols} rows={ocrScans ?? []} idKey="id" loading={ocrScans === null} defaultSortKey="at" defaultSortDir="desc"
                empty={ocrScans !== null && ocrScans.length === 0} emptyIcon="camera" emptyTitle="No scans yet"
                rowActions={s => s.review_status === 'PENDING_REVIEW' ? [{ label: 'Review', icon: 'eye', onClick: () => { setReviewScan(s); setCorrectedNumber(s.candidate_number); } }] : []} />
            </SealSection>
          </div>
        </div>
      )}

      {currentTab === 'yard-map' && (
        <div className="tm-split">
          <SealSection title="Suggest a space" description="Ranks free slots by fit and the boxes that would need moving.">
            <div className="sk-form">
              <SealField label="Container" htmlFor="rec-size">
                <Select value={rec.size} onValueChange={v => setRec({ ...rec, size: v })}><SelectTrigger id="rec-size" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="20GP">20 ft general (1 TEU)</SelectItem><SelectItem value="40GP">40 ft general (2 TEU)</SelectItem><SelectItem value="40HC">40 ft high cube (2 TEU)</SelectItem><SelectItem value="45HC">45 ft high cube (2 TEU)</SelectItem></SelectContent></Select>
              </SealField>
              <div className="tm-check"><Checkbox id="rec-reefer" checked={rec.reefer} onCheckedChange={c => setRec({ ...rec, reefer: c === true })} /><label htmlFor="rec-reefer">Needs a reefer plug</label></div>
              <SealFormActions><Button loading={busy === 'rec'} onClick={suggestSlot} disabled={!activeCompartmentId}>Suggest</Button></SealFormActions>
              {recommendation && (recommendation.topRecommendation ? (
                <div className="tm-pick">
                  <span className="sk-sub">Best space</span>
                  <span className="sk-row-wrap"><span className="tm-pick-code">{recommendation.topRecommendation.slotCode}</span><Badge variant="brand">Tier {recommendation.topRecommendation.recommendedTier}</Badge></span>
                  <span className="sk-sub">{recommendation.topRecommendation.explanation}</span>
                  <span className="sk-sub">Boxes to move first: {recommendation.topRecommendation.rehandles}</span>
                </div>
              ) : <SealNote tone="warning">No free space fits this box.</SealNote>)}
              <p className="sk-sub">Record the actual placement in <Link className="sk-link" to="/seal/yard-moves">Yard moves</Link>.</p>
            </div>
          </SealSection>
          <SealSection title="Spaces" description="Confirmed occupancy, from gate-ins and completed moves.">
            {yardSlots === null ? <SealEmpty icon="grid" title="Loading spaces…" compact /> : yardSlots.length === 0 ? (
              <SealEmpty icon="grid" title="No yard spaces" message="Add spaces on the Yard slots page." action={<Button variant="outline" onClick={() => navigate('/seal/yard-slots')}>Yard slots</Button>} compact />
            ) : (
              <ul className="tm-slots">
                {yardSlots.map(s => {
                  const cap = Number(s.capacityTeu ?? s.capacity_teu ?? 1), used = Number(s.occupiedTeu ?? 0), count = Number(s.occupiedCount ?? 0);
                  const pct = Math.min(100, Math.round((used / Math.max(1, cap)) * 100)), full = used >= cap;
                  return (
                    <li key={s.id} className="tm-slot">
                      <div className="tm-slot-head"><span className="sk-mono sk-strong">{s.code}</span><span className="sk-muted">{s.block ?? 'Yard'}</span></div>
                      <span>{count} box{count === 1 ? '' : 'es'} · {used}/{cap} TEU</span>
                      <span className="sk-bar" role="img" aria-label={`${pct}% full`}><span data-full={full} style={{ width: `${pct}%` }} /></span>
                      <span className="sk-sub">{full ? 'Full' : `${cap - used} TEU free`} · up to tier {Number(s.maxTier ?? s.max_tier ?? 3)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </SealSection>
        </div>
      )}

      {currentTab === 'surveys' && (!selectedContainerId ? <SealSection>{noBox}</SealSection> : (
        <div className="tm-split tm-split-even">
          <SealSection title="Damage survey" description="Inspect all six faces. Record one damage per survey line.">
            <div className="sk-form">
              <SealFormGrid columns={2}>
                <SealField label="Condition" htmlFor="sv-cond">
                  <Select value={survey.condition} onValueChange={v => setSurvey({ ...survey, condition: v })}><SelectTrigger id="sv-cond" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(CONDITION_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
                </SealField>
                <SealField label="Inspector" htmlFor="sv-insp"><Input id="sv-insp" value={survey.inspector} onChange={e => setSurvey({ ...survey, inspector: e.target.value })} /></SealField>
              </SealFormGrid>
              {survey.condition !== 'SOUND' && <>
                <SealField label="Face">
                  <div className="tm-faces" role="radiogroup" aria-label="Damaged face">
                    {FACES.map(f => <Button key={f} type="button" role="radio" aria-checked={survey.face === f} variant={survey.face === f ? 'default' : 'outline'} size="sm" onClick={() => setSurvey({ ...survey, face: f })}>{FACE_LABEL[f]}</Button>)}
                  </div>
                </SealField>
                <SealFormGrid columns={2}>
                  <SealField label="Part" htmlFor="sv-part" required><Input id="sv-part" placeholder="Door gasket" value={survey.component} onChange={e => setSurvey({ ...survey, component: e.target.value })} /></SealField>
                  <SealField label="Damage" htmlFor="sv-type" required><Input id="sv-type" placeholder="Torn" value={survey.damageType} onChange={e => setSurvey({ ...survey, damageType: e.target.value })} /></SealField>
                  <SealField label="Length (cm)" htmlFor="sv-len"><Input id="sv-len" type="number" min="0" value={survey.lengthCm} onChange={e => setSurvey({ ...survey, lengthCm: e.target.value })} /></SealField>
                  <SealField label="CEDEX code" htmlFor="sv-cedex"><Input id="sv-cedex" placeholder="CODG" value={survey.cedex} onChange={e => setSurvey({ ...survey, cedex: e.target.value.toUpperCase() })} /></SealField>
                </SealFormGrid>
              </>}
              <SealFormActions><Button loading={busy === 'survey'} onClick={recordSurvey}>Save survey</Button></SealFormActions>
            </div>
          </SealSection>

          <div className="sk-stack sk-gap">
            <SealSection title="Repair estimate" description={activeSurveyId ? 'Priced against the selected survey. Each save is a new version.' : 'Save or choose a survey first.'}>
              <div className="sk-form">
                <SealFormGrid columns={3}>
                  <SealField label="Labour hours" htmlFor="es-h"><Input id="es-h" type="number" min="0" step="0.5" value={estimate.hours} onChange={e => setEstimate({ ...estimate, hours: e.target.value })} /></SealField>
                  <SealField label="Rate per hour (USD)" htmlFor="es-r"><Input id="es-r" type="number" min="0" value={estimate.rate} onChange={e => setEstimate({ ...estimate, rate: e.target.value })} /></SealField>
                  <SealField label="Materials (USD)" htmlFor="es-m"><Input id="es-m" type="number" min="0" value={estimate.material} onChange={e => setEstimate({ ...estimate, material: e.target.value })} /></SealField>
                </SealFormGrid>
                {estValid && (
                  <div className="tm-sum">
                    <div><span>Labour</span><span className="sk-qty">{sealMoney(estHours * estRate, 'USD')}</span></div>
                    <div><span>Materials</span><span className="sk-qty">{sealMoney(estMaterial, 'USD')}</span></div>
                    <div><span>Total</span><span className="sk-qty">{sealMoney(estHours * estRate + estMaterial, 'USD')}</span></div>
                  </div>
                )}
                <SealFormActions><Button loading={busy === 'estimate'} onClick={submitEstimate} disabled={!activeSurveyId || !estValid}>Save estimate</Button></SealFormActions>
              </div>
            </SealSection>

            {timeline?.surveys?.length > 0 && (
              <SealSection title="Surveys on this visit">
                <div className="sk-form">
                  <SealFormGrid columns={2}>
                    <SealField label="Approved by (owner or agent)" htmlFor="es-appr"><Input id="es-appr" value={approverName} onChange={e => setApproverName(e.target.value)} /></SealField>
                    <SealField label="Technician" htmlFor="es-tech"><Input id="es-tech" value={technicianName} onChange={e => setTechnicianName(e.target.value)} /></SealField>
                  </SealFormGrid>
                  <ul className="tm-cards">
                    {timeline.surveys.map((s: any, i: number) => (
                      <li key={`${s.survey_id}-${s.estimate_id ?? i}`} className="tm-card">
                        <div className="tm-card-head">
                          <span className="sk-row-wrap"><strong>{CONDITION_LABEL[s.overall_condition] ?? s.overall_condition}</strong><span className="sk-sub">{sealDate(s.survey_date)}</span>{activeSurveyId === s.survey_id && <Badge variant="brand">Selected</Badge>}</span>
                          {s.estimate_id && <span className="sk-row-wrap"><SealStatus status={s.approval_status} /><SealStatus status={s.work_order_status} /></span>}
                        </div>
                        {s.estimate_id ? <>
                          <span>Estimate version {s.estimate_version}: <strong className="sk-qty">{sealMoney(s.total_estimate_amount, s.estimate_currency)}</strong></span>
                          <div className="tm-card-actions">
                            {s.approval_status === 'PENDING' && <>
                              <Button size="sm" loading={busy === `decide-${s.estimate_id}`} onClick={() => decideEstimate(s.estimate_id, 'APPROVED')}>Approve</Button>
                              <Button size="sm" variant="outline" disabled={busy === `decide-${s.estimate_id}`} onClick={() => decideEstimate(s.estimate_id, 'REJECTED')}>Reject</Button>
                            </>}
                            {s.approval_status === 'APPROVED' && s.work_order_status !== 'COMPLETED' && <Button size="sm" loading={busy === `complete-${s.estimate_id}`} onClick={() => completeRepair(s.estimate_id)}>Mark repaired</Button>}
                          </div>
                        </> : (
                          <div className="tm-card-head"><span className="sk-sub">No estimate yet</span>{activeSurveyId !== s.survey_id && <Button size="sm" variant="outline" onClick={() => setActiveSurveyId(s.survey_id)}>Price this survey</Button>}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </SealSection>
            )}
          </div>
        </div>
      ))}

      {currentTab === 'reefer' && (
        <div className="tm-split">
          <SealSection title="Record a reading" description="A manual reading from the controller display. It does not replace connected telemetry.">
            {!selectedContainerId ? noBox : (
              <div className="sk-form">
                <SealFormGrid columns={3}>
                  <SealField label="Setpoint °C" htmlFor="rf-sp"><Input id="rf-sp" type="number" step="0.1" value={reefer.setpoint} onChange={e => setReefer({ ...reefer, setpoint: e.target.value })} /></SealField>
                  <SealField label="Supply air °C" htmlFor="rf-sa"><Input id="rf-sa" type="number" step="0.1" value={reefer.supply} onChange={e => setReefer({ ...reefer, supply: e.target.value })} /></SealField>
                  <SealField label="Return air °C" htmlFor="rf-ra"><Input id="rf-ra" type="number" step="0.1" value={reefer.ret} onChange={e => setReefer({ ...reefer, ret: e.target.value })} /></SealField>
                </SealFormGrid>
                <SealFormActions><Button loading={busy === 'reefer'} onClick={recordReefer}>Save reading</Button></SealFormActions>
              </div>
            )}
          </SealSection>
          <SealSection title="Alerts" description="Temperature excursions and controllers that have stopped reporting.">
            {reeferAlerts === null ? <SealEmpty icon="activity" title="Loading alerts…" compact /> : reeferAlerts.length === 0 ? <SealEmpty icon="checkCircle" title="No alerts" compact /> : (
              <ul className="tm-cards">
                {reeferAlerts.map(a => (
                  <li key={a.id} className="tm-card" data-tone={a.alert_status === 'ACTIVE' ? 'error' : undefined}>
                    <div className="tm-card-head">
                      <span className="sk-row-wrap"><Badge variant={a.alert_status === 'ACTIVE' ? 'error' : 'gray'}>{String(a.severity ?? '').toLowerCase() || 'alert'}</Badge><span className="sk-mono sk-strong">{a.container_number}</span><span className="sk-sub">{a.alert_status === 'ACTIVE' ? 'Open' : 'Acknowledged'} · {sealDate(a.created_at, true)}</span></span>
                      {a.alert_status === 'ACTIVE' && <Button size="sm" variant="outline" loading={busy === `ack-${a.id}`} onClick={() => ackAlert(a.id)}>Acknowledge</Button>}
                    </div>
                    <span>{a.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </SealSection>
        </div>
      )}

      {currentTab === 'rail' && (
        <div className="tm-split">
          <SealSection title="Schedule a train">
            <div className="sk-form">
              <SealField label="Train number" htmlFor="tr-num" required><Input id="tr-num" value={train.number} onChange={e => setTrain({ ...train, number: e.target.value.toUpperCase() })} /></SealField>
              <SealField label="Rail operator" htmlFor="tr-op" required><Input id="tr-op" value={train.operator} onChange={e => setTrain({ ...train, operator: e.target.value })} /></SealField>
              <SealFormActions><Button loading={busy === 'train'} onClick={scheduleTrain} disabled={!activeCompartmentId}>Schedule</Button></SealFormActions>
            </div>
          </SealSection>
          <div className="sk-stack sk-gap">
            {consistTrainId && (
              <SealSection title={`Change train ${railTrains?.find(t => t.id === consistTrainId)?.train_number ?? ''}`} description="Any load plan built on the old wagon list is marked for redoing.">
                <div className="sk-form">
                  <SealField label="What changed" htmlFor="tr-why" required><Input id="tr-why" placeholder="Three wagons uncoupled" value={consistReason} onChange={e => setConsistReason(e.target.value)} /></SealField>
                  <SealFormActions><Button variant="outline" onClick={() => setConsistTrainId('')}>Cancel</Button><Button loading={busy === 'consist'} onClick={changeConsist}>Save change</Button></SealFormActions>
                </div>
              </SealSection>
            )}
            <SealSection title="Trains" flush>
              <DataTable columns={trainCols} rows={railTrains ?? []} idKey="id" loading={railTrains === null}
                empty={railTrains !== null && railTrains.length === 0} emptyIcon="train" emptyTitle="No trains scheduled"
                rowActions={t => [{ label: 'Change wagons', icon: 'edit', onClick: () => { setConsistTrainId(t.id); setConsistReason(''); } }]} />
            </SealSection>
          </div>
        </div>
      )}

      {currentTab === 'handling-units' && (
        <div className="tm-split">
          <SealSection title="Split a unit" description="Repack one unit into two. The parts must add up to the original. Moving stock between locations is a transfer, not a split.">
            <div className="sk-form">
              <SealField label="Unit" htmlFor="hu-parent">
                <Select value={splitUnitId || undefined} onValueChange={setSplitUnitId} disabled={splittable.length === 0}><SelectTrigger id="hu-parent" className="w-full"><SelectValue placeholder={splittable.length ? 'Choose a unit' : 'No unit can be split'} /></SelectTrigger>
                  <SelectContent>{splittable.map(u => <SelectItem key={u.id} value={u.id}>{u.unit_code} · {Number(u.quantity).toLocaleString()} {u.uom}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealFormGrid columns={2}>
                <SealField label="First part" htmlFor="hu-a"><Input id="hu-a" type="number" min="0" value={split.a} onChange={e => setSplit({ ...split, a: e.target.value })} /></SealField>
                <SealField label="Second part" htmlFor="hu-b"><Input id="hu-b" type="number" min="0" value={split.b} onChange={e => setSplit({ ...split, b: e.target.value })} /></SealField>
              </SealFormGrid>
              {parentUnit && (split.a || split.b) && (
                <SealNote tone={splitOk ? 'success' : 'warning'}>{splitSum.toLocaleString()} of {Number(parentUnit.quantity).toLocaleString()} {parentUnit.uom}{splitOk ? '. Ready to split.' : ' allocated.'}</SealNote>
              )}
              {parentUnit && <p className="sk-sub">The parts become {childCode(parentUnit.unit_code, 1)} and {childCode(parentUnit.unit_code, 2)}.</p>}
              <SealFormActions><Button loading={busy === 'split'} onClick={splitUnit} disabled={!splitOk}>Split</Button></SealFormActions>
            </div>
          </SealSection>
          <div className="sk-stack sk-gap">
          <SealSection title="Record a unit" description="A pallet, crate, coil or other piece handled as one.">
            <div className="sk-form">
              <SealFormGrid columns={4}>
                <SealField label="Unit code" htmlFor="nu-code" required><Input id="nu-code" maxLength={50} placeholder="PLT-0001" value={newUnit.code} onChange={e => setNewUnit({ ...newUnit, code: e.target.value.toUpperCase() })} /></SealField>
                <SealField label="Type" htmlFor="nu-type">
                  <Select value={newUnit.type} onValueChange={v => setNewUnit({ ...newUnit, type: v })}><SelectTrigger id="nu-type" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(UNIT_TYPES).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
                </SealField>
                <SealField label="Quantity" htmlFor="nu-qty" required><Input id="nu-qty" type="number" min="0" step="any" value={newUnit.qty} onChange={e => setNewUnit({ ...newUnit, qty: e.target.value })} /></SealField>
                <SealField label="Unit of measure" htmlFor="nu-uom" required><Input id="nu-uom" maxLength={20} value={newUnit.uom} onChange={e => setNewUnit({ ...newUnit, uom: e.target.value.toUpperCase() })} /></SealField>
              </SealFormGrid>
              <SealFormActions><Button loading={busy === 'unit'} onClick={addUnit} disabled={!activeCompartmentId || newUnit.code.trim().length < 2 || !(newQty > 0)}>Record unit</Button></SealFormActions>
            </div>
          </SealSection>
          <SealSection title="Units" flush>
            <DataTable columns={unitCols} rows={handlingUnits ?? []} idKey="id" loading={handlingUnits === null}
              empty={handlingUnits !== null && handlingUnits.length === 0} emptyIcon="package" emptyTitle="No units recorded"
              rowActions={u => splittable.some(x => x.id === u.id) ? [{ label: 'Split', icon: 'layers', onClick: () => { setSplitUnitId(u.id); setSplit({ a: '', b: '' }); } }] : []} />
          </SealSection>
          </div>
        </div>
      )}

      {currentTab === 'edi' && (
        <div className="tm-split">
          <SealSection title="Tell the line" description="Builds a CODECO gate message (UN/EDIFACT D95B) for the chosen box. Delivery and the line's acknowledgement show in the log.">
            {!selectedContainerId ? noBox : (
              <div className="sk-form">
                <SealField label="Event" htmlFor="edi-ev">
                  <Select value={edi.event} onValueChange={v => setEdi({ ...edi, event: v as 'GATE_IN' | 'GATE_OUT' })}><SelectTrigger id="edi-ev" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="GATE_IN">Gate in</SelectItem><SelectItem value="GATE_OUT">Gate out</SelectItem></SelectContent></Select>
                </SealField>
                <SealField label="Line's partner code" htmlFor="edi-p" required hint="The code the line gave you for EDI, for example its SCAC or BIC prefix."><Input id="edi-p" value={edi.partner} onChange={e => setEdi({ ...edi, partner: e.target.value.toUpperCase() })} /></SealField>
                <SealFormActions><Button loading={busy === 'edi'} onClick={queueCodeco}>Queue message</Button></SealFormActions>
              </div>
            )}
          </SealSection>
          <div className="sk-stack sk-gap">
            <SealSection title="Message log" flush>
              <DataTable columns={ediCols} rows={ediMessages ?? []} idKey="id" loading={ediMessages === null}
                empty={ediMessages !== null && ediMessages.length === 0} emptyIcon="terminal" emptyTitle="No messages yet"
                rowActions={m => [
                  { label: 'View message', icon: 'eye', onClick: () => setPayload({ ref: m.interchange_control_ref, text: m.payload_edi }) },
                  { label: 'Send again', icon: 'refresh', onClick: () => replayEdi(m.id) },
                ]} />
            </SealSection>
            {payload && (
              <SealSection title={`Message ${payload.ref}`} actions={<>
                <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(payload.text); showAlert('Copied.', { variant: 'success' }); } catch { showAlert('Select the text and copy it.'); } }}><Icon name="copy" size={14} /><span>Copy</span></Button>
                <Button variant="ghost" size="icon" aria-label="Close message" onClick={() => setPayload(null)}><Icon name="x" size={14} /></Button>
              </>}>
                <pre className="tm-edifact">{payload.text}</pre>
              </SealSection>
            )}
          </div>
        </div>
      )}

      {currentTab === 'tariffs' && (
        <div className="tm-split">
          <SealSection title="Estimate charges" description="A quote only. Nothing is posted or invoiced.">
            <div className="sk-form">
              <SealField label="Rate card" htmlFor="tc-bench">
                <Select value={calc.benchmark} onValueChange={v => setCalc({ ...calc, benchmark: v })}><SelectTrigger id="tc-bench" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AFRI_ICD">AfriICD (band 1: USD 20 / 40)</SelectItem><SelectItem value="HESU_ICD">HESU ICD (band 1: USD 25 / 50)</SelectItem>
                    <SelectItem value="ZAMCARGO_ICD">Zamcargo (band 1: USD 30 / 60)</SelectItem><SelectItem value="PMM_ICD">PMM ICD (band 1: USD 40 / 80)</SelectItem>
                    <SelectItem value="TPA_STANDARD">TPA 2026 standard tariff</SelectItem>
                  </SelectContent></Select>
              </SealField>
              <SealFormGrid columns={3}>
                <SealField label="Size" htmlFor="tc-size">
                  <Select value={calc.size} onValueChange={v => setCalc({ ...calc, size: v })}><SelectTrigger id="tc-size" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="20GP">20 ft</SelectItem><SelectItem value="40GP">40 ft</SelectItem></SelectContent></Select>
                </SealField>
                <SealField label="Days in yard" htmlFor="tc-days" required><Input id="tc-days" type="number" min="0" value={calc.days} onChange={e => setCalc({ ...calc, days: e.target.value })} /></SealField>
                <SealField label="Free days" htmlFor="tc-free"><Input id="tc-free" type="number" min="0" value={calc.freeDays} onChange={e => setCalc({ ...calc, freeDays: e.target.value })} /></SealField>
              </SealFormGrid>
              <div className="tm-check"><Checkbox id="tc-dg" checked={calc.dg} onCheckedChange={c => setCalc({ ...calc, dg: c === true })} /><label htmlFor="tc-dg">Dangerous goods</label></div>
              <SealFormActions><Button loading={busy === 'calc'} onClick={estimateCharges} disabled={!calc.days.trim()}>Estimate</Button></SealFormActions>
              <p className="sk-sub">To bill a customer, use <Link className="sk-link" to="/seal/billing/invoices">Charges and invoices</Link>.</p>
            </div>
          </SealSection>
          <SealSection title="Estimate" flush>
            {!calcResult ? <SealEmpty icon="tag" title="No estimate yet" message="Fill in the box details and estimate." compact /> : <>
              <div className="sk-section-body">
                <SealFacts columns={3} items={[
                  { label: 'Storage', value: <span className="sk-stack"><span className="sk-amount">{sealMoney(calcResult.storageChargeUsd, 'USD')}</span><span className="sk-sub">{calcResult.chargeableDays} chargeable days</span></span> },
                  { label: 'Handling and DG', value: <span className="sk-amount">{sealMoney(Number(calcResult.handlingFeeUsd) + Number(calcResult.dgFeeUsd), 'USD')}</span> },
                  { label: 'Total', value: <span className="sk-amount">{sealMoney(calcResult.totalChargeUsd, 'USD')}</span> },
                ]} />
              </div>
              <div className="sk-scroll">
                <table className="settings-table">
                  <thead><tr><th>Band</th><th className="sk-num">Days</th><th className="sk-num">Daily rate</th><th className="sk-num">Amount</th></tr></thead>
                  <tbody>{(calcResult.bandBreakdown ?? []).map((b: any, i: number) => (
                    <tr key={i}><td>{b.band}</td><td className="sk-num">{b.days}</td><td className="sk-num">{sealMoney(b.rate, 'USD')}</td><td className="sk-num"><strong>{sealMoney(b.subtotal, 'USD')}</strong></td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>}
          </SealSection>
        </div>
      )}
    </SealPage>
  );
}
