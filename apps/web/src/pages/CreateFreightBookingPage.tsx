import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessionDraft, clearSessionDrafts } from '../hooks/useSessionDraft.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { apiFetch } from '../lib/api.js';
import { Combobox } from '../components/ui/combobox.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';

import { useCargoAppName } from '../hooks/useCargoAppName.js';
interface Customer { id: string; name: string; }

const MODES = [
  { value: 'FCL_20', label: 'Sea — FCL 20ft' },
  { value: 'FCL_40', label: 'Sea — FCL 40ft' },
  { value: 'FCL_40HC', label: 'Sea — FCL 40ft HC' },
  { value: 'LCL', label: 'Sea — LCL' },
  { value: 'AIR', label: 'Air Cargo' },
  { value: 'ROAD', label: 'Road' },
];

export function CreateFreightBookingPage() {
  const appName = useCargoAppName();
  const navigate = useNavigate();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [form, setForm] = useSessionDraft('freight-booking:form', {
    customer_id: '', mode: 'FCL_20', origin_port: '', destination_port: '',
    cargo_desc: '', quantity: '1', requested_ship_date: '',
  });

  useEffect(() => {
    // GET /v1/customers responds { data: [...] } — reading `.customers` here
    // always fell through to [], so this picker never had anything to show
    // no matter how many real customers the tenant had.
    apiFetch('/v1/customers').then(res => {
      const list = Array.isArray(res) ? res : res.data || [];
      setCustomers(list);
    }).catch(() => setCustomersError('Could not load customers. Refresh before creating the booking.'));
  }, []);

  async function submit() {
    if (!form.customer_id || !form.origin_port.trim() || !form.destination_port.trim()) {
      setError('Customer, origin and destination are required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const booking = await apiFetch('/v1/freight-booking/bookings', {
        method: 'POST',
        body: JSON.stringify({ ...form, quantity: parseInt(form.quantity, 10) || 1 }),
      });
      clearSessionDrafts('freight-booking:');
      navigate('/cargotracker/bookings', { state: { newBookingId: booking.id } });
    } catch (err: any) {
      setError(err?.message || 'Failed to create booking request');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <PageHeader crumbs={[{ label: appName, to: '/cargotracker' }, 'Freight Booking', 'New']} titlePlain="New booking" titleEm="request" subtitle="Vessel, voyage and BL/AWB are entered later once the carrier confirms — this just captures what the customer wants shipped." />

      <div style={{ maxWidth: 720 }}>
      <SectionCard>
        {customersError && <Banner variant="error" onDismiss={() => setCustomersError(null)}>{customersError}</Banner>}
        <div className="mb-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }} id="bk-customer-label">Customer *</label>
            <Combobox aria-labelledby="bk-customer-label" options={customers.map(c => ({ value: c.id, label: c.name }))} value={form.customer_id} onChange={v => setForm(p => ({ ...p, customer_id: v }))} placeholder="Choose customer…" />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }} htmlFor="bk-mode">Mode *</label>
            <Select value={form.mode} onValueChange={v => setForm(p => ({ ...p, mode: v }))}>
              <SelectTrigger id="bk-mode" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{MODES.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }} htmlFor="bk-origin">Origin port *</label>
            <Input id="bk-origin" value={form.origin_port} onChange={e => setForm(p => ({ ...p, origin_port: e.target.value }))} placeholder="e.g. Shanghai" />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }} htmlFor="bk-dest">Destination port *</label>
            <Input id="bk-dest" value={form.destination_port} onChange={e => setForm(p => ({ ...p, destination_port: e.target.value }))} placeholder="e.g. Dar es Salaam" />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Quantity</label>
            <Input type="number" min="1" value={form.quantity} onChange={e => setForm(p => ({ ...p, quantity: e.target.value }))} aria-label="Quantity" />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Requested ship date</label>
            <DatePicker date={parseDateOnly(form.requested_ship_date)} onChange={d => setForm(p => ({ ...p, requested_ship_date: toDateOnlyString(d) }))} aria-label="Requested ship date" />
          </div>
        </div>
        <div style={{ marginBottom: 20 }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink2)', marginBottom: 6 }}>Cargo description</label>
          <Textarea rows={3} value={form.cargo_desc} onChange={e => setForm(p => ({ ...p, cargo_desc: e.target.value }))} aria-label="Cargo description" />
        </div>
        {error && <Banner variant="error" onDismiss={() => setError(null)}>{error}</Banner>}
        <Button type="button" onClick={submit} loading={saving} disabled={!!customersError} loadingText="Creating…">Create booking request</Button>
      </SectionCard>
      </div>
    </div>
  );
}
