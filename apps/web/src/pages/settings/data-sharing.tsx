/**
 * Workspace ▸ Settings ▸ Data sharing & products.
 *
 * - The workspace's own decision on contributing to aggregated data products
 *   (GET/PUT /v1/data-sharing). Only an administrator can change it; the API
 *   re-checks. Not deciding means not contributing.
 * - The published catalogue, and the data this workspace has bought
 *   (/v1/data-products): view in the dashboard or download CSV. Every view
 *   is metered against the entitlement.
 */
import { useEffect, useState } from 'react';
import { apiDownload, apiFetch } from '../../lib/api.js';
import { useAuth } from '../../hooks/useAuth.js';
import { Button } from '../../components/ui/button.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Icon } from '../../components/Icon.js';
import { Card } from './shared.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';

const ADMIN = ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const fmt = (v: string | null | undefined) => v ? new Date(v).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => apiFetch<T>(path).then(d => { setData(d); setError(null); }).catch(e => setError(e?.message ?? 'Could not load.'));
  useEffect(() => { load(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, reload: load };
}

export function DataSharingSection() {
  const { user } = useAuth();
  const isAdmin = ADMIN.includes(String(user?.role ?? ''));
  const share = useLoad<any>('/v1/data-sharing');
  const cat = useLoad<any>('/v1/data-products');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [view, setView] = useState<any>(null);

  const decide = async (commercial: 'opted_in' | 'opted_out') => {
    setBusy(true); setMsg(null);
    try {
      await apiFetch('/v1/data-sharing', { method: 'PUT', body: JSON.stringify({ commercial, consent_version: share.data.consent_version }) });
      setMsg({ ok: true, text: commercial === 'opted_in' ? 'Your workspace now contributes to aggregated data products from the next computation.' : 'Your workspace no longer contributes. Future computations leave it out.' });
      share.reload();
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'That did not work.' }); }
    finally { setBusy(false); }
  };
  const open = async (key: string, version: number) => {
    setMsg(null);
    try { setView(await apiFetch(`/v1/data-products/${key}/data?version=${version}&channel=dashboard`)); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'Could not open.' }); }
  };

  if (!share.data && !share.error) return <SectionLoading />;
  const p = share.data?.participation;
  const mine: any[] = cat.data?.entitlements ?? [];
  const products: any[] = cat.data?.products ?? [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: msg.ok ? 'var(--green)' : 'var(--red)' }}><Icon name={msg.ok ? 'checkCircle' : 'alertCircle'} size={14} />{msg.text}</div>}

      <Card title="Contribute to aggregated data" icon="shield"
        desc="Hudumika can publish benchmarks built from many workspaces’ records. Nothing that identifies your workspace, customers or people is ever sold, and small groups are suppressed.">
        {share.error ? <div style={{ color: 'var(--red)' }}>{share.error}</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, color: 'var(--ink2)' }}>
            <div style={{ whiteSpace: 'pre-line', lineHeight: 1.55 }}>{share.data.text}</div>
            <div>
              <strong style={{ color: p?.commercial === 'opted_in' ? 'var(--green)' : 'var(--ink)' }}>{p?.commercial === 'opted_in' ? 'Contributing' : 'Not contributing'}</strong>
              {p?.decided_at ? <span style={{ color: 'var(--ink3)' }}> · decided {fmt(p.decided_at)} under {p.consent_version}</span> : <span style={{ color: 'var(--ink3)' }}> · no decision yet, so your data is left out</span>}
            </div>
            {isAdmin ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {p?.commercial !== 'opted_in' && <Button disabled={busy} onClick={() => decide('opted_in')}>I agree: contribute</Button>}
                {p?.commercial === 'opted_in' && <Button variant="outline" disabled={busy} onClick={() => decide('opted_out')}>Stop contributing</Button>}
              </div>
            ) : <div style={{ color: 'var(--ink3)' }}>Only a workspace administrator can change this.</div>}
          </div>
        )}
      </Card>

      <Card title="Your data products" icon="barChart" desc="Data your workspace has bought. Access covers the version you bought until it expires; priced access starts when its invoice is paid.">
        {cat.error ? <div style={{ color: 'var(--red)' }}>{cat.error}</div> : !mine.length ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>None yet.</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {mine.map(e => {
              const prod = products.find(x => x.id === e.product_id);
              const usable = e.status !== 'revoked' && new Date(e.expires_at) > new Date() && (e.status === 'active' || e.invoice_status === 'paid');
              return (
                <div key={e.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{prod?.name ?? 'Withdrawn product'} · v{e.version}</div>
                    <div style={{ color: 'var(--ink3)' }}>
                      {e.status === 'revoked' ? 'Revoked' : new Date(e.expires_at) <= new Date() ? `Expired ${fmt(e.expires_at)}` : e.status === 'pending_payment' && e.invoice_status !== 'paid' ? `Waiting for payment${e.invoice_number ? ` of ${e.invoice_number}` : ''}` : `Until ${fmt(e.expires_at)}`}
                      {' · '}{e.detail === 'summary' ? 'latest period' : 'every period'} · {(e.delivery ?? []).join(', ')}
                    </div>
                  </div>
                  {usable && prod && e.delivery.includes('dashboard') && <Button size="sm" variant="outline" onClick={() => open(prod.product_key, e.version)}>View</Button>}
                  {usable && prod && e.delivery.includes('download') && <Button size="sm" variant="ghost" onClick={() => apiDownload(`/v1/data-products/${prod.product_key}/data?version=${e.version}&format=csv`, `${prod.product_key}-v${e.version}.csv`).catch(err => setMsg({ ok: false, text: err?.message ?? 'Download failed.' }))}>CSV</Button>}
                </div>
              );
            })}
          </div>
        )}
        {view && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><strong>{view.name} · v{view.version}</strong><Button size="sm" variant="ghost" onClick={() => setView(null)}>Close</Button></div>
            <div style={{ overflowX: 'auto' }}>
              <Table>
                <TableHeader><TableRow>{['Period', ...Object.keys(view.rows[0]?.dims ?? {}), ...view.columns.map((c: any) => c.label), 'Workspaces'].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {view.rows.map((r: any, i: number) => (
                    <TableRow key={i}>
                      <TableCell>{r.period}</TableCell>
                      {Object.values(r.dims ?? {}).map((d: any, j) => <TableCell key={j}>{d}</TableCell>)}
                      {view.columns.map((c: any) => <TableCell key={c.key}>{r.suppressed ? <span style={{ color: 'var(--ink3)' }}>suppressed</span> : r.values?.[c.key] ?? '—'}</TableCell>)}
                      <TableCell style={{ color: 'var(--ink3)' }}>{r.contributors}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </Card>

      <Card title="Catalogue" icon="package" desc="Published benchmarks. To buy one, contact your Hudumika account manager; purchases are invoiced through Workspace ▸ Billing.">
        {!products.length ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>Nothing published yet.</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {products.map(x => (
              <div key={x.id} style={{ fontSize: 13, color: 'var(--ink2)', display: 'flex', flexDirection: 'column', gap: 4, borderBottom: '1px solid var(--border)', paddingBottom: 12 }}>
                <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{x.name} <span style={{ color: 'var(--ink3)', fontWeight: 400 }}>· v{x.version} · {x.refresh_cadence}{x.restricted ? ' · restricted' : ''}</span></div>
                <div><strong>For:</strong> {x.audience}</div>
                <div><strong>Answers:</strong> {x.question}</div>
                <div><strong>Method:</strong> {x.methodology}</div>
                <div><strong>Limitations:</strong> {x.limitations}</div>
                <div><strong>Permitted use:</strong> {x.permitted_use}</div>
                <div><strong>Coverage:</strong> {x.coverage?.included_tenants ?? '—'} workspaces · {x.coverage?.cells ?? '—'} cells ({x.coverage?.suppressed_cells ?? 0} suppressed)</div>
                <div><strong>Delivery:</strong> {(x.delivery_formats ?? []).join(', ')} · <strong>Price:</strong> {Number(x.price_usd) ? `USD ${Number(x.price_usd).toLocaleString()} per 12 months` : 'By arrangement'}{x.pricing_note ? ` · ${x.pricing_note}` : ''}</div>
                {x.sample?.length ? <div style={{ color: 'var(--ink3)' }}>Sample: {x.sample.slice(0, 3).map((r: any) => `${r.period} ${Object.values(r.dims ?? {}).join(' / ')}: ${(x.columns ?? []).slice(0, 2).map((c: any) => `${c.label} ${r.values?.[c.key] ?? '—'}`).join(', ')}`).join(' · ')}</div> : null}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
