import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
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
  GerejiFilterPills,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_ANGA_STOCK_UNITS } from './demoData.js';

interface StockUnit {
  id: string; part_id: string; pn: string; description: string | null; serial: string | null;
  quantity: number; condition: string; ownership: string; customs_status: string; availability: string; created_at: string;
  certificates?: Certificate[]; trace_chain?: TraceLink[];
}
interface Certificate { id: string; type: string; expiry_date: string | null }
interface TraceLink { id: string; from_party: string | null; to_party: string | null; hop_type: string | null; occurred_at: string | null }

const AVAILABILITY_TRANSITIONS: Record<string, string[]> = {
  AVAILABLE: ['RESERVED', 'ON_LOAN', 'IN_REPAIR', 'QUARANTINE'], RESERVED: ['ALLOCATED', 'AVAILABLE', 'QUARANTINE'],
  ALLOCATED: ['AVAILABLE', 'SOLD', 'QUARANTINE'], ON_LOAN: ['AVAILABLE', 'QUARANTINE'], IN_REPAIR: ['AVAILABLE', 'QUARANTINE'],
  QUARANTINE: ['AVAILABLE', 'SCRAPPED'], SOLD: [], SCRAPPED: [],
};
const AVAILABILITY_BADGE: Record<string, 'success' | 'info' | 'brand' | 'warning' | 'error' | 'gray'> = {
  AVAILABLE: 'success', RESERVED: 'info', ALLOCATED: 'brand', ON_LOAN: 'warning', IN_REPAIR: 'warning', QUARANTINE: 'error', SOLD: 'gray', SCRAPPED: 'gray',
};
const CERT_TYPES = ['FAA_8130_3', 'EASA_FORM_1', 'UK_CAA_FORM_1', 'TCCA_FORM_ONE', 'CASA_FORM_1', 'ANAC_F100', 'COFC', 'ATA_106', 'TEARDOWN_REPORT', 'NON_INCIDENT_STATEMENT'];

