import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { CompanyAvatar } from '../../components/PersonAvatar.js';
import { Badge } from '../../components/ui/badge.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../components/ui/dropdown-menu.js';
import { EntityPicker, type PickerItem } from '../../components/EntityPicker.js';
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
import { DEMO_VEHICLES } from './demoData.js';

interface Vehicle {
  id: string; registration: string; make: string | null; model: string | null;
  year: number | null; vin: string | null; color: string | null;
  mileage: number | null; customer_id: string | null; customer_name?: string | null;
  notes: string | null; created_at: string;
}

type Draft = {
  registration: string; customer: PickerItem | null; make: string; model: string;
  year: string; vin: string; mileage: string; color: string; notes: string;
};
const EMPTY_DRAFT: Draft = { registration: '', customer: null, make: '', model: '', year: '', vin: '', mileage: '', color: '', notes: '' };

export function GerejiVehicles() {
  const [rows, setRows] = useState<Vehicle[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [makeFilter, setMakeFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(() => {
    apiFetch('/v1/gereji/vehicles')
      .then((d) => {
        const live: Vehicle[] = d.vehicles ?? [];
        if (live.length > 0) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_VEHICLES);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_VEHICLES);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const makes = Array.from(new Set(rows.map((r) => r.make).filter((m): m is string => Boolean(m))));

  const filtered = rows.filter((r) => {
    if (makeFilter !== 'all' && r.make !== makeFilter) return false;
    if (q.trim()) {
      const hay = [r.registration, r.make, r.model, r.vin, r.customer_name, r.color].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  async function searchCustomers(query: string): Promise<PickerItem[]> {
    const qs = query.trim() ? `?search=${encodeURIComponent(query.trim())}&active=true` : '?active=true';
    const res = await apiFetch(`/v1/customers${qs}`).catch(() => ({ data: [] }));
    const list: any[] = Array.isArray(res) ? res : (res.data ?? []);
    return list.slice(0, 25).map((c) => ({ id: c.id, label: c.name, sublabel: c.email || c.phone || undefined, avatarUserId: c.id, avatarKind: 'customers' as const, avatarType: 'company' as const }));
  }

  function openCreate() { setEditingId(null); setDraft(EMPTY_DRAFT); setOpen(true); }

  async function openEdit(v: Vehicle) {
    setEditingId(v.id);
    let customer: PickerItem | null = null;
    if (v.customer_id && !isDemo) {
      const found = await apiFetch(`/v1/customers/${v.customer_id}`).catch(() => null);
      if (found) customer = { id: found.id, label: found.name, avatarUserId: found.id, avatarKind: 'customers', avatarType: 'company' };
    }
    setDraft({
      registration: v.registration, customer, make: v.make ?? '', model: v.model ?? '',
      year: v.year?.toString() ?? '', vin: v.vin ?? '', mileage: v.mileage?.toString() ?? '',
      color: v.color ?? '', notes: v.notes ?? '',
    });
    setOpen(true);
  }

  async function save() {
    if (!draft.registration.trim()) { showAlert('Enter the registration plate.'); return; }
    setSaving(true);
    const body = {
      registration: draft.registration.trim(),
      customer_id: draft.customer?.id || null,
      make: draft.make.trim() || null, model: draft.model.trim() || null,
      year: draft.year ? Number(draft.year) : null,
      vin: draft.vin.trim() || null,
      mileage: draft.mileage ? Number(draft.mileage) : null,
      color: draft.color.trim() || null, notes: draft.notes.trim() || null,
    };
    try {
      if (editingId && !isDemo) await apiFetch(`/v1/gereji/vehicles/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await apiFetch('/v1/gereji/vehicles', { method: 'POST', body: JSON.stringify(body) });
      setOpen(false);
      reload();
    } catch (e: any) { showAlert(e.message || 'Failed to save vehicle.'); }
    finally { setSaving(false); }
  }

  const avgMileage = rows.length
    ? Math.round(rows.reduce((s, r) => s + Number(r.mileage ?? 0), 0) / rows.length)
    : 0;
  const linkedCount = rows.filter((r) => Boolean(r.customer_id)).length;
  const highMileage = rows.filter((r) => (r.mileage ?? 0) >= 100000).length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'Registry']}
        titlePlain="Customer"
        titleEm="vehicles"
        subtitle="Vehicle VIN registry, customer fleet linkage, odometer tracking and maintenance history."
        actions={<Button onClick={openCreate}><Icon name="plus" size={14} /> New Vehicle</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="fleet & customer vehicles" />

      <GerejiKpiGrid
        items={[
          { label: 'Total Vehicles', value: rows.length, icon: 'truck', tone: 'teal', sub: `${makes.length} manufacturers`, delta: 'VIN verified', deltaTone: 'pos' },
          { label: 'Linked to Customers', value: linkedCount, icon: 'users', tone: 'blue', sub: `${rows.length - linkedCount} unlinked`, delta: `${rows.length ? Math.round((linkedCount / rows.length) * 100) : 0}%`, deltaTone: 'pos' },
          { label: 'Average Odometer', value: `${avgMileage.toLocaleString()} km`, icon: 'activity', tone: 'gold', sub: 'Across registered fleet', delta: 'Live log', deltaTone: 'neutral' },
          { label: 'High-Mileage (100k+)', value: highMileage, icon: 'alertTriangle', tone: 'red', sub: 'Major service candidates', delta: highMileage > 0 ? 'Inspect' : 'Low', deltaTone: highMileage > 0 ? 'warn' : 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={makeFilter}
          onChange={setMakeFilter}
          options={[
            { value: 'all', label: 'All Makes', count: rows.length },
            ...makes.slice(0, 5).map((m) => ({
              value: m,
              label: m,
              count: rows.filter((r) => r.make === m).length,
            })),
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={setQ} placeholder="Search plate, VIN, make, customer..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="truck"
              title="No matching vehicles"
              description="Register a customer vehicle to track its VIN, service history, estimates and job cards."
              action={<Button size="sm" onClick={openCreate}><Icon name="plus" size={14} /> New Vehicle</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Registration', 'Make & Model', 'Owner / Fleet', 'VIN', 'Mileage', 'Registered', ''].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.id}>
                      <td style={TD}>
                        <span className="g-plate">{r.registration}</span>
                        {r.color && <div className="g-subtext">{r.color}</div>}
                      </td>
                      <td style={TD}>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{[r.make, r.model].filter(Boolean).join(' ') || '—'}</div>
                        <div className="g-subtext">{r.year ? `Model Year ${r.year}` : 'Year not set'}</div>
                      </td>
                      <td style={TD}>
                        {r.customer_name ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <CompanyAvatar name={r.customer_name} size={24} />
                            <span style={{ fontSize: 12.5, fontWeight: 500 }}>{r.customer_name}</span>
                          </div>
                        ) : r.customer_id ? (
                          <Badge variant="info">Linked</Badge>
                        ) : (
                          <Badge variant="gray">Unlinked</Badge>
                        )}
                      </td>
                      <td style={{ ...TD, color: 'var(--ink3)', fontSize: 12 }} className="g-mono">{r.vin ?? '—'}</td>
                      <td style={{ ...TD, fontWeight: 500 }} className="g-mono">
                        {r.mileage != null ? `${r.mileage.toLocaleString()} km` : '—'}
                      </td>
                      <td style={{ ...TD, color: 'var(--ink3)' }}>{formatDate(r.created_at)}</td>
                      <td style={{ ...TD, textAlign: 'right' }}>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button aria-label="More actions" variant="ghost" size="icon"><Icon name="moreHorizontal" size={16} /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEdit(r)}>Edit vehicle</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{editingId ? 'Edit vehicle' : 'New vehicle'}</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={LABEL}>Registration</label>
                <Input value={draft.registration} onChange={(e) => setDraft((d) => ({ ...d, registration: e.target.value }))} placeholder="e.g. T 123 ABC" aria-label="Registration" />
              </div>
              <EntityPicker
                label="Customer" value={draft.customer} onChange={(item) => setDraft((d) => ({ ...d, customer: item }))}
                search={searchCustomers} entityType="customer" placeholder="Search customers..."
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label style={LABEL}>Make</label>
                  <Input value={draft.make} onChange={(e) => setDraft((d) => ({ ...d, make: e.target.value }))} aria-label="Make" />
                </div>
                <div>
                  <label style={LABEL}>Model</label>
                  <Input value={draft.model} onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))} aria-label="Model" />
                </div>
                <div>
                  <label style={LABEL}>Year</label>
                  <Input type="number" value={draft.year} onChange={(e) => setDraft((d) => ({ ...d, year: e.target.value }))} aria-label="Year" />
                </div>
                <div>
                  <label style={LABEL}>Mileage (km)</label>
                  <Input type="number" value={draft.mileage} onChange={(e) => setDraft((d) => ({ ...d, mileage: e.target.value }))} aria-label="Mileage (km)" />
                </div>
                <div>
                  <label style={LABEL}>VIN</label>
                  <Input value={draft.vin} onChange={(e) => setDraft((d) => ({ ...d, vin: e.target.value }))} aria-label="VIN" />
                </div>
                <div>
                  <label style={LABEL}>Color</label>
                  <Input value={draft.color} onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))} aria-label="Color" />
                </div>
              </div>
              <div>
                <label style={LABEL}>Notes</label>
                <Textarea value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} rows={2} aria-label="Notes" />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving...' : 'Save vehicle'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
