import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { SingleSelectFilter } from '../../components/ui/filter-dropdown.js';
import { apiFetch } from '../../lib/api.js';
import { useSealCompartmentId } from '../../hooks/useSealCompartment.js';
import { SealPage, SealSection } from './SealKit.js';

interface Line { lineId: string; orderId: string; orderNumber: string | null; lotId: string; description: string; qty: number; locationCode: string | null; zoneType: string | null; eligible: boolean; excludedBecause: string[]; sequence?: number }
interface Plan { eligible: Line[]; excluded: Line[]; asListed: string[]; byLocation: string[]; walk: { unit: string; asListed: number; byLocation: number; saved: number } | null; missingForWalk: string[] | null }
interface Wave { id: string; wave_number: string; status: string; sequence_method: string; estimated_cells: number | null; released_at: string | null; created_at: string }
interface Reslot { lotId: string; description: string; picks90d: number; from: { id: string; code: string; doorDistanceCells: number }; to: { id: string; code: string; doorDistanceCells: number }; rationale: string; expectedEffect: string }

/** Pick waves and reslotting for a fulfilment facility. */
export function SealPickWaves() {
  const [selectedFacility] = useSealCompartmentId();
  const [facilities, setFacilities] = useState<{ id: string; name: string }[]>([]);
  const [fac, setFac] = useState<string | null>(selectedFacility);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [waves, setWaves] = useState<Wave[]>([]);
  const [reslot, setReslot] = useState<{ suggestions: Reslot[]; missing: string | null } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [method, setMethod] = useState<'by_location' | 'as_listed'>('by_location');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef(crypto.randomUUID());

  useEffect(() => { apiFetch<{ id: string; name: string }[]>('/v1/seal/compartments').then(r => { const list = Array.isArray(r) ? r : (r as any).data ?? []; setFacilities(list); setFac(f => f ?? list[0]?.id ?? null); }).catch(() => {}); }, []);
  const load = useCallback(() => {
    if (!fac) return;
    setPlan(null);
    apiFetch<Plan>('/v1/seal/pick-waves/plan', { method: 'POST', body: JSON.stringify({ compartment_id: fac }) }).then(p => { setPlan(p); setChosen(new Set(p.eligible.map(l => l.lineId))); }).catch(e => setMsg({ ok: false, text: e.message }));
    apiFetch<{ waves: Wave[] }>(`/v1/seal/pick-waves?compartment_id=${fac}`).then(r => setWaves(r.waves)).catch(() => setWaves([]));
    apiFetch<{ suggestions: Reslot[]; missing: string | null }>(`/v1/seal/reslot-suggestions?compartment_id=${fac}`).then(setReslot).catch(() => setReslot(null));
  }, [fac]);
  useEffect(() => { load(); }, [load]);

  async function post(path: string, body: unknown, ok: string) {
    setMsg(null);
    try { await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }); setMsg({ ok: true, text: ok }); key.current = crypto.randomUUID(); load(); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); }
  }
  const ordered = plan ? (method === 'by_location' ? plan.byLocation : plan.asListed).map(id => plan.eligible.find(l => l.lineId === id)!).filter(Boolean) : [];

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, 'Pick waves']} titlePlain="Pick" titleEm="waves"
        subtitle="Group order lines that are already reserved, pick them in a sensible order, and release them as picking tasks. Stock on hold or under bond stays out." />
      <div className="sk-row-wrap" style={{ marginBottom: 12 }}>
        <SingleSelectFilter label="Facility" value={fac} onChange={setFac} options={facilities.map(f => ({ value: f.id, label: f.name }))} />
        <Button variant="outline" onClick={load}>Refresh</Button>
      </div>
      {msg && <Banner variant={msg.ok ? 'success' : 'error'}>{msg.text}</Banner>}
      {!plan ? <SectionLoading label="Looking at open orders…" /> : <>
        <SealSection title={`Lines ready to pick (${plan.eligible.length})`}>
          <div className="sk-row-wrap" role="radiogroup" aria-label="Pick order">
            <Button size="sm" variant={method === 'by_location' ? 'default' : 'outline'} aria-pressed={method === 'by_location'} onClick={() => setMethod('by_location')}>By location</Button>
            <Button size="sm" variant={method === 'as_listed' ? 'default' : 'outline'} aria-pressed={method === 'as_listed'} onClick={() => setMethod('as_listed')}>As ordered</Button>
            {ordered.length === 0 ? null : plan.walk ? <span className="sk-sub">Estimated walk: {plan.walk.asListed} as ordered → {plan.walk.byLocation} by location ({plan.walk.unit}); {plan.walk.saved} fewer. An estimate from plan positions, not a measured route.</span>
              : <span className="sk-sub">Walking distance not estimated. Missing: {plan.missingForWalk?.join('; ')}. The list below is still in pick order.</span>}
          </div>
          {ordered.length === 0 ? <p className="sk-sub">No reserved order lines are ready.</p> : (
            <ol className="sk-list">{ordered.map((l, i) => (
              <li key={l.lineId}><label className="sk-row"><Checkbox checked={chosen.has(l.lineId)} onCheckedChange={v => setChosen(s => { const n = new Set(s); v === true ? n.add(l.lineId) : n.delete(l.lineId); return n; })} aria-label={`Include ${l.description}`} />
                <span className="sk-stack"><strong>{i + 1}. <span className="sk-mono">{l.locationCode}</span> · {l.qty} × {l.description}</strong><span className="sk-sub">Order {l.orderNumber ?? l.orderId.slice(0, 8)}</span></span></label>
                <Link className="sk-link" to={`/seal/lots/${l.lotId}`}>Lot</Link></li>))}</ol>
          )}
          <Button disabled={chosen.size === 0} onClick={() => post('/v1/seal/pick-waves', { request_key: key.current, compartment_id: fac, line_ids: [...chosen], method }, 'Wave planned. Release it to create the picking tasks.')}>Plan a wave with {chosen.size} line{chosen.size === 1 ? '' : 's'}</Button>
        </SealSection>
        {plan.excluded.length > 0 && <SealSection title={`Left out (${plan.excluded.length})`}>
          <ul className="sk-list">{plan.excluded.map(l => <li key={l.lineId}><span>{l.qty} × {l.description}{l.locationCode ? ` at ${l.locationCode}` : ''}</span><span className="sk-row-wrap">{l.excludedBecause.map(x => <Badge key={x} variant="gray">{x}</Badge>)}</span></li>)}</ul>
        </SealSection>}
        <SealSection title="Waves">
          {waves.length === 0 ? <p className="sk-sub">No waves yet.</p> : <ul className="sk-list">{waves.map(w => (
            <li key={w.id}><span className="sk-stack"><strong>{w.wave_number}</strong><span className="sk-sub">{w.sequence_method === 'by_location' ? 'By location' : 'As ordered'}{w.estimated_cells != null ? ` · est. ${w.estimated_cells} cells` : ''}{w.released_at ? ` · released ${new Date(w.released_at).toLocaleString()}` : ''}</span></span>
              <span className="sk-row"><Badge variant={w.status === 'released' ? 'info' : w.status === 'planned' ? 'warning' : 'gray'}>{w.status}</Badge>
                {w.status === 'planned' && <Button size="sm" onClick={() => post(`/v1/seal/pick-waves/${w.id}/release`, {}, 'Released: picking tasks created. Record picks on the orders as usual.')}>Release</Button>}</span></li>))}</ul>}
        </SealSection>
        <SealSection title="Reslotting suggestions" description="Lots picked often that sit far from the doors, with a nearer place that can take them. Based on the last 90 days of picks.">
          {!reslot ? <SectionLoading label="Checking pick history…" /> : reslot.missing ? <p className="sk-sub">{reslot.missing}</p> : reslot.suggestions.length === 0 ? <p className="sk-sub">Nothing to suggest.</p> : (
            <ul className="sk-list">{reslot.suggestions.map(s => (
              <li key={s.lotId}><span className="sk-stack"><strong>{s.description}: {s.from.code} → {s.to.code}</strong><span className="sk-sub">{s.rationale} {s.expectedEffect}</span>
                <Link className="sk-link" to={`/seal/compartments/${fac}/layout`}>See both on the plan</Link></span>
                <span className="sk-row"><Button size="sm" onClick={() => post('/v1/seal/reslot-decisions', { lot_id: s.lotId, to_location_id: s.to.id, decision: 'accepted', evidence: s }, `Moved to ${s.to.code}.`)}>Accept and move</Button>
                  <Button size="sm" variant="ghost" onClick={() => post('/v1/seal/reslot-decisions', { lot_id: s.lotId, to_location_id: s.to.id, decision: 'dismissed', evidence: s }, 'Dismissed for 30 days.')}>Dismiss</Button></span></li>))}</ul>)}
        </SealSection>
      </>}
    </SealPage>
  );
}

export default SealPickWaves;
