import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../lib/api.js';
import { SectionCard } from './SectionCard.js';
import { PersonAvatar } from './PersonAvatar.js';
import { Icon } from './Icon.js';
import { Button } from './ui/button.js';
import { Textarea } from './ui/textarea.js';
import { Label } from './ui/label.js';

/** GET /v1/purchase-orders/:id/governance */
interface PoGovernance {
  governed: boolean;
  decision_id?: string;
  decision_number?: string;
  status?: 'pending' | 'approved' | 'rejected' | 'executed' | 'cancelled';
  blocked?: boolean;
  still_needed?: string[];
  can_sign?: string[];
  already_signed?: boolean;
  is_requester?: boolean;
  approvals?: { id: string; user_id: string | null; user_name: string | null; step_label: string | null; decision: string; comment: string | null; decided_at: string }[];
  deviations?: { id: string; code: string; severity: string; summary: string }[];
}

const fmt = (d: string) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * The approvals the authority matrix requires for this order, signed right
 * here on the order. Renders nothing when no rule governs the order.
 * `refreshKey` lets the page reload it after a send attempt was held.
 */
export function PurchaseOrderGovernance({ poId, refreshKey = 0, onChange }: { poId: string; refreshKey?: number; onChange?: () => void }) {
  const [g, setG] = useState<PoGovernance | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'' | 'approve' | 'reject'>('');
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    apiFetch(`/v1/purchase-orders/${poId}/governance`).then(setG).catch(() => setG(null));
  }, [poId]);
  useEffect(load, [load, refreshKey]);

  async function act(action: 'approve' | 'reject') {
    if (action === 'reject' && !comment.trim()) { setErr('Say why the order is rejected.'); return; }
    setBusy(action); setErr('');
    try {
      await apiFetch(`/v1/purchase-orders/${poId}/governance/${action}`, { method: 'POST', body: JSON.stringify({ comment: comment.trim() || undefined }) });
      setComment(''); load(); onChange?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work.'); }
    finally { setBusy(''); }
  }

  if (!g?.governed) return null;
  const pending = g.status === 'pending';
  const ready = pending && !g.blocked;
  const title = g.status === 'rejected' ? 'Approval: rejected' : ready ? 'Approval: ready to send' : pending ? 'Approval needed before sending' : 'Approval';
  const canSign = pending && (g.can_sign?.length ?? 0) > 0;

  return (
    <SectionCard title={title} collapsible={false}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
        <p style={{ margin: 0, color: 'var(--ink2)' }}>
          The authority matrix governs this order ({g.decision_number}).{' '}
          {ready ? 'Every approval it needs is in place.' : pending ? 'It stays in Draft until the approvals below are in.' : null}
        </p>

        {pending && (g.still_needed?.length ?? 0) > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontWeight: 700, color: 'var(--ink)' }}>Still needed</span>
            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--ink2)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {g.still_needed!.map(r => <li key={r}>{r}</li>)}
            </ul>
          </div>
        )}

        {(g.approvals?.length ?? 0) > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontWeight: 700, color: 'var(--ink)' }}>Signed</span>
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {g.approvals!.map(a => (
                <li key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <PersonAvatar userId={a.user_id} name={a.user_name ?? 'Approver'} size={26} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: 'var(--ink)' }}>
                      <strong>{a.user_name ?? 'Approver'}</strong> {a.decision === 'rejected' ? 'rejected' : 'approved'}{a.step_label ? ` as ${a.step_label}` : ''}
                    </div>
                    <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{fmt(a.decided_at)}{a.comment ? ` · “${a.comment}”` : ''}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {canSign && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            <span style={{ color: 'var(--ink2)' }}>You can sign as: {g.can_sign!.join(', ')}.</span>
            <Label htmlFor={`po-gov-comment-${poId}`}>Comment</Label>
            <Textarea id={`po-gov-comment-${poId}`} rows={2} value={comment} onChange={e => setComment(e.target.value)} placeholder="Optional when approving; required to reject" />
            {err && <p role="alert" className="text-sm text-destructive" style={{ margin: 0 }}>{err}</p>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => act('reject')}>{busy === 'reject' ? 'Rejecting…' : 'Reject'}</Button>
              <Button type="button" size="sm" disabled={!!busy} onClick={() => act('approve')}><Icon name="checkCircle" size={14} />{busy === 'approve' ? 'Approving…' : 'Approve'}</Button>
            </div>
          </div>
        )}
        {pending && !canSign && g.is_requester && <p style={{ margin: 0, color: 'var(--ink3)' }}>You raised this order, so someone else has to approve it.</p>}
        {pending && !canSign && g.already_signed && <p style={{ margin: 0, color: 'var(--ink3)' }}>You have signed. Waiting for the others.</p>}

        <Link to={`/complyos/governance/decisions/${g.decision_id}`} style={{ color: 'var(--teal)', fontSize: 12, alignSelf: 'flex-start' }}>
          Open {g.decision_number} in the decision register
        </Link>
      </div>
    </SectionCard>
  );
}
