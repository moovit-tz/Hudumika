import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SealMovementHistoryPage } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SingleSelectFilter } from '../components/ui/filter-dropdown.js';
import { apiFetch } from '../lib/api.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import { SealPage, SealSection, SealEmpty, SealToolbar, sealDate } from './seal/SealKit.js';

const TYPES: Record<string, string> = { receipt: 'Received', putaway: 'Put away', pick: 'Picked', transfer: 'Moved', adjust: 'Adjusted', release: 'Released', destroy: 'Destroyed', status_change: 'Customs status', return: 'Returned' };

/** Every movement on the ledger, newest first: receipts, putaway, picks, moves and adjustments. */
export function SealMovementHistory() {
  const [scope] = useSealCompartmentId();
  const [type, setType] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [data, setData] = useState<SealMovementHistoryPage>({ rows: [], nextCursor: null });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => { setCursor(null); }, [scope, type]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const q = new URLSearchParams();
    if (scope) q.set('compartment_id', scope);
    if (type) q.set('movement_type', type);
    if (cursor) q.set('before', cursor);
    apiFetch<SealMovementHistoryPage>(`/v1/seal/movements?${q}`).then(r => { if (active) { setData(r); setError(null); } }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope, type, cursor]);

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Reports', 'Stock movements']} titlePlain="Stock" titleEm="movements" subtitle="The movement ledger, newest first. Each entry is hash-chained to the one before it." />
      {error && <Banner variant="error">{error}</Banner>}
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar><SingleSelectFilter label="Movement" value={type} onChange={setType} options={Object.entries(TYPES).map(([value, label]) => ({ value, label }))} /></SealToolbar>
        </div>
        {loading ? <SectionLoading label="Loading movements…" /> : data.rows.length === 0 ? <SealEmpty icon="clipboard" title="No movements in this scope" /> : (
          <div className="sk-scroll">
            <table className="ledger-table">
              <thead><tr><th>When</th><th>Lot</th><th>Movement</th><th className="sk-num">Change</th><th>Reference</th></tr></thead>
              <tbody>
                {data.rows.map(r => {
                  const q = Number(r.qty_delta);
                  return (
                    <tr key={r.id}>
                      <td className="sk-nowrap">{sealDate(r.occurred_at, true)}</td>
                      <td><Link className="sk-link" to={`/seal/lots/${r.lot_id}`}>{r.description}</Link></td>
                      <td>{TYPES[r.movement_type] ?? r.movement_type}</td>
                      <td className={`sk-num ${q > 0 ? 'ledger-qty-in' : q < 0 ? 'ledger-qty-out' : ''}`}>{q > 0 ? '+' : ''}{q.toLocaleString()} {r.uom}</td>
                      <td className="sk-sub">{r.reference ?? r.reason_code ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="sk-section-body sk-footer-bar">
          <span className="sk-sub">{cursor ? 'Showing older movements' : 'Showing the latest movements'}</span>
          <div className="sk-row-wrap">
            {cursor && <Button variant="outline" onClick={() => setCursor(null)}>Back to latest</Button>}
            <Button variant="outline" disabled={loading || !data.nextCursor} onClick={() => setCursor(data.nextCursor)}>Older</Button>
          </div>
        </div>
      </SealSection>
    </SealPage>
  );
}
