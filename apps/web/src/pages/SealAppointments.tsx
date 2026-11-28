import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { SealAppointment } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { apiFetch } from '../lib/api.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions } from './seal/SealKit.js';

// The visit list lives on Gate & receiving (pages/seal/SealGateReceiving.tsx);
// /seal/appointments routes there. This file holds the booking form only.

/** Book or reschedule a vehicle's visit to the gate. */
export function SealAppointmentPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [scope] = useSealCompartmentId();
  const [facilities, setFacilities] = useState<{ id: string; name: string }[]>([]);
  const [facility, setFacility] = useState(scope ?? '');
  const [type, setType] = useState('INBOUND');
  const [date, setDate] = useState<Date | undefined>(new Date());
  const [time, setTime] = useState('09:00');
  const [plate, setPlate] = useState('');
  const [driver, setDriver] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(!id);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<{ id: string; name: string }[]>('/v1/seal/compartments'),
      id ? apiFetch<SealAppointment>(`/v1/seal/appointments/${id}`) : Promise.resolve(null),
    ]).then(([list, a]) => {
      if (!active) return;
      setFacilities(list);
      if (!id && list.length === 1) setFacility(list[0].id);
      if (a) {
        setFound(true);
        setFacility(a.compartment_id); setType(a.appointment_type);
        const at = new Date(a.scheduled_at);
        setDate(at); setTime(`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
        setPlate(a.vehicle_plate ?? ''); setDriver(a.driver_name ?? ''); setReference(a.reference ?? ''); setNotes(a.notes ?? '');
      }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!facility || !date || !/^\d{2}:\d{2}$/.test(time)) { setError('Choose the facility, date and time.'); return; }
    if (!plate.trim() && !driver.trim()) { setError('Enter the vehicle plate or the driver’s name, so the gate can recognise the visit.'); return; }
    setError(null);
    const at = new Date(date);
    const [h, m] = time.split(':').map(Number);
    at.setHours(h, m, 0, 0);
    setBusy(true);
    try {
      await apiFetch(id ? `/v1/seal/appointments/${id}` : '/v1/seal/appointments', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify({
          ...(id ? {} : { compartmentId: facility }), appointmentType: type, scheduledAt: at.toISOString(),
          vehiclePlate: plate.trim() || null, driverName: driver.trim() || null, reference: reference.trim() || null, notes: notes.trim() || null,
        }),
      });
      navigate(`/seal/gate-receiving?date=${toDateOnlyString(date)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The visit could not be saved.');
    } finally { setBusy(false); }
  }

  const facilityName = facilities.find(f => f.id === facility)?.name;
  return (
    <SealPage>
      <PageHeader variant="create" backTo="/seal/gate-receiving" backLabel="Gate & receiving"
        crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Gate & receiving', to: '/seal/gate-receiving' }, id ? 'Reschedule visit' : 'Book visit']}
        titlePlain={id ? 'Reschedule' : 'Book a gate'} titleEm="visit"
        subtitle="Tell the gate who is coming and when. The visit appears on the gate list for that day." />
      {error && <Banner variant="error">{error}</Banner>}
      {loading ? <SectionLoading label="Loading…" /> : !found ? <Banner variant="error">This visit was not found.</Banner> : (
        <form onSubmit={submit}>
          <SealDetail
            main={<>
              <SealSection title="When and where">
                <SealFormGrid columns={2}>
                  <SealField label="Facility" required hint={id ? 'A booked visit stays at its facility.' : undefined}>
                    <Combobox value={facility} onChange={setFacility} disabled={!!id} options={facilities.map(f => ({ value: f.id, label: f.name }))} placeholder="Choose facility" emptyText="No facilities." aria-label="Facility" />
                  </SealField>
                  <SealField label="Purpose" htmlFor="ap-type">
                    <Select value={type} onValueChange={setType}>
                      <SelectTrigger id="ap-type" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="INBOUND">Delivery (bringing goods in)</SelectItem><SelectItem value="OUTBOUND">Collection (taking goods out)</SelectItem></SelectContent>
                    </Select>
                  </SealField>
                  <SealField label="Date" required><DatePicker date={date} onChange={setDate} triggerClassName="w-full" aria-label="Date" /></SealField>
                  <SealField label="Expected time" htmlFor="ap-time" required><Input id="ap-time" type="time" value={time} onChange={e => setTime(e.target.value)} required /></SealField>
                </SealFormGrid>
              </SealSection>
              <SealSection title="Vehicle and driver" description="At least one of plate or driver, so the gate can match the vehicle.">
                <SealFormGrid columns={2}>
                  <SealField label="Vehicle plate" htmlFor="ap-plate"><Input id="ap-plate" value={plate} maxLength={40} onChange={e => setPlate(e.target.value)} placeholder="T 482 DFP" /></SealField>
                  <SealField label="Driver" htmlFor="ap-driver"><Input id="ap-driver" value={driver} maxLength={200} onChange={e => setDriver(e.target.value)} /></SealField>
                  <SealField label="Reference" htmlFor="ap-ref" hint="Bill of lading, delivery order or booking number." wide><Input id="ap-ref" value={reference} maxLength={200} onChange={e => setReference(e.target.value)} /></SealField>
                  <SealField label="Notes for the gate" htmlFor="ap-notes" wide><Textarea id="ap-notes" rows={3} value={notes} maxLength={5000} onChange={e => setNotes(e.target.value)} placeholder="Dock needed, seal checks, container numbers…" /></SealField>
                </SealFormGrid>
                <SealFormActions>
                  <Button type="button" variant="outline" onClick={() => navigate('/seal/gate-receiving')}>Cancel</Button>
                  <Button type="submit" loading={busy}>{id ? 'Save visit' : 'Book visit'}</Button>
                </SealFormActions>
              </SealSection>
            </>}
            side={<SealSideCard title="Summary">
              <SealFacts columns={1} items={[
                { label: 'Facility', value: facilityName },
                { label: 'Purpose', value: type === 'OUTBOUND' ? 'Collection' : 'Delivery' },
                { label: 'Arrives', value: date ? `${date.toLocaleDateString(undefined, { dateStyle: 'medium' })} at ${time}` : null },
                { label: 'Vehicle', value: plate ? <span className="sk-mono">{plate}</span> : null },
                { label: 'Driver', value: driver ? <span className="sk-row"><PersonAvatar name={driver} kind="drivers" size={22} />{driver}</span> : null },
                { label: 'Reference', value: reference || null },
              ]} />
            </SealSideCard>} />
        </form>
      )}
    </SealPage>
  );
}
