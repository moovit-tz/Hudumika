import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { MetricCard } from '../../components/MetricCard.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Banner } from '../../components/ui/alert.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { showConfirm } from '../../lib/confirm.js';
import { useAuth } from '../../hooks/useAuth.js';
import { G, CONFORMANCE, typeLabel, useGovMeta, type Conformance } from './governanceApi.js';
import './Governance.css';

interface Summary {
  by_conformance: { conformance: Conformance; n: number }[];
  by_type: { decision_type: string; conformance: Conformance; n: number; amount: number }[];
  open_by_severity: { severity: string; n: number }[];
  rules: { status: string; n: number }[];
  by_entity: { entity_id: string | null; entity_name: string | null; conformance: Conformance; n: number }[];
}
const ORDER: Conformance[] = ['deviated', 'unverified', 'pending', 'followed', 'not_governed'];

export function GovernanceOverview() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { meta } = useGovMeta();
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [rebuilding, setRebuilding] = useState(false);
  const load = useCallback(() => { setError(''); apiFetch(`${G}/summary`).then(setS).catch(e => setError(e instanceof Error ? e.message : 'Could not load the overview.')); }, []);
  useEffect(load, [load]);

  const count = (c: Conformance) => s?.by_conformance.find(r => r.conformance === c)?.n ?? 0;
  const total = s?.by_conformance.reduce((a, r) => a + r.n, 0) ?? 0;
  const openHigh = (s?.open_by_severity ?? []).filter(r => r.severity === 'HIGH' || r.severity === 'CRITICAL').reduce((a, r) => a + r.n, 0);
  const openAll = (s?.open_by_severity ?? []).reduce((a, r) => a + r.n, 0);
  const activeRules = s?.rules.find(r => r.status === 'active')?.n ?? 0;
  const waitingRules = (s?.rules ?? []).filter(r => r.status !== 'active' && r.status !== 'retired').reduce((a, r) => a + r.n, 0);
  const judged = total - count('not_governed') - count('pending');
  const byType = useMemo(() => {
    const map = new Map<string, Record<Conformance, number>>();
    for (const r of s?.by_type ?? []) {
      const m = map.get(r.decision_type) ?? { followed: 0, deviated: 0, pending: 0, unverified: 0, not_governed: 0 };
      m[r.conformance] += r.n; map.set(r.decision_type, m);
    }
    return [...map.entries()].map(([type, m]) => ({ type, m, total: Object.values(m).reduce((a, b) => a + b, 0) })).sort((a, b) => b.m.deviated - a.m.deviated || b.total - a.total);
  }, [s]);
  const isAdmin = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'].includes(user?.role ?? '');

  async function rebuild() {
    if (!(await showConfirm('Read existing purchase orders, tenders, bills, petty cash, expenses, payroll runs, hiring requisitions and project approvals, and check each against the active rules? Records already in the register are updated, not duplicated.', { title: 'Rebuild from past records', confirmLabel: 'Rebuild' }))) return;
    setRebuilding(true);
    try {
      const r = await apiFetch(`${G}/backfill`, { method: 'POST' });
      const p = r.procurement ?? {}, f = r.finance ?? {}, h = r.people ?? {}, j = r.projects ?? {};
      const parts = [[p.finops_po, 'FinOps purchase orders'], [p.project_request, 'purchase requests'], [p.project_po, 'project purchase orders'], [f.bills, 'supplier bills'], [f.petty_withdrawals, 'petty cash withdrawals'], [f.petty_topups, 'petty cash top-ups'], [h.expenses, 'expenses'], [h.payroll_runs, 'payroll runs'], [h.requisitions, 'hiring requisitions'], [j.project_approvals, 'project approvals']]
        .filter(([n]) => Number(n) > 0).map(([n, label]) => `${n} ${label}`);
      showAlert(parts.length ? `Checked ${parts.join(', ')}.` : 'There were no past records to check.', { variant: 'success', title: 'Register rebuilt' });
      load();
    } catch (e) { showAlert(e instanceof Error ? e.message : 'Could not rebuild the register.', { variant: 'error' }); }
    finally { setRebuilding(false); }
  }

  return (
    <div className="gov-page">
      <PageHeader crumbs={[{ label: 'Custodia', to: '/complyos' }, 'Governance']} titlePlain="Governance" titleEm="overview"
        subtitle="Whether purchases, tenders, approvals and policy changes across the group followed the rules in your authority matrix."
        actions={<div className="gov-actions">
          {isAdmin && <Button variant="outline" size="sm" disabled={rebuilding} onClick={rebuild}><Icon name="refresh" size={14} />{rebuilding ? 'Rebuilding…' : 'Rebuild from past records'}</Button>}
          <Button size="sm" onClick={() => navigate('/complyos/governance/decisions')}>Open register</Button>
        </div>} />
      {error && <Banner variant="error" title="Overview unavailable">{error}</Banner>}
      {s && activeRules === 0 && (
        <Banner variant="warning" title="No active rules yet">
          Until a rule is active, decisions are recorded but show as “No rule”. {waitingRules ? `${waitingRules} rule${waitingRules === 1 ? ' is' : 's are'} drafted or awaiting approval.` : ''} <Link className="gov-link" to="/complyos/governance/rules">Set up the authority matrix</Link>
        </Banner>
      )}
      <div className="gov-metrics">
        <MetricCard title="Decisions recorded" value={total.toLocaleString()} icon="clipboardList" loading={!s && !error} sub1Label="CHECKED" sub1Value={judged.toLocaleString()} sub2Label="NO RULE" sub2Value={count('not_governed').toLocaleString()} onClick={() => navigate('/complyos/governance/decisions')} />
        <MetricCard title="Not followed" value={count('deviated').toLocaleString()} icon="alertTriangle" barHighlight="var(--red)" loading={!s && !error} sub1Label="SHARE OF CHECKED" sub1Value={judged ? `${Math.round((count('deviated') / judged) * 100)}%` : '—'} sub2Label="UNVERIFIED" sub2Value={count('unverified').toLocaleString()} onClick={() => navigate('/complyos/governance/decisions?conformance=deviated')} />
        <MetricCard title="Open issues" value={openAll.toLocaleString()} icon="flag" barHighlight="var(--gold)" loading={!s && !error} sub1Label="HIGH OR CRITICAL" sub1Value={openHigh.toLocaleString()} sub2Label="PENDING DECISIONS" sub2Value={count('pending').toLocaleString()} onClick={() => navigate('/complyos/governance/decisions?severity=HIGH')} />
        <MetricCard title="Active rules" value={activeRules.toLocaleString()} icon="shield" barHighlight="var(--green)" loading={!s && !error} sub1Label="AWAITING" sub1Value={waitingRules.toLocaleString()} sub2Label="RETIRED" sub2Value={(s?.rules.find(r => r.status === 'retired')?.n ?? 0).toLocaleString()} onClick={() => navigate('/complyos/governance/rules')} />
      </div>
      <SectionCard title="By kind of decision" collapsible={false}>
        {byType.length ? (
          <div className="gov-table-wrap"><table className="gov-table">
            <thead><tr><th>Kind</th>{ORDER.map(c => <th key={c} className="r">{CONFORMANCE[c].label}</th>)}<th className="r">Total</th></tr></thead>
            <tbody>{byType.map(({ type, m, total: t }) => (
              <tr key={type} className="gov-row-link" tabIndex={0} onClick={() => navigate(`/complyos/governance/decisions?type=${type}`)} onKeyDown={e => { if (e.key === 'Enter') navigate(`/complyos/governance/decisions?type=${type}`); }}>
                <td>{typeLabel(meta, type)}</td>
                {ORDER.map(c => <td key={c} className="r tabular-nums">{m[c] ? (c === 'deviated' ? <Badge variant="error">{m[c]}</Badge> : m[c]) : <span className="text-muted-foreground">0</span>}</td>)}
                <td className="r tabular-nums">{t}</td>
              </tr>))}
            </tbody>
          </table></div>
        ) : <p className="gov-sub">{s ? 'No decisions are in the register yet. They appear as purchases, tenders and approvals happen, or rebuild from past records.' : 'Loading…'}</p>}
      </SectionCard>
      {(s?.by_entity ?? []).some(r => r.entity_id) && (
        <SectionCard title="By entity" collapsible={false}>
          <div className="gov-table-wrap"><table className="gov-table">
            <thead><tr><th>Entity</th>{ORDER.map(c => <th key={c} className="r">{CONFORMANCE[c].label}</th>)}</tr></thead>
            <tbody>{[...new Map((s?.by_entity ?? []).map(r => [r.entity_id ?? '', r.entity_name ?? 'Group-wide'])).entries()].map(([id, name]) => (
              <tr key={id || 'group'} className="gov-row-link" tabIndex={0} onClick={() => navigate(id ? `/complyos/governance/decisions?entity=${id}` : '/complyos/governance/decisions')} onKeyDown={e => { if (e.key === 'Enter') navigate(id ? `/complyos/governance/decisions?entity=${id}` : '/complyos/governance/decisions'); }}>
                <td>{name}</td>
                {ORDER.map(c => { const v = (s?.by_entity ?? []).find(r => (r.entity_id ?? '') === id && r.conformance === c)?.n ?? 0; return <td key={c} className="r tabular-nums">{v ? (c === 'deviated' ? <Badge variant="error">{v}</Badge> : v) : <span className="text-muted-foreground">0</span>}</td>; })}
              </tr>))}
            </tbody>
          </table></div>
        </SectionCard>
      )}
      <div className="gov-quick">
        <Link to="/complyos/governance/procurement" className="gov-quick-link"><Icon name="shoppingCart" size={18} /><span><b>Procurement checks</b><span className="gov-sub">Tenders, quotes, lowest bid, split orders</span></span></Link>
        <Link to="/complyos/governance/rules" className="gov-quick-link"><Icon name="shield" size={18} /><span><b>Authority matrix</b><span className="gov-sub">Who approves what, by amount and entity</span></span></Link>
        <Link to="/complyos/governance/policy-changes" className="gov-quick-link"><Icon name="clock" size={18} /><span><b>Policy changes</b><span className="gov-sub">Before and after, with who approved</span></span></Link>
      </div>
    </div>
  );
}
