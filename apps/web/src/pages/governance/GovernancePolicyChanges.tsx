import { useCallback, useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { apiFetch } from '../../lib/api.js';
import { G, CONFORMANCE, fmtDateTime, entityLabel, useGovMeta, type PolicyChange } from './governanceApi.js';
import { PolicyDiff } from './GovernanceDecisions.js';
import './Governance.css';

const AREA: Record<string, string> = { authority_matrix: 'Authority matrix', settings: 'Workspace settings', retention: 'Data retention', ap_approvals: 'Bill approval tiers', zentra_policies: 'Access policies' };

/** Append-only log of policy changes, each with its before and after values and the decision that approved it. */
export function GovernancePolicyChanges() {
  const { meta } = useGovMeta();
  const [rows, setRows] = useState<PolicyChange[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { apiFetch(`${G}/policy-changes`).then(setRows).catch(e => setError(e instanceof Error ? e.message : 'Could not load policy changes.')); }, []);
  useEffect(load, [load]);
  return (
    <div className="gov-page">
      <PageHeader crumbs={[{ label: 'Custodia', to: '/complyos' }, { label: 'Governance', to: '/complyos/governance' }, 'Policy changes']} titlePlain="Policy" titleEm="changes"
        subtitle="Every change to a governed policy, with what it was before, what it became, who made it and the decision that approved it. Entries can't be edited or deleted." />
      {error && <Banner variant="error">{error}</Banner>}
      {rows && !rows.length && <p className="gov-sub">No policy changes yet. Activating or retiring a rule in the authority matrix is recorded here.</p>}
      {!rows && !error && <div className="gov-skeleton" aria-busy="true" />}
      <ol className="gov-changes">
        {(rows ?? []).map(c => (
          <li key={c.id}>
            <SectionCard title={`${AREA[c.area] ?? c.area} · ${c.key}`} collapsible={false}
              action={c.decision_number && c.conformance ? <Link to={`/complyos/governance/decisions/${c.approval_decision_id}`} className="gov-link"><Badge variant={CONFORMANCE[c.conformance].variant}>{c.decision_number} · {CONFORMANCE[c.conformance].label}</Badge></Link> : <Badge variant="gray">No approval decision</Badge>}>
              <p className="gov-sub gov-person">{c.changed_by_name ? <><PersonAvatar userId={c.changed_by ?? undefined} name={c.changed_by_name} size={22} />{c.changed_by_name}</> : 'System'} · {fmtDateTime(c.created_at)} · {entityLabel(meta, c.entity_id)}</p>
              <PolicyDiff before={c.before_value} after={c.after_value} />
            </SectionCard>
          </li>
        ))}
      </ol>
    </div>
  );
}
