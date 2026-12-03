import { useEffect, useState } from 'react';
import { useNavigate, useParams } from '../lib/router.js';
import { SwitchRow } from '../components/ui/list-item-row.js';
import { PageHeader } from '../components/PageHeader.js';
import { SectionCard } from '../components/SectionCard.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { Icon } from '../components/Icon.js';
import { CarrierLogo } from '../components/container/CarrierLogo.js';
import { detectShippingLine } from '../components/container/shippingLines.js';
import { apiFetch } from '../lib/api.js';
import { useCargoAppName } from '../hooks/useCargoAppName.js';

type Tier = { from_day: number; to_day: number; daily_rate: number };
const TIER_FIELDS: { key: keyof Tier; label: string }[] = [
  { key: 'from_day', label: 'From day' }, { key: 'to_day', label: 'To day' }, { key: 'daily_rate', label: 'Daily rate' },
];

/** Tiers must start at day 1 and run on without gaps or overlaps. */
function tierProblem(tiers: Tier[]): string | null {
  if (tiers[0]?.from_day !== 1) return 'The first tier must start at day 1.';
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    if (t.to_day < t.from_day) return `Tier ${i + 1} ends before it starts.`;
    if (i > 0 && t.from_day !== tiers[i - 1].to_day + 1) return `Tier ${i + 1} should start on day ${tiers[i - 1].to_day + 1}.`;
  }
  return null;
}

