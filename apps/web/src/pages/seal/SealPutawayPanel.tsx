import { useCallback, useEffect, useState } from 'react';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { apiFetch } from '../../lib/api.js';

interface Opt { locationId: string; code: string; zone: string | null; zoneType: string | null; eligible: boolean; excluded: string[]; unchecked: string[]; warnings: string[];
  inputs: { freeShare: number | null; doorDistanceCells: number | null; productPicks90d: number; pickZone: boolean }; score: number | null; scoreParts: Record<string, number> }
interface Resp { lot: { currentLocationId: string | null }; missingMeasurements: string[]; productPicks90d: number; options: Opt[]; method: string }

/** Suggested locations for a lot, with reasons; a person confirms and one movement is posted. */
export function SealPutawayPanel({ lotId, onDone }: { lotId: string; onDone: () => void }) {
  const [r, setR] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<Opt | null>(null);
  const [showExcluded, setShowExcluded] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setPick(null); apiFetch<Resp>(`/v1/seal/lots/${lotId}/putaway-options`).then(setR).catch(e => setErr(e.message)); }, [lotId]);
  useEffect(() => { load(); }, [load]);
  async function confirm() {
    if (!pick || !r) return;
    setBusy(true); setErr(null);
    try { await apiFetch(`/v1/seal/lots/${lotId}/putaway`, { method: 'POST', body: JSON.stringify({ location_id: pick.locationId, expected_from_location_id: r.lot.currentLocationId }) }); onDone(); load(); }
    catch (e: any) { setErr(e.message); load(); } finally { setBusy(false); }
  }
  if (!r) return err ? <Banner variant="error">{err}</Banner> : <SectionLoading label="Finding locations…" />;
  const eligible = r.options.filter(o => o.eligible), excluded = r.options.filter(o => !o.eligible);
  return (
    <div className="sk-stack sk-gap">
      {err && <Banner variant="error">{err}</Banner>}
      {r.missingMeasurements.length > 0 && <Banner variant="warning">Not recorded on this lot: {r.missingMeasurements.join(', ')}. Weight or volume limits can&apos;t be checked until they are.</Banner>}
      <p className="sk-sub">{r.method} This product was picked {r.productPicks90d} times in 90 days.</p>
      {eligible.length === 0 ? <p className="sk-sub">No location can take this lot right now.</p> : (
        <ul className="sk-list" role="radiogroup" aria-label="Suggested locations">{eligible.slice(0, 8).map((o, i) => (
          <li key={o.locationId}>
            <span className="sk-stack"><strong className="sk-mono">{i + 1}. {o.code}</strong>
              <span className="sk-sub">{o.zone ?? 'No zone'} · score {o.score} (space {o.scoreParts.space}, proximity {o.scoreParts.proximity}, movement {o.scoreParts.movement}{o.scoreParts.staging ? `, staging ${o.scoreParts.staging}` : ''})
                {o.inputs.freeShare != null ? ` · ${Math.round(o.inputs.freeShare * 100)}% free` : ' · free space unknown'}{o.inputs.doorDistanceCells != null ? ` · ${o.inputs.doorDistanceCells} cells from a door` : ' · not on the plan'}</span>
              {o.unchecked.length > 0 && <span className="sk-sub">Not checked: {o.unchecked.join('; ')}</span>}
              {o.warnings.map(w => <span key={w} className="sk-sub">⚠ {w}</span>)}</span>
            <Button size="sm" role="radio" aria-checked={pick?.locationId === o.locationId} variant={pick?.locationId === o.locationId ? 'default' : 'outline'} onClick={() => setPick(o)}>{pick?.locationId === o.locationId ? 'Chosen' : 'Choose'}</Button>
          </li>))}</ul>
      )}
      {pick && <div className="sk-row-wrap"><Button loading={busy} onClick={confirm}>Put away to {pick.code}</Button><span className="sk-sub">The location is re-checked when you confirm; one stock movement is posted.</span></div>}
      {excluded.length > 0 && <Button variant="ghost" size="sm" onClick={() => setShowExcluded(v => !v)}>{showExcluded ? 'Hide' : 'Show'} {excluded.length} excluded location{excluded.length === 1 ? '' : 's'}</Button>}
      {showExcluded && <ul className="sk-list">{excluded.map(o => <li key={o.locationId}><span className="sk-mono">{o.code}</span><span className="sk-row-wrap">{o.excluded.map(x => <Badge key={x} variant="gray">{x}</Badge>)}</span></li>)}</ul>}
    </div>
  );
}
