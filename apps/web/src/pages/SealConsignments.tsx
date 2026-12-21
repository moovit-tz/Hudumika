import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Card } from '../components/ui/card.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Banner } from '../components/ui/alert.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { apiFetch } from '../lib/api.js';
import { SealPage, SealSection, SealEmpty, SealToolbar, sealDate } from './seal/SealKit.js';

export interface Consignment {
  id: string;
  compartment_id?: string;
  owner_id?: string;
  owner_name?: string;
  transport_doc_type: string;
  transport_doc_number: string | null;
  status: string;
  expected_arrival: string | null;
  goods_description: string | null;
  gross_weight_kg: number | null;
  compartment_name?: string | null;
  created_at?: string;
}
export interface Compartment { id: string; code: string; name: string }
export interface Customer { id: string; name: string; category?: string }

export const STATUS_VARIANT: Record<string, 'brand' | 'success' | 'warning' | 'error' | 'info' | 'gray'> = {
  EXPECTED: 'gray', ARRIVED_AT_GATE: 'info', GATE_IN_COMPLETE: 'info', IN_YARD: 'brand', AWAITING_CUSTOMS: 'warning', UNDER_EXAMINATION: 'warning',
  RELEASED_FOR_DEVANNING: 'brand', DEVANNING: 'brand', DEVANNED: 'success', EMPTY_RETURNED: 'success',
  HELD_BY_CUSTOMS: 'error', HELD_BY_AGENCY: 'error', DAMAGED: 'error', SHORT_SHIPPED: 'error', REJECTED_AT_GATE: 'error',
};
export const STATUS_LABELS: Record<string, string> = {
  EXPECTED: 'Expected', ARRIVED_AT_GATE: 'At the gate', GATE_IN_COMPLETE: 'Gated in', IN_YARD: 'In yard', AWAITING_CUSTOMS: 'Awaiting customs',
  UNDER_EXAMINATION: 'Under examination', RELEASED_FOR_DEVANNING: 'Ready to destuff', DEVANNING: 'Destuffing', DEVANNED: 'Destuffed', EMPTY_RETURNED: 'Empty returned',
  HELD_BY_CUSTOMS: 'Held by customs', HELD_BY_AGENCY: 'Held by agency', DAMAGED: 'Damaged', SHORT_SHIPPED: 'Short shipped', REJECTED_AT_GATE: 'Rejected at gate',
};
const DOC_TYPES = ['BL', 'AWB', 'CMR', 'RAIL_WAYBILL'];
const DOC_LABEL: Record<string, string> = { BL: 'Bill of lading', AWB: 'Air waybill', CMR: 'Road (CMR)', RAIL_WAYBILL: 'Rail waybill' };
const STAGES = {
  all: { label: 'All', statuses: null as string[] | null },
  pre_arrival: { label: 'Arriving', statuses: ['EXPECTED', 'ARRIVED_AT_GATE'] },
  yard: { label: 'In yard', statuses: ['GATE_IN_COMPLETE', 'IN_YARD'] },
  customs: { label: 'Customs', statuses: ['AWAITING_CUSTOMS', 'UNDER_EXAMINATION', 'HELD_BY_CUSTOMS', 'HELD_BY_AGENCY'] },
  devanning: { label: 'Destuffing', statuses: ['RELEASED_FOR_DEVANNING', 'DEVANNING', 'DEVANNED', 'EMPTY_RETURNED'] },
  holds: { label: 'Holds', statuses: ['HELD_BY_CUSTOMS', 'HELD_BY_AGENCY', 'DAMAGED', 'SHORT_SHIPPED', 'REJECTED_AT_GATE'] },
};
type Stage = keyof typeof STAGES;

export function consignmentStatusLabel(status: string) { return STATUS_LABELS[status] ?? status.replace(/_/g, ' ').toLowerCase(); }

function arrival(v: string | null): { text: string; tone: 'success' | 'error' | 'info' | 'gray' } | null {
  if (!v) return null;
  const day = new Date(v); day.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return { text: 'Today', tone: 'success' };
  if (diff === 1) return { text: 'Tomorrow', tone: 'info' };
  if (diff < 0) return { text: `${-diff} d late`, tone: 'error' };
  if (diff <= 7) return { text: `In ${diff} d`, tone: 'info' };
  return { text: sealDate(v), tone: 'gray' };
}
const tonnes = (kg: number | null) => kg ? `${(kg / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} t` : '—';

