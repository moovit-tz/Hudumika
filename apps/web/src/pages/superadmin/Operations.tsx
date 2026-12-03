import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from '../../lib/router.js';
import { Icon } from '../../components/Icon.js';
import type { IconName } from '../../components/Icon.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { apiFetch } from '../../lib/api.js';
import { Combobox } from '../../components/ui/combobox.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { Input } from '../../components/ui/input.js';
import { Button } from '../../components/ui/button.js';
import { Tip } from '../../components/ui/tooltip.js';
import { SlidersHorizontal, X } from 'lucide-react';
import { showAlert } from '../../lib/alert.js';
import { PaginationBar } from '../../components/PaginationBar.js';
import { ToolPageHeader } from '../console/ToolPageHeader.js';
import { Badge as DsBadge } from '../../components/ui/badge.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import '../OndiPages.css';
import {
  Badge, PLAN_CFG, DOM_CFG, TX_CFG, METHOD_LABELS,
  type Company, type Package, type Domain, type Transaction,
  type PlanId, type DomainStatus, type TxStatus, type PayMethod,
  COMPANIES, fmtCurrency, fmtDate,
  Spark, BarChart, KPICard, PageHdr,
  DataTable, useSortState, sortedRows, TR, TD, ActBtn, StatCard,
} from './shared.js';
export function DomainsView() {
  const [domains, setDomains] = useState<any[]>([]);
  const [subdomains, setSubdomains] = useState<any[]>([]);
  const [onsiteDomains, setOnsiteDomains] = useState<any[]>([]);
  const [baseDomain, setBaseDomain] = useState('hudumika.tz');
  const [tab, setTab] = useState<'custom' | 'subdomains' | 'onsite'>('custom');
  const [tenants, setTenants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DomainStatus|'all'>('all');
  const [adding, setAdding] = useState(false);
  const [newHost, setNewHost] = useState('');
  const [newTenant, setNewTenant] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [domPage, setDomPage] = useState(1);
  const [domPageSize, setDomPageSize] = useState(25);

  const load = React.useCallback(async () => {
    setLoadError('');
    try {
      const [d, t] = await Promise.all([
        apiFetch('/v1/superadmin/domains'),
        apiFetch('/v1/superadmin/tenants'),
      ]);
      setDomains(d?.data ?? []);
      setSubdomains(d?.subdomains ?? []);
      setOnsiteDomains(d?.onsite ?? []);
      if (d?.base_domain) setBaseDomain(d.base_domain);
      setTenants(Array.isArray(t) ? t : (t?.data ?? []));
    } catch (e: any) { setLoadError(e?.message ?? 'Could not load domains.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function act(key: string, fn: () => Promise<any>) {
    setBusy(key); setLoadError('');
    try { await fn(); await load(); }
    catch (e: any) { setLoadError(e?.message ?? 'That did not work.'); }
    finally { setBusy(''); }
  }

  const filtered = useMemo(()=>
    domains.filter(d=>{
      if (statusFilter!=='all' && d.status!==statusFilter) return false;
      if (search && !d.domain.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    }),
  [domains, search, statusFilter]);

  useEffect(() => { setSelected(new Set()); setDomPage(1); }, [search, statusFilter]);

  const { sortBy: domSortBy, sortDir: domSortDir, handleSort: domHandleSort } = useSortState();
  const domAccessor = (col: string, d: any) => ({
    'Domain': d.domain, 'Company': d.tenant_name ?? '',
    'TLS certificate': d.ssl_ok ? 1 : 0, 'Status': d.status,
    'Last checked': d.last_checked_at ?? '',
  }[col]);
  const domPaginated = useMemo(() => {
    const sorted = sortedRows(filtered, domSortBy, domSortDir, domAccessor);
    return sorted.slice((domPage - 1) * domPageSize, domPage * domPageSize);
  }, [filtered, domPage, domPageSize, domSortBy, domSortDir]);

  function exportDomains() {
    const rows = selected.size > 0 ? filtered.filter(d => selected.has(d.id)) : filtered;
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Domain','Company','TLS OK','Status','Last Checked'];
    const csv = [header.join(','), ...rows.map(d => [
      d.domain, d.tenant_name ?? '', d.ssl_ok ? 'yes' : 'no', d.status,
      d.last_checked_at ? fmtDate(d.last_checked_at) : 'never',
    ].map(esc).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url;
    a.download = `domains-${new Date().toISOString().slice(0,10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  const stats = useMemo(()=>({
    total:    domains.length,
    verified: domains.filter(d=>d.status==='active').length,
    ssl:      domains.filter(d=>d.ssl_ok).length,
    unchecked:domains.filter(d=>d.never_checked).length,
  }),[domains]);

  if (loading) return <SectionLoading label="Loading domain records…" />;

  return (
    <div>
      <ToolPageHeader
        crumbs={[
          { label: 'Console', to: '/console' },
          { label: 'Products', to: '/console/products' },
          { label: 'Domains' },
        ]}
        titlePlain="Platform"
        titleEm="domains"
        subtitle="Manage custom hostnames, review platform workspace subdomains, and monitor connected Onsite domains."
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => load()}
              aria-label="Refresh domain records"
            >
              <Icon name="refresh" size={14} />
              <span>Refresh</span>
            </Button>
            {tab === 'custom' && (
              <Button
                size="sm"
                type="button"
                onClick={() => setAdding(a => !a)}
                aria-label={adding ? 'Cancel adding domain' : 'Add custom domain'}
              >
                <Icon name={adding ? 'close' : 'plus'} size={14} />
                <span>{adding ? 'Cancel' : 'Add domain'}</span>
              </Button>
            )}
          </div>
        }
      />

      {loadError && (
        <div style={{ padding: '10px 14px', borderRadius: 'var(--r)', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--red)', fontSize: 13, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="alertCircle" size={16} color="var(--red)" />
          <span>{loadError}</span>
        </div>
      )}

      <Tabs value={tab} onValueChange={v => setTab(v as typeof tab)}>
        <TabsList style={{ marginBottom: 18 }}>
          <TabsTrigger value="custom">
            <span className="ds-tabs-trigger-label">Custom domains</span>
            <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({domains.length})</span>
          </TabsTrigger>
          <TabsTrigger value="subdomains">
            <span className="ds-tabs-trigger-label">Workspace subdomains</span>
            <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({subdomains.length})</span>
          </TabsTrigger>
          <TabsTrigger value="onsite">
            <span className="ds-tabs-trigger-label">Onsite domains</span>
            <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({onsiteDomains.length})</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="subdomains">
          <WorkspaceSubdomainsTable rows={subdomains} baseDomain={baseDomain} />
        </TabsContent>

        <TabsContent value="onsite">
          <OnsiteDomainsTable rows={onsiteDomains} />
        </TabsContent>

        <TabsContent value="custom">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 20 }}>
            <StatCard label="Registered Domains" value={stats.total} />
            <StatCard label="Verified" value={stats.verified} />
            <StatCard label="Serving TLS" value={stats.ssl} />
            <StatCard label="Pending Verification" value={stats.unchecked} />
          </div>

          <div style={{ marginBottom: 16 }}>
            <SearchToolbar
              search={search}
              onSearch={v => { setSearch(v); setDomPage(1); }}
              placeholder="Search domains by hostname…"
              quickFilter={{
                value: statusFilter === 'all' ? null : statusFilter,
                onChange: v => setStatusFilter((v ?? 'all') as DomainStatus | 'all'),
                allLabel: 'All statuses',
                columns: 2,
                options: [
                  { value: 'active', label: 'Verified' },
                  { value: 'pending', label: 'Unverified' },
                  { value: 'failed', label: 'Failed' },
                ],
              }}
              activeFilterCount={statusFilter !== 'all' ? 1 : 0}
              actions={
                <Button size="sm" type="button" onClick={() => setAdding(a => !a)} aria-label={adding ? 'Cancel adding domain' : 'Add custom domain'}>
                  {adding ? 'Cancel' : '+ Add domain'}
                </Button>
              }
            />
          </div>

          {adding && (
            <div className="card" style={{ padding: 18, marginBottom: 18, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end', background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)' }}>
              <div style={{ flex: '1 1 260px' }}>
                <label htmlFor="new-domain-hostname" style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.05em', display: 'block', marginBottom: 6 }}>Hostname</label>
                <Input
                  id="new-domain-hostname"
                  aria-label="New hostname"
                  value={newHost}
                  onChange={e => setNewHost(e.target.value)}
                  placeholder="e.g. portal.example.com"
                />
              </div>
              <div style={{ flex: '1 1 240px' }}>
                <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink3)', letterSpacing: '0.05em', display: 'block', marginBottom: 6 }}>Company Tenant</span>
                <Combobox
                  aria-label="Company Tenant"
                  options={tenants.map((t: any) => ({ value: t.id, label: t.name }))}
                  value={newTenant}
                  onChange={setNewTenant}
                  placeholder="Select tenant company…"
                />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  type="button"
                  disabled={!newHost.trim() || !newTenant || !!busy}
                  onClick={() => act('add', async () => {
                    await apiFetch('/v1/superadmin/domains', { method: 'POST', body: JSON.stringify({ tenant_id: newTenant, domain: newHost.trim() }) });
                    setNewHost(''); setAdding(false);
                  })}
                  aria-label="Add custom domain to platform"
                >
                  {busy === 'add' ? 'Adding…' : 'Add Domain'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAdding(false)}
                  aria-label="Cancel adding domain"
                >
                  Cancel
                </Button>
              </div>
              <div style={{ flexBasis: '100%', fontSize: 12, color: 'var(--ink3)', lineHeight: 1.5 }}>
                Custom domains are added unverified. The company publishes the TXT token it is given, then Check confirms DNS resolution and TLS provisioning.
              </div>
            </div>
          )}

          {domains.length === 0 ? (
            <div className="card" style={{ padding: 40, textAlign: 'center', background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)' }}>
              <Icon name="globe" size={24} color="var(--ink3)" />
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', marginTop: 10 }}>No custom domains registered</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 4 }}>Companies reach the platform on their default workspace address until a custom domain is configured.</div>
            </div>
          ) : (
            <>
              {selected.size > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 14px', marginBottom: 12, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r)', fontSize: 13 }}>
                  <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{selected.size} {selected.size === 1 ? 'domain' : 'domains'} selected</span>
                  <div style={{ flex: 1 }} />
                  <Button variant="outline" size="sm" type="button" onClick={exportDomains} aria-label="Export selected domains to CSV">
                    <Icon name="download" size={13} style={{ marginRight: 6 }} />
                    <span>Export CSV</span>
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())} aria-label="Clear domain selection">
                    Clear
                  </Button>
                </div>
              )}

              <DataTable
                headers={['Domain', 'Company', 'TLS certificate', 'Status', 'Last checked', 'Actions']}
                selectAll={selected.size === domPaginated.length && domPaginated.length > 0}
                selectAllIndeterminate={selected.size > 0 && selected.size < domPaginated.length}
                onSelectAll={() => {
                  if (selected.size === domPaginated.length) setSelected(new Set());
                  else setSelected(new Set(domPaginated.map((d: any) => d.id)));
                }}
                sortBy={domSortBy} sortDir={domSortDir} onSort={domHandleSort}
              >
                {domPaginated.map((d: any) => (
                  <TR key={d.id} selected={selected.has(d.id)} onSelect={() => setSelected(prev => {
                    const next = new Set(prev); if (next.has(d.id)) next.delete(d.id); else next.add(d.id); return next;
                  })}>
                    <TD>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 'var(--r-sm)', background: 'var(--bg)', color: 'var(--ink3)', flexShrink: 0 }}>
                          <Icon name="globe" size={14} />
                        </span>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{d.domain}</div>
                          {!d.dns_ok && (
                            <div className="console-mono" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>TXT {d.verification_token}</div>
                          )}
                        </div>
                      </div>
                    </TD>
                    <TD><span style={{ fontSize: 13, color: 'var(--ink2)' }}>{d.tenant_name ?? 'Company no longer on file'}</span></TD>
                    <TD>
                      {d.ssl_ok ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink)' }}>
                          <Icon name="lock" size={11} color="var(--green)" />
                          <span>Valid · {d.ssl_expires_at ? `expires ${fmtDate(d.ssl_expires_at)}` : 'active'}</span>
                        </span>
                      ) : d.never_checked ? (
                        <span style={{ fontSize: 12, color: 'var(--ink3)' }}>Not checked yet</span>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--red)' }}>
                          <Icon name="alertTriangle" size={11} color="var(--red)" />
                          <span>No certificate</span>
                        </span>
                      )}
                    </TD>
                    <TD>
                      <DsBadge variant={d.status === 'active' ? 'success' : (d.status === 'failed' ? 'error' : 'gray')}>
                        {d.status === 'active' ? 'Verified' : (d.status === 'failed' ? 'Failed' : 'Unverified')}
                      </DsBadge>
                      {d.last_error && (
                        <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 4, maxWidth: 260 }}>{d.last_error}</div>
                      )}
                    </TD>
                    <TD nowrap>
                      <span style={{ fontSize: 12, color: 'var(--ink3)' }}>
                        {d.last_checked_at ? fmtDate(d.last_checked_at) : 'Never'}
                      </span>
                    </TD>
                    <TD>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          loading={busy === 'chk' + d.id}
                          loadingText="Checking…"
                          onClick={() => act('chk' + d.id, () => apiFetch(`/v1/superadmin/domains/${d.id}/check`, { method: 'POST', body: '{}' }))}
                          aria-label={`Check DNS and TLS status for ${d.domain}`}
                        >
                          Check
                        </Button>
                        <Tip label="Remove domain">
                          <button
                            type="button"
                            aria-label={`Remove domain ${d.domain}`}
                            onClick={() => act('del' + d.id, () => apiFetch(`/v1/superadmin/domains/${d.id}`, { method: 'DELETE' }))}
                            style={{
                              width: 28,
                              height: 28,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              border: '1px solid var(--border)',
                              borderRadius: 'var(--r-sm)',
                              background: 'var(--white)',
                              color: 'var(--ink3)',
                              cursor: 'pointer',
                            }}
                          >
                            <Icon name="trash" size={13} color="var(--ink3)" />
                          </button>
                        </Tip>
                      </div>
                    </TD>
                  </TR>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: '40px 0', color: 'var(--ink3)', fontSize: 13 }}>No domains match your filters.</td></tr>
                )}
              </DataTable>

              {filtered.length > 0 && (
                <PaginationBar
                  page={domPage} pageSize={domPageSize} total={filtered.length}
                  onPageChange={setDomPage}
                  onPageSizeChange={p => { setDomPageSize(p); setDomPage(1); }}
                  itemLabel="domains" bordered
                />
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* Read-only: every workspace's platform address, {subdomain}.{base}. Signup
   stores the chosen subdomain; older workspaces are reached by their slug. */
function WorkspaceSubdomainsTable({ rows, baseDomain }: { rows: any[]; baseDomain: string }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter(r => `${r.hostname ?? ''} ${r.tenant_name ?? ''}`.toLowerCase().includes(q)) : rows;
  }, [rows, search]);
  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const chosen = rows.filter(r => r.chosen_at_signup).length;
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 20 }}>
        <StatCard label="Workspaces" value={rows.length} />
        <StatCard label="Chosen at signup" value={chosen} />
        <StatCard label="Reached by slug" value={rows.length - chosen} />
      </div>
      <div style={{ marginBottom: 16 }}>
        <SearchToolbar search={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder={`Search *.${baseDomain} or company…`} />
      </div>
      <DataTable headers={['Address', 'Company', 'Source', 'Workspace', 'Created']}>
        {shown.map(r => (
          <TR key={r.tenant_id}>
            <TD>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="globe" size={14} color="var(--ink3)" />
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{r.hostname ?? 'no address'}</span>
              </div>
            </TD>
            <TD>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CompanyAvatar name={r.tenant_name ?? '?'} logoUrl={r.tenant_logo_url} size={24} shape="square" />
                <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{r.tenant_name}</span>
              </div>
            </TD>
            <TD><span style={{ fontSize: 12, color: 'var(--ink2)' }}>{r.chosen_at_signup ? 'Chosen at signup' : 'Workspace slug'}</span></TD>
            <TD><DsBadge variant={r.active ? 'success' : 'gray'}>{r.active ? 'Active' : 'Suspended'}</DsBadge></TD>
            <TD nowrap><span style={{ fontSize: 12, color: 'var(--ink3)' }}>{fmtDate(r.created_at)}</span></TD>
          </TR>
        ))}
        {filtered.length === 0 && (
          <tr><td colSpan={5} style={{ textAlign: 'center', padding: '40px 0', color: 'var(--ink3)', fontSize: 13 }}>No workspaces match.</td></tr>
        )}
      </DataTable>
      {filtered.length > 0 && (
        <PaginationBar page={page} pageSize={pageSize} total={filtered.length} onPageChange={setPage}
          onPageSizeChange={p => { setPageSize(p); setPage(1); }} itemLabel="workspaces" bordered />
      )}
    </div>
  );
}

const ORIGIN_LABELS: Record<string, string> = {
  bought: 'Bought in Onsite',
  transfer: 'Transferred in',
  connected: 'Connected',
};

/* Read-only: domains customers bought, transferred or connected in Onsite.
   They are managed from each customer's Onsite workspace, not from here. */
function OnsiteDomainsTable({ rows }: { rows: any[] }) {
  const [search, setSearch] = useState('');
  const [origin, setOrigin] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const filtered = useMemo(() => rows.filter(r => {
    if (origin && r.origin !== origin) return false;
    const q = search.trim().toLowerCase();
    return !q || `${r.domain} ${r.tenant_name ?? ''}`.toLowerCase().includes(q);
  }), [rows, search, origin]);
  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const expiringSoon = rows.filter(r => r.expires_at && Date.parse(r.expires_at) - Date.now() < 30 * 86_400_000).length;
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, marginBottom: 20 }}>
        <StatCard label="Onsite domains" value={rows.length} />
        <StatCard label="Bought in Onsite" value={rows.filter(r => r.origin === 'bought').length} />
        <StatCard label="Transferred in" value={rows.filter(r => r.origin === 'transfer').length} />
        <StatCard label="Expiring in 30 days" value={expiringSoon} />
      </div>
      <div style={{ marginBottom: 16 }}>
        <SearchToolbar
          search={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder="Search domains or company…"
          quickFilter={{
            value: origin, onChange: v => { setOrigin(v); setPage(1); }, allLabel: 'All sources',
            options: Object.entries(ORIGIN_LABELS).map(([value, label]) => ({ value, label })),
          }}
          activeFilterCount={origin ? 1 : 0}
        />
      </div>
      <DataTable headers={['Domain', 'Company', 'Source', 'Registrar', 'Expires', 'Status']}>
        {shown.map(r => (
          <TR key={r.id}>
            <TD>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="globe" size={14} color="var(--ink3)" />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{r.domain}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>DNS {r.dns_status} · TLS {r.ssl_status}</div>
                </div>
              </div>
            </TD>
            <TD>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CompanyAvatar name={r.tenant_name ?? '?'} logoUrl={r.tenant_logo_url} size={24} shape="square" />
                <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{r.tenant_name ?? 'Company no longer on file'}</span>
              </div>
            </TD>
            <TD><DsBadge variant="gray">{ORIGIN_LABELS[r.origin] ?? 'Connected'}</DsBadge></TD>
            <TD><span style={{ fontSize: 12, color: 'var(--ink2)' }}>{r.registrar || '—'}</span></TD>
            <TD nowrap>
              <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{r.expires_at ? fmtDate(r.expires_at) : 'Not recorded'}</span>
              {r.expires_at && r.auto_renew && <div style={{ fontSize: 11, color: 'var(--ink3)' }}>auto-renews</div>}
            </TD>
            <TD><DsBadge variant={r.status === 'active' ? 'success' : 'gray'}>{r.status === 'active' ? 'Active' : String(r.status)}</DsBadge></TD>
          </TR>
        ))}
        {filtered.length === 0 && (
          <tr><td colSpan={6} style={{ textAlign: 'center', padding: '40px 0', color: 'var(--ink3)', fontSize: 13 }}>
            {rows.length === 0 ? 'No customer has bought or connected a domain in Onsite yet.' : 'No domains match your filters.'}
          </td></tr>
        )}
      </DataTable>
      {filtered.length > 0 && (
        <PaginationBar page={page} pageSize={pageSize} total={filtered.length} onPageChange={setPage}
          onPageSizeChange={p => { setPageSize(p); setPage(1); }} itemLabel="domains" bordered />
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   TRANSACTIONS VIEW
══════════════════════════════════════════════════ */
export function TransactionsView() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TxStatus|'all'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [compactRows, setCompactRows] = useState(true);
  const [txPage, setTxPage] = useState(1);
  const [txPageSize, setTxPageSize] = useState(25);

  const [rows, setRows] = useState<any[]>([]);
  const [totals, setTotals] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const r: any = await apiFetch('/v1/superadmin/transactions?limit=500');
      setRows(r?.data ?? []);
      setTotals(r?.totals ?? null);
    } catch (e: any) {
      setLoadError(e?.message ?? 'Could not load transactions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  const filtered = useMemo(()=>
    rows.filter(t=>{
      if (statusFilter!=='all' && t.status!==statusFilter) return false;
      const q = search.trim().toLowerCase();
      if (q && !(t.companyName ?? '').toLowerCase().includes(q)
            && !(t.txRef ?? '').toLowerCase().includes(q)
            && !(t.payerName ?? '').toLowerCase().includes(q)) return false;
      return true;
    }),
  [rows, search, statusFilter]);

  useEffect(() => { setSelected(new Set()); setTxPage(1); }, [search, statusFilter]);

  const { sortBy: txSortBy, sortDir: txSortDir, handleSort: txHandleSort } = useSortState();
  const txAccessor = (col: string, t: any) => ({
    'Ref': t.txRef, 'Company': t.companyName ?? '', 'Package': t.packageCode ?? '',
    'Amount': Number(t.amount), 'Date': t.created, 'Method': t.method ?? '', 'Status': t.status,
    'Actions': '',
  }[col]);
  const txPaginated = useMemo(() => {
    const sorted = sortedRows(filtered, txSortBy, txSortDir, txAccessor);
    return sorted.slice((txPage - 1) * txPageSize, txPage * txPageSize);
  }, [filtered, txPage, txPageSize, txSortBy, txSortDir]);

  function exportCsv() {
    const exportRows = selected.size > 0 ? filtered.filter(t => selected.has(t.id)) : filtered;
    const head = ['Ref','Company','Package','Amount','Currency','Date','Method','Status','Payer'];
    const body = exportRows.map(t => [t.txRef, t.companyName ?? '', t.packageCode ?? '', t.amount, t.currency,
      new Date(t.created).toISOString().slice(0,10), t.method ?? '', t.status, t.payerName ?? '']);
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [head, ...body].map(r => r.map(esc).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `platform-transactions-${new Date().toISOString().slice(0,10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div>
      <PageHdr
        title="Purchase Transactions"
        sub={loading ? 'Loading…' : `${rows.length} platform billing transactions recorded`}
        action={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button variant="outline" size="sm"
              type="button"
             
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={loadTransactions}
            >
              <Icon name="refresh" size={12} />
              Refresh
            </Button>
            <Button variant="outline" size="sm"
              type="button"
             
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={exportCsv}
              disabled={filtered.length === 0}
            >
              <Icon name="download" size={13} />
              Export CSV
            </Button>
          </div>
        }
      />

      {loadError && <div style={{ color: 'var(--red)', fontSize: 13, marginBottom: 14 }}>{loadError}</div>}

      {/* Top Executive KPI Deck */}
      <div className="ondi-kpi-grid" style={{ marginBottom: 16 }}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusFilter('all')}
          onKeyDown={e => { if (e.key === 'Enter') setStatusFilter('all'); }}
          className={`ondi-kpi-card ${statusFilter === 'all' ? 'is-active' : ''}`}
        >
          <div className="ondi-kpi-header">
            <span className="ondi-kpi-title">Revenue Collected</span>
            <div className="ondi-kpi-icon-box purple">
              <Icon name="dollarSign" size={18} />
            </div>
          </div>
          <div className="ondi-kpi-body">
            <span className="ondi-kpi-num" style={{ color: 'var(--teal)' }}>{fmtCurrency(totals?.completed ?? 0)}</span>
            <span className="ondi-kpi-sub">{totals?.completedCount ?? 0} settled payments</span>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusFilter(statusFilter === 'completed' ? 'all' : 'completed')}
          onKeyDown={e => { if (e.key === 'Enter') setStatusFilter(statusFilter === 'completed' ? 'all' : 'completed'); }}
          className={`ondi-kpi-card ${statusFilter === 'completed' ? 'is-active' : ''}`}
        >
          <div className="ondi-kpi-header">
            <span className="ondi-kpi-title">Completed</span>
            <div className="ondi-kpi-icon-box green">
              <Icon name="checkCircle" size={18} />
            </div>
          </div>
          <div className="ondi-kpi-body">
            <span className="ondi-kpi-num" style={{ color: 'var(--green)' }}>{totals?.completedCount ?? 0}</span>
            <span className="ondi-kpi-sub">successful payments</span>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}
          onKeyDown={e => { if (e.key === 'Enter') setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending'); }}
          className={`ondi-kpi-card ${statusFilter === 'pending' ? 'is-active' : ''}`}
        >
          <div className="ondi-kpi-header">
            <span className="ondi-kpi-title">Pending</span>
            <div className="ondi-kpi-icon-box gold">
              <Icon name="clock" size={18} />
            </div>
          </div>
          <div className="ondi-kpi-body">
            <span className="ondi-kpi-num" style={{ color: 'var(--gold)' }}>{totals?.pendingCount ?? 0}</span>
            <span className="ondi-kpi-sub">awaiting clearance</span>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setStatusFilter(statusFilter === 'failed' ? 'all' : 'failed')}
          onKeyDown={e => { if (e.key === 'Enter') setStatusFilter(statusFilter === 'failed' ? 'all' : 'failed'); }}
          className={`ondi-kpi-card ${statusFilter === 'failed' ? 'is-active' : ''}`}
        >
          <div className="ondi-kpi-header">
            <span className="ondi-kpi-title">Failed / Issues</span>
            <div className="ondi-kpi-icon-box red">
              <Icon name="alertTriangle" size={18} />
            </div>
          </div>
          <div className="ondi-kpi-body">
            <span className="ondi-kpi-num" style={{ color: 'var(--red)' }}>{(totals?.failedCount ?? 0) + (totals?.refundedCount ?? 0)}</span>
            <span className="ondi-kpi-sub">{totals?.failedCount ?? 0} failed · {totals?.refundedCount ?? 0} refunded</span>
          </div>
        </div>
      </div>

      {/* Filter and Density Toolbar */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <SearchToolbar
              search={search}
              onSearch={v => { setSearch(v); setTxPage(1); }}
              placeholder="Search company, Ref or payer…"
              quickFilter={{
                value: statusFilter === 'all' ? null : statusFilter,
                onChange: v => setStatusFilter((v ?? 'all') as TxStatus | 'all'),
                allLabel: 'All Status',
                columns: 2,
                options: (Object.keys(TX_CFG) as TxStatus[]).map(k => ({
                  value: k,
                  label: TX_CFG[k].label,
                  icon: <span style={{ width: 7, height: 7, borderRadius: '50%', background: TX_CFG[k].color, display: 'inline-block' }} />,
                })),
              }}
              activeFilterCount={statusFilter !== 'all' ? 1 : 0}
            />
          </div>

          {/* Density toggle and Export toolbar action */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tip label={compactRows ? "Currently in compressed rows view (compact). Click for standard." : "Switch to compressed rows view."}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCompactRows(v => !v)}
                className="h-8 gap-1.5 text-xs font-semibold"
              >
                <Icon name="list" size={13} />
                <span>{compactRows ? 'Dense Rows' : 'Standard Rows'}</span>
              </Button>
            </Tip>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={filtered.length === 0}
              className="h-8 gap-1.5 text-xs font-semibold"
            >
              <Icon name="download" size={13} />
              <span>{selected.size > 0 ? `Export (${selected.size})` : 'Export CSV'}</span>
            </Button>
          </div>
        </div>

        {/* Active Filter Chips */}
        {((statusFilter !== 'all' ? 1 : 0) > 0 || Boolean(search.trim())) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10, paddingLeft: 2 }}>
            <span style={{ fontSize: 11.5, color: 'var(--ink3)', fontWeight: 600 }}>Active filters:</span>
            {search.trim() && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 8px',
                  borderRadius: 'var(--r-sm)',
                  fontSize: 11,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  color: 'var(--ink)',
                }}
              >
                Search: <strong>&ldquo;{search}&rdquo;</strong>
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--ink3)', display: 'inline-flex', alignItems: 'center' }}
                  title="Clear search"
                  data-ui-native-button=""
                >
                  <X size={12} />
                </button>
              </span>
            )}
            {statusFilter !== 'all' && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 8px',
                  borderRadius: 'var(--r-sm)',
                  fontSize: 11,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  color: 'var(--ink)',
                }}
              >
                Status: <strong style={{ color: TX_CFG[statusFilter]?.color }}>{TX_CFG[statusFilter]?.label ?? statusFilter}</strong>
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--ink3)', display: 'inline-flex', alignItems: 'center' }}
                  title="Clear status filter"
                  data-ui-native-button=""
                >
                  <X size={12} />
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={() => { setSearch(''); setStatusFilter('all'); }}
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'hsl(var(--primary))',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                padding: '2px 6px',
              }}
              className="hover:underline"
              data-ui-native-button=""
            >
              Reset all
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--ink3)', fontSize: 13 }}>Loading transactions…</div>
      ) : filtered.length === 0 ? (
        <div className="card" style={{ padding: '34px 22px', textAlign: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--ink)' }}>
            {rows.length === 0 ? 'No platform payments recorded yet.' : 'No transactions match these filters.'}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 5 }}>
            {rows.length === 0 ? 'Payments appear here as tenants subscribe.' : 'Try clearing the search or status filter.'}
          </div>
        </div>
      ) : (
      <>
        {selected.size > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 14px', minHeight: 'var(--ctl-h)', marginBottom: 8, background: 'color-mix(in srgb, var(--teal) 8%, var(--white))', border: '1px solid color-mix(in srgb, var(--teal) 25%, transparent)', borderRadius: 'var(--r)', fontSize: 13, boxShadow: '0 1px 2px 0 rgba(0,0,0,0.03)' }}>
            <span style={{ fontWeight: 600, color: 'var(--teal)' }}>{selected.size} {selected.size === 1 ? 'transaction' : 'transactions'} selected</span>
            <div style={{ flex: 1 }} />
            <Button variant="outline" size="sm" type="button" onClick={exportCsv}><Icon name="download" size={12} style={{ marginRight: 5 }} />Export selected</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )}

        <DataTable
          compact={compactRows}
          headers={['Ref', 'Company', 'Package', 'Amount', 'Date', 'Method', 'Status', 'Actions']}
          selectAll={selected.size === txPaginated.length && txPaginated.length > 0}
          selectAllIndeterminate={selected.size > 0 && selected.size < txPaginated.length}
          onSelectAll={() => {
            if (selected.size === txPaginated.length) setSelected(new Set());
            else setSelected(new Set(txPaginated.map((t: any) => t.id)));
          }}
          sortBy={txSortBy} sortDir={txSortDir} onSort={txHandleSort}
        >
          {txPaginated.map(tx => (
            <TR key={tx.id} compact={compactRows} selected={selected.has(tx.id)} onSelect={() => setSelected(prev => {
              const next = new Set(prev); if (next.has(tx.id)) next.delete(tx.id); else next.add(tx.id); return next;
            })}>
              <TD nowrap compact={compactRows}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontFamily: 'monospace', fontSize: compactRows ? 11.5 : 12, fontWeight: 600, color: 'var(--ink2)' }}>
                    {tx.txRef}
                  </span>
                  <Tip label="Copy reference">
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        try {
                          await navigator.clipboard.writeText(tx.txRef);
                          showAlert(`Copied: ${tx.txRef}`, { variant: 'success' });
                        } catch {
                          showAlert('Could not copy reference.', { variant: 'error' });
                        }
                      }}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--ink3)', display: 'inline-flex', alignItems: 'center' }}
                      data-ui-native-button=""
                    >
                      <Icon name="copy" size={11} />
                    </button>
                  </Tip>
                </div>
              </TD>
              <TD compact={compactRows}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontWeight: 650, fontSize: compactRows ? 12.5 : 13, color: 'var(--ink)' }}>
                    {tx.companyName || 'Deleted company'}
                  </span>
                  {tx.payerName && <span style={{ fontSize: 11, color: 'var(--ink3)' }}>{tx.payerName}</span>}
                </div>
              </TD>
              <TD compact={compactRows}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: compactRows ? 11.5 : 12, fontWeight: 600, color: 'var(--ink)' }}>
                    {tx.packageCode ?? '—'}
                  </span>
                  {tx.billingCycle && (
                    <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 'var(--r-sm)', background: 'var(--bg)', color: 'var(--ink3)', textTransform: 'capitalize', border: '1px solid var(--border)', fontWeight: 500 }}>
                      {tx.billingCycle}
                    </span>
                  )}
                </div>
              </TD>
              <TD right nowrap compact={compactRows}>
                <span style={{ fontWeight: 750, fontFamily: 'var(--font)', fontSize: compactRows ? 12.5 : 13, color: tx.status === 'completed' ? 'var(--green, #10b981)' : 'var(--ink)' }}>
                  {tx.currency} {Number(tx.amount).toLocaleString()}
                </span>
              </TD>
              <TD nowrap compact={compactRows}>
                <span style={{ fontSize: compactRows ? 11.5 : 12, color: 'var(--ink3)' }}>
                  {fmtDate(tx.created)}
                </span>
              </TD>
              <TD nowrap compact={compactRows}>
                <span style={{ fontSize: compactRows ? 11.5 : 12, color: 'var(--ink2)' }}>
                  {METHOD_LABELS[tx.method as PayMethod] ?? tx.method ?? '—'}
                </span>
              </TD>
              <TD nowrap compact={compactRows}>
                <Badge cfg={TX_CFG[tx.status as TxStatus] ?? TX_CFG.completed} />
              </TD>
              <TD nowrap right compact={compactRows}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Tip label="Copy transaction ID">
                    <ActBtn
                      icon="copy"
                      title="Copy ID"
                      size={12}
                      onClick={() => {
                        navigator.clipboard.writeText(tx.id);
                        showAlert('Transaction ID copied', { variant: 'success' });
                      }}
                    />
                  </Tip>
                </div>
              </TD>
            </TR>
          ))}
        </DataTable>

        <PaginationBar
          page={txPage} pageSize={txPageSize} total={filtered.length}
          onPageChange={setTxPage}
          onPageSizeChange={p => { setTxPageSize(p); setTxPage(1); }}
          itemLabel="transactions" bordered
        />
      </>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   FINANCE VIEW
