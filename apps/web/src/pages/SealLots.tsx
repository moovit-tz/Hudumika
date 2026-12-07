import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from '../lib/router.js';
import { CUSTOMS_STATUSES, CUSTOMS_STATUS_LABELS, SEAL_LOT_ALERTS, type SealLotAlert, type SealLotAlertCounts, type SealLotRegister, type SealLotRegisterRow as Lot } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { SearchToolbar, SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { FilterBar, FilterBarLeft, FilterBarRight, FilterBarGroup, FilterBarPill, FilterBarClear } from '../components/ui/filter-bar.js';
import { DataTable, type TableColumn } from '../components/ui/DataTable.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { CUSTOMS_STATUS_VARIANT } from '../lib/sealStatus.js';
import { SealPage, SealSection, SealQty, SealToolbar, SealNote } from './seal/SealKit.js';

/** Days to a date, from the facility's local today (server-computed). */
function DaysTo({ days, none }: { days: number | null; none: string }) {
  if (days == null) return <span className="sk-muted">{none}</span>;
  if (days < 0) return <Badge variant="error">{-days} d past</Badge>;
  if (days === 0) return <Badge variant="warning">Today</Badge>;
  if (days <= 30) return <Badge variant="warning">{days} d left</Badge>;
  return <span className="sk-sub">{days} d left</span>;
}

const isAlert = (v: string | null): v is SealLotAlert => !!v && (SEAL_LOT_ALERTS as readonly string[]).includes(v);

/**
 * Every lot. The URL is the source of truth for the alert, window, facility, status, search and
 * page, so a dashboard alert opens exactly its records and survives reload, paging and Back.
 */
export function SealLots() {
  const navigate = useNavigate();
  const caps = useSealCapabilities();
  const [selectedFacility] = useSealCompartmentId();
  const [params, setParams] = useSearchParams();
  const alert = isAlert(params.get('alert')) ? (params.get('alert') as SealLotAlert) : null;
  const within = params.get('within') ?? '30';
  // An explicit facility in the link wins over the facility picker (so a shared link means the same thing).
  const facility = params.get('facility') ?? selectedFacility;
  const facilityFromLink = !!params.get('facility');
  const status = params.get('status');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Math.min(200, Math.max(10, Number(params.get('size')) || 25));
  const [search, setSearch] = useState(params.get('q') ?? '');

  const [data, setData] = useState<SealLotRegister | null>(null);
  const [counts, setCounts] = useState<SealLotAlertCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [facilityName, setFacilityName] = useState<string | null>(null);

  /** Change URL params (replace, so typing doesn't flood history); any filter change returns to page 1. */
  const update = (patch: Record<string, string | null>, push = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v == null || v === '') next.delete(k); else next.set(k, v); }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: !push });
  };

  // Debounced search into the URL.
  useEffect(() => {
    const t = setTimeout(() => { if ((params.get('q') ?? '') !== search.trim()) update({ q: search.trim() || null }, false); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    if (alert) { p.set('alert', alert); p.set('within', within); }
    if (facility) p.set('compartment_id', facility);
    if (status) p.set('customs_status', status);
    if (params.get('q')) p.set('q', params.get('q')!);
    p.set('page', String(page)); p.set('page_size', String(pageSize));
    return p.toString();
  }, [alert, within, facility, status, params, page, pageSize]);

  useEffect(() => {
    let gone = false;
    setLoading(true);
    apiFetch<SealLotRegister>(`/v1/seal/lot-register?${query}`)
      .then(r => { if (!gone) { setData(r); setError(null); } })
      .catch(e => { if (!gone) { setError(e.message); } })
      .finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [query]);

  useEffect(() => {
    let gone = false;
    const p = new URLSearchParams({ within });
    if (facility) p.set('compartment_id', facility);
    apiFetch<SealLotAlertCounts>(`/v1/seal/lot-alerts?${p}`).then(r => { if (!gone) setCounts(r); }).catch(() => { if (!gone) setCounts(null); });
    return () => { gone = true; };
  }, [facility, within]);

  useEffect(() => {
    if (!facility) { setFacilityName(null); return; }
    apiFetch<{ id: string; name: string }>(`/v1/seal/compartments/${facility}`).then(c => setFacilityName(c.name)).catch(() => setFacilityName(null));
  }, [facility]);

  // The dashboard passes the count it showed; if records changed since, say so honestly.
  const shownCount = params.get('shown');
  const drifted = alert && shownCount != null && data && !loading && Number(shownCount) !== data.total;

  const alertPills: SealLotAlert[] = caps.customs
    ? ['product_expiring', 'product_expired', 'customs_due', 'customs_overdue', 'awaiting_putaway', 'aged']
    : ['product_expiring', 'product_expired', 'awaiting_putaway', 'aged'];
  const label = (a: SealLotAlert) => counts?.labels[a]?.label ?? a;
  const filterCount = (alert ? 1 : 0) + (status ? 1 : 0) + (params.get('q') ? 1 : 0) + (facilityFromLink ? 1 : 0);

  const columns: TableColumn<Lot>[] = [
    { key: 'lot', header: 'Lot', render: l => (
      <span className="sk-stack">
        <Link className="sk-link" to={`/seal/lots/${l.id}`} onClick={e => e.stopPropagation()}>{l.description}</Link>
        <span className="sk-sub">{[l.batch && `Batch ${l.batch}`, l.hsCode && `HS ${l.hsCode}`, l.entryReference, l.isDangerousGoods && 'Dangerous goods'].filter(Boolean).join(' · ') || 'No reference'}</span>
      </span>
    ) },
    { key: 'owner', header: 'Owner', hideAt: 'md', render: l => l.ownerName ? <span className="sk-row"><PersonAvatar userId={l.ownerId} kind="customers" name={l.ownerName} size={22} />{l.ownerName}</span> : <span className="sk-muted">—</span> },
    ...(facility ? [] : [{ key: 'facility', header: 'Facility', hideAt: 'md' as const, render: (l: Lot) => l.compartmentName }]),
    { key: 'loc', header: 'Location', hideAt: 'sm', render: l => l.currentLocationCode ? <span className="sk-mono">{l.currentLocationCode}</span> : l.qtyOnHand > 0 ? <Badge variant="warning">Putaway needed</Badge> : <span className="sk-muted">—</span> },
    { key: 'qty', header: 'On hand', align: 'right', render: l => <SealQty value={l.qtyOnHand} uom={l.uom} strong /> },
    ...(caps.customs ? [{ key: 'status', header: 'Customs', hideAt: 'md' as const, render: (l: Lot) => <Badge variant={CUSTOMS_STATUS_VARIANT[l.customsStatus]}>{CUSTOMS_STATUS_LABELS[l.customsStatus]}</Badge> }] : []),
    { key: 'expiry', header: 'Product expiry', render: l => <span className="sk-stack"><DaysTo days={l.productDaysLeft} none="Not recorded" />{l.expiryDate && <span className="sk-sub">{String(l.expiryDate).slice(0, 10)}</span>}</span> },
    ...(caps.customs ? [{ key: 'limit', header: 'Customs limit', render: (l: Lot) => l.customsStatus === 'FOREIGN_DUTY_SUSPENDED'
      ? <span className="sk-stack"><DaysTo days={l.customsDaysLeft} none="No limit set" />{l.expiresOn && <span className="sk-sub">{String(l.expiresOn).slice(0, 10)}</span>}</span>
      : <span className="sk-muted">Not under bond</span> }] : []),
  ];

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Stock', 'Lots']} titlePlain="Lots and" titleEm="batches"
        subtitle={caps.customs ? 'Each quantity of goods with its owner, product expiry and, for goods under bond, the customs limit.' : 'Each quantity of goods with its owner, location and product expiry.'}
        actions={<>
          <Button variant="outline" onClick={() => navigate('/seal/adjustments')}><Icon name="clipboardList" size={14} /><span>Count stock</span></Button>
          <Button onClick={() => navigate('/seal/lots/new')}><Icon name="plus" size={14} /><span>Receive stock</span></Button>
        </>} />
      {error && <Banner variant="error">Couldn&apos;t load lots: {error}{data ? ' Showing the last loaded results.' : ''}</Banner>}

      <SealSection flush>
        <div className="sk-section-body">
          <FilterBar>
            <FilterBarLeft>
              <FilterBarGroup label="Alert">
                {alertPills.map(a => (
                  <FilterBarPill key={a} active={alert === a} onClick={() => update({ alert: alert === a ? null : a, shown: null })}>
                    {label(a)}{counts ? ` · ${counts.counts[a]}` : ''}
                  </FilterBarPill>
                ))}
              </FilterBarGroup>
            </FilterBarLeft>
            {filterCount > 0 && <FilterBarRight><FilterBarClear onClick={() => { setSearch(''); setParams(new URLSearchParams()); }} /></FilterBarRight>}
          </FilterBar>
          <SealToolbar>
            {caps.customs && <SingleSelectFilter label="Customs status" value={status} onChange={v => update({ status: v })} options={CUSTOMS_STATUSES.map(s => ({ value: s, label: CUSTOMS_STATUS_LABELS[s] }))} />}
            {alert && counts?.labels[alert]?.windowed && (
              <SingleSelectFilter label="Window" value={within} onChange={v => update({ within: v ?? '30' })}
                options={['7', '14', '30', '60', '90'].map(d => ({ value: d, label: `Next ${d} days` }))} />
            )}
            {facilityFromLink && (
              <FilterBarPill active onClick={() => update({ facility: null })}>
                Facility: {facilityName ?? 'selected'} <Icon name="x" size={11} />
              </FilterBarPill>
            )}
          </SealToolbar>
          <SearchToolbar search={search} onSearch={setSearch} placeholder="Search description, batch, entry or HS code" activeFilterCount={filterCount} />
          {alert && (
            <SealNote tone="info">
              <strong>{label(alert)}</strong>: {counts?.labels[alert]?.detail ?? ''}{counts?.labels[alert]?.windowed ? ` (today to ${within} days ahead)` : ''}.
              {' '}Dates are each facility&apos;s local day{data ? `; ${data.total} lot${data.total === 1 ? '' : 's'} as of ${new Date(data.asOf).toLocaleTimeString()}` : ''}.
              {drifted && <> The alert showed {shownCount}; the records have changed since.</>}
              {alert === 'awaiting_putaway' && caps.goods && <> Open a lot to choose its location.</>}
            </SealNote>
          )}
        </div>
        <DataTable columns={columns} rows={data?.rows ?? []} idKey="id" loading={loading && !data}
          serverPagination={{ page, pageSize, total: data?.total ?? 0, onPageChange: p => update({ page: String(p) }), onPageSizeChange: s => update({ size: String(s) }) }}
          empty={!loading && !error && (data?.total ?? 0) === 0 && filterCount === 0} emptyIcon="package" emptyTitle="No lots yet" emptyMessage="Receive stock or destuff a container to create lots." emptyAction={{ label: 'Receive stock', onClick: () => navigate('/seal/lots/new') }}
          filteredEmpty={!loading && !error && (data?.total ?? 0) === 0 && filterCount > 0} filteredEmptyMessage={alert ? `No lots match "${label(alert)}" right now.` : 'No lots match the search or filters.'}
          onRowClick={l => navigate(`/seal/lots/${l.id}`)} />
      </SealSection>
    </SealPage>
  );
}
