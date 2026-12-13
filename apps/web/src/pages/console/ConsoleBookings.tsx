import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { apiFetch } from '../../lib/api.js';
import { fmtDate } from './console-shared.js';
import { DataTable, Empty, Notice, Panel, Pill, TD, TR } from './console-ui.js';

interface TenantItem { id: string; name: string; slug: string; plan: string; active: boolean; country: string | null }
interface TenantContextData {
  tenant: TenantItem;
  customers: Array<{ id: string; name: string; phone: string | null; email: string | null }>;
  assets: Array<{ id: string; name: string; permanent_code: string; registration_or_hull: string | null; industry_key: string; owner_customer_id: string | null }>;
  components: Array<{ id: string; component_name: string; position_code: string | null; serial_number: string | null }>;
  due_items: Array<{ id: string; title: string; task_code: string; status: string }>;
  open_bookings: Array<{ id: string; booking_number: string; status: string; preferred_date: string | null; primary_service_item_id: string | null }>;
  fleet_approvers: Array<{ fleet_rep_user_id: string; approver_name: string; approver_email: string }>;
  branches: Array<{ id: string; code: string; name: string }>;
  providers: Array<{ id: string; name: string; email: string; role: string; profile_type: string | null }>;
  services: Array<{ id: string; service_code: string; category: string; name: string; default_price: number; currency: string }>;
  compatible_parts: Array<{ id: string; sku: string; name: string; serial_number: string | null; sale_price: number; currency: string }>;
  eligible_rentals: Array<{ id: string; sku: string; name: string; rental_daily_rate: number; currency: string }>;
}

