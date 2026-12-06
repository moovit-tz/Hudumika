import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { CheckboxRow } from '../../components/ui/list-item-row.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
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
  GerejiFilterPills,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_ANGA_CUSTOMERS, DEMO_ANGA_RFQS } from './demoData.js';

interface Rfq {
  id: string; number: string; customer_id: string | null; source: string; status: string;
  aircraft_reg: string | null; aog_flag: boolean; created_at: string;
}
interface Customer { id: string; name: string }
interface DraftItem { pn_free_text: string; quantity: number }

const RFQ_BADGE: Record<string, 'gray' | 'info' | 'success' | 'error' | 'warning'> = {
  new: 'info', quoted: 'warning', won: 'success', lost: 'error', expired: 'gray',
};
const TRANSITIONS: Record<string, string[]> = {
  new: ['quoted', 'lost', 'expired'], quoted: ['won', 'lost', 'expired'], won: [], lost: [], expired: [],
};

export function GerejiAngaRfqs() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Rfq[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [customerId, setCustomerId] = useState('');
  const [aircraftReg, setAircraftReg] = useState('');
  const [aogFlag, setAogFlag] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<DraftItem[]>([{ pn_free_text: '', quantity: 1 }]);

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/anga/rfqs').catch(() => ({ rfqs: [] })),
      apiFetch('/v1/gereji/anga/customers').catch(() => ({ customers: [] })),
    ]).then(([r, c]) => {
      const liveRfqs: Rfq[] = r.rfqs ?? [];
      const liveCust: Customer[] = c.customers ?? [];
      if (liveRfqs.length > 0) {
        setIsDemo(false);
        setRows(liveRfqs);
        setCustomers(liveCust);
      } else {
        setIsDemo(true);
        setRows(DEMO_ANGA_RFQS);
        setCustomers(liveCust.length > 0 ? liveCust : DEMO_ANGA_CUSTOMERS);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const filtered = rows.filter((r) => {
    if (statusFilter === 'aog' && !r.aog_flag) return false;
    if (statusFilter !== 'all' && statusFilter !== 'aog' && r.status !== statusFilter) return false;
    if (q.trim()) {
      const cust = customers.find((c) => c.id === r.customer_id);
      const hay = [r.number, r.aircraft_reg, r.source, cust?.name].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  function resetForm() { setCustomerId(''); setAircraftReg(''); setAogFlag(false); setNotes(''); setItems([{ pn_free_text: '', quantity: 1 }]); }

  async function create() {
    if (items.some((it) => !it.pn_free_text.trim())) { showAlert('Every item needs a part number.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/rfqs', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: customerId || undefined, aircraft_reg: aircraftReg.trim() || undefined, aog_flag: aogFlag,
          notes: notes.trim() || undefined, items: items.map((it) => ({ pn_free_text: it.pn_free_text.trim(), quantity: it.quantity })),
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create RFQ.'); }
    finally { setSaving(false); }
  }

  async function transition(id: string, status: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      showAlert(`Demo RFQ moved to ${status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/rfqs/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const aogCount = rows.filter((r) => r.aog_flag).length;
  const openCount = rows.filter((r) => ['new', 'quoted'].includes(r.status)).length;
  const wonCount = rows.filter((r) => r.status === 'won').length;
  const winRate = rows.length ? Math.round((wonCount / rows.length) * 100) : 0;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="RFQ"
        titleEm="intake"
        subtitle="Incoming aviation parts requests — phone, email and AOG desk intake with direct quote conversion."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New RFQ</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="aviation RFQs" />

      <GerejiKpiGrid
        items={[
          { label: 'Total RFQs', value: rows.length, icon: 'fileText', tone: 'teal', sub: `${openCount} active pipeline`, delta: 'Live desk', deltaTone: 'neutral' },
          { label: 'AOG Priority', value: aogCount, icon: 'alertTriangle', tone: 'red', sub: 'Expedited aircraft-down', delta: aogCount > 0 ? 'Urgent' : 'None', deltaTone: aogCount > 0 ? 'neg' : 'pos' },
          { label: 'Quoted', value: rows.filter((r) => r.status === 'quoted').length, icon: 'invoice', tone: 'gold', sub: 'Awaiting operator PO', delta: 'Costed', deltaTone: 'warn' },
          { label: 'Won RFQs', value: wonCount, icon: 'checkCircle', tone: 'green', sub: 'Converted to orders', delta: `${winRate}% win rate`, deltaTone: 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All RFQs', count: rows.length },
            { value: 'aog', label: 'AOG Only', count: aogCount },
            { value: 'new', label: 'New', count: rows.filter((r) => r.status === 'new').length },
            { value: 'quoted', label: 'Quoted', count: rows.filter((r) => r.status === 'quoted').length },
            { value: 'won', label: 'Won', count: wonCount },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search RFQ #, tail, operator..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="fileText"
              title="No matching RFQs"
              description="Log an incoming airline parts request to begin sourcing and cost-buildup quoting."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New RFQ</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['RFQ #', 'Operator', 'Aircraft Tail', 'Source', 'Status', 'Received', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const cust = customers.find((c) => c.id === r.customer_id);
                    const next = TRANSITIONS[r.status] ?? [];
                    return (
                      <tr key={r.id}>
                        <td style={TD}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="g-mono" style={{ fontWeight: 600 }}>{r.number}</span>
                            {r.aog_flag && <Badge variant="error">AOG</Badge>}
                          </div>
                        </td>
                        <td style={TD}>
                          {cust ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <CompanyAvatar name={cust.name} size={24} />
                              <span style={{ fontWeight: 500 }}>{cust.name}</span>
                            </div>
                          ) : <span style={{ color: 'var(--ink3)' }}>—</span>}
                        </td>
                        <td style={TD}>{r.aircraft_reg ? <span className="g-plate">{r.aircraft_reg}</span> : '—'}</td>
                        <td style={{ ...TD, color: 'var(--ink3)' }}>{r.source.replace(/_/g, ' ')}</td>
                        <td style={TD}><Badge variant={RFQ_BADGE[r.status] ?? 'gray'}>{r.status}</Badge></td>
                        <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.created_at)}</td>
                        <td style={{ ...TD, textAlign: 'right' }}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => navigate(`/gereji/anga/quotes?rfq=${r.id}`)}>Create quote</DropdownMenuItem>
                              {next.map((s) => (
                                <DropdownMenuItem key={s} onClick={() => transition(r.id, s)}>Mark {s}</DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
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
          <DialogHeader><DialogTitle>New RFQ</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Customer / Operator</label>
                <Select value={customerId} onValueChange={setCustomerId}>
                  <SelectTrigger aria-label="Customer"><SelectValue placeholder="Select customer" /></SelectTrigger>
                  <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <label style={LABEL}>Aircraft Registration</label>
                <Input value={aircraftReg} onChange={(e) => setAircraftReg(e.target.value)} placeholder="e.g. 5H-TCF" aria-label="Aircraft Registration" />
              </div>
              <CheckboxRow checked={aogFlag} onCheckedChange={setAogFlag} title="AOG Priority" description="Flag as urgent Aircraft-on-Ground intake" />
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ ...LABEL, marginBottom: 0 }}>Requested Part Numbers</label>
                  <Button variant="ghost" size="sm" onClick={() => setItems((p) => [...p, { pn_free_text: '', quantity: 1 }])}>
                    <Icon name="plus" size={12} /> Add Part
                  </Button>
                </div>
                {items.map((it, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 80px 32px', gap: 8, marginBottom: 8 }}>
                    <Input value={it.pn_free_text} onChange={(e) => setItems((p) => p.map((x, i) => (i === idx ? { ...x, pn_free_text: e.target.value } : x)))} placeholder="Part number (e.g. 3041781-01)" aria-label="Part number" />
                    <Input type="number" min={1} value={it.quantity} onChange={(e) => setItems((p) => p.map((x, i) => (i === idx ? { ...x, quantity: Number(e.target.value) || 1 } : x)))} aria-label="Quantity" />
                    {items.length > 1 ? (
                      <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setItems((p) => p.filter((_, i) => i !== idx))}><Icon name="x" size={14} /></Button>
                    ) : <span />}
                  </div>
                ))}
              </div>
              <div>
                <label style={LABEL}>Notes</label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery station, cert requirement..." aria-label="Notes" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Saving...' : 'Create RFQ'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
