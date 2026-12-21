import { useCallback, useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../../components/fleetora/FleetoraKit.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { DataTable, type TableColumn } from '../../components/ui/DataTable.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { useSealCompartmentId } from '../../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealEmpty, SealQty, sealDate } from './SealKit.js';

interface LicenceRow { id: string; compartmentId: string; facility: string; authority: string; category: string; licenceNumber: string | null; expiresOn: string; state: 'expired' | 'expiring' }
interface MissingRow { compartmentId: string; facility: string; expected: string[] }
interface LotRow {
  id: string; compartmentId: string; facility: string; description: string; hsCode: string | null; entryReference: string | null; ownerName: string | null;
  qty: number; uom: string; warehousedOn: string | null; expiresOn: string; rewarehouseCount: number; regime: 'bonded' | 'uncleared'; state: 'overdue' | 'due'; action: string;
}
interface BoxRow { id: string; compartmentId: string; facility: string; containerNumber: string; size: string; consignmentId: string; blNumber: string | null; ownerName: string | null; gateInAt: string; daysInYard: number; limitDays: number; state: 'overdue' | 'due' }
interface Report { generatedAt: string; licences: LicenceRow[]; missingLicences: MissingRow[]; lots: LotRow[]; containers: BoxRow[] }
const daysTo = (v: string) => Math.floor((new Date(v).getTime() - Date.now()) / 86400000);
const owner = (name: string | null) => name ? <span className="sk-row"><CompanyAvatar name={name} size={22} />{name}</span> : <span className="sk-muted">—</span>;

