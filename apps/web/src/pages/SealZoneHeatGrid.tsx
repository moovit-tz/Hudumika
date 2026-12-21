import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from '../lib/router.js';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { PageLoading } from '../components/ui/spinner.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '../components/ui/tooltip.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { SealPage, SealSection, SealDetail, SealSideCard, SealFacts, SealField, SealFormGrid, SealFormActions, SealEmpty, sealDate } from './seal/SealKit.js';

interface HeatLocation { id: string; code: string; locationType: string; lotCount: number; capacityUnits: number; occupancyPct: number; flagged: boolean; lots: { id: string; description: string }[] }
interface HeatZone { id: string; code: string; name: string; zoneType: string; locations: HeatLocation[] }
interface HeatGrid { compartment: { id: string; code: string; name: string }; overallOccupancyPct: number; lotCount: number; zones: HeatZone[] }
interface SensorDevice { id: string; deviceId: string; deviceType: string; name: string; zoneName?: string; active: boolean; latestReading: { value: number; type: string; recordedAt: string } | null }
const SENSORS: Record<string, string> = { camera: 'Camera', occupancy_sensor: 'Occupancy sensor', weight_sensor: 'Weight sensor', door_sensor: 'Door sensor' };
const band = (pct: number) => pct >= 86 ? 'high' : pct >= 61 ? 'mid' : 'low';

