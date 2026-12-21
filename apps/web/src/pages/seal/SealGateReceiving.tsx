import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from '../../lib/router.js';
import type { SealAppointment } from '@hudumika/types';
import { PageHeader } from '../../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../../components/fleetora/FleetoraKit.js';
import { KanbanBoard, type KanbanColumn } from '../../components/ui/kanban-board.js';
import { Card } from '../../components/ui/card.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Input } from '../../components/ui/input.js';
import { Banner } from '../../components/ui/alert.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { Combobox } from '../../components/ui/combobox.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group.js';
import { SearchToolbar, SingleSelectFilter } from '../../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { ListPagination, paginate, useListPagination } from '../../components/ui/list-pagination.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '../../components/ui/dropdown-menu.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { useSealCompartmentId } from '../../hooks/useSealCompartment.js';
import { SealConsignments, type Consignment } from '../SealConsignments.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealToolbar } from './SealKit.js';

type ReceivingView = 'visits' | 'shipments';
type Tone = 'brand' | 'success' | 'warning' | 'error' | 'info' | 'gray';

const VEHICLE: Record<string, { label: string; tone: Tone }> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  CHECKED_IN: { label: 'Checked in', tone: 'warning' },
  AT_DOCK: { label: 'At dock', tone: 'brand' },
  COMPLETED: { label: 'Departed', tone: 'gray' },
  CANCELLED: { label: 'Cancelled', tone: 'gray' },
  NO_SHOW: { label: 'No show', tone: 'error' },
};
const CARGO_LABEL: Record<string, string> = {
  EXPECTED: 'Expected', ARRIVED_AT_GATE: 'At gate', GATE_IN_COMPLETE: 'Gated in', IN_YARD: 'In yard', AWAITING_CUSTOMS: 'Awaiting customs',
  UNDER_EXAMINATION: 'Examination', RELEASED_FOR_DEVANNING: 'Ready to tally', DEVANNING: 'Tallying', DEVANNED: 'Received', EMPTY_RETURNED: 'Received',
  HELD_BY_CUSTOMS: 'Held by customs', HELD_BY_AGENCY: 'Held by agency', DAMAGED: 'Damaged hold', SHORT_SHIPPED: 'Short shipped', REJECTED_AT_GATE: 'Rejected',
};
function cargoTone(status: string): Tone {
  if (status === 'DEVANNED' || status === 'EMPTY_RETURNED') return 'success';
  if (status.startsWith('HELD') || status === 'DAMAGED' || status === 'REJECTED_AT_GATE') return 'error';
  return 'warning';
}
const PURPOSE_OPTIONS = [{ value: 'INBOUND', label: 'Delivery' }, { value: 'OUTBOUND', label: 'Collection' }];
const VEHICLE_FILTER_OPTIONS = Object.entries(VEHICLE).map(([value, v]) => ({ value, label: v.label }));
const closed = (status: string) => ['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(status);
const STEPS = ['SCHEDULED', 'CHECKED_IN', 'AT_DOCK', 'COMPLETED'];
const BOARD_COLUMNS: KanbanColumn[] = [
  { id: 'SCHEDULED', label: 'Scheduled', color: 'var(--blue)' },
  { id: 'CHECKED_IN', label: 'Checked in', color: 'var(--gold)' },
  { id: 'AT_DOCK', label: 'At dock', color: 'var(--teal)' },
  { id: 'COMPLETED', label: 'Departed', color: 'var(--ink3)' },
];
const NEXT: Record<string, { to: string; label: string }> = {
  SCHEDULED: { to: 'CHECKED_IN', label: 'Check in' },
  CHECKED_IN: { to: 'AT_DOCK', label: 'Dock' },
  AT_DOCK: { to: 'COMPLETED', label: 'Mark departed' },
};
const time = (v: string) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const docLabel = (c?: Consignment | null, fallback?: string | null) => c ? `${c.transport_doc_type} ${c.transport_doc_number || '(no ref)'}` : (fallback || 'Open shipment');

/** Four steps of the vehicle's visit. Closed visits that never arrived show none. */
function VisitStepper({ status }: { status: string }) {
  const current = STEPS.indexOf(status);
  if (current < 0) return null;
  return (
    <ol className="sk-stepper" aria-label={`Vehicle progress: ${VEHICLE[status]?.label ?? status}`}>
      {STEPS.map((s, i) => <li key={s} data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} title={VEHICLE[s].label} />)}
    </ol>
  );
}

