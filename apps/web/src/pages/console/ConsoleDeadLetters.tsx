/**
 * Console ▸ Products ▸ Dead letters (API: /v1/staff/dead-letters, migration 935).
 *
 * Every background queue's given-up rows in one list. Replay puts a row back
 * in its queue with a fresh attempt budget; Discard hides it, with a reason.
 * Accounting sync is listed but not replayable here (the record may already
 * exist at Xero/QuickBooks — the customer's reconcile screen is the way back).
 */
import React, { useState } from 'react';
import { apiFetch } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.js';
import { CompanyAvatar, PersonAvatar } from '../../components/PersonAvatar.js';
import { ToolPageHeader } from './ToolPageHeader.js';
import { LoadState, fmtDate, fmtRel, hasPerm, useStaff, useStaffData } from './console-shared.js';
import { DataTable, Empty, KpiGrid, KPICard, Notice, Panel, TD, TR } from './console-ui.js';

type Queue = 'email' | 'studio' | 'zentra' | 'lens' | 'durable_job' | 'accounting';
interface Item { queue: Queue; id: string; tenant_id: string | null; tenant_name: string | null; label: string; attempts: number; error: string | null; created_at: string; replayable: boolean }
interface HistoryRow { id: string; queue: Queue; item_id: string; action: 'replay' | 'discard'; reason: string | null; created_at: string; actor_user_id: string | null; actor_name: string | null; actor_avatar_url: string | null; tenant_name: string | null }
interface Data { items: Item[]; counts: Record<Queue, number>; history: HistoryRow[]; queues: { id: Queue; label: string }[] }