/** How full each storage location is, zone by zone, with the sensors watching the floor. */
export function SealZoneHeatGrid() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<HeatGrid | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState('');
  const [sensors, setSensors] = useState<SensorDevice[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [s, setS] = useState({ deviceId: '', type: 'camera', name: '' });
  const [saving, setSaving] = useState(false);

  const loadSensors = () => { if (id) apiFetch<SensorDevice[]>(`/v1/seal/sensors?compartment_id=${id}`).then(setSensors).catch(() => setSensors([])); };
  useEffect(() => {
    if (!id) return;
    setLoading(true);
    apiFetch<HeatGrid>(`/v1/seal/compartments/${id}/heat-grid`).then(r => { setData(r); setZoneId(r.zones[0]?.id ?? ''); setError(null); }).catch(e => setError(e.message || 'Occupancy could not be loaded.')).finally(() => setLoading(false));
    loadSensors();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addSensor(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !s.deviceId.trim() || !s.name.trim()) return;
    setSaving(true);
    try { await apiFetch('/v1/seal/sensors', { method: 'POST', body: JSON.stringify({ compartmentId: id, deviceId: s.deviceId.trim(), deviceType: s.type, name: s.name.trim() }) }); setS({ deviceId: '', type: 'camera', name: '' }); setShowNew(false); loadSensors(); }
    catch (err: any) { showAlert(err.message || 'The sensor could not be registered.'); } finally { setSaving(false); }
  }

  if (loading && !data) return <SealPage><PageLoading /></SealPage>;
  if (!data) return (
    <SealPage>
      <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }]} titlePlain="Zone heat" titleEm="grid" backTo="/seal/compartments" />
      <Banner variant="error">{error ?? 'No data.'}</Banner>
    </SealPage>
  );

  const zone = data.zones.find(z => z.id === zoneId) ?? data.zones[0];
  const flagged = data.zones.flatMap(z => z.locations).filter(l => l.flagged).length;
  const sensorCols: TableColumn<SensorDevice>[] = [
    { key: 'name', header: 'Device', render: d => <span className="sk-stack"><strong>{d.name}</strong><span className="sk-sub sk-mono">{d.deviceId}</span></span> },
    { key: 'type', header: 'Type', render: d => SENSORS[d.deviceType] ?? d.deviceType },
    { key: 'zone', header: 'Zone', hideAt: 'sm', render: d => d.zoneName ?? <span className="sk-muted">—</span> },
    { key: 'reading', header: 'Latest reading', render: d => d.latestReading ? <span className="sk-stack"><strong>{d.latestReading.value}</strong><span className="sk-sub">{d.latestReading.type.replace(/_/g, ' ')} · {sealDate(d.latestReading.recordedAt, true)}</span></span> : <Badge variant="gray">No readings yet</Badge> },
  ];

  return (
    <TooltipProvider delayDuration={150}>
      <SealPage>
        <PageHeader crumbs={['SEAL', { label: 'Facilities', to: '/seal/compartments' }, { label: data.compartment.code, to: `/seal/compartments/${data.compartment.id}` }, 'Heat grid']}
          titlePlain="Zone heat" titleEm="grid" backTo={`/seal/compartments/${data.compartment.id}`} backLabel={data.compartment.name}
          subtitle={`How full each location in ${data.compartment.name} is. The layout view shows stacking tiers in 3D.`}
          actions={<Button variant="outline" onClick={() => navigate(`/seal/compartments/${data.compartment.id}/layout`)}><Icon name="warehouse" size={14} /><span>Layout</span></Button>} />
        <MetricsRow cards={[
          { title: 'Occupancy', value: `${data.overallOccupancyPct}%`, icon: 'pieChart', emphasis: 'primary', progress: data.overallOccupancyPct },
          { title: 'Lots on hand', value: data.lotCount.toLocaleString(), icon: 'package' },
          { title: 'Locations on hold', value: String(flagged), icon: 'alertTriangle', comparisonLabel: 'Flagged lots inside' },
        ]} />
        {data.zones.length === 0 ? (
          <SealSection><SealEmpty icon="layers" title="No zones yet" message="Add zones and locations on the facility page first." action={<Button variant="outline" onClick={() => navigate(`/seal/compartments/${data.compartment.id}`)}>Open facility</Button>} /></SealSection>
        ) : (
          <SealDetail
            main={<SealSection flush>
              <div className="sk-section-body">
                <Tabs value={zone?.id ?? ''} onValueChange={setZoneId}>
                  <TabsList>{data.zones.map(z => <TabsTrigger key={z.id} value={z.id}>{z.code}</TabsTrigger>)}</TabsList>
                </Tabs>
                <ul className="sk-legend" aria-label="Key">
                  <li data-band="low">Up to 60% full</li><li data-band="mid">61 to 85%</li><li data-band="high">86% or more</li><li data-band="flag"><Icon name="alertTriangle" size={12} /> On hold</li>
                </ul>
              </div>
              {!zone || zone.locations.length === 0 ? <SealEmpty icon="grid" title={`No locations in ${zone?.name ?? 'this zone'}`} compact /> : (
                <ul className="sk-section-body sk-heat-grid">
                  {zone.locations.map(l => (
                    <li key={l.id}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button type="button" className="sk-heat-cell" data-band={band(l.occupancyPct)} aria-label={`${l.code}: ${l.occupancyPct}% full, ${l.lotCount} of ${l.capacityUnits} units${l.flagged ? ', on hold' : ''}`}>
                            {l.flagged && <Icon name="alertTriangle" size={12} className="sk-heat-flag" />}
                            <span className="sk-mono sk-strong">{l.code}</span>
                            <span className="sk-heat-pct">{l.occupancyPct}%</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          <div className="sk-stack sk-gap">
                            <strong>{l.code} · {l.occupancyPct}% ({l.lotCount} of {l.capacityUnits})</strong>
                            {l.lots.slice(0, 3).map(x => <span key={x.id} className="sk-sub">{x.description}</span>)}
                            {l.lots.length > 3 && <span className="sk-sub">and {l.lots.length - 3} more</span>}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              )}
            </SealSection>}
            side={zone && <SealSideCard title={zone.name}>
              <SealFacts columns={1} items={[
                { label: 'Locations', value: String(zone.locations.length) },
                { label: 'Capacity', value: `${zone.locations.reduce((t, l) => t + l.capacityUnits, 0)} units` },
                { label: 'In use', value: `${zone.locations.reduce((t, l) => t + l.lotCount, 0)} lots` },
                { label: 'On hold', value: String(zone.locations.filter(l => l.flagged).length) },
              ]} />
            </SealSideCard>} />
        )}
        <SealSection title="Sensors and cameras" flush actions={<Button variant="outline" onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>Register device</span></Button>}>
          {showNew && (
            <form onSubmit={addSensor} className="sk-section-body sk-form">
              <SealFormGrid columns={3}>
                <SealField label="Device ID" htmlFor="sn-id" required><Input id="sn-id" value={s.deviceId} onChange={e => setS({ ...s, deviceId: e.target.value })} placeholder="CAM-ZONE-A1" /></SealField>
                <SealField label="Type" htmlFor="sn-type"><Select value={s.type} onValueChange={v => setS({ ...s, type: v })}><SelectTrigger id="sn-type" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SENSORS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></SealField>
                <SealField label="Name" htmlFor="sn-name" required><Input id="sn-name" value={s.name} onChange={e => setS({ ...s, name: e.target.value })} placeholder="Zone A overhead camera" /></SealField>
              </SealFormGrid>
              <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!s.deviceId.trim() || !s.name.trim()}>Register</Button></SealFormActions>
            </form>
          )}
          <DataTable columns={sensorCols} rows={sensors} idKey="id" empty={sensors.length === 0} emptyIcon="camera" emptyTitle="No devices registered" emptyMessage="Register cameras and sensors so their readings show here." />
        </SealSection>
      </SealPage>
    </TooltipProvider>
  );
}