/**
 * Gate & receiving: vehicle visits (who is at the gate today) and shipments
 * (the paperwork and cargo). Vehicle and cargo status are shown separately
 * because a truck can leave while its cargo is still held.
 */
export function SealGateReceiving() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [scope] = useSealCompartmentId();
  const isMobile = useIsMobile();

  const defaultView: ReceivingView = location.pathname.startsWith('/seal/consignments') ? 'shipments' : 'visits';
  const view: ReceivingView = (searchParams.get('view') as ReceivingView) || defaultView;
  const setView = (next: ReceivingView) => {
    const p = new URLSearchParams(searchParams);
    p.set('view', next);
    if (location.pathname !== '/seal/gate-receiving') navigate(`/seal/gate-receiving?${p.toString()}`);
    else setSearchParams(p);
  };

  const [date, setDate] = useState<Date | undefined>(() => parseDateOnly(searchParams.get('date') ?? '') ?? new Date());
  const [appointments, setAppointments] = useState<SealAppointment[]>([]);
  const [consignments, setConsignments] = useState<Consignment[]>([]);
  const [compartments, setCompartments] = useState<{ id: string; code: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const { page, setPage, pageSize, setPageSize } = useListPagination(10);
  const [viewMode, setViewMode] = useState<'table' | 'board'>(() => {
    try { return (localStorage.getItem('hudumika_seal_gate_view') as 'table' | 'board') || 'table'; } catch { return 'table'; }
  });
  const changeViewMode = (m: string) => {
    if (m !== 'table' && m !== 'board') return;
    setViewMode(m);
    try { localStorage.setItem('hudumika_seal_gate_view', m); } catch { /* per-browser preference only */ }
  };

  const [showWalkIn, setShowWalkIn] = useState(false);
  const [walkInFacility, setWalkInFacility] = useState('');
  const [walkInType, setWalkInType] = useState<'INBOUND' | 'OUTBOUND'>('INBOUND');
  const [walkInPlate, setWalkInPlate] = useState('');
  const [walkInDriver, setWalkInDriver] = useState('');
  const [walkInConsignmentId, setWalkInConsignmentId] = useState('');
  const [savingWalkIn, setSavingWalkIn] = useState(false);

  const loadData = useCallback(() => {
    setLoading(true);
    const aptParams = new URLSearchParams();
    if (scope) aptParams.set('compartment_id', scope);
    if (date) {
      const from = new Date(date); from.setHours(0, 0, 0, 0);
      const to = new Date(from); to.setDate(to.getDate() + 1);
      aptParams.set('from', from.toISOString());
      aptParams.set('to', to.toISOString());
    }
    Promise.all([
      apiFetch<SealAppointment[]>(`/v1/seal/appointments?${aptParams}`),
      apiFetch<Consignment[]>(`/v1/seal/consignments${scope ? `?compartment_id=${scope}` : ''}`),
      apiFetch<{ id: string; code: string; name: string }[]>('/v1/seal/compartments'),
    ]).then(([apts, cons, comps]) => {
      setAppointments(Array.isArray(apts) ? apts : []);
      setConsignments(Array.isArray(cons) ? cons : []);
      const list = Array.isArray(comps) ? comps : [];
      setCompartments(list);
      setWalkInFacility(prev => prev || scope || list[0]?.id || '');
      setError(null);
    }).catch(err => setError(err?.message || 'Gate visits could not be loaded.'))
      .finally(() => setLoading(false));
  }, [scope, date]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => { if (scope) setWalkInFacility(scope); }, [scope]);
  useEffect(() => { setPage(1); }, [search, typeFilter, statusFilter, date, scope, setPage]);

  const consignmentById = useMemo(() => new Map(consignments.map(c => [c.id, c])), [consignments]);
  const shipmentOptions = useMemo(() => consignments.map(c => ({ value: c.id, label: docLabel(c), sublabel: c.owner_name ?? undefined })), [consignments]);

  const filteredVisits = useMemo(() => appointments.filter(a => {
    if (typeFilter && a.appointment_type !== typeFilter) return false;
    if (statusFilter && a.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (q) {
      const linked = a.consignment_id ? consignmentById.get(a.consignment_id) : undefined;
      const hay = [a.reference, a.vehicle_plate, a.driver_name, a.consignment_ref, linked?.transport_doc_number, linked?.owner_name, a.compartment_name].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }), [appointments, typeFilter, statusFilter, search, consignmentById]);
  const { visible: pagedVisits } = paginate(filteredVisits, page, pageSize);

  const scheduled = appointments.filter(r => r.status === 'SCHEDULED').length;
  const onSite = appointments.filter(r => r.status === 'CHECKED_IN' || r.status === 'AT_DOCK').length;
  const departed = appointments.filter(r => r.status === 'COMPLETED').length;
  const unlinked = appointments.filter(r => r.appointment_type !== 'OUTBOUND' && !r.consignment_id && !closed(r.status)).length;
  const dayLabel = date ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'All dates';
  const isToday = !!date && toDateOnlyString(date) === toDateOnlyString(new Date());

  function updateDate(next: Date | undefined) {
    setDate(next);
    const p = new URLSearchParams(searchParams);
    if (next) p.set('date', toDateOnlyString(next)); else p.delete('date');
    setSearchParams(p);
  }

  async function transitionVisit(id: string, status: string, label?: string) {
    if (status === 'CANCELLED' || status === 'NO_SHOW') {
      const ok = await showConfirm(status === 'CANCELLED' ? 'Cancel this gate visit?' : 'Mark this vehicle as a no show?', {
        title: label || 'Update gate visit', confirmLabel: status === 'CANCELLED' ? 'Cancel visit' : 'Mark no show', variant: 'danger',
      });
      if (!ok) return;
    }
    setBusyId(id);
    try {
      await apiFetch(`/v1/seal/appointments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      loadData();
    } catch (err: any) { showAlert(err?.message || 'The visit could not be updated.'); } finally { setBusyId(null); }
  }

  async function linkConsignment(appointmentId: string, consignmentId: string) {
    if (!consignmentId) return;
    setBusyId(appointmentId);
    try {
      await apiFetch(`/v1/seal/appointments/${appointmentId}`, { method: 'PATCH', body: JSON.stringify({ consignmentId }) });
      showAlert('Shipment linked to the visit.', { variant: 'success' });
      loadData();
    } catch (err: any) { showAlert(err?.message || 'The shipment could not be linked.'); } finally { setBusyId(null); }
  }

  async function handleRecordWalkIn(e: React.FormEvent) {
    e.preventDefault();
    if (!walkInFacility) { showAlert('Choose the facility the vehicle arrived at.'); return; }
    setSavingWalkIn(true);
    try {
      const created = await apiFetch<SealAppointment>('/v1/seal/appointments', {
        method: 'POST',
        body: JSON.stringify({
          compartmentId: walkInFacility, appointmentType: walkInType, scheduledAt: new Date().toISOString(),
          reference: `WALKIN-${Date.now().toString().slice(-4)}`, vehiclePlate: walkInPlate.trim() || null, driverName: walkInDriver.trim() || null,
          consignmentId: walkInType === 'INBOUND' && walkInConsignmentId ? walkInConsignmentId : null, notes: 'Walk-in arrival recorded at gate',
        }),
      });
      await apiFetch(`/v1/seal/appointments/${created.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'CHECKED_IN' }) });
      setShowWalkIn(false); setWalkInPlate(''); setWalkInDriver(''); setWalkInConsignmentId('');
      showAlert('Walk-in checked in.', { variant: 'success' });
      loadData();
    } catch (err: any) { showAlert(err?.message || 'The walk-in could not be recorded.'); } finally { setSavingWalkIn(false); }
  }

  function handleBoardDrop(id: string, from: string, to: string) {
    const allowed: Record<string, string[]> = { SCHEDULED: ['CHECKED_IN'], CHECKED_IN: ['AT_DOCK', 'COMPLETED'], AT_DOCK: ['COMPLETED'] };
    if (!allowed[from]?.includes(to)) { showAlert('A visit only moves forward: scheduled, checked in, at dock, departed.'); return; }
    // Docking needs a door, and departing from a door needs it recorded off the door first: open the visit.
    if (to === 'AT_DOCK' || from === 'AT_DOCK') { navigate(`/seal/gate-visits/${id}`); return; }
    void transitionVisit(id, to);
  }

  function VisitActions({ a }: { a: SealAppointment }) {
    const isCollection = a.appointment_type === 'OUTBOUND';
    const isBusy = busyId === a.id;
    const next = NEXT[a.status];
    return (
      <div className="sk-row-wrap">
        {/* Arrival is one click; docking needs a door and the rest are timed events, so they open the visit. */}
        {a.status === 'SCHEDULED' && next && <Button size="sm" variant="outline" loading={isBusy} onClick={() => transitionVisit(a.id, next.to)}>{next.label}</Button>}
        {(a.status === 'CHECKED_IN' || a.status === 'AT_DOCK') && <Button size="sm" variant="outline" onClick={() => navigate(`/seal/gate-visits/${a.id}`)}>{a.status === 'CHECKED_IN' ? 'Dock or depart' : 'Door & handling'}</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`More actions for ${a.vehicle_plate || a.reference || 'visit'}`} disabled={isBusy}><Icon name="moreHorizontal" size={16} /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/seal/gate-visits/${a.id}`)}><Icon name="eye" size={14} /><span>Open visit (dock, link booking, history)</span></DropdownMenuItem>
            {!isCollection && a.consignment_id && <DropdownMenuItem onClick={() => navigate(`/seal/consignments/${a.consignment_id}`)}><Icon name="package" size={14} /><span>Open shipment</span></DropdownMenuItem>}
            {isCollection && <DropdownMenuItem onClick={() => navigate('/seal/fulfillment')}><Icon name="truck" size={14} /><span>Dispatch orders</span></DropdownMenuItem>}
            {!closed(a.status) && <DropdownMenuItem onClick={() => navigate(`/seal/appointments/${a.id}/edit`)}><Icon name="edit" size={14} /><span>Reschedule</span></DropdownMenuItem>}
            {!closed(a.status) && <DropdownMenuSeparator />}
            {a.status === 'SCHEDULED' && <DropdownMenuItem onClick={() => transitionVisit(a.id, 'NO_SHOW', 'Mark no show')}><Icon name="clock" size={14} /><span>No show</span></DropdownMenuItem>}
            {!closed(a.status) && <DropdownMenuItem className="text-destructive" onClick={() => transitionVisit(a.id, 'CANCELLED', 'Cancel visit')}><Icon name="close" size={14} /><span>Cancel visit</span></DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  function CargoCell({ a, compact }: { a: SealAppointment; compact?: boolean }) {
    const linked = a.consignment_id ? consignmentById.get(a.consignment_id) : undefined;
    if (a.appointment_type === 'OUTBOUND') return <Link className="sk-link" to="/seal/fulfillment">Dispatch orders</Link>;
    if (a.consignment_id) return (
      <span className="sk-stack">
        <Link className="sk-link sk-mono" to={`/seal/consignments/${a.consignment_id}`}>{docLabel(linked, a.consignment_ref)}</Link>
        {!compact && linked?.owner_name && <span className="sk-row sk-sub"><CompanyAvatar name={linked.owner_name} size={16} />{linked.owner_name}</span>}
      </span>
    );
    return (
      <div className="sk-link-picker">
        <Combobox options={shipmentOptions} value="" onChange={v => linkConsignment(a.id, v)} disabled={busyId === a.id}
          placeholder="Link shipment…" emptyText="No matching shipments." aria-label={`Link a shipment to ${a.vehicle_plate || a.reference || 'this visit'}`} />
      </div>
    );
  }

  function StatusCell({ a }: { a: SealAppointment }) {
    const linked = a.consignment_id ? consignmentById.get(a.consignment_id) : undefined;
    const v = VEHICLE[a.status];
    return (
      <div className="sk-stack sk-status-cell">
        <VisitStepper status={a.status} />
        <span className="sk-row-wrap">
          <Badge variant={v?.tone ?? 'gray'}>Vehicle: {v?.label ?? a.status}</Badge>
          {a.appointment_type === 'OUTBOUND' ? <Badge variant="info">Collection</Badge>
            : linked ? <Badge variant={cargoTone(linked.status)}>Cargo: {CARGO_LABEL[linked.status] ?? linked.status}</Badge>
            : <Badge variant="gray">No shipment linked</Badge>}
        </span>
      </div>
    );
  }

  const columns: TableColumn<SealAppointment>[] = [
    { key: 'time', header: 'Time', sortable: true, sortValue: a => a.scheduled_at, width: '130px', render: a => (
      <span className="sk-stack"><strong>{time(a.scheduled_at)}</strong><span className="sk-sub">{a.appointment_type === 'OUTBOUND' ? 'Collection' : 'Delivery'}{a.reference ? ` · ${a.reference}` : ''}</span></span>
    ) },
    { key: 'vehicle', header: 'Vehicle and driver', render: a => (
      <span className="sk-stack">
        <span className="sk-mono sk-strong">{a.vehicle_plate || 'Plate not recorded'}</span>
        {a.driver_name ? <span className="sk-row sk-sub"><PersonAvatar name={a.driver_name} kind="drivers" size={18} />{a.driver_name}</span> : <span className="sk-sub">Driver not recorded</span>}
      </span>
    ) },
    { key: 'facility', header: 'Facility', hideAt: 'md', render: a => a.compartment_name ?? <span className="sk-muted">—</span> },
    { key: 'cargo', header: 'Shipment or order', render: a => <CargoCell a={a} /> },
    { key: 'status', header: 'Status', render: a => <StatusCell a={a} /> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', render: a => <VisitActions a={a} /> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, 'Gate & receiving']} titlePlain="Gate and" titleEm="receiving"
        subtitle="Vehicles at the gate and the shipments they bring. A truck's status and its cargo's status are tracked separately."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={loadData}><Icon name="refresh" size={14} /></Button>
          <Button variant="outline" onClick={() => setShowWalkIn(v => !v)} aria-expanded={showWalkIn}><Icon name="plus" size={14} /><span>Walk-in</span></Button>
          <Button variant="outline" onClick={() => navigate('/seal/appointments/new')}><Icon name="calendar" size={14} /><span>Book visit</span></Button>
          <Button onClick={() => navigate('/seal/consignments/new')}><Icon name="plus" size={14} /><span>New shipment</span></Button>
        </>} />

      {showWalkIn && (
        <SealSection title="Walk-in vehicle" description="A vehicle that arrived without a booking. It is checked in straight away.">
          <form onSubmit={handleRecordWalkIn} className="sk-form">
            <SealFormGrid columns={isMobile ? 2 : 4}>
              <SealField label="Facility" htmlFor="wi-facility" required>
                <Select value={walkInFacility} onValueChange={setWalkInFacility}>
                  <SelectTrigger id="wi-facility" className="w-full"><SelectValue placeholder="Choose facility" /></SelectTrigger>
                  <SelectContent>{compartments.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </SealField>
              <SealField label="Purpose" htmlFor="wi-purpose">
                <Select value={walkInType} onValueChange={v => setWalkInType(v as 'INBOUND' | 'OUTBOUND')}>
                  <SelectTrigger id="wi-purpose" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="INBOUND">Delivery</SelectItem><SelectItem value="OUTBOUND">Collection</SelectItem></SelectContent>
                </Select>
              </SealField>
              <SealField label="Vehicle plate" htmlFor="wi-plate">
                <Input id="wi-plate" placeholder="T 412 DKL" value={walkInPlate} onChange={e => setWalkInPlate(e.target.value)} />
              </SealField>
              <SealField label="Driver" htmlFor="wi-driver">
                <Input id="wi-driver" value={walkInDriver} onChange={e => setWalkInDriver(e.target.value)} />
              </SealField>
              {walkInType === 'INBOUND'
                ? <SealField label="Shipment" hint="Optional. You can link it later." wide>
                    <Combobox options={shipmentOptions} value={walkInConsignmentId} onChange={setWalkInConsignmentId} placeholder="Link later" emptyText="No matching shipments." aria-label="Shipment" />
                  </SealField>
                : <SealField label="Collection" wide><p className="sk-hint">Collections are matched to dispatch orders.</p></SealField>}
            </SealFormGrid>
            <SealFormActions>
              <Button type="button" variant="outline" onClick={() => setShowWalkIn(false)}>Cancel</Button>
              <Button type="submit" loading={savingWalkIn}>Check in</Button>
            </SealFormActions>
          </form>
        </SealSection>
      )}

      <Tabs value={view} onValueChange={v => setView(v as ReceivingView)}>
        <TabsList>
          <TabsTrigger value="visits"><Icon name="calendar" size={14} /><span>Visits ({appointments.length})</span></TabsTrigger>
          <TabsTrigger value="shipments"><Icon name="package" size={14} /><span>Shipments ({consignments.length})</span></TabsTrigger>
        </TabsList>

        <TabsContent value="visits" className="sk-page">
          {error && <Banner variant="error"><span>{error}</span><Button variant="outline" size="sm" onClick={loadData}>Retry</Button></Banner>}
          <MetricsRow cards={[
            { title: 'Scheduled', value: String(scheduled), icon: 'calendar', comparisonLabel: dayLabel },
            { title: 'On site', value: String(onSite), icon: 'truck', emphasis: 'primary', comparisonLabel: 'At the gate or a dock' },
            { title: 'Departed', value: String(departed), icon: 'checkCircle', comparisonLabel: 'Cargo tracked on the shipment' },
            { title: 'Need a shipment', value: String(unlinked), icon: 'link', comparisonLabel: 'Open deliveries not linked' },
          ]} />

          <SealSection flush>
            <div className="sk-section-body">
              <SealToolbar end={!isMobile && (
                <ToggleGroup type="single" value={viewMode} onValueChange={changeViewMode} aria-label="Layout">
                  <ToggleGroupItem value="table" aria-label="Table"><Icon name="list" size={14} /></ToggleGroupItem>
                  <ToggleGroupItem value="board" aria-label="Board"><Icon name="columns" size={14} /></ToggleGroupItem>
                </ToggleGroup>
              )}>
                <ToggleGroup type="single" value={isToday ? 'today' : date ? 'day' : 'all'} onValueChange={v => { if (v === 'today') updateDate(new Date()); if (v === 'all') updateDate(undefined); }} aria-label="Dates">
                  <ToggleGroupItem value="today">Today</ToggleGroupItem>
                  <ToggleGroupItem value="all">All dates</ToggleGroupItem>
                </ToggleGroup>
                <div className="sk-date"><DatePicker date={date} onChange={updateDate} aria-label="Visit date" /></div>
                <SingleSelectFilter label="Purpose" value={typeFilter} onChange={setTypeFilter} options={PURPOSE_OPTIONS} />
                <SingleSelectFilter label="Vehicle" value={statusFilter} onChange={setStatusFilter} options={VEHICLE_FILTER_OPTIONS} />
              </SealToolbar>
              <SearchToolbar search={search} onSearch={setSearch} placeholder="Search plate, booking, driver or shipment" activeFilterCount={(typeFilter ? 1 : 0) + (statusFilter ? 1 : 0)} />
            </div>

            {loading ? <SectionLoading label="Loading gate visits…" /> : filteredVisits.length === 0 ? (
              <SealEmpty icon="truck" title={appointments.length ? 'No visits match these filters' : `No visits for ${dayLabel}`}
                message="Book a visit, record a walk-in, or look at the shipments list."
                action={<div className="sk-row-wrap"><Button variant="outline" onClick={() => setShowWalkIn(true)}>Record a walk-in</Button><Button variant="outline" onClick={() => setView('shipments')}>Shipments</Button></div>} />
            ) : viewMode === 'board' && !isMobile ? (
              <div className="sk-section-body">
                <KanbanBoard columns={BOARD_COLUMNS} items={filteredVisits.filter(a => BOARD_COLUMNS.some(c => c.id === a.status)).map(a => ({ ...a, columnId: a.status }))}
                  onDrop={handleBoardDrop} emptyMessage="No visits"
                  renderCard={item => {
                    const a = item as unknown as SealAppointment;
                    return (
                      <Card className="sk-visit-card">
                        <div className="sk-row sk-between"><span className="sk-mono sk-strong">{a.vehicle_plate || 'No plate'}</span><span className="sk-sub">{time(a.scheduled_at)}</span></div>
                        <span className="sk-sub">{a.appointment_type === 'OUTBOUND' ? 'Collection' : 'Delivery'}{a.reference ? ` · ${a.reference}` : ''}</span>
                        {a.driver_name && <span className="sk-row"><PersonAvatar name={a.driver_name} kind="drivers" size={18} />{a.driver_name}</span>}
                        <CargoCell a={a} compact />
                        <VisitStepper status={a.status} />
                        <div className="sk-visit-actions"><VisitActions a={a} /></div>
                      </Card>
                    );
                  }} />
              </div>
            ) : isMobile ? (
              <div className="sk-section-body">
                {pagedVisits.map(a => (
                  <Card key={a.id} className="sk-visit-card">
                    <div className="sk-row sk-between sk-top">
                      <span className="sk-stack"><span className="sk-mono sk-strong">{a.vehicle_plate || 'Plate not recorded'}</span><span className="sk-sub">{time(a.scheduled_at)} · {a.appointment_type === 'OUTBOUND' ? 'Collection' : 'Delivery'}{a.reference ? ` · ${a.reference}` : ''}</span></span>
                    </div>
                    {a.driver_name && <span className="sk-row"><PersonAvatar name={a.driver_name} kind="drivers" size={22} />{a.driver_name}</span>}
                    <StatusCell a={a} />
                    <CargoCell a={a} />
                    <div className="sk-visit-actions"><VisitActions a={a} /></div>
                  </Card>
                ))}
                <ListPagination page={page} pageSize={pageSize} pageSizeOptions={[10, 25, 50]} noun="visits" total={filteredVisits.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
              </div>
            ) : (
              <DataTable columns={columns} rows={filteredVisits} idKey="id" pageSize={10} defaultSortKey="time" defaultSortDir="asc" />
            )}
          </SealSection>
        </TabsContent>

        <TabsContent value="shipments">
          <SealConsignments embedded />
        </TabsContent>
      </Tabs>
    </SealPage>
  );
}
