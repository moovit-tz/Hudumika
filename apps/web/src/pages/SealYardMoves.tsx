import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { Combobox } from '../components/ui/combobox.js';
import { Switch } from '../components/ui/switch.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { SealPage, SealSection, SealEmpty, SealToolbar } from './seal/SealKit.js';
import { PersonAvatar } from '../components/PersonAvatar.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { useAuth } from '../hooks/useAuth.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';
import './Seal.css';

interface Move {
  id: string; container_id: string; container_number: string; container_size: string;
  move_type: string; status: 'planned' | 'accepted' | 'done' | 'aborted'; priority: 'normal' | 'urgent'; note: string | null;
  from_slot_code: string | null; from_tier: number | null; to_slot_code: string | null; to_tier: number | null; to_block: string | null;
  equipment_id: string | null; equipment_name: string | null; equipment_tag: string | null;
  assigned_to: string | null; assignee_name: string | null; assignee_avatar_url: string | null;
  created_at: string; accepted_at: string | null; completed_at: string | null; abort_reason: string | null;
}
interface Equipment { id: string; name: string; asset_tag?: string; assetTag?: string; equipment_type?: string; equipmentType?: string; status: string }

const MOVE_LABEL: Record<string, string> = {
  to_stack: 'To stack', shift: 'Shift', to_devanning: 'To devanning', to_gate: 'To gate', direct: 'Placed directly',
};
const CONTAINER_MACHINES = new Set(['reachstacker', 'empty_handler', 'straddle_carrier', 'terminal_tractor', 'gantry_crane', 'forklift']);

