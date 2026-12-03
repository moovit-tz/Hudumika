import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '../../../lib/router.js';
import { PageHeader } from '../../../components/PageHeader.js';
import { CompanyAvatar } from '../../../components/PersonAvatar.js';
import { SectionCard } from '../../../components/SectionCard.js';
import { Icon } from '../../../components/Icon.js';
import { DataTable, type TableColumn } from '../../../components/ui/DataTable.js';
import { Badge } from '../../../components/ui/badge.js';
import { Banner } from '../../../components/ui/alert.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Label } from '../../../components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select.js';
import { apiFetch } from '../../../lib/api.js';
import { LC_API, MODE_LABEL, STATUS, usd, fmtDate, type LcMode } from './landedCostApi.js';
import './LandedCost.css';

interface Row {
  id: string; estimate_number: string; version: number; status: string; title: string | null; client_name: string | null; customer_id: string | null;
  customer_logo_url: string | null; mode: LcMode; landed_cost_usd: number; created_via: 'manual' | 'agent'; confidential: boolean; created_at: string;
}
const ALL = '__all';

/** FinOps ▸ Landed cost: every estimate, and what it has turned into so far. */
export function LandedCostList() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState(ALL);
  const [search, setSearch] = useState('');
  const load = useCallback(() => {
    const qs = new URLSearchParams();
    if (status !== ALL) qs.set('status', status);
    if (search.trim()) qs.set('search', search.trim());
    apiFetch(`${LC_API}/estimates?${qs}`).then((r: any) => setRows(r.data)).catch(e => setError(e instanceof Error ? e.message : 'Could not load estimates.'));
  }, [status, search]);
  useEffect(() => { const t = window.setTimeout(load, 250); return () => window.clearTimeout(t); }, [load]);

  const cols: TableColumn<Row>[] = [
    { key: 'client', header: 'Client', render: r => (
      <span className="lc-client">
        <CompanyAvatar id={r.customer_id} name={r.client_name ?? 'Client'} logoUrl={r.customer_logo_url} size={28} />
        <span className="lc-cell"><span className="lc-title">{r.client_name ?? 'No client'}</span><span className="lc-sub">{r.estimate_number}{r.version > 1 ? ` v${r.version}` : ''} · {r.title}</span></span>
      </span>) },
    { key: 'mode', header: 'Mode', hideAt: 'sm', render: r => MODE_LABEL[r.mode] ?? r.mode },
    { key: 'total', header: 'Landed cost', align: 'right', render: r => <span className="lc-num">{usd(r.landed_cost_usd)}</span> },
    { key: 'status', header: 'Status', render: r => (
      <span className="lc-badges">
        <Badge variant={(STATUS[r.status] ?? STATUS.draft).variant}>{(STATUS[r.status] ?? STATUS.draft).label}</Badge>
        {r.created_via === 'agent' && <Badge variant="info">By Hudu</Badge>}
        {r.confidential && <Badge variant="gray">Confidential</Badge>}
      </span>) },
    { key: 'date', header: 'Created', hideAt: 'md', render: r => fmtDate(r.created_at) },
  ];

  return (
    <div className="lc-page">
      <PageHeader crumbs={[{ label: 'FinOps', to: '/finance' }, 'Landed cost']} titlePlain="Landed" titleEm="cost"
        subtitle="Estimate what an import really costs, then turn the estimate into the quotation, the proforma and the final invoice. You can also ask Hudu to do it in chat."
        actions={<div className="lc-actions">
          <Button size="sm" variant="outline" onClick={() => navigate('/finance/landed-cost/rate-cards')}><Icon name="layers" size={14} />Rate cards</Button>
          <Button size="sm" onClick={() => navigate('/finance/landed-cost/new')}><Icon name="plus" size={14} />New estimate</Button>
        </div>} />
      {error && <Banner variant="error">{error}</Banner>}
      <SectionCard title="Estimates" collapsible={false}>
        <div className="lc-grid" style={{ marginBottom: 14 }}>
          <div className="lc-field"><Label htmlFor="lc-search">Search</Label><Input id="lc-search" value={search} placeholder="Number, client or title" onChange={e => setSearch(e.target.value)} /></div>
          <div className="lc-field"><Label htmlFor="lc-status">Status</Label>
            <Select value={status} onValueChange={setStatus}><SelectTrigger id="lc-status" aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>All</SelectItem>{Object.entries(STATUS).filter(([k]) => k !== 'superseded').map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <DataTable columns={cols} rows={rows ?? []} idKey="id" loading={!rows && !error} onRowClick={r => navigate(`/finance/landed-cost/${r.id}`)}
          emptyIcon="calculator" emptyTitle="No estimates yet" emptyMessage="Start one from a commercial invoice, or ask Hudu: “landed cost for 12 drives by air, 550 kg, USD 23,476 FOB”."
          emptyAction={{ label: 'New estimate', onClick: () => navigate('/finance/landed-cost/new') }} />
      </SectionCard>
    </div>
  );
}
