import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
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
  fmtMinor,
} from './shared.js';
import {
  DEMO_ANGA_CUSTOMERS,
  DEMO_ANGA_RATE_CARDS,
  DEMO_ANGA_RESERVATIONS,
  DEMO_ANGA_STOCK_UNITS,
} from './demoData.js';

interface RateCard { id: string; name: string; currency: string; daily_rate_minor: number; min_rental_days: number; min_charge_minor: number }
interface Reservation { id: string; stock_unit_id: string; customer_id: string | null; status: string; start_date: string; end_date: string }
interface StockUnit { id: string; pn: string; serial: string | null; availability: string }
interface Customer { id: string; name: string }

const RESERVATION_BADGE: Record<string, 'gray' | 'info' | 'brand' | 'success' | 'error'> = { held: 'gray', confirmed: 'info', out: 'brand', returned: 'success', cancelled: 'error' };
const RESERVATION_TRANSITIONS: Record<string, string[]> = { held: ['confirmed', 'cancelled'], confirmed: ['out', 'cancelled'], out: ['returned'], returned: [], cancelled: [] };

export function GerejiAngaRental() {
  const [cards, setCards] = useState<RateCard[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [units, setUnits] = useState<StockUnit[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('reservations');
  const [showCard, setShowCard] = useState(false);
  const [showReservation, setShowReservation] = useState(false);
  const [saving, setSaving] = useState(false);

  const [cardName, setCardName] = useState('');
  const [dailyRate, setDailyRate] = useState('');
  const [minDays, setMinDays] = useState('1');
  const [minCharge, setMinCharge] = useState('0');
  const [tier7, setTier7] = useState('10');
  const [tier30, setTier30] = useState('20');
  const [tier90, setTier90] = useState('30');

  const [stockUnitId, setStockUnitId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const reload = useCallback(() => {
    Promise.all([
      apiFetch('/v1/gereji/anga/rate-cards').catch(() => ({ rateCards: [] })),
      apiFetch('/v1/gereji/anga/hire-reservations').catch(() => ({ reservations: [] })),
      apiFetch('/v1/gereji/anga/stock-units').catch(() => ({ stockUnits: [] })),
      apiFetch('/v1/gereji/anga/customers').catch(() => ({ customers: [] })),
    ]).then(([rc, res, su, cust]) => {
      const liveCards: RateCard[] = rc.rateCards ?? [];
      const liveRes: Reservation[] = res.reservations ?? [];
      const liveUnits: StockUnit[] = su.stockUnits ?? [];
      const liveCust: Customer[] = cust.customers ?? [];
      if (liveCards.length > 0 || liveRes.length > 0) {
        setIsDemo(false);
        setCards(liveCards);
        setReservations(liveRes);
        setUnits(liveUnits);
        setCustomers(liveCust);
      } else {
        setIsDemo(true);
        setCards(DEMO_ANGA_RATE_CARDS);
        setReservations(DEMO_ANGA_RESERVATIONS);
        setUnits(liveUnits.length > 0 ? liveUnits : DEMO_ANGA_STOCK_UNITS);
        setCustomers(liveCust.length > 0 ? liveCust : DEMO_ANGA_CUSTOMERS);
      }
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetCardForm() { setCardName(''); setDailyRate(''); setMinDays('1'); setMinCharge('0'); setTier7('10'); setTier30('20'); setTier90('30'); }
  function resetReservationForm() { setStockUnitId(''); setCustomerId(''); setStartDate(''); setEndDate(''); }

  async function createCard() {
    if (!cardName.trim() || !dailyRate) { showAlert('Enter a name and daily rate.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/rate-cards', {
        method: 'POST',
        body: JSON.stringify({
          name: cardName.trim(), daily_rate_minor: Math.round(Number(dailyRate) * 100),
          min_rental_days: Number(minDays) || 1, min_charge_minor: Math.round(Number(minCharge) * 100) || 0,
          tier_7_discount_percent: Number(tier7) || 0, tier_30_discount_percent: Number(tier30) || 0, tier_90_discount_percent: Number(tier90) || 0,
        }),
      });
      setShowCard(false);
      resetCardForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create rate card.'); }
    finally { setSaving(false); }
  }

  async function createReservation() {
    if (!stockUnitId || !startDate || !endDate) { showAlert('Select a unit and both dates.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/hire-reservations', {
        method: 'POST',
        body: JSON.stringify({ stock_unit_id: stockUnitId, customer_id: customerId || undefined, start_date: startDate, end_date: endDate }),
      });
      setShowReservation(false);
      resetReservationForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create reservation.'); }
    finally { setSaving(false); }
  }

  async function transition(id: string, status: string) {
    if (isDemo) {
      setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
      showAlert(`Demo reservation moved to ${status}.`, { variant: 'success' });
      return;
    }
    try {
      await apiFetch(`/v1/gereji/anga/hire-reservations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      reload();
    } catch (e: any) { showAlert(e.message); }
  }

  const outCount = reservations.filter((r) => r.status === 'out').length;
  const confirmedCount = reservations.filter((r) => ['held', 'confirmed'].includes(r.status)).length;
  const availableUnits = units.filter((u) => u.availability === 'AVAILABLE');

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Tooling &"
        titleEm="rental"
        subtitle="Rotable loans & ground-support equipment hire — tiered rate cards and overlap-protected reservations."
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="outline" onClick={() => setShowCard(true)}><Icon name="plus" size={14} /> New Rate Card</Button>
            <Button onClick={() => setShowReservation(true)}><Icon name="plus" size={14} /> Book Hire</Button>
          </div>
        }
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="rental rate cards & hire reservations" />

      <GerejiKpiGrid
        items={[
          { label: 'Active On-Loan', value: outCount, icon: 'calendar', tone: 'teal', sub: 'Units dispatched to operators', delta: 'Mirrored to stock', deltaTone: 'pos' },
          { label: 'Upcoming Bookings', value: confirmedCount, icon: 'clock', tone: 'blue', sub: 'Held or confirmed', delta: 'Overlap-guarded', deltaTone: 'neutral' },
          { label: 'Rate Cards', value: cards.length, icon: 'invoice', tone: 'gold', sub: '7d / 30d / 90d discount tiers', delta: 'Active', deltaTone: 'neutral' },
          { label: 'Available Units', value: availableUnits.length, icon: 'layers', tone: 'green', sub: 'Ready for loan booking', delta: 'Serviceable', deltaTone: 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'reservations', label: 'Hire Reservations', count: reservations.length },
            { value: 'rate-cards', label: 'Rate Cards', count: cards.length },
          ]}
        />
      </div>

      {loading ? <SectionLoading /> : activeTab === 'reservations' ? (
        <SectionCard title="Hire Reservations">
          {reservations.length === 0 ? (
            <GerejiEmptyState
              icon="calendar"
              title="No hire reservations yet"
              description="Reserve an available stock unit for an operator with automatic double-booking prevention."
              action={<Button size="sm" onClick={() => setShowReservation(true)}><Icon name="plus" size={14} /> Book Hire</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Stock Unit', 'Operator', 'Hire Period', 'Status', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {reservations.map((r) => {
                    const unit = units.find((u) => u.id === r.stock_unit_id);
                    const cust = customers.find((c) => c.id === r.customer_id);
                    const next = RESERVATION_TRANSITIONS[r.status] ?? [];
                    return (
                      <tr key={r.id}>
                        <td style={TD}>
                          <span className="g-plate">{unit ? unit.pn : r.stock_unit_id.slice(0, 8)}</span>
                          {unit?.serial && <div className="g-subtext g-mono">{unit.serial}</div>}
                        </td>
                        <td style={TD}>
                          {cust ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <CompanyAvatar name={cust.name} size={24} />
                              <span style={{ fontWeight: 500 }}>{cust.name}</span>
                            </div>
                          ) : <span style={{ color: 'var(--ink3)' }}>—</span>}
                        </td>
                        <td style={{ ...TD, color: 'var(--ink2)' }}>{formatDate(r.start_date)} → {formatDate(r.end_date)}</td>
                        <td style={TD}><Badge variant={RESERVATION_BADGE[r.status] ?? 'gray'}>{r.status}</Badge></td>
                        <td style={{ ...TD, textAlign: 'right' }}>
                          {next.length > 0 && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {next.map((st) => <DropdownMenuItem key={st} onClick={() => transition(r.id, st)}>Mark {st}</DropdownMenuItem>)}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : (
        <SectionCard title="Rental Rate Cards">
          {cards.length === 0 ? (
            <GerejiEmptyState
              icon="invoice"
              title="No rate cards configured"
              description="Define daily rates, minimum rental days and duration discount tiers."
              action={<Button size="sm" onClick={() => setShowCard(true)}><Icon name="plus" size={14} /> New Rate Card</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Rate Card', 'Daily Rate', 'Min Days', 'Minimum Charge'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cards.map((c) => (
                    <tr key={c.id}>
                      <td style={{ ...TD, fontWeight: 600 }}>{c.name}</td>
                      <td style={{ ...TD, fontWeight: 600 }} className="g-mono">{fmtMinor(c.daily_rate_minor, c.currency)} / day</td>
                      <td style={TD} className="g-mono">{c.min_rental_days} days</td>
                      <td style={TD} className="g-mono">{fmtMinor(c.min_charge_minor, c.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={showCard} onOpenChange={(v) => { setShowCard(v); if (!v) resetCardForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New rental rate card</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Rate Card Name</label>
                <Input value={cardName} onChange={(e) => setCardName(e.target.value)} placeholder="e.g. AOG Rotable Exchange — Standard" aria-label="Rate Card Name" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={LABEL}>Daily Rate (USD)</label>
                  <Input type="number" min={0} value={dailyRate} onChange={(e) => setDailyRate(e.target.value)} aria-label="Daily Rate" />
                </div>
                <div>
                  <label style={LABEL}>Min Days</label>
                  <Input type="number" min={1} value={minDays} onChange={(e) => setMinDays(e.target.value)} aria-label="Min Days" />
                </div>
                <div>
                  <label style={LABEL}>Min Charge (USD)</label>
                  <Input type="number" min={0} value={minCharge} onChange={(e) => setMinCharge(e.target.value)} aria-label="Min Charge" />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={LABEL}>7d Discount %</label>
                  <Input type="number" min={0} value={tier7} onChange={(e) => setTier7(e.target.value)} aria-label="7d Discount" />
                </div>
                <div>
                  <label style={LABEL}>30d Discount %</label>
                  <Input type="number" min={0} value={tier30} onChange={(e) => setTier30(e.target.value)} aria-label="30d Discount" />
                </div>
                <div>
                  <label style={LABEL}>90d Discount %</label>
                  <Input type="number" min={0} value={tier90} onChange={(e) => setTier90(e.target.value)} aria-label="90d Discount" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCard(false)}>Cancel</Button>
            <Button onClick={createCard} disabled={saving}>{saving ? 'Saving...' : 'Create Rate Card'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReservation} onOpenChange={(v) => { setShowReservation(v); if (!v) resetReservationForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>Book hire reservation</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Available Stock Unit</label>
                <Select value={stockUnitId} onValueChange={setStockUnitId}>
                  <SelectTrigger aria-label="Stock unit"><SelectValue placeholder="Select unit" /></SelectTrigger>
                  <SelectContent>
                    {availableUnits.map((u) => <SelectItem key={u.id} value={u.id}>{u.pn} {u.serial ? `(${u.serial})` : ''}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label style={LABEL}>Operator</label>
                <Select value={customerId} onValueChange={setCustomerId}>
                  <SelectTrigger aria-label="Customer"><SelectValue placeholder="Select operator" /></SelectTrigger>
                  <SelectContent>{customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Start Date</label>
                  <DatePicker date={parseDateOnly(startDate) ?? null} onChange={(d) => setStartDate(toDateOnlyString(d))} placeholder="Start date" aria-label="Start Date" />
                </div>
                <div>
                  <label style={LABEL}>End Date</label>
                  <DatePicker date={parseDateOnly(endDate) ?? null} onChange={(d) => setEndDate(toDateOnlyString(d))} placeholder="End date" aria-label="End Date" />
                </div>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowReservation(false)}>Cancel</Button>
            <Button onClick={createReservation} disabled={saving}>{saving ? 'Booking...' : 'Book Reservation'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