function place(code: string | null, tier: number | null) {
  if (!code) return 'Not in a slot';
  return tier ? `${code} · tier ${tier}` : code;
}
function since(v: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

export function SealYardMoves() {
  const { user } = useAuth();
  const [compartmentId] = useSealCompartmentId();
  const [view, setView] = useState<'queue' | 'done' | 'aborted'>('queue');
  const [mine, setMine] = useState(false);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [aborting, setAborting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (compartmentId) p.set('compartment_id', compartmentId);
    p.set('status', view === 'queue' ? 'open' : view);
    if (mine) p.set('mine', '1');
    apiFetch(`/v1/seal/yard-moves?${p}`).then(setMoves).catch((e: Error) => setError(e.message));
  }, [compartmentId, view, mine]);

  useEffect(() => { setMoves(null); load(); }, [load]);
  useEffect(() => {
    apiFetch('/v1/seal/equipment').then((rows: Equipment[]) => setEquipment(rows.filter(e => e.status === 'operational'))).catch(() => setEquipment([]));
  }, []);
  useEffect(() => {
    if (view !== 'queue') return;
    const t = window.setInterval(load, 20000);
    return () => window.clearInterval(t);
  }, [view, load]);

  async function act(move: Move, action: 'accept' | 'complete' | 'abort', body: Record<string, unknown> = {}) {
    setBusy(move.id);
    try {
      await apiFetch(`/v1/seal/yard-moves/${move.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      if (action === 'abort') { setAborting(null); setReason(''); }
      load();
    } catch (e: any) {
      showAlert(e.message || 'The move could not be updated.');
      load();
    } finally {
      setBusy(null);
    }
  }

  const machines = equipment.filter(e => CONTAINER_MACHINES.has(e.equipment_type ?? e.equipmentType ?? ''));
  const open = (moves ?? []).filter(m => m.status === 'planned' || m.status === 'accepted');

  const counts = { waiting: open.filter(m => m.status === 'planned').length, doing: open.filter(m => m.status === 'accepted').length, urgent: open.filter(m => m.priority === 'urgent').length };
  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Yard & terminal', 'Yard moves']} titlePlain="Yard" titleEm="moves"
        subtitle="The move queue for machine operators. A container's position changes only when its move is completed."
        actions={<Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><Icon name="refresh" size={14} /></Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      {view === 'queue' && moves && <MetricsRow cards={[
        { title: 'Waiting', value: String(counts.waiting), icon: 'clock' },
        { title: 'In progress', value: String(counts.doing), icon: 'truck', emphasis: 'primary' },
        { title: 'Urgent', value: String(counts.urgent), icon: 'alertTriangle' },
      ]} />}
      <SealSection flush>
        <div className="sk-section-body">
          <SealToolbar end={<label className="sk-row sk-check"><Switch checked={mine} onCheckedChange={setMine} aria-label="Only mine and unassigned" /><span>Mine and unassigned</span></label>}>
            <Tabs value={view} onValueChange={v => setView(v as typeof view)}>
              <TabsList><TabsTrigger value="queue">Queue</TabsTrigger><TabsTrigger value="done">Done (7 days)</TabsTrigger><TabsTrigger value="aborted">Aborted</TabsTrigger></TabsList>
            </Tabs>
          </SealToolbar>
        </div>
        {!moves ? <SectionLoading label="Loading moves…" /> : (view === 'queue' ? open : moves).length === 0 ? (
          <SealEmpty icon="truck" title={view === 'queue' ? 'No open moves' : 'Nothing in the last 7 days'}
            message={view === 'queue' ? 'Plan a move from a container on its shipment page.' : undefined} />
        ) : (
          <ul className="sk-section-body seal-moves-list">
            {(view === 'queue' ? open : moves).map(m => {
              const mineToDo = !m.assigned_to || m.assigned_to === user?.id;
              return (
                <li key={m.id} className={`sk-move seal-move--${m.status}`}>
                  <div className="sk-row sk-between sk-top">
                    <span className="sk-stack"><span className="sk-mono sk-box-number">{m.container_number}</span><span className="sk-sub">{m.container_size} · {MOVE_LABEL[m.move_type] ?? m.move_type}</span></span>
                    <span className="sk-row-wrap">
                      {m.priority === 'urgent' && m.status !== 'done' && <Badge variant="error">Urgent</Badge>}
                      <Badge variant={m.status === 'accepted' ? 'brand' : m.status === 'done' ? 'success' : m.status === 'aborted' ? 'gray' : 'warning'}>
                        {m.status === 'planned' ? 'Waiting' : m.status === 'accepted' ? 'In progress' : m.status === 'done' ? 'Completed' : 'Aborted'}
                      </Badge>
                    </span>
                  </div>
                  <div className="sk-move-route">
                    <span>{place(m.from_slot_code, m.from_tier)}</span>
                    <Icon name="arrowRight" size={14} />
                    <strong>{m.move_type === 'to_gate' && !m.to_slot_code ? 'Gate' : place(m.to_slot_code, m.to_tier)}</strong>
                    {m.to_block && <span className="sk-sub">block {m.to_block}</span>}
                  </div>
                  <div className="sk-row-wrap sk-sub">
                    {m.assignee_name ? <span className="sk-row"><PersonAvatar userId={m.assigned_to} name={m.assignee_name} size={20} />{m.assignee_name}</span> : <span>Unassigned</span>}
                    {m.equipment_name && <span>· {m.equipment_name}{m.equipment_tag ? ` (${m.equipment_tag})` : ''}</span>}
                    <span>· {m.status === 'done' && m.completed_at ? `completed ${new Date(m.completed_at).toLocaleString()}` : m.status === 'aborted' ? `aborted: ${m.abort_reason}` : `waiting ${since(m.created_at)}`}</span>
                  </div>
                  {m.note && <p className="sk-move-note">{m.note}</p>}
                  {(m.status === 'planned' || m.status === 'accepted') && mineToDo && (
                    aborting === m.id ? (
                      <form className="sk-row-wrap" onSubmit={e => { e.preventDefault(); act(m, 'abort', { reason }); }}>
                        <Input className="sk-grow" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why can't this move be done?" aria-label="Reason for aborting" autoFocus />
                        <Button type="submit" variant="destructive" loading={busy === m.id} disabled={reason.trim().length < 3}>Abort move</Button>
                        <Button type="button" variant="outline" onClick={() => { setAborting(null); setReason(''); }}>Keep</Button>
                      </form>
                    ) : (
                      <div className="sk-row-wrap">
                        {m.status === 'planned' && (machines.length > 0 && !m.equipment_id ? (
                          <div className="sk-link-picker">
                            <Combobox options={machines.map(e => ({ value: e.id, label: e.name, sublabel: e.asset_tag ?? e.assetTag }))} value="" onChange={v => { if (v) act(m, 'accept', { equipmentId: v }); }} disabled={busy === m.id}
                              placeholder="Accept with machine" emptyText="No machines." aria-label={`Accept ${m.container_number} with a machine`} />
                          </div>
                        ) : <Button variant="outline" disabled={busy === m.id} onClick={() => act(m, 'accept')}>Accept</Button>)}
                        <Button loading={busy === m.id} onClick={() => act(m, 'complete')}><Icon name="check" size={14} /><span>Mark completed</span></Button>
                        <Button variant="outline" disabled={busy === m.id} onClick={() => setAborting(m.id)}>Can't do it</Button>
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SealSection>
    </SealPage>
  );
}