export function DemurrageTariffPage() {
  const appName = useCargoAppName();
  const navigate = useNavigate();
  const { id } = useParams();
  const [carrier, setCarrier] = useState('');
  const [size, setSize] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [free, setFree] = useState(7);
  const [date, setDate] = useState('');
  const [active, setActive] = useState(true);
  const [tiers, setTiers] = useState<Tier[]>([{ from_day: 1, to_day: 30, daily_rate: 0 }]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!id);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    apiFetch('/v1/demurrage/').then((rows: any[]) => {
      const row = rows.find(r => r.id === id);
      if (!row) { setNotFound(true); return; }
      setCarrier(row.carrier_name); setSize(row.container_size); setCurrency(row.currency); setFree(row.free_days);
      setActive(row.active); setDate(String(row.effective_from).slice(0, 10));
      setTiers(typeof row.rate_tiers === 'string' ? JSON.parse(row.rate_tiers) : row.rate_tiers);
    }).catch(e => setError(e.message || 'The tariff could not be loaded.')).finally(() => setLoading(false));
  }, [id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!id && !date) { setError('Choose the date this tariff takes effect.'); return; }
    const problem = tierProblem(tiers);
    if (problem) { setError(problem); return; }
    setSaving(true); setError('');
    try {
      await apiFetch(id ? `/v1/demurrage/tariffs/${id}` : '/v1/demurrage/tariffs', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify({ carrier_name: carrier.trim(), container_size: size.trim().toUpperCase(), currency, free_days: free, rate_tiers: tiers, ...(!id ? { effective_from: date } : { active }) }),
      });
      navigate('/cargotracker/demurrage?view=tariffs');
    } catch (err: any) { setError(err.message || 'The tariff could not be saved.'); } finally { setSaving(false); }
  }

  const header = (
    <PageHeader crumbs={[{ label: appName, to: '/cargotracker' }, { label: 'Demurrage', to: '/cargotracker/demurrage?view=tariffs' }, id ? 'Edit tariff' : 'New tariff']}
      titlePlain={notFound ? 'Tariff not' : id ? 'Edit' : 'New'} titleEm={notFound ? 'found' : 'tariff'}
      backTo="/cargotracker/demurrage?view=tariffs" backLabel="Tariffs"
      subtitle={notFound ? undefined : 'Days are counted in UTC from the day after discharge. Tiers start at chargeable day 1 and the last tier’s rate continues after it ends. For a rate change, create a new dated tariff.'} />
  );

  if (loading) return <>{header}<PageLoading label="Loading tariff…" /></>;
  if (notFound) return (
    <>{header}
      <SectionCard collapsible={false}>
        <div className="ds-empty-state">
          <div className="ds-empty-state-icon"><Icon name="sliders" size={24} /></div>
          <h3>This tariff does not exist</h3>
          <p>It may have been removed, or the link is out of date.</p>
          <Button onClick={() => navigate('/cargotracker/demurrage?view=tariffs')}>All tariffs</Button>
        </div>
      </SectionCard>
    </>
  );

  return (
    <>{header}
      <SectionCard title="Tariff rules">
        <form onSubmit={save} className="grid gap-4 max-w-3xl">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="grid gap-2">
              <label htmlFor="tf-carrier" className="text-sm font-semibold">Facility or carrier schedule</label>
              <Input id="tf-carrier" required value={carrier} onChange={e => setCarrier(e.target.value)} placeholder="Maersk, or the ICD's name" />
              {detectShippingLine(carrier) && <CarrierLogo carrier={carrier} size="xs" variant="badge" />}
            </div>
            <div className="grid gap-2">
              <label htmlFor="tf-size" className="text-sm font-semibold">Container size code</label>
              <Input id="tf-size" required placeholder="40HC" value={size} onChange={e => setSize(e.target.value.toUpperCase())} />
            </div>
            <div className="grid gap-2">
              <label htmlFor="tf-cur" className="text-sm font-semibold">Currency (ISO code)</label>
              <Input id="tf-cur" required pattern="[A-Z]{3}" maxLength={3} value={currency} onChange={e => setCurrency(e.target.value.toUpperCase())} />
            </div>
            <div className="grid gap-2">
              <label htmlFor="tf-free" className="text-sm font-semibold">Free days</label>
              <Input id="tf-free" required type="number" min={0} max={3650} value={free} onChange={e => setFree(Number(e.target.value))} />
            </div>
            {!id && (
              <div className="grid gap-2">
                <span className="text-sm font-semibold" id="tf-date-label">Effective from</span>
                <DatePicker date={parseDateOnly(date)} onChange={d => setDate(toDateOnlyString(d))} aria-label="Effective from" triggerClassName="w-full" />
              </div>
            )}
          </div>

          {tiers.map((tier, i) => (
            <fieldset key={i} className="grid grid-cols-3 gap-3 border rounded-lg p-3">
              <legend className="px-1 text-sm font-semibold">Tier {i + 1}</legend>
              {TIER_FIELDS.map(({ key, label }) => (
                <div key={key} className="grid gap-2">
                  <label htmlFor={`tf-${i}-${key}`} className="text-sm">{label}{key === 'daily_rate' ? ` (${currency})` : ''}</label>
                  <Input id={`tf-${i}-${key}`} required type="number" min={key === 'daily_rate' ? 0 : 1} step={key === 'daily_rate' ? '0.01' : '1'} value={tier[key]}
                    onChange={e => setTiers(prev => prev.map((t, n) => n === i ? { ...t, [key]: Number(e.target.value) } : t))} />
                </div>
              ))}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setTiers(prev => [...prev, { from_day: prev.at(-1)!.to_day + 1, to_day: prev.at(-1)!.to_day + 30, daily_rate: 0 }])}><Icon name="plus" size={14} /><span>Add tier</span></Button>
            {tiers.length > 1 && <Button type="button" variant="outline" onClick={() => setTiers(prev => prev.slice(0, -1))}>Remove last tier</Button>}
          </div>
          {id && <SwitchRow title="Available for new calculations" description="Existing charges keep the tariff they were calculated with. For a rate change, create a new dated tariff." checked={active} onCheckedChange={setActive} />}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={saving} loadingText="Saving…">Save tariff</Button>
            <Button type="button" variant="outline" onClick={() => navigate('/cargotracker/demurrage?view=tariffs')}>Cancel</Button>
          </div>
        </form>
      </SectionCard>
    </>
  );
}
