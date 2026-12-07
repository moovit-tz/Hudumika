import { useCallback, useEffect, useState } from 'react';
import { useParams } from '../lib/router.js';
import type { DriverItineraryView } from '@hudumika/types';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { DriverItinerary } from '../components/DriverItinerary.js';
import { apiFetch } from '../lib/api.js';
import './tracking/ops.css';

/** The driver's run, opened from the link the dispatcher sent. No login: the link is the key. */
export function DriverItineraryPage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<DriverItineraryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => apiFetch<DriverItineraryView>(`/v1/driver-itinerary/${token}`).then(v => { setView(v); setError(null); }).catch(e => setError(e.message)), [token]);
  useEffect(() => { void load(); }, [load]);

  async function post(path: string, body: unknown, key: string) {
    setBusy(key); setError(null);
    try { await apiFetch(`/v1/driver-itinerary/${token}${path}`, { method: 'POST', body: JSON.stringify(body) }); await load(); }
    catch (e: any) { setError(e.message); } finally { setBusy(null); }
  }

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', paddingBlock: 16, paddingLeft: 'max(16px, env(safe-area-inset-left))', paddingRight: 'max(16px, env(safe-area-inset-right))' }}>
      <h1 className="ops-h" style={{ fontSize: 20 }}>Your run</h1>
      {error && <Banner variant="error">{error}</Banner>}
      {!view && !error && <SectionLoading label="Loading your run…" />}
      {view && <DriverItinerary view={view} busy={busy}
        onAcknowledge={() => post('/ack', {}, 'ack')}
        onAction={(s, action, x) => post(`/stops/${s.id}`, { action, received_by_name: x.receivedByName, evidence_url: x.evidenceUrl, failure_reason: x.failureReason, notes: x.notes }, s.id)} />}
    </main>
  );
}