export function ConsoleDeadLetters() {
  const { me } = useStaff();
  const canAct = hasPerm(me, 'deliveries.manage');
  const [queue, setQueue] = useState<'all' | Queue>('all');
  const { data, loading, error, reload } = useStaffData<Data>(`/v1/staff/dead-letters${queue === 'all' ? '' : `?queue=${queue}`}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const labelOf = (q: Queue) => data?.queues.find(x => x.id === q)?.label ?? q;

  const act = async (item: Item, action: 'replay' | 'discard') => {
    const key = `${item.queue}:${item.id}`;
    setBusy(key); setMsg(null);
    try {
      await apiFetch(`/v1/staff/dead-letters/${item.queue}/${item.id}/${action}`, { method: 'POST', body: JSON.stringify(action === 'discard' ? { reason } : {}) });
      setMsg({ ok: true, text: action === 'replay' ? `${labelOf(item.queue)} item queued again.` : `${labelOf(item.queue)} item discarded.` });
      setDiscarding(null); setReason('');
      await reload();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'That did not work.' });
    } finally { setBusy(null); }
  };

  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;
  return (
    <div className="console-page">
      <ToolPageHeader crumbs={['Console', 'Dead letters']} titlePlain="Dead" titleEm="letters" subtitle="Jobs and deliveries that stopped retrying" />
      <LoadState loading={loading && !data} error={error} onRetry={reload}>
        {data && (
          <>
            <KpiGrid>
              <KPICard title="Dead letters" value={String(total)} icon="alertTriangle" color="var(--red)" hint={queue === 'all' ? 'All queues' : labelOf(queue)} />
              {data.queues.filter(q => queue === 'all' || q.id === queue).slice(0, 5).map(q => (
                <KPICard key={q.id} title={q.label} value={String(data.counts[q.id] ?? 0)} icon="inbox" color="var(--teal)" />
              ))}
            </KpiGrid>
            <Notice msg={msg} />
            <Panel title="Waiting for a decision" icon="alertTriangle" flush action={
              <Select value={queue} onValueChange={v => setQueue(v as any)}>
                <SelectTrigger aria-label="Queue" style={{ minWidth: 180 }}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All queues</SelectItem>
                  {data.queues.map(q => <SelectItem key={q.id} value={q.id}>{q.label}</SelectItem>)}
                </SelectContent>
              </Select>
            }>
              {data.items.length === 0 ? <Empty icon="checkCircle" title="Nothing has given up">Every queue is delivering or still retrying.</Empty> : (
                <div style={{ overflowX: 'auto' }}>
                  <DataTable headers={['Queue', 'Customer', 'What', 'Tries', 'Last error', 'Since', '']}>
                    {data.items.map(item => {
                      const key = `${item.queue}:${item.id}`;
                      return (
                        <React.Fragment key={key}>
                          <TR>
                            <TD nowrap>{labelOf(item.queue)}</TD>
                            <TD>{item.tenant_name
                              ? <span className="console-row"><CompanyAvatar name={item.tenant_name} size={20} />{item.tenant_name}</span>
                              : <span style={{ color: 'var(--ink3)' }}>Platform</span>}</TD>
                            <TD>{item.label}</TD>
                            <TD right>{item.attempts}</TD>
                            <TD style={{ maxWidth: 360, color: 'var(--ink2)', overflowWrap: 'anywhere' }}>{item.error ?? '—'}</TD>
                            <TD nowrap><span title={fmtDate(item.created_at)}>{fmtRel(item.created_at)}</span></TD>
                            <TD nowrap right>
                              {canAct && (
                                <span className="console-row" style={{ justifyContent: 'flex-end' }}>
                                  {item.replayable
                                    ? <Button size="sm" variant="outline" disabled={busy === key} onClick={() => act(item, 'replay')}>Replay</Button>
                                    : <span style={{ color: 'var(--ink3)', fontSize: 12 }}>Reconcile in the customer's accounting settings</span>}
                                  <Button size="sm" variant="ghost" disabled={busy === key} onClick={() => { setDiscarding(discarding === key ? null : key); setReason(''); }}>Discard</Button>
                                </span>
                              )}
                            </TD>
                          </TR>
                          {discarding === key && (
                            <tr><td colSpan={7} style={{ padding: '8px 14px', borderBottom: '1px solid var(--border)' }}>
                              <form className="console-row" onSubmit={e => { e.preventDefault(); act(item, 'discard'); }}>
                                <Input autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder="Why discard it?" aria-label="Reason for discarding" maxLength={500} style={{ flex: 1, minWidth: 200 }} />
                                <Button size="sm" type="submit" disabled={reason.trim().length < 3 || busy === key}>Discard</Button>
                                <Button size="sm" variant="ghost" type="button" onClick={() => setDiscarding(null)}>Cancel</Button>
                              </form>
                            </td></tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </DataTable>
                </div>
              )}
            </Panel>
            <Panel title="Recent decisions" icon="clock" flush>
              {data.history.length === 0 ? <Empty icon="clock" title="No replays or discards yet" /> : (
                <div style={{ overflowX: 'auto' }}>
                  <DataTable headers={['When', 'Who', 'Action', 'Queue', 'Customer', 'Reason']}>
                    {data.history.map(h => (
                      <TR key={h.id}>
                        <TD nowrap><span title={fmtDate(h.created_at)}>{fmtRel(h.created_at)}</span></TD>
                        <TD>{h.actor_name ? <span className="console-row"><PersonAvatar userId={h.actor_user_id} name={h.actor_name} src={h.actor_avatar_url} size={20} />{h.actor_name}</span> : '—'}</TD>
                        <TD>{h.action === 'replay' ? 'Replayed' : 'Discarded'}</TD>
                        <TD>{labelOf(h.queue)}</TD>
                        <TD>{h.tenant_name ? <span className="console-row"><CompanyAvatar name={h.tenant_name} size={20} />{h.tenant_name}</span> : 'Platform'}</TD>
                        <TD style={{ color: 'var(--ink2)' }}>{h.reason ?? '—'}</TD>
                      </TR>
                    ))}
                  </DataTable>
                </div>
              )}
            </Panel>
          </>
        )}
      </LoadState>
    </div>
  );
}