export function GerejiAngaStockUnits() {
  const [rows, setRows] = useState<StockUnit[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [availabilityFilter, setAvailabilityFilter] = useState('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [certs, setCerts] = useState<Certificate[]>([]);
  const [traceLinks, setTraceLinks] = useState<TraceLink[]>([]);
  const [certDialog, setCertDialog] = useState<string | null>(null);
  const [certType, setCertType] = useState(CERT_TYPES[0]);
  const [certExpiry, setCertExpiry] = useState('');

  const reload = useCallback(() => {
    setLoading(true);
    apiFetch('/v1/gereji/anga/stock-units')
      .then((d) => {
        const live: StockUnit[] = d.stockUnits ?? [];
        if (live.length > 0) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_ANGA_STOCK_UNITS);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_ANGA_STOCK_UNITS);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  async function expand(id: string) {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    if (isDemo) {
      const found = rows.find((r) => r.id === id);
      setCerts(found?.certificates ?? []);
      setTraceLinks(found?.trace_chain ?? []);
      return;
    }
    const d = await apiFetch(`/v1/gereji/anga/stock-units/${id}`).catch(() => ({ certificates: [], trace_chain: [] }));
    setCerts(d.certificates ?? []);
    setTraceLinks(d.trace_chain ?? []);
  }

  async function transition(id: string, availability: string) {
    if (isDemo) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, availability } : r)));
      showAlert(`Demo stock unit moved to ${availability}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/stock-units/${id}/availability`, { method: 'PATCH', body: JSON.stringify({ availability }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  async function addCertificate() {
    if (!certDialog) return;
    if (isDemo) {
      setCerts((prev) => [...prev, { id: `demo-crt-${Date.now()}`, type: certType, expiry_date: certExpiry || null }]);
      setCertDialog(null);
      setCertExpiry('');
      showAlert('Demo airworthiness certificate attached.', { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/stock-units/${certDialog}/certificates`, {
        method: 'POST', body: JSON.stringify({ type: certType, expiry_date: certExpiry || undefined }),
      });
      setCertDialog(null);
      setCertExpiry('');
      const d = await apiFetch(`/v1/gereji/anga/stock-units/${certDialog}`);
      setCerts(d.certificates ?? []);
    } catch (e: any) { showAlert(e.message || 'Failed to add certificate.'); }
  }

  const filtered = availabilityFilter === 'all' ? rows : rows.filter((r) => r.availability === availabilityFilter);
  const availCount = rows.filter((r) => r.availability === 'AVAILABLE').length;
  const allocatedCount = rows.filter((r) => ['RESERVED', 'ALLOCATED', 'ON_LOAN'].includes(r.availability)).length;
  const quarantineCount = rows.filter((r) => r.availability === 'QUARANTINE').length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Stock"
        titleEm="units"
        subtitle="Serialised and lotted aviation inventory — 9-state condition, 8-state availability, FAA/EASA certs and trace chain."
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="serialised aviation stock units" />

      <GerejiKpiGrid
        items={[
          { label: 'Total Stock Units', value: rows.length, icon: 'layers', tone: 'teal', sub: 'Serial & lot tracked', delta: 'Controlled', deltaTone: 'neutral' },
          { label: 'Available Now', value: availCount, icon: 'checkCircle', tone: 'green', sub: 'Ready for AOG dispatch', delta: 'Serviceable', deltaTone: 'pos' },
          { label: 'Committed / On Loan', value: allocatedCount, icon: 'clock', tone: 'blue', sub: 'Reserved, allocated or hired', delta: 'Active', deltaTone: 'neutral' },
          { label: 'In Quarantine', value: quarantineCount, icon: 'alertTriangle', tone: 'red', sub: 'Awaiting QA release', delta: quarantineCount > 0 ? 'Hold' : 'Clear', deltaTone: quarantineCount > 0 ? 'neg' : 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={availabilityFilter}
          onChange={setAvailabilityFilter}
          options={[
            { value: 'all', label: 'All Units', count: rows.length },
            { value: 'AVAILABLE', label: 'Available', count: availCount },
            { value: 'ALLOCATED', label: 'Allocated', count: rows.filter((r) => r.availability === 'ALLOCATED').length },
            { value: 'ON_LOAN', label: 'On Loan', count: rows.filter((r) => r.availability === 'ON_LOAN').length },
            { value: 'QUARANTINE', label: 'Quarantine', count: quarantineCount },
          ]}
        />
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="layers"
              title="No matching stock units"
              description="Receive parts under Goods Receipts to automatically create tracked stock units."
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['PN & Description', 'Serial / Lot', 'Qty', 'Condition', 'Customs / Ownership', 'Availability', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => {
                    const next = AVAILABILITY_TRANSITIONS[u.availability] ?? [];
                    return (
                      <React.Fragment key={u.id}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => expand(u.id)}>
                          <td style={TD}>
                            <span className="g-plate">{u.pn}</span>
                            {u.description && <div className="g-subtext">{u.description}</div>}
                          </td>
                          <td style={{ ...TD, fontWeight: 500 }} className="g-mono">{u.serial ?? '—'}</td>
                          <td style={TD} className="g-mono">{u.quantity}</td>
                          <td style={TD}><Badge variant="gray">{u.condition}</Badge></td>
                          <td style={TD}>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <Badge variant={u.customs_status === 'BONDED' ? 'warning' : 'gray'}>{u.customs_status.replace(/_/g, ' ')}</Badge>
                              <Badge variant="gray">{u.ownership}</Badge>
                            </div>
                          </td>
                          <td style={TD}><Badge variant={AVAILABILITY_BADGE[u.availability] ?? 'gray'}>{u.availability.replace(/_/g, ' ')}</Badge></td>
                          <td style={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="Unit actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => setCertDialog(u.id)}>Attach airworthiness cert</DropdownMenuItem>
                                {next.map((st) => <DropdownMenuItem key={st} onClick={() => transition(u.id, st)}>Move to {st.replace(/_/g, ' ')}</DropdownMenuItem>)}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </td>
                        </tr>
                        {expanded === u.id && (
                          <tr>
                            <td colSpan={7} style={{ padding: 0 }}>
                              <div className="g-expand-box">
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                                  <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                      <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Airworthiness Certificates</span>
                                      <Button size="sm" variant="outline" onClick={() => setCertDialog(u.id)}><Icon name="plus" size={12} /> Add Cert</Button>
                                    </div>
                                    {certs.length === 0 ? (
                                      <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>No certificates attached yet (ALLOCATED → SOLD gated).</div>
                                    ) : certs.map((c) => (
                                      <div key={c.id} style={{ padding: '8px 12px', borderRadius: 'var(--r-sm)', background: 'var(--card, #fff)', border: '1px solid var(--border)', marginBottom: 6, display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                                        <strong className="g-mono">{c.type.replace(/_/g, ' ')}</strong>
                                        <span style={{ color: 'var(--ink3)' }}>{c.expiry_date ? `Exp ${formatDate(c.expiry_date)}` : 'No expiry'}</span>
                                      </div>
                                    ))}
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>Traceability Chain</div>
                                    {traceLinks.length === 0 ? (
                                      <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>No trace chain links recorded yet.</div>
                                    ) : traceLinks.map((t) => (
                                      <div key={t.id} style={{ padding: '8px 12px', borderRadius: 'var(--r-sm)', background: 'var(--card, #fff)', border: '1px solid var(--border)', marginBottom: 6, fontSize: 12.5 }}>
                                        <strong>{t.from_party ?? 'Origin'}</strong> → <strong>{t.to_party ?? 'Stock'}</strong>
                                        {t.hop_type && <span style={{ color: 'var(--ink3)', marginLeft: 8 }}>({t.hop_type.replace(/_/g, ' ')})</span>}
                                      </div>
                                    ))}
                                  </div>
                                </div>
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

      <Dialog open={Boolean(certDialog)} onOpenChange={(v) => { if (!v) setCertDialog(null); }}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>Attach airworthiness certificate</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Certificate Type</label>
                <Select value={certType} onValueChange={setCertType}>
                  <SelectTrigger aria-label="Certificate type"><SelectValue /></SelectTrigger>
                  <SelectContent>{CERT_TYPES.map((t) => <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <label style={LABEL}>Expiry Date (optional)</label>
                <DatePicker date={parseDateOnly(certExpiry) ?? null} onChange={(d) => setCertExpiry(toDateOnlyString(d))} placeholder="Expiry date" aria-label="Expiry Date" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCertDialog(null)}>Cancel</Button>
            <Button onClick={addCertificate}>Attach Certificate</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