function defaultSlot() {
  const d = new Date(Date.now() + 24 * 60 * 60_000);
  d.setMinutes(0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function ConsoleBookings() {
  const [params] = useSearchParams();
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [tenantId, setTenantId] = useState(() => params.get('tenant') ?? '');
  const [ctx, setCtx] = useState<TenantContextData | null>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Form fields (cleared whenever tenantId changes!)
  const [custQ, setCustQ] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [assetId, setAssetId] = useState('');
  const [componentId, setComponentId] = useState('');
  const [serviceItemId, setServiceItemId] = useState('');
  const [customTask, setCustomTask] = useState('');
  const [channel, setChannel] = useState<'platform_support' | 'phone' | 'walk_in' | 'workshop_admin'>('platform_support');
  const [locType, setLocType] = useState<'branch' | 'mobile_site'>('branch');
  const [branchId, setBranchId] = useState('');
  const [mobileSite, setMobileSite] = useState('');
  const [providerId, setProviderId] = useState('');
  const [slotStart, setSlotStart] = useState(defaultSlot);
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [selectedParts, setSelectedParts] = useState<string[]>([]);
  const [selectedRentals, setSelectedRentals] = useState<string[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [approverId, setApproverId] = useState('');
  const [requireConfirm, setRequireConfirm] = useState(true);
  const [custInstructions, setCustInstructions] = useState('');
  const [staffNotes, setStaffNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [auditView, setAuditView] = useState<{ booking: any; entries: any[] } | null>(null);
  const [cancelModal, setCancelModal] = useState<{ booking: any; reason: string } | null>(null);

  useEffect(() => {
    apiFetch('/v1/staff/bookings/tenants')
      .then((d: { tenants?: TenantItem[] }) => setTenants(d.tenants ?? []))
      .catch((e: any) => setMsg({ ok: false, text: e?.message ?? 'Could not load tenants.' }));
  }, []);

  const loadTenantData = useCallback(async (tid: string, cid = customerId, aid = assetId, q = custQ) => {
    if (!tid) { setCtx(null); setBookings([]); return; }
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (cid) qs.set('customer_id', cid);
      if (aid) qs.set('asset_id', aid);
      const [cRes, bRes] = await Promise.all([
        apiFetch(`/v1/staff/bookings/tenant/${tid}/context?${qs.toString()}`),
        apiFetch(`/v1/staff/bookings?tenant_id=${encodeURIComponent(tid)}`),
      ]);
      setCtx(cRes);
      setBookings(bRes.bookings ?? []);
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Failed to load tenant booking context.' });
    } finally {
      setLoading(false);
    }
  }, [customerId, assetId, custQ]);

  useEffect(() => {
    if (tenantId) void loadTenantData(tenantId);
  }, [tenantId, customerId, assetId, custQ, loadTenantData]);

  function handleTenantSwitch(nextTenant: string) {
    // Switching tenants explicitly clears every dependent customer, asset, service, branch, part, and rental state.
    setTenantId(nextTenant);
    setCtx(null);
    setBookings([]);
    setCustQ('');
    setCustomerId('');
    setAssetId('');
    setComponentId('');
    setServiceItemId('');
    setCustomTask('');
    setBranchId('');
    setMobileSite('');
    setProviderId('');
    setSelectedServices([]);
    setSelectedParts([]);
    setSelectedRentals([]);
    setContactName('');
    setContactPhone('');
    setApproverId('');
    setCustInstructions('');
    setStaffNotes('');
    setAuditView(null);
    setMsg(null);
  }

  async function submitBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!tenantId || !customerId || !assetId) {
      setMsg({ ok: false, text: 'Select target tenant, beneficiary customer, and asset first.' });
      return;
    }
    const chosenAsset = ctx?.assets.find(a => a.id === assetId);
    const chosenTask = ctx?.due_items.find(i => i.id === serviceItemId);
    const tasks: Array<{ service_item_id?: string | null; task_code?: string; title: string }> = [];
    if (chosenTask) tasks.push({ service_item_id: chosenTask.id, task_code: chosenTask.task_code, title: chosenTask.title });
    else if (customTask.trim().length >= 2) tasks.push({ service_item_id: serviceItemId || null, title: customTask.trim() });
    if (tasks.length === 0 && selectedServices.length === 0) {
      setMsg({ ok: false, text: 'Select a due maintenance task, catalog service, or enter a task description.' });
      return;
    }

    setSaving(true);
    setMsg(null);
    try {
      const startDate = slotStart ? new Date(slotStart) : null;
      const endDate = startDate ? new Date(startDate.getTime() + 60 * 60_000) : null;
      const res = await apiFetch('/v1/staff/bookings', {
        method: 'POST',
        body: JSON.stringify({
          tenant_id: tenantId,
          customer_id: customerId,
          asset_id: assetId,
          component_id: componentId || null,
          industry_key: chosenAsset?.industry_key ?? 'cars',
          primary_service_item_id: serviceItemId || null,
          requested_tasks: tasks,
          selected_service_ids: selectedServices,
          booking_channel: channel,
          service_location_type: locType,
          branch_id: locType === 'branch' ? (branchId || null) : null,
          mobile_site_address: locType === 'mobile_site' ? mobileSite.trim() : null,
          preferred_date: startDate?.toISOString() ?? null,
          slot_end_at: endDate?.toISOString() ?? null,
          assigned_provider_id: providerId || null,
          service_contact_name: contactName.trim() || null,
          service_contact_phone: contactPhone.trim() || null,
          financial_approver_user_id: approverId || null,
          requires_customer_confirmation: requireConfirm,
          customer_instructions: custInstructions.trim() || null,
          staff_only_notes: staffNotes.trim() || null,
          reserved_parts: selectedParts.map(id => ({ unit_id: id, quantity: 1 })),
          reserved_rentals: selectedRentals.map(id => ({ unit_id: id })),
        }),
      });
      const notifTxt = (res.notifications ?? []).map((n: any) => `${n.recipient_kind}:${n.delivery_state}`).join(', ');
      setMsg({ ok: true, text: `Booking ${res.booking.booking_number} created for ${ctx?.tenant?.name}. Notifications: ${notifTxt || 'recorded'}.` });
      setShowForm(false);
      await loadTenantData(tenantId);
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Could not create assisted booking.' });
    } finally {
      setSaving(false);
    }
  }

  async function viewAudit(b: any) {
    if (!tenantId) return;
    try {
      const res = await apiFetch(`/v1/staff/bookings/${b.id}/audit?tenant_id=${encodeURIComponent(tenantId)}`);
      setAuditView({ booking: b, entries: res.audit ?? [] });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Failed to load audit history.' });
    }
  }

  async function confirmCancel(e: React.FormEvent) {
    e.preventDefault();
    if (!cancelModal || !cancelModal.reason.trim() || !tenantId) return;
    setSaving(true);
    try {
      await apiFetch(`/v1/staff/bookings/${cancelModal.booking.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({ tenant_id: tenantId, action: 'cancel', reason: cancelModal.reason.trim() }),
      });
      setMsg({ ok: true, text: `Cancelled ${cancelModal.booking.booking_number} and released reservations.` });
      setCancelModal(null);
      await loadTenantData(tenantId);
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Cancel failed.' });
    } finally {
      setSaving(false);
    }
  }

  const selectedTenant = tenants.find(t => t.id === tenantId) ?? ctx?.tenant ?? null;
  const selectedCustomer = ctx?.customers.find(c => c.id === customerId) ?? null;

  return (
    <div className="console-page">
      <PageHeader
        crumbs={['Console', 'Bookings']}
        title="Platform Assisted Bookings"
        subtitle="Explicitly select a tenant to assist its customers with phone, support, and mobile field bookings."
        actions={
          <Button variant="default" disabled={!tenantId} onClick={() => setShowForm(s => !s)}>
            {showForm ? 'Hide booking form' : 'Book for customer'}
          </Button>
        }
      />

      <Notice msg={msg} />

      {/* Explicit Target Tenant & Active Customer Pin */}
      <Panel title="1. Target Tenant & Customer Scope" icon="building">
        <div className="console-fields">
          <label className="console-field">
            Target tenant *
            <select
              className="console-select"
              aria-label="Target tenant"
              value={tenantId}
              onChange={e => handleTenantSwitch(e.target.value)}
            >
              <option value="">Select tenant…</option>
              {tenants.map(t => (
                <option key={t.id} value={t.id}>{t.name} ({t.slug} · {t.plan})</option>
              ))}
            </select>
          </label>
          {selectedTenant && (
            <div className="console-field">
              Active tenant context
              <div style={{ padding: '8px 12px', borderRadius: 8, background: 'var(--bg)', fontSize: 13 }}>
                <Link to={`/console/customers/${selectedTenant.id}`} style={{ fontWeight: 700, color: 'inherit' }}>{selectedTenant.name}</Link> · <code>{selectedTenant.id}</code>
                {selectedCustomer ? <> · Customer: <strong>{selectedCustomer.name}</strong></> : ' · No customer selected'}
              </div>
            </div>
          )}
        </div>
      </Panel>

      {showForm && tenantId && (
        <Panel title="Create Assisted Booking" sub={selectedTenant ? `Acting as Platform SuperAdmin inside ${selectedTenant.name}` : ''} icon="calendar">
          <form className="console-stack" onSubmit={submitBooking}>
            <div className="console-fields">
              <label className="console-field">
                Search customer in tenant
                <Input value={custQ} onChange={e => setCustQ(e.target.value)} placeholder="Name, phone or email" />
              </label>
              <label className="console-field">
                Beneficiary customer *
                <select
                  className="console-select"
                  required
                  value={customerId}
                  onChange={e => { setCustomerId(e.target.value); setAssetId(''); setComponentId(''); setServiceItemId(''); setApproverId(''); }}
                >
                  <option value="">Select customer…</option>
                  {(ctx?.customers ?? []).map(c => (
                    <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>
                  ))}
                </select>
              </label>
              <label className="console-field">
                Customer asset *
                <select
                  className="console-select"
                  required
                  value={assetId}
                  onChange={e => { setAssetId(e.target.value); setComponentId(''); setServiceItemId(''); }}
                >
                  <option value="">Select asset…</option>
                  {(ctx?.assets ?? []).map(a => (
                    <option key={a.id} value={a.id}>{a.name} ({a.registration_or_hull ?? a.permanent_code})</option>
                  ))}
                </select>
              </label>
              <label className="console-field">
                Channel
                <select className="console-select" value={channel} onChange={e => setChannel(e.target.value as any)}>
                  <option value="platform_support">Platform support</option>
                  <option value="phone">Phone call</option>
                  <option value="walk_in">Walk-in</option>
                  <option value="workshop_admin">Workshop admin</option>
                </select>
              </label>
            </div>

            {(ctx?.open_bookings?.length ?? 0) > 0 && (
              <div className="console-notice console-notice-err" role="status">
                <span>
                  Open bookings on this asset:{' '}
                  {ctx!.open_bookings.map(b => `${b.booking_number} (${b.status})`).join(', ')}
                </span>
              </div>
            )}

            <div className="console-fields">
              <label className="console-field">
                Due maintenance task
                <select className="console-select" value={serviceItemId} onChange={e => setServiceItemId(e.target.value)}>
                  <option value="">None / general service</option>
                  {(ctx?.due_items ?? []).map(it => (
                    <option key={it.id} value={it.id}>[{it.status.toUpperCase()}] {it.title}</option>
                  ))}
                </select>
              </label>
              <label className="console-field">
                Location mode
                <select className="console-select" value={locType} onChange={e => setLocType(e.target.value as any)}>
                  <option value="branch">Tenant branch</option>
                  <option value="mobile_site">Mobile site visit</option>
                </select>
              </label>
              {locType === 'branch' ? (
                <label className="console-field">
                  Branch
                  <select className="console-select" value={branchId} onChange={e => setBranchId(e.target.value)}>
                    <option value="">Default tenant branch</option>
                    {(ctx?.branches ?? []).map(br => <option key={br.id} value={br.id}>{br.name}</option>)}
                  </select>
                </label>
              ) : (
                <label className="console-field">
                  Mobile site address *
                  <Input required value={mobileSite} onChange={e => setMobileSite(e.target.value)} placeholder="Site name & coordinates / street" />
                </label>
              )}
              <label className="console-field">
                Assigned provider / fundi
                <select className="console-select" value={providerId} onChange={e => setProviderId(e.target.value)}>
                  <option value="">Unassigned</option>
                  {(ctx?.providers ?? []).map(p => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
                </select>
              </label>
              <label className="console-field">
                Appointment slot
                <Input type="datetime-local" value={slotStart} onChange={e => setSlotStart(e.target.value)} />
              </label>
              <label className="console-field">
                Service contact (driver / site lead)
                <Input value={contactName} onChange={e => setContactName(e.target.value)} placeholder="Contact name" />
              </label>
              <label className="console-field">
                Service contact phone
                <Input value={contactPhone} onChange={e => setContactPhone(e.target.value)} placeholder="+255…" />
              </label>
              {(ctx?.fleet_approvers?.length ?? 0) > 0 && (
                <label className="console-field">
                  Fleet financial approver
                  <select className="console-select" value={approverId} onChange={e => setApproverId(e.target.value)}>
                    <option value="">Customer pays</option>
                    {ctx!.fleet_approvers.map(fa => (
                      <option key={fa.fleet_rep_user_id} value={fa.fleet_rep_user_id}>{fa.approver_name} ({fa.approver_email})</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {!serviceItemId && (
              <label className="console-field">
                Task description
                <Input value={customTask} onChange={e => setCustomTask(e.target.value)} placeholder="e.g. Mobile generator 250h service" />
              </label>
            )}

            {(ctx?.services?.length ?? 0) > 0 && (
              <div className="console-field">
                Catalog services
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {ctx!.services.slice(0, 10).map(sv => (
                    <label key={sv.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, padding: '4px 8px', border: '1px solid var(--bd)', borderRadius: 6 }}>
                      <input
                        type="checkbox"
                        checked={selectedServices.includes(sv.id)}
                        onChange={e => setSelectedServices(prev => e.target.checked ? [...prev, sv.id] : prev.filter(x => x !== sv.id))}
                      />
                      {sv.name} ({sv.currency} {Number(sv.default_price).toLocaleString()})
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="console-fields">
              {(ctx?.compatible_parts?.length ?? 0) > 0 && (
                <div className="console-field">
                  Compatible parts to reserve
                  <div style={{ display: 'grid', gap: 4 }}>
                    {ctx!.compatible_parts.map(pt => (
                      <label key={pt.id} style={{ display: 'flex', gap: 6, fontSize: 12 }}>
                        <input type="checkbox" checked={selectedParts.includes(pt.id)} onChange={e => setSelectedParts(p => e.target.checked ? [...p, pt.id] : p.filter(x => x !== pt.id))} />
                        {pt.name} ({pt.sku}) · {pt.currency} {Number(pt.sale_price).toLocaleString()}
                      </label>
                    ))}
                  </div>
                </div>
              )}
              {(ctx?.eligible_rentals?.length ?? 0) > 0 && (
                <div className="console-field">
                  Eligible rentals to reserve
                  <div style={{ display: 'grid', gap: 4 }}>
                    {ctx!.eligible_rentals.map(rt => (
                      <label key={rt.id} style={{ display: 'flex', gap: 6, fontSize: 12 }}>
                        <input type="checkbox" checked={selectedRentals.includes(rt.id)} onChange={e => setSelectedRentals(p => e.target.checked ? [...p, rt.id] : p.filter(x => x !== rt.id))} />
                        {rt.name} ({rt.currency} {Number(rt.rental_daily_rate).toLocaleString()}/d)
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="console-fields">
              <label className="console-field">
                Customer &amp; provider instructions (visible to customer)
                <Textarea rows={2} value={custInstructions} onChange={e => setCustInstructions(e.target.value)} />
              </label>
              <label className="console-field">
                Staff-only internal notes (hidden from customer)
                <Textarea rows={2} value={staffNotes} onChange={e => setStaffNotes(e.target.value)} />
              </label>
            </div>

            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={requireConfirm} onChange={e => setRequireConfirm(e.target.checked)} />
              Retain pending customer / financial approver confirmation
            </label>

            <div className="console-row">
              <Button type="submit" variant="default" loading={saving}>Create platform booking</Button>
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            </div>
          </form>
        </Panel>
      )}

      {tenantId ? (
        <Panel title={`Bookings in ${selectedTenant?.name ?? 'Tenant'}`} icon="clock" flush>
          {loading && !bookings.length ? (
            <div style={{ padding: 20 }}>Loading bookings…</div>
          ) : bookings.length === 0 ? (
            <Empty icon="calendar" title="No bookings yet">Use Book for customer above to schedule a service for this tenant.</Empty>
          ) : (
            <DataTable headers={['Booking', 'Customer', 'Asset', 'Location & Provider', 'Actor & Channel', '']}>
              {bookings.map(b => (
                <TR key={b.id}>
                  <TD>
                    <button
                      type="button"
                      className="console-mono"
                      onClick={() => void viewAudit(b)}
                      style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontWeight: 700, color: 'inherit' }}
                      title="Open audit history"
                    >
                      {b.booking_number}
                    </button>
                    <div className="console-row" style={{ gap: 6, marginTop: 4 }}>
                      <Pill kind="status" value={b.status} />
                      <Pill kind="outcome" value={b.approval_state} />
                    </div>
                  </TD>
                  <TD>
                    <Link to={`/console/customers/${tenantId}`} style={{ color: 'inherit', fontWeight: 600 }}>
                      {b.customer_name}
                    </Link>
                    {b.service_contact_name && <div className="console-cell-sub">Contact: {b.service_contact_name}</div>}
                  </TD>
                  <TD>
                    <div>{b.asset_name}</div>
                    <div className="console-cell-sub">{b.registration_or_hull ?? b.permanent_code}</div>
                  </TD>
                  <TD>
                    <div>{b.service_location_type === 'mobile_site' ? `Mobile: ${b.mobile_site_address}` : (b.branch_name || 'Branch')}</div>
                    <div className="console-cell-sub">{b.assigned_provider_name ?? 'Unassigned'} · {b.preferred_date ? fmtDate(b.preferred_date) : 'No slot'}</div>
                  </TD>
                  <TD>
                    <div>{b.acting_staff_name ?? 'Customer'} ({b.acting_staff_scope})</div>
                    <div className="console-cell-sub">{b.booking_channel}</div>
                  </TD>
                  <TD right nowrap>
                    <div className="console-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                      <Button size="sm" variant="outline" onClick={() => void viewAudit(b)}>Audit</Button>
                      {!['completed', 'partially_completed', 'cancelled', 'declined'].includes(b.status) && (
                        <Button size="sm" variant="outline" onClick={() => setCancelModal({ booking: b, reason: '' })}>Cancel</Button>
                      )}
                    </div>
                  </TD>
                </TR>
              ))}
            </DataTable>
          )}
        </Panel>
      ) : (
        <Panel title="Select a tenant" icon="building">
          <Empty icon="building" title="No target tenant selected">
            Choose a tenant above before searching customers, viewing assets, or creating an assisted booking.
          </Empty>
        </Panel>
      )}

      {auditView && (
        <Panel title={`Audit History · ${auditView.booking.booking_number}`} icon="fileText" action={<Button size="sm" variant="outline" onClick={() => setAuditView(null)}>Close</Button>}>
          <DataTable headers={['When', 'Action', 'Actor', 'Scope / Channel', 'Reason']}>
            {auditView.entries.map((a: any) => (
              <TR key={a.id}>
                <TD nowrap>{fmtDate(a.created_at)}</TD>
                <TD><strong>{a.action}</strong></TD>
                <TD>{a.actor_name ?? 'System'} ({a.actor_role})</TD>
                <TD>{a.actor_scope} · {a.channel ?? '—'}</TD>
                <TD>{a.reason ?? '—'}</TD>
              </TR>
            ))}
          </DataTable>
        </Panel>
      )}

      {cancelModal && (
        <Panel title={`Cancel ${cancelModal.booking.booking_number}`} icon="alertCircle">
          <form className="console-stack" onSubmit={confirmCancel}>
            <label className="console-field">
              Reason for cancellation *
              <Input required value={cancelModal.reason} onChange={e => setCancelModal({ ...cancelModal, reason: e.target.value })} placeholder="Customer requested cancellation" />
            </label>
            <div className="console-row">
              <Button type="submit" variant="default" loading={saving}>Confirm cancellation</Button>
              <Button type="button" variant="outline" onClick={() => setCancelModal(null)}>Keep booking</Button>
            </div>
          </form>
        </Panel>
      )}
    </div>
  );
}