/** Every shipment coming in: its document, owner, where it is in the process, and holds. */
export function SealConsignments({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [compartmentId] = useSealCompartmentId();
  const [rows, setRows] = useState<Consignment[]>([]);
  const [compartments, setCompartments] = useState<Compartment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState<Stage>('all');
  const [docType, setDocType] = useState<string | null>(null);
  const [facility, setFacility] = useState<string | null>(null);
  const [layout, setLayout] = useState<'table' | 'cards'>(() => {
    try { return localStorage.getItem('hudumika_seal_consignments_view') === 'grid' ? 'cards' : 'table'; } catch { return 'table'; }
  });

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<any>(`/v1/seal/consignments${compartmentId ? `?compartment_id=${compartmentId}` : ''}`)
      .then(res => { setRows(Array.isArray(res) ? res : res?.data ?? []); setError(null); })
      .catch(e => setError(e.message || 'Shipments could not be loaded.'))
      .finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);
  useEffect(() => { apiFetch<Compartment[]>('/v1/seal/compartments').then(r => setCompartments(r || [])).catch(() => setCompartments([])); }, []);

  const changeLayout = (v: string) => {
    if (v !== 'table' && v !== 'cards') return;
    setLayout(v);
    try { localStorage.setItem('hudumika_seal_consignments_view', v === 'cards' ? 'grid' : 'table'); } catch { /* per-browser preference only */ }
  };

  const count = (s: Stage) => STAGES[s].statuses ? rows.filter(c => STAGES[s].statuses!.includes(c.status)).length : rows.length;
  const arrivingToday = rows.filter(c => c.expected_arrival && new Date(c.expected_arrival).toDateString() === new Date().toDateString()).length;
  const totalKg = rows.reduce((s, c) => s + (c.gross_weight_kg ?? 0), 0);

  const filtered = useMemo(() => {
    const st = STAGES[stage].statuses;
    const q = search.trim().toLowerCase();
    return rows.filter(c => (!st || st.includes(c.status)) && (!docType || c.transport_doc_type === docType) && (!facility || c.compartment_id === facility)
      && (!q || [c.transport_doc_number, c.owner_name, c.goods_description, c.compartment_name, consignmentStatusLabel(c.status)].filter(Boolean).join(' ').toLowerCase().includes(q)));
  }, [rows, stage, docType, facility, search]);

  const facilityName = (c: Consignment) => c.compartment_name || compartments.find(x => x.id === c.compartment_id)?.name || '—';
  const owner = (c: Consignment, size = 22) => c.owner_name
    ? <span className="sk-row"><PersonAvatar userId={c.owner_id} kind="customers" name={c.owner_name} size={size} /><span>{c.owner_name}</span></span>
    : <span className="sk-muted">No owner</span>;
  const eta = (c: Consignment) => { const a = arrival(c.expected_arrival); return a ? <Badge variant={a.tone}>{a.text}</Badge> : <span className="sk-muted">Not set</span>; };

  const columns: TableColumn<Consignment>[] = [
    { key: 'doc', header: 'Document', sortable: true, sortValue: c => c.transport_doc_number ?? '', render: c => (
      <span className="sk-stack"><Link className="sk-link sk-mono" to={`/seal/consignments/${c.id}`} onClick={e => e.stopPropagation()}>{c.transport_doc_number || 'Number pending'}</Link><span className="sk-sub">{DOC_LABEL[c.transport_doc_type] ?? c.transport_doc_type}</span></span>
    ) },
    { key: 'owner', header: 'Owner', sortable: true, sortValue: c => c.owner_name ?? '', render: c => owner(c) },
    { key: 'goods', header: 'Goods', hideAt: 'md', render: c => <span className="sk-clamp" title={c.goods_description ?? undefined}>{c.goods_description || <span className="sk-muted">Not described</span>}</span> },
    { key: 'facility', header: 'Facility', hideAt: 'md', render: facilityName },
    { key: 'weight', header: 'Gross', align: 'right', hideAt: 'sm', sortable: true, sortValue: c => c.gross_weight_kg ?? 0, render: c => <span className="sk-qty">{tonnes(c.gross_weight_kg)}</span> },
    { key: 'eta', header: 'Arrival', sortable: true, sortValue: c => c.expected_arrival ?? '9999', render: eta },
    { key: 'status', header: 'Status', render: c => <Badge variant={STATUS_VARIANT[c.status] ?? 'gray'}>{consignmentStatusLabel(c.status)}</Badge> },
  ];

  const body = (
    <>
      {error && <Banner variant="error"><span>{error}</span><Button variant="outline" size="sm" onClick={load}>Retry</Button></Banner>}
      <MetricsRow cards={[
        { title: 'Shipments', value: String(rows.length), icon: 'truck', onClick: () => setStage('all') },
        { title: 'Arriving today', value: String(arrivingToday), icon: 'calendar', onClick: () => setStage('pre_arrival') },
        { title: 'In yard', value: String(count('yard')), icon: 'package', emphasis: 'primary', onClick: () => setStage('yard') },
        { title: 'On hold', value: String(count('holds')), icon: 'alertTriangle', comparisonLabel: `${tonnes(totalKg)} gross in total`, onClick: () => setStage('holds') },
      ]} />
      <SealSection flush>
        <div className="sk-section-body">
          <Tabs value={stage} onValueChange={v => setStage(v as Stage)}>
            <TabsList>
              {(Object.keys(STAGES) as Stage[]).filter(s => s !== 'holds' || count('holds') > 0).map(s => (
                <TabsTrigger key={s} value={s}><span>{STAGES[s].label}</span><Badge variant={s === 'holds' ? 'error' : 'gray'}>{count(s)}</Badge></TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <SealToolbar end={!isMobile && (
            <ToggleGroup type="single" value={layout} onValueChange={changeLayout} aria-label="Layout">
              <ToggleGroupItem value="table" aria-label="Table"><Icon name="list" size={14} /></ToggleGroupItem>
              <ToggleGroupItem value="cards" aria-label="Cards"><Icon name="grid" size={14} /></ToggleGroupItem>
            </ToggleGroup>
          )}>
            <SingleSelectFilter label="Document" value={docType} onChange={setDocType} options={DOC_TYPES.map(t => ({ value: t, label: DOC_LABEL[t] }))} />
            {compartments.length > 1 && <SingleSelectFilter label="Facility" value={facility} onChange={setFacility} options={compartments.map(c => ({ value: c.id, label: c.name }))} />}
          </SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search document, owner, goods or facility" activeFilterCount={(docType ? 1 : 0) + (facility ? 1 : 0)} />
        </div>
        {loading ? <SectionLoading label="Loading shipments…" /> : filtered.length === 0 ? (
          <SealEmpty icon="truck" title={rows.length ? 'No shipments match' : 'No shipments yet'}
            message={rows.length ? 'Clear the search or filters to see more.' : 'Add a shipment from its bill of lading, air waybill or CMR to track gate-in and tally.'}
            action={rows.length
              ? <Button variant="outline" onClick={() => { setSearch(''); setStage('all'); setDocType(null); setFacility(null); }}>Clear filters</Button>
              : <Button onClick={() => navigate('/seal/consignments/new')}><Icon name="plus" size={14} /><span>New shipment</span></Button>} />
        ) : layout === 'cards' || isMobile ? (
          <div className="sk-section-body"><div className="sk-card-grid">
            {filtered.map(c => (
              <Card key={c.id} className="sk-shipment-card">
                <div className="sk-row sk-between sk-top">
                  <span className="sk-stack"><Link className="sk-link sk-mono" to={`/seal/consignments/${c.id}`}>{c.transport_doc_number || 'Number pending'}</Link><span className="sk-sub">{DOC_LABEL[c.transport_doc_type] ?? c.transport_doc_type}</span></span>
                  <Badge variant={STATUS_VARIANT[c.status] ?? 'gray'}>{consignmentStatusLabel(c.status)}</Badge>
                </div>
                {owner(c, 24)}
                <p className="sk-sub sk-clamp">{c.goods_description || 'Goods not described'}</p>
                <dl className="sk-mini-facts">
                  <div><dt>Facility</dt><dd>{facilityName(c)}</dd></div>
                  <div><dt>Gross</dt><dd>{tonnes(c.gross_weight_kg)}</dd></div>
                  <div><dt>Arrival</dt><dd>{eta(c)}</dd></div>
                </dl>
              </Card>
            ))}
          </div></div>
        ) : (
          <DataTable columns={columns} rows={filtered} idKey="id" pageSize={25} onRowClick={c => navigate(`/seal/consignments/${c.id}`)} />
        )}
      </SealSection>
    </>
  );

  if (embedded) return <div className="sk-page">{body}</div>;
  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Gate & receiving', 'Shipments']} titlePlain="Inbound" titleEm="shipments"
        subtitle="Transport documents, arrivals, customs holds and destuffing for every shipment coming in."
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>
          <Button onClick={() => navigate('/seal/consignments/new')}><Icon name="plus" size={14} /><span>New shipment</span></Button>
        </>} />
      {body}
    </SealPage>
  );
}