/** Every deadline SEAL tracks: licence renewals, bonded warehousing periods, uncleared cargo and full boxes waiting for entry. */
export function SealCompliance() {
  const [compartmentId] = useSealCompartmentId();
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rw, setRw] = useState<{ id: string; ref: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Report>(`/v1/seal/facility-compliance${compartmentId ? `?compartment_id=${compartmentId}` : ''}`).then(r => { setReport(r); setError(null); })
      .catch(e => setError(e?.message || 'The deadlines could not be loaded.')).finally(() => setLoading(false));
  }, [compartmentId]);
  useEffect(load, [load]);

  async function rewarehouse() {
    if (!rw || rw.ref.trim().length < 3) { showAlert('Enter the customs approval reference.'); return; }
    setBusy(true);
    try { await apiFetch(`/v1/seal/lots/${rw.id}/rewarehouse`, { method: 'POST', body: JSON.stringify({ approvalReference: rw.ref.trim() }) }); showAlert('Warehousing period extended.', { variant: 'success' }); setRw(null); load(); }
    catch (e: any) { showAlert(e.message || 'The period could not be extended.'); } finally { setBusy(false); }
  }

  const r = report;
  const overdue = r ? r.lots.filter(l => l.state === 'overdue').length + r.containers.filter(c => c.state === 'overdue').length : 0;
  const licenceCols: TableColumn<LicenceRow>[] = [
    { key: 'fac', header: 'Facility', render: l => <Link className="sk-link" to={`/seal/compartments/${l.compartmentId}`}>{l.facility}</Link> },
    { key: 'lic', header: 'Licence', render: l => <span className="sk-stack"><span>{l.category}</span><span className="sk-sub">{l.authority}{l.licenceNumber ? ` · ${l.licenceNumber}` : ''}</span></span> },
    { key: 'exp', header: 'Expires', sortable: true, sortValue: l => l.expiresOn, render: l => sealDate(l.expiresOn) },
    { key: 'state', header: 'Status', render: l => <Badge variant={l.state === 'expired' ? 'error' : 'warning'}>{l.state === 'expired' ? `Expired ${-daysTo(l.expiresOn)} d ago` : `${daysTo(l.expiresOn)} d left`}</Badge> },
  ];
  const lotCols: TableColumn<LotRow>[] = [
    { key: 'goods', header: 'Goods', render: l => <span className="sk-stack"><Link className="sk-link" to={`/seal/lots/${l.id}`}>{l.description}</Link><span className="sk-sub">{[l.hsCode && `HS ${l.hsCode}`, l.entryReference, l.facility].filter(Boolean).join(' · ')}</span></span> },
    { key: 'owner', header: 'Owner', hideAt: 'sm', render: l => owner(l.ownerName) },
    { key: 'qty', header: 'Quantity', align: 'right', hideAt: 'md', render: l => <SealQty value={l.qty} uom={l.uom} /> },
    { key: 'limit', header: 'Limit', sortable: true, sortValue: l => l.expiresOn, render: l => <span className="sk-stack"><Badge variant={l.state === 'overdue' ? 'error' : 'warning'}>{l.state === 'overdue' ? `${-daysTo(l.expiresOn)} d over` : `${daysTo(l.expiresOn)} d left`}</Badge><span className="sk-sub">{l.regime === 'bonded' ? 'Bonded' : 'Uncleared'} · {sealDate(l.expiresOn)}{l.rewarehouseCount ? ` · re-warehoused ${l.rewarehouseCount}×` : ''}</span></span> },
    { key: 'do', header: 'What to do', render: l => (
      <div className="sk-stack sk-gap sk-do">
        <span className="sk-sub">{l.action}</span>
        {l.regime === 'bonded' && (rw?.id === l.id ? (
          <div className="sk-row-wrap">
            <Input className="sk-grow" value={rw.ref} onChange={e => setRw({ id: l.id, ref: e.target.value })} placeholder="Customs approval ref." aria-label="Customs approval reference" />
            <Button size="sm" loading={busy} onClick={rewarehouse}>Extend</Button>
            <Button size="sm" variant="ghost" onClick={() => setRw(null)}>Cancel</Button>
          </div>
        ) : <div><Button size="sm" variant="outline" onClick={() => setRw({ id: l.id, ref: '' })}>Re-warehouse</Button></div>)}
      </div>
    ) },
  ];
  const boxCols: TableColumn<BoxRow>[] = [
    { key: 'box', header: 'Container', render: c => <span className="sk-stack"><Link className="sk-link sk-mono" to={`/seal/consignments/${c.consignmentId}`}>{c.containerNumber}</Link><span className="sk-sub">{c.size}{c.blNumber ? ` · BL ${c.blNumber}` : ''}</span></span> },
    { key: 'owner', header: 'Owner', hideAt: 'sm', render: c => owner(c.ownerName) },
    { key: 'fac', header: 'Facility', hideAt: 'md', render: c => c.facility },
    { key: 'days', header: 'In yard', sortable: true, sortValue: c => c.daysInYard, render: c => <Badge variant={c.state === 'overdue' ? 'error' : 'warning'}>{c.daysInYard} of {c.limitDays} days</Badge> },
  ];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, 'Setup', 'Licences and deadlines']} titlePlain="Licences and" titleEm="deadlines"
        subtitle="Licence renewals, bonded warehousing periods (6 months plus 3 under EACCMA s.57) and the limit for uncleared cargo."
        actions={<Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>} />
      {error && <Banner variant="error"><span>{error}</span><Button variant="outline" size="sm" onClick={load}>Retry</Button></Banner>}
      {loading && !r ? <SectionLoading label="Checking deadlines…" /> : r && <>
        <MetricsRow cards={[
          { title: 'Past a limit', value: String(overdue), icon: 'alertTriangle', emphasis: 'primary', comparisonLabel: 'Goods and containers' },
          { title: 'Licences to renew', value: String(r.licences.length), icon: 'shield', comparisonLabel: 'Expired or within 60 days' },
          { title: 'Facilities with no licence', value: String(r.missingLicences.length), icon: 'warehouse' },
          { title: 'Goods near their limit', value: String(r.lots.length), icon: 'clock', comparisonLabel: 'Within 30 days' },
        ]} />
        <SealSection title="Goods under customs control" description="Bonded goods leave by entry or re-warehousing; uncleared cargo is entered or handed to the customs warehouse." flush>
          <DataTable columns={lotCols} rows={r.lots} idKey="id" pageSize={25} defaultSortKey="limit" empty={r.lots.length === 0} emptyIcon="checkCircle" emptyTitle="Nothing near its limit" emptyMessage="No goods are within 30 days of their customs limit." />
        </SealSection>
        <SealSection title="Full containers waiting for entry" flush>
          <DataTable columns={boxCols} rows={r.containers} idKey="id" pageSize={25} defaultSortKey="days" defaultSortDir="desc" empty={r.containers.length === 0} emptyIcon="container" emptyTitle="No containers near the limit" />
        </SealSection>
        <SealSection title="Licences" flush>
          <DataTable columns={licenceCols} rows={r.licences} idKey="id" pageSize={25} defaultSortKey="exp" empty={r.licences.length === 0} emptyIcon="shield" emptyTitle="No licence expires in the next 60 days" />
          {r.missingLicences.length > 0 && (
            <ul className="sk-list sk-missing">
              {r.missingLicences.map(m => (
                <li key={m.compartmentId}>
                  <span className="sk-stack"><Link className="sk-link" to={`/seal/compartments/${m.compartmentId}`}>{m.facility}</Link><span className="sk-sub">No licence recorded. Usually: {m.expected.join(' + ')}</span></span>
                  <Badge variant="gray">Not recorded</Badge>
                </li>
              ))}
            </ul>
          )}
          {r.licences.length === 0 && r.missingLicences.length === 0 && <SealEmpty icon="shield" title="All licences in date" compact />}
        </SealSection>
      </>}
    </SealPage>
  );
}
