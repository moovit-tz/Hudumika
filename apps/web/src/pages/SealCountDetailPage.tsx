import { useEffect, useState } from 'react';
import { Link, useParams } from '../lib/router.js';
import type { SealCountDetail } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { FltMetricsRow as MetricsRow } from '../components/fleetora/FleetoraKit.js';
import { Button } from '../components/ui/button.js';
import { Badge } from '../components/ui/badge.js';
import { Input } from '../components/ui/input.js';
import { Banner } from '../components/ui/alert.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { apiFetch } from '../lib/api.js';
import { showConfirm } from '../lib/confirm.js';
import { COUNT_STATUS } from './SealAdjustments.js';
import { SealPage, SealSection, SealEmpty, SealNote, SealQty, sealDate } from './seal/SealKit.js';

const STEPS = ['Count', 'Review differences', 'Post'];

/** Count each lot, review where the count differs from the ledger, then post the adjustments. */
export function SealCountDetailPage() {
  const { id } = useParams();
  const [count, setCount] = useState<SealCountDetail | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [stage, setStage] = useState(0);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<SealCountDetail>(`/v1/seal/cycle-counts/${id}`).then(data => {
      if (!active) return;
      setCount(data);
      setValues(Object.fromEntries(data.lines.map(l => [l.id, l.countedQty == null ? '' : String(l.countedQty)])));
      setError(null);
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, version]);

  async function act(action: 'save' | 'reconcile' | 'cancel') {
    if (!count) return;
    if (action === 'cancel' && !await showConfirm('Cancel this count? Counted quantities are discarded and nothing is posted.', { title: 'Cancel count', confirmLabel: 'Cancel count', variant: 'danger' })) return;
    if (action === 'reconcile' && !await showConfirm('Post the adjustments? Each difference is written to the movement ledger and cannot be edited afterwards.', { title: 'Post adjustments', confirmLabel: 'Post adjustments' })) return;
    setBusy(action); setError(null);
    try {
      if (action === 'save') {
        const bad = count.lines.find(l => { const v = values[l.id]; return v == null || v.trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0; });
        if (bad) throw new Error(`Enter a counted quantity of zero or more for ${bad.description}.`);
        for (const l of count.lines) await apiFetch(`/v1/seal/cycle-counts/${id}/lines/${l.id}`, { method: 'PATCH', body: JSON.stringify({ countedQty: Number(values[l.id]) }) });
        setStage(1);
      } else {
        await apiFetch(`/v1/seal/cycle-counts/${id}/${action}`, { method: 'POST' });
      }
      setVersion(v => v + 1);
    } catch (e) { setError(e instanceof Error ? e.message : 'The count could not be updated.'); } finally { setBusy(null); }
  }

  const closed = !!count && ['CLOSED', 'CANCELLED'].includes(count.status);
  const current = closed ? 2 : stage;
  const lines = count?.lines ?? [];
  const entered = lines.filter(l => (values[l.id] ?? '').trim() !== '').length;
  const diffs = lines.filter(l => (l.varianceQty ?? 0) !== 0);
  const st = count ? COUNT_STATUS[count.status] : null;

  return (
    <SealPage>
      <PageHeader crumbs={[{ label: 'SEAL', to: '/seal' }, { label: 'Stock counts', to: '/seal/adjustments' }, count?.count_ref ?? 'Count']}
        titlePlain="Stock" titleEm="count" backTo="/seal/adjustments" backLabel="Stock counts"
        subtitle={count ? <>{count.count_ref} · started {sealDate(count.initiated_at)}{count.closed_at ? ` · finished ${sealDate(count.closed_at)}` : ''}{count.notes ? ` · ${count.notes}` : ''}</> : undefined}
        actions={st && <Badge variant={st.tone}>{st.label}</Badge>} />
      {error && <Banner variant="error">{error}</Banner>}
      {loading && !count ? <SectionLoading label="Loading count…" /> : count && <>
        <MetricsRow cards={[
          { title: 'Lots to count', value: String(lines.length), icon: 'package' },
          { title: 'Counted', value: `${closed || stage > 0 ? lines.filter(l => l.countedQty != null).length : entered} of ${lines.length}`, icon: 'clipboardList', emphasis: 'primary' },
          { title: 'Differences', value: String(diffs.length), icon: 'alertTriangle', comparisonLabel: stage === 0 && !closed ? 'Known after you save the counts' : 'Lots where the count differs' },
        ]} />
        {closed && <SealNote tone={count.status === 'CLOSED' ? 'success' : 'warning'}>{count.status === 'CLOSED' ? 'Posted. Every difference was written to the movement ledger.' : 'This count was cancelled. Nothing was posted.'}</SealNote>}
        <SealSection title={STEPS[current]} flush
          description={current === 0 ? 'Enter what you physically find for each lot.' : current === 1 ? 'Check the differences before posting them.' : 'The recorded and counted quantities for each lot.'}
          actions={<ol className="sk-steps" aria-label="Steps">{STEPS.map((s, i) => <li key={s} data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>{s}</li>)}</ol>}>
          {lines.length === 0 ? <SealEmpty icon="package" title="No lots in this count" message="The facility had no active lots when the count started." compact /> : (
            <div className="sk-scroll">
              <table className="settings-table sk-count-table">
                <thead><tr><th>Lot</th><th className="sk-num">On the ledger</th><th className="sk-num">Counted</th><th className="sk-num">Difference</th></tr></thead>
                <tbody>
                  {lines.map(l => (
                    <tr key={l.id} data-diff={(l.varianceQty ?? 0) !== 0 ? 'true' : undefined}>
                      <td><Link className="sk-link" to={`/seal/lots/${l.lotId}`}>{l.description}</Link></td>
                      <td className="sk-num"><SealQty value={l.systemQty} uom={l.uom} /></td>
                      <td className="sk-num">
                        {current === 0
                          ? <Input className="sk-count-input" aria-label={`Counted quantity for ${l.description}`} type="number" min="0" step="any" inputMode="decimal" value={values[l.id] ?? ''} onChange={e => setValues(v => ({ ...v, [l.id]: e.target.value }))} />
                          : l.countedQty != null ? <SealQty value={l.countedQty} uom={l.uom} strong /> : <span className="sk-muted">Not counted</span>}
                      </td>
                      <td className="sk-num">{l.varianceQty == null ? <span className="sk-muted">—</span> : l.varianceQty === 0 ? <span className="sk-muted">None</span>
                        : <Badge variant={l.varianceQty > 0 ? 'info' : 'warning'}>{l.varianceQty > 0 ? '+' : ''}{l.varianceQty.toLocaleString()} {l.uom}</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!closed && (
            <div className="sk-section-body sk-footer-bar">
              <Button variant="outline" disabled={!!busy} loading={busy === 'cancel'} onClick={() => act('cancel')}>Cancel count</Button>
              <div className="sk-row-wrap">
                {stage > 0 && <Button variant="outline" disabled={!!busy} onClick={() => setStage(0)}>Edit counts</Button>}
                <Button loading={busy === 'save' || busy === 'reconcile'} disabled={!lines.length || (!!busy && busy !== 'save' && busy !== 'reconcile')} onClick={() => act(stage === 0 ? 'save' : 'reconcile')}>
                  {stage === 0 ? 'Save counts and review' : `Post ${diffs.length} adjustment${diffs.length === 1 ? '' : 's'}`}
                </Button>
              </div>
            </div>
          )}
        </SealSection>
      </>}
    </SealPage>
  );
}