══════════════════════════════════════════════════ */

/**
 * Two different things live on this page and they used to be conflated:
 *
 *  - what the platform has actually been paid (platform_transactions), and
 *  - what it would bill in a month if every active tenant paid list price
 *    (a run-rate estimate).
 *
 * Neither used to be shown. MRR, ARR, "Total Revenue Collected: $21,046",
 * "Active Paid Subscribers: 5", the 12-month MRR trend and the whole per-plan
 * breakdown were all hardcoded literals with invented +8.2%/-4.1% deltas.
 */
export function FinanceView() {
  const [tx, setTx] = useState<{ data: any[]; totals: any; monthly: any[] } | null>(null);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiFetch('/v1/superadmin/transactions?limit=1000'),
      apiFetch('/v1/superadmin/dashboard-stats'),
    ])
      .then(([t, s]: any[]) => { if (alive) { setTx(t); setStats(s); } })
      .catch((e: any) => { if (alive) setError(e?.message ?? 'Could not load finance data.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  // Money received, by the package each payment actually bought.
  const byPackage = useMemo(() => {
    const m = new Map<string, { code: string; total: number; count: number }>();
    for (const t of tx?.data ?? []) {
      if (t.status !== 'completed') continue;
      const code = t.packageCode ?? 'unknown';
      const cur = m.get(code) ?? { code, total: 0, count: 0 };
      cur.total += Number(t.amount); cur.count += 1;
      m.set(code, cur);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [tx]);

  if (loading) return <div style={{ textAlign:'center', padding:'48px 0', color:'var(--ink3)' }}>Loading finance data…</div>;
  if (error)   return <div style={{ textAlign:'center', padding:'48px 0', color:'var(--red)' }}>{error}</div>;

  const collected = tx?.totals?.completed ?? 0;
  const paidCount = tx?.totals?.completedCount ?? 0;
  const runRate   = stats?.kpis?.totalEarnings ?? 0;
  // m.month is "YYYY-MM"; label it "Jul" rather than "07".
  const trend = (tx?.monthly ?? []).map((m: any) => ({
    label: new Date(`${m.month}-01T00:00:00Z`).toLocaleString('en', { month: 'short', timeZone: 'UTC' }),
    value: m.total,
  }));
  const noHistory = (stats?.monthsWithData ?? 0) < 2 ? 'not enough history yet' : undefined;
  const collectedTotal = byPackage.reduce((s, p) => s + p.total, 0);

  return (
    <div>
      <PageHdr title="Platform Finance" sub="Platform billing — what has been received, and what active plans would bill" />

      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:16, marginBottom:24 }}>
        <KPICard title="Revenue Collected"      value={fmtCurrency(collected)} icon="dollarSign" color="var(--teal)"
                 spark={trend.map((d: any) => d.value)} emptyHint={noHistory} />
        <KPICard title="Payments Received"      value={String(paidCount)}      icon="receipt"    color="var(--teal)"
                 hint={`${tx?.totals?.allCount ?? 0} transactions in total`} />
        {/* Named an estimate on the card, because it is one: list price for
            every active tenant, whether or not they have ever paid. */}
        <KPICard title="Run Rate (list price)"  value={fmtCurrency(runRate)}   icon="trendingUp" color="var(--teal)"
                 hint="estimate — active tenants at list price" />
        <KPICard title="Paying Companies"       value={String(new Set((tx?.data ?? []).filter((t: any) => t.status === 'completed').map((t: any) => t.companyId)).size)}
                 icon="building" color="var(--teal)" hint={`of ${stats?.kpis?.activeCompanies ?? 0} active`} />
      </div>

      <div style={{ display:'grid', gridTemplateColumns:'1fr 360px', gap:20 }}>
        <div className="card" style={{ padding:'22px 24px' }}>
          <div style={{ fontSize:14, fontWeight:700, color:'var(--ink)', marginBottom:4 }}>Revenue Received</div>
          <div style={{ fontSize:12, color:'var(--ink3)', marginBottom:20 }}>
            Completed payments by month{trend.length ? '' : ' — nothing recorded yet'}
          </div>
          {trend.length > 0
            ? <BarChart data={trend} color="var(--teal)" height={100} />
            : <div style={{ fontSize:12.5, color:'var(--ink3)', padding:'22px 0' }}>No payments have been recorded.</div>}
        </div>

        <div className="card" style={{ padding:'22px 24px' }}>
          <div style={{ fontSize:14, fontWeight:700, color:'var(--ink)', marginBottom:4 }}>Revenue by Package</div>
          <div style={{ fontSize:12, color:'var(--ink3)', marginBottom:16 }}>What each package has actually brought in</div>
          {byPackage.length === 0 ? (
            <div style={{ fontSize:12.5, color:'var(--ink3)' }}>No completed payments yet.</div>
          ) : (
            <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
              {byPackage.map(p => {
                const pct = collectedTotal > 0 ? Math.round((p.total / collectedTotal) * 100) : 0;
                const cfg = PLAN_CFG[p.code as PlanId];
                return (
                  <div key={p.code}>
                    <div style={{ display:'flex', justifyContent:'space-between', marginBottom:6 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                        {cfg ? <Badge cfg={cfg} /> : <span style={{ fontSize:12, fontWeight:700, color:'var(--ink2)', textTransform:'capitalize' }}>{p.code}</span>}
                        <span style={{ fontSize:12, color:'var(--ink3)' }}>{p.count} payment{p.count===1?'':'s'}</span>
                      </div>
                      <span style={{ fontSize:13, fontWeight:700, color:'var(--ink)' }}>{fmtCurrency(p.total)}</span>
                    </div>
                    <div style={{ height:6, background:'var(--border)', borderRadius:99, overflow:'hidden' }}>
                      <div style={{ width:`${pct}%`, height:'100%', background:cfg?.color ?? 'var(--teal)', borderRadius:99 }} />
                    </div>
                  </div>
                );
              })}
              <div style={{ display:'flex', justifyContent:'space-between', paddingTop:12, marginTop:4, borderTop:'1px solid var(--border)', fontWeight:800 }}>
                <span style={{ fontSize:13, color:'var(--ink)' }}>Total received</span>
                <span style={{ fontSize:14, color:'var(--teal)', fontFamily:'var(--font)' }}>{fmtCurrency(collectedTotal)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   ACTIVITY VIEW
══════════════════════════════════════════════════ */
/**
 * The platform audit trail, from platform_activity_log.
 *
 * Rows are written by the superadmin routes as they act, so this is a record
 * of what was done rather than a description of what such a screen might show.
 * Actor and target names are the snapshots taken at the time — a company that
 * has since been deleted is still named, which is exactly when an audit trail
 * earns its keep.
 */
type AuditTab = 'all' | 'role' | 'permissions' | 'tokens' | 'deletions' | 'config';

const AUDIT_TABS: { value: AuditTab; label: string }[] = [
  { value: 'all',         label: 'All' },
  { value: 'role',        label: 'Role Changes' },
  { value: 'permissions', label: 'Permissions' },
  { value: 'tokens',      label: 'API Tokens' },
  { value: 'deletions',   label: 'Deletions' },
  { value: 'config',      label: 'Config' },
];

const MODULE_LABELS: Record<string, string> = {
  role:        'Roles & Users',
  permissions: 'Access Control',
  tokens:      'API Keys',
  deletions:   'Deletions',
  config:      'Config & Settings',
};

function auditCategory(a: any): Exclude<AuditTab, 'all'> {
  const act = (a.action ?? '').toLowerCase();
  if (/\btoken\b|api.key|revoke/.test(act))             return 'tokens';
  if (/\bdelet|remov|suspend|archive/.test(act))         return 'deletions';
  if (/\brole\b|plan\b|subscript|promote|demot/.test(act)) return 'role';
  if (/\bpermission|grant|access|privilege/.test(act))   return 'permissions';
  if (a.category === 'user')                             return 'role';
  if (a.category === 'billing')                          return 'config';
  return 'config';
}

function auditRisk(a: any): { label: string; variant: 'error' | 'warning' | 'info' | 'gray' } | null {
  const cat = auditCategory(a);
  if (cat === 'permissions') return { label: 'High Risk', variant: 'error' };
  if (cat === 'deletions')   return { label: 'Deletion', variant: 'error' };
  if (cat === 'role')        return { label: 'Role Change', variant: 'warning' };
  if (cat === 'tokens')      return { label: 'API Key', variant: 'info' };
  if (cat === 'config')      return { label: 'Config', variant: 'gray' };
  return null;
}

export function ActivityView() {
  const [tab, setTab] = useState<AuditTab>('all');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [visCount, setVisCount] = useState(20);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const loadData = useCallback(() => {
    setLoading(true);
    setLoadError('');
    apiFetch('/v1/superadmin/activity?limit=500')
      .then((a: any) => { setRows(a?.data ?? []); })
      .catch((e: any) => { setLoadError(e?.message ?? 'Could not load the audit log.'); })
      .finally(() => { setLoading(false); });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filtered = useMemo(() =>
    rows.filter(a => {
      if (tab !== 'all' && auditCategory(a) !== tab) return false;
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        if (!(
          (a.actor_name  ?? '').toLowerCase().includes(q) ||
          (a.action      ?? '').toLowerCase().includes(q) ||
          (a.target_name ?? '').toLowerCase().includes(q) ||
          (a.tenant_name ?? '').toLowerCase().includes(q)
        )) return false;
      }
      return true;
    }),
  [rows, tab, search]);

  const visible = useMemo(() => filtered.slice(0, visCount), [filtered, visCount]);

  // ── stats ──────────────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const todayStr = new Date().toDateString();
    const weekAgo  = Date.now() - 7 * 24 * 3600_000;

    const todayRows = rows.filter(r => new Date(r.created_at).toDateString() === todayStr);
    const highRisk  = rows.filter(r => { const c = auditCategory(r); return c === 'role' || c === 'permissions' || c === 'deletions'; });
    const weekRows  = rows.filter(r => new Date(r.created_at).getTime() > weekAgo);
    const admins    = new Set(weekRows.map(r => r.actor_user_id).filter(Boolean));

    const byCat: Record<string, number> = {};
    for (const r of rows) {
      const c = auditCategory(r);
      byCat[c] = (byCat[c] ?? 0) + 1;
    }

    const byActor = new Map<string, { name: string; userId: string|null; count: number }>();
    for (const r of weekRows) {
      const prev = byActor.get(r.actor_name) ?? { name: r.actor_name, userId: r.actor_user_id ?? null, count: 0 };
      byActor.set(r.actor_name, { ...prev, count: prev.count + 1 });
    }
    const topModifiers = [...byActor.values()].sort((a, b) => b.count - a.count).slice(0, 5);

    return { total: rows.length, todayCount: todayRows.length, highRiskCount: highRisk.length, activeAdmins: admins.size, byCat, topModifiers };
  }, [rows]);

  function exportCsv() {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      ['Timestamp', 'Actor', 'Action', 'Category', 'Target', 'Tenant'].join(','),
      ...filtered.map(a => [
        new Date(a.created_at).toISOString().slice(0, 19).replace('T', ' '),
        a.actor_name, a.action, a.category, a.target_name ?? '', a.tenant_name ?? '',
      ].map(esc).join(',')),
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function fmtDate(iso: string) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function relTime(iso: string) {
    const diff = Date.now() - new Date(iso).getTime();
    const h = Math.floor(diff / 3600000);
    if (h < 1) return 'Just now';
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
  }

  const catTotal = Object.values(stats.byCat).reduce((s, v) => s + v, 0) || 1;

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="console-page">
      <ToolPageHeader
        crumbs={[
          { label: 'Console', to: '/console' },
          { label: 'Audit', to: '/console/audit' },
          { label: 'Activity log' },
        ]}
        titlePlain="Activity"
        titleEm="log"
        subtitle="Immutable audit trail of administrative modifications, authorization grants, and system events."
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              variant="outline"
              size="sm"
              onClick={loadData}
              aria-label="Refresh activity log"
            >
              <Icon name="refresh" size={14} />
              <span>Refresh</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={filtered.length === 0}
              aria-label="Export activity log to CSV"
            >
              <Icon name="download" size={14} />
              <span>Export CSV</span>
            </Button>
          </div>
        }
      />

      {loadError && (
        <div style={{ padding: '10px 14px', borderRadius: 'var(--r)', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--red)', fontSize: 13, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="alertCircle" size={16} color="var(--red)" />
          <span>{loadError}</span>
        </div>
      )}

      {/* ── Metric cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        <StatCard label="Total Events Logged" value={stats.total} />
        <StatCard label="Changes Today" value={stats.todayCount} />
        <StatCard label="High-Risk Actions" value={stats.highRiskCount} />
        <StatCard label="Active Operators" value={stats.activeAdmins} />
      </div>

      {/* ── Toolbar: Tabs & Search ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
        <Tabs value={tab} onValueChange={(v: any) => { setTab(v); setVisCount(20); }}>
          <TabsList>
            {AUDIT_TABS.map(t => {
              const count = t.value === 'all' ? rows.length : (stats.byCat[t.value] ?? 0);
              return (
                <TabsTrigger key={t.value} value={t.value}>
                  <span>{t.label}</span>
                  <span style={{ color: 'var(--ink3)', marginLeft: 4 }}>({count})</span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>

        <div style={{ position: 'relative', width: 280 }}>
          <Input
            type="search"
            aria-label="Search activity by actor, action, or company"
            placeholder="Search actor, action, company…"
            value={search}
            onChange={e => { setSearch(e.target.value); setVisCount(20); }}
            style={{ paddingLeft: 30 }}
          />
          <span
            style={{
              position: 'absolute',
              left: 9,
              top: '50%',
              transform: 'translateY(-50%)',
              pointerEvents: 'none',
              color: 'var(--ink3)',
              display: 'flex',
            }}
          >
            <Icon name="search" size={14} />
          </span>
        </div>
      </div>

      {/* ── Main content: Feed & Intelligence Sidebar ── */}
      <div className="console-main-side" style={{ marginTop: 8 }}>
        {/* ── Feed column ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          {loading && (
            <SectionLoading label="Loading audit log entries…" />
          )}

          {!loading && rows.length === 0 && (
            <div className="card" style={{ padding: 48, textAlign: 'center', background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)' }}>
              <Icon name="clock" size={24} color="var(--ink3)" />
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', marginTop: 10 }}>Nothing has been recorded yet</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 4 }}>
                Administrative modifications such as company provisioning, permission assignments, and token revocations appear here in real time.
              </div>
            </div>
          )}

          {!loading && rows.length > 0 && filtered.length === 0 && (
            <div className="card" style={{ padding: 40, textAlign: 'center', background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)' }}>
              <Icon name="search" size={20} color="var(--ink3)" />
              <div style={{ fontSize: 13.5, color: 'var(--ink2)', marginTop: 8 }}>No audit entries match your search filters</div>
              <Button
                variant="outline"
                size="sm"
                style={{ marginTop: 12 }}
                onClick={() => { setTab('all'); setSearch(''); }}
                aria-label="Reset audit log filters"
              >
                Reset filters
              </Button>
            </div>
          )}

          {!loading && visible.map(a => {
            const risk = auditRisk(a);
            const isExpanded = expandedIds.has(a.id);
            const meta = typeof a.metadata === 'string'
              ? (() => { try { return JSON.parse(a.metadata); } catch { return {}; } })()
              : (a.metadata ?? {});
            const before = meta?.before;
            const after = meta?.after;
            const hasDiff = before !== undefined || after !== undefined;

            return (
              <article
                key={a.id}
                className="card"
                style={{
                  background: 'var(--white)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--r)',
                  padding: '16px 18px',
                  boxShadow: 'var(--elev-sm)',
                  transition: 'border-color 0.15s ease',
                }}
              >
                {/* Header row */}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <PersonAvatar userId={a.actor_user_id ?? undefined} name={a.actor_name} size={36} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, lineHeight: 1.45 }}>
                      <span style={{ fontWeight: 700, color: 'var(--ink)' }}>{a.actor_name}</span>
                      {' '}
                      <span style={{ color: 'var(--ink2)' }}>{a.action}</span>
                      {a.target_name && (
                        <span
                          className="console-mono"
                          style={{
                            fontSize: 12,
                            marginLeft: 6,
                            padding: '1px 6px',
                            background: 'var(--bg)',
                            borderRadius: 'var(--r-sm)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        >
                          {a.target_name}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink3)', marginTop: 4 }}>
                      {a.tenant_name ? <span style={{ fontWeight: 500, color: 'var(--ink2)' }}>{a.tenant_name} · </span> : ''}
                      <span>{fmtDate(a.created_at)}</span>
                      <span style={{ marginLeft: 6, opacity: 0.8 }}>({relTime(a.created_at)})</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {risk && (
                      <DsBadge variant={risk.variant}>
                        {risk.label}
                      </DsBadge>
                    )}
                  </div>
                </div>

                {/* Diff comparison */}
                {hasDiff && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 14 }}>
                    <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '10px 12px' }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--red)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
                        Previous State
                      </div>
                      <div className="console-mono" style={{ fontSize: 12, color: 'var(--ink)', wordBreak: 'break-all', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>
                        {before !== undefined ? (typeof before === 'object' ? JSON.stringify(before, null, 2) : String(before)) : '—'}
                      </div>
                    </div>
                    <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '10px 12px' }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--green)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
                        Updated State
                      </div>
                      <div className="console-mono" style={{ fontSize: 12, color: 'var(--ink)', wordBreak: 'break-all', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>
                        {after !== undefined ? (typeof after === 'object' ? JSON.stringify(after, null, 2) : String(after)) : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Footer action: Inspect metadata payload */}
                {meta && Object.keys(meta).length > 0 && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <button
                      type="button"
                      onClick={() => toggleExpand(a.id)}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--ink2)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                      aria-label={`${isExpanded ? 'Hide' : 'View'} metadata payload for event ${a.id}`}
                    >
                      <Icon name={isExpanded ? 'chevronUp' : 'chevronDown'} size={12} color="var(--ink3)" />
                      <span>{isExpanded ? 'Hide payload' : 'Inspect payload'}</span>
                    </button>

                    <span style={{ fontSize: 11, color: 'var(--ink3)' }} className="console-mono">
                      ID: {a.id ? a.id.slice(0, 8) : '—'}
                    </span>
                  </div>
                )}

                {/* Expanded metadata JSON */}
                {isExpanded && (
                  <div style={{ marginTop: 10, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', padding: '10px 12px' }}>
                    <pre className="console-mono" style={{ margin: 0, fontSize: 11.5, color: 'var(--ink)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 240, overflowY: 'auto' }}>
                      {JSON.stringify(meta, null, 2)}
                    </pre>
                  </div>
                )}
              </article>
            );
          })}

          {/* Load older entries */}
          {!loading && filtered.length > visible.length && (
            <Button
              variant="outline"
              onClick={() => setVisCount(c => c + 20)}
              style={{ width: '100%', marginTop: 8 }}
              aria-label="Load more audit entries"
            >
              Load Older Entries ({filtered.length - visible.length} remaining)
            </Button>
          )}
        </div>

        {/* ── Intelligence Sidebar ── */}
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Changes by Module */}
          <div className="card" style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '16px 18px', boxShadow: 'var(--elev-sm)' }}>
            <h3 style={{ margin: '0 0 14px 0', fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
              Changes by Module
            </h3>
            {Object.entries(stats.byCat).sort((a, b) => b[1] - a[1]).map(([cat, count]) => {
              const pct = Math.round((count / catTotal) * 100);
              return (
                <div key={cat} style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink2)' }}>{MODULE_LABELS[cat] ?? cat}</span>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink3)' }}>{count} ({pct}%)</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--bg)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', borderRadius: 3, width: `${pct}%`, background: 'var(--teal)' }} />
                  </div>
                </div>
              );
            })}
            {Object.keys(stats.byCat).length === 0 && !loading && (
              <div style={{ fontSize: 12, color: 'var(--ink3)', textAlign: 'center', padding: '10px 0' }}>No activity data on record.</div>
            )}
          </div>

          {/* Top Modifiers */}
          <div className="card" style={{ background: 'var(--white)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '16px 18px', boxShadow: 'var(--elev-sm)' }}>
            <h3 style={{ margin: '0 0 14px 0', fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
              Top Operators (7 Days)
            </h3>
            {stats.topModifiers.map((m, i) => (
              <div key={m.name} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: i < stats.topModifiers.length - 1 ? 12 : 0 }}>
                <PersonAvatar userId={m.userId ?? undefined} name={m.name} size={32} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--ink)' }}>{m.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 1 }}>{m.count} change{m.count === 1 ? '' : 's'} recorded</div>
                </div>
              </div>
            ))}
            {stats.topModifiers.length === 0 && !loading && (
              <div style={{ fontSize: 12, color: 'var(--ink3)', textAlign: 'center', padding: '10px 0' }}>No admin activity this week.</div>
            )}
          </div>

          {/* Governance & Policy Notice */}
          <div className="card" style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 'var(--r)', padding: '16px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
              <Icon name="shield" size={15} color="var(--teal)" />
              <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>Audit Governance</span>
            </div>
            <p style={{ fontSize: 12, color: 'var(--ink2)', margin: '0 0 12px', lineHeight: 1.5 }}>
              Platform activity logs are write-only and tamper-evident. All role assignments, permissions, and entity deletions remain preserved permanently for compliance review.
            </p>
            <Link
              to="/console/security"
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: 'var(--teal)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                textDecoration: 'none',
              }}
            >
              <span>Review Security Policy</span>
              <Icon name="arrowRight" size={12} />
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}

