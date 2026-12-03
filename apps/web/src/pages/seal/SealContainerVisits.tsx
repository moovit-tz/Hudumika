import { useEffect, useState } from 'react';
import { Link } from '../../lib/router.js';
import { apiFetch } from '../../lib/api.js';
import { Badge } from '../../components/ui/badge.js';
import { Banner } from '../../components/ui/alert.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { CarrierLogo } from '../../components/container/CarrierLogo.js';
import { detectShippingLine } from '../../components/container/shippingLines.js';

interface VisitLot { id: string; description: string; hs_code: string | null; qty_on_hand: string; uom: string; customs_status: string }
interface Visit {
  id: string; container_size: string; seal_number: string | null;
  gate_in_at: string | null; gate_out_at: string | null; devanned_at: string | null; eir_reference: string | null;
  consignment_id: string; transport_doc_type: string; transport_doc_number: string | null; consignment_status: string;
  owner_name: string | null; yard_slot_code: string | null; inYard: boolean; lots: VisitLot[];
}
interface Interchange {
  id: string; direction: 'GATE_IN' | 'GATE_OUT'; party_name: string; condition_at_interchange: string;
  damage_notes: string | null; seal_number: string | null; vehicle_reg: string | null; reference_number: string | null; occurred_at: string;
}
interface VisitHistory {
  containerNumber: string; visits: Visit[]; interchanges: Interchange[]; depotIncluded: boolean;
  depot: { equipment_type: string; condition: string; status: string; location: string | null; owner_carrier: string | null } | null;
}

const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

function visitBadge(v: Visit) {
  if (v.gate_out_at) return <Badge variant="gray">Gated out</Badge>;
  if (v.devanned_at) return <Badge variant="success">Tallied, in yard</Badge>;
  if (v.gate_in_at) return <Badge variant="warning">In yard, laden</Badge>;
  return <Badge variant="gray">Expected</Badge>;
}

/**
 * Every visit a box has made to this tenant's SEAL facility, newest first,
 * with the lots tallied out of it and, where the tenant also runs HuduFreight,
 * the depot register entry and interchange receipts for the same number.
 */
export function SealContainerVisits({ containerNumber, currentVisitId }: { containerNumber: string; currentVisitId?: string }) {
  const [data, setData] = useState<VisitHistory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    apiFetch(`/v1/seal/containers/by-number/${encodeURIComponent(containerNumber)}/visits`)
      .then((r: VisitHistory) => { if (live) setData(r); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [containerNumber]);

  if (error) return <Banner variant="error">{error}</Banner>;
  if (!data) return <SectionLoading label="Loading visit history…" />;

  return (
    <div className="seal-visits">
      <div className="seal-visits-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <h3 className="seal-card-title">Visit history</h3>
          {detectShippingLine(containerNumber) && <CarrierLogo containerNumber={containerNumber} size={20} variant="badge" />}
        </span>
        <span className="seal-visits-sub">{data.visits.length} visit{data.visits.length === 1 ? '' : 's'} to SEAL</span>
      </div>

      {data.depot && (
        <div className="seal-visits-depot">
          <span>Depot register:</span>
          <strong>{data.depot.condition.replace('_', ' ').toLowerCase()}</strong>
          <span>· {data.depot.status.toLowerCase()}</span>
          {data.depot.owner_carrier && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              · owner <CarrierLogo carrier={data.depot.owner_carrier} containerNumber={containerNumber} size={18} /> {data.depot.owner_carrier}
            </span>
          )}
          {data.depot.location && <span>· {data.depot.location}</span>}
        </div>
      )}

      <ol className="seal-visits-list">
        {data.visits.map(v => (
          <li key={v.id} className={v.id === currentVisitId ? 'is-current' : undefined}>
            <div className="seal-visits-row">
              <div className="seal-visits-main">
                <Link to={`/seal/consignments/${v.consignment_id}`} className="seal-mono">
                  {v.transport_doc_type} {v.transport_doc_number ?? '(no number)'}
                </Link>
                <span className="seal-visits-sub">{v.owner_name ?? 'Owner not recorded'} · {v.container_size}{v.yard_slot_code ? ` · slot ${v.yard_slot_code}` : ''}</span>
              </div>
              <div className="sk-row-wrap">
                <Link className="sk-link sk-sub" to={`/seal/terminal?tab=overview&containerId=${v.id}`}>Timeline</Link>
                <Link className="sk-link sk-sub" to={`/seal/terminal?tab=surveys&containerId=${v.id}`}>Damage and repairs</Link>
                {v.id === currentVisitId && <Badge variant="info">This visit</Badge>}
                {visitBadge(v)}
              </div>
            </div>
            <dl className="seal-visits-times">
              <div><dt>Gate in</dt><dd>{when(v.gate_in_at)}</dd></div>
              <div><dt>Tallied</dt><dd>{when(v.devanned_at)}</dd></div>
              <div><dt>Gate out</dt><dd>{when(v.gate_out_at)}</dd></div>
              <div><dt>Seal</dt><dd>{v.seal_number ?? '—'}</dd></div>
            </dl>
            {v.lots.length > 0 ? (
              <ul className="seal-visits-lots">
                {v.lots.map(l => (
                  <li key={l.id}>
                    <Link to={`/seal/lots/${l.id}`}>{l.description}</Link>
                    <span className="seal-visits-sub">{Number(l.qty_on_hand).toLocaleString()} {l.uom} on hand · {l.customs_status.replace(/_/g, ' ').toLowerCase()}{l.hs_code ? ` · HS ${l.hs_code}` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : v.devanned_at ? (
              <p className="seal-visits-sub">Lots from this tally were recorded before lots kept their source container.</p>
            ) : null}
          </li>
        ))}
      </ol>

      {data.interchanges.length > 0 && (
        <>
          <h4 className="seal-visits-h4">Interchange receipts (HuduFreight)</h4>
          <ul className="seal-visits-eirs">
            {data.interchanges.map(e => (
              <li key={e.id}>
                <Badge variant={e.direction === 'GATE_IN' ? 'info' : 'gray'}>{e.direction === 'GATE_IN' ? 'In' : 'Out'}</Badge>
                <span>{when(e.occurred_at)}</span>
                <span>{e.party_name}</span>
                {e.condition_at_interchange === 'DAMAGED'
                  ? <Badge variant="error">Damaged{e.damage_notes ? `: ${e.damage_notes}` : ''}</Badge>
                  : <span className="seal-visits-sub">Good</span>}
                {e.reference_number && <span className="seal-mono">{e.reference_number}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
