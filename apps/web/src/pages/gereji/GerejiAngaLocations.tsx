import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../components/ui/select.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiFilterPills,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_ANGA_LOCATIONS } from './demoData.js';

interface Location { id: string; warehouse: string; zone: string | null; rack: string | null; shelf: string | null; bin: string | null; customs_zone: string }

const CUSTOMS_BADGE: Record<string, 'gray' | 'warning' | 'brand'> = { DUTY_PAID: 'gray', BONDED: 'warning', FREE_ZONE: 'brand' };

export function GerejiAngaLocations() {
  const [rows, setRows] = useState<Location[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [zoneFilter, setZoneFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [warehouse, setWarehouse] = useState('Main');
  const [zone, setZone] = useState('');
  const [rack, setRack] = useState('');
  const [shelf, setShelf] = useState('');
  const [bin, setBin] = useState('');
  const [customsZone, setCustomsZone] = useState('DUTY_PAID');

  const reload = useCallback(() => {
    apiFetch('/v1/gereji/anga/locations')
      .then((d) => {
        const live: Location[] = d.locations ?? [];
        if (live.length > 0) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_ANGA_LOCATIONS);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_ANGA_LOCATIONS);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetForm() { setWarehouse('Main'); setZone(''); setRack(''); setShelf(''); setBin(''); setCustomsZone('DUTY_PAID'); }

  async function create() {
    if (!warehouse.trim()) { showAlert('Enter the warehouse name.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/locations', {
        method: 'POST',
        body: JSON.stringify({
          warehouse: warehouse.trim(), zone: zone.trim() || undefined, rack: rack.trim() || undefined,
          shelf: shelf.trim() || undefined, bin: bin.trim() || undefined, customs_zone: customsZone,
        }),
      });
      setOpen(false);
      resetForm();
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to create location.'); }
    finally { setSaving(false); }
  }

  const filtered = zoneFilter === 'all' ? rows : rows.filter((l) => l.customs_zone === zoneFilter);
  const bondedCount = rows.filter((l) => l.customs_zone === 'BONDED').length;
  const dutyPaidCount = rows.filter((l) => l.customs_zone === 'DUTY_PAID').length;
  const freeZoneCount = rows.filter((l) => l.customs_zone === 'FREE_ZONE').length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Warehouse"
        titleEm="locations"
        subtitle="Bin-addressable aviation storage — warehouse, zone, rack, shelf, bin and customs status."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Location</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="warehouse storage bins" />

      <GerejiKpiGrid
        items={[
          { label: 'Total Bins', value: rows.length, icon: 'mapPin', tone: 'teal', sub: `${new Set(rows.map((r) => r.warehouse)).size} warehouses`, delta: 'Addressable', deltaTone: 'neutral' },
          { label: 'Bonded Vaults', value: bondedCount, icon: 'shield', tone: 'gold', sub: 'TRA customs-bonded', delta: 'AOG ready', deltaTone: 'warn' },
          { label: 'Duty Paid', value: dutyPaidCount, icon: 'checkCircle', tone: 'green', sub: 'Local cleared stock', delta: 'Domestic', deltaTone: 'pos' },
          { label: 'Free Zone', value: freeZoneCount, icon: 'package', tone: 'blue', sub: 'Re-export & tooling', delta: 'EPZ', deltaTone: 'neutral' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={zoneFilter}
          onChange={setZoneFilter}
          options={[
            { value: 'all', label: 'All Zones', count: rows.length },
            { value: 'BONDED', label: 'Bonded', count: bondedCount },
            { value: 'DUTY_PAID', label: 'Duty Paid', count: dutyPaidCount },
            { value: 'FREE_ZONE', label: 'Free Zone', count: freeZoneCount },
          ]}
        />
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="mapPin"
              title="No matching locations"
              description="Define bin-addressable storage locations with bonded or duty-paid customs regimes."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Location</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Warehouse', 'Bin Code', 'Zone', 'Rack / Shelf / Bin', 'Customs Regime'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((l) => {
                    const code = [l.zone, l.rack, l.shelf, l.bin].filter(Boolean).join('-') || 'MAIN';
                    return (
                      <tr key={l.id}>
                        <td style={{ ...TD, fontWeight: 600 }}>{l.warehouse}</td>
                        <td style={TD}><span className="g-plate">{code}</span></td>
                        <td style={{ ...TD, color: 'var(--ink2)' }}>{l.zone ?? '—'}</td>
                        <td style={{ ...TD, color: 'var(--ink3)' }} className="g-mono">
                          {[l.rack, l.shelf, l.bin].filter(Boolean).join(' / ') || '—'}
                        </td>
                        <td style={TD}><Badge variant={CUSTOMS_BADGE[l.customs_zone] ?? 'gray'}>{l.customs_zone.replace(/_/g, ' ')}</Badge></td>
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
          <DialogHeader><DialogTitle>New warehouse location</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={LABEL}>Warehouse</label>
                <Input value={warehouse} onChange={(e) => setWarehouse(e.target.value)} placeholder="e.g. JNIA Bonded Vault" aria-label="Warehouse" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Zone</label>
                  <Input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="e.g. A-ROTABLE" aria-label="Zone" />
                </div>
                <div>
                  <label style={LABEL}>Customs Zone</label>
                  <Select value={customsZone} onValueChange={setCustomsZone}>
                    <SelectTrigger aria-label="Customs zone"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DUTY_PAID">Duty Paid</SelectItem>
                      <SelectItem value="BONDED">Bonded</SelectItem>
                      <SelectItem value="FREE_ZONE">Free Zone</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label style={LABEL}>Rack</label>
                  <Input value={rack} onChange={(e) => setRack(e.target.value)} placeholder="R01" aria-label="Rack" />
                </div>
                <div>
                  <label style={LABEL}>Shelf</label>
                  <Input value={shelf} onChange={(e) => setShelf(e.target.value)} placeholder="S2" aria-label="Shelf" />
                </div>
              </div>
              <div>
                <label style={LABEL}>Bin</label>
                <Input value={bin} onChange={(e) => setBin(e.target.value)} placeholder="B04" aria-label="Bin" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Saving...' : 'Create Location'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
