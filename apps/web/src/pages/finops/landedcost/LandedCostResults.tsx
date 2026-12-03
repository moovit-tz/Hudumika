import { Badge } from '../../../components/ui/badge.js';
import { Button } from '../../../components/ui/button.js';
import { SectionCard } from '../../../components/SectionCard.js';
import { CONFIDENCE, GROUP_LABEL, usd, tzs, type Confidence } from './landedCostApi.js';

export interface ResultLine {
  id?: string; group?: string; charge_group?: string; code: string; label: string; basis: string; amount_usd: number; amount_tzs: number;
  confidence: Confidence; source?: string | null; assumption?: string | null; assumption_note?: string | null; line_class: string;
  actual_amount_usd?: number | null; actual_reference?: string | null;
}
export interface ResultTotals {
  fob_usd: number; cif_usd: number; tra_usd: number; third_party_usd: number; agent_usd: number; deposits_usd: number;
  landed_cost_usd: number; landed_cost_tzs: number; paid_to_agent_usd: number; cash_upfront_usd: number; uplift_on_fob: number;
  vat_recoverable_usd: number; chargeable_kg: number | null; sections: Record<string, number>;
}
export interface ResultItem { description: string; hs_code: string; qty: number; duty_rate: number; duty_rate_status: string; landed_unit_usd: number; landed_total_usd: number }
export interface Sensitivity { duty_rate: number; landed_cost_usd: number }

/** The estimate's figures, grouped by section, with each line's basis and how sure it is. */
export function LandedCostResults({ lines, totals, items, sensitivity, fxRate }: {
  lines: ResultLine[]; totals: ResultTotals; items: ResultItem[]; sensitivity: Sensitivity[]; fxRate: number;
}) {
  const groups: string[] = [];
  for (const l of lines) { const g = l.group ?? l.charge_group ?? ''; if (!groups.includes(g)) groups.push(g); }
  return (
    <div className="lc-results">
      <div className="lc-headline">
        <div className="lc-stat lc-stat--accent"><span className="lc-stat-label">Total landed cost</span><span className="lc-stat-value">{usd(totals.landed_cost_usd)}</span><span className="lc-sub">{tzs(totals.landed_cost_tzs)} at {fxRate.toLocaleString('en-US')}</span></div>
        <div className="lc-stat"><span className="lc-stat-label">Paid to the clearing agent</span><span className="lc-stat-value">{usd(totals.paid_to_agent_usd)}</span><span className="lc-sub">Everything except goods, freight and insurance</span></div>
        <div className="lc-stat"><span className="lc-stat-label">Cash needed upfront</span><span className="lc-stat-value">{usd(totals.cash_upfront_usd)}</span><span className="lc-sub">{totals.deposits_usd ? `Includes ${usd(totals.deposits_usd)} refundable deposits` : 'No deposits'}</span></div>
        <div className="lc-stat"><span className="lc-stat-label">On top of FOB</span><span className="lc-stat-value">{(totals.uplift_on_fob * 100).toFixed(1)}%</span><span className="lc-sub">VAT recoverable: {usd(totals.vat_recoverable_usd)}</span></div>
      </div>

      <SectionCard title="Breakdown" collapsible={false}>
        <div className="lc-table-wrap">
          <table className="lc-table">
            <thead><tr><th scope="col">Charge</th><th scope="col">Basis</th><th scope="col" className="r">USD</th><th scope="col" className="r">TZS</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {groups.map(g => {
                const gl = lines.filter(l => (l.group ?? l.charge_group) === g);
                const sum = gl.reduce((s, l) => s + Number(l.amount_usd), 0);
                return [
                  <tr key={`${g}-h`} className="lc-group"><td colSpan={5}>{GROUP_LABEL[g] ?? g}</td></tr>,
                  ...gl.map(l => (
                    <tr key={l.id ?? `${g}-${l.code}`}>
                      <td><div className="lc-cell"><span>{l.label}</span>{(l.assumption ?? l.assumption_note) && <span className="lc-sub">{l.assumption ?? l.assumption_note}</span>}</div></td>
                      <td><div className="lc-cell"><span>{l.basis}</span>{l.source && <span className="lc-sub">{l.source}</span>}</div></td>
                      <td className="r lc-num">{Number(l.amount_usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td className="r lc-num">{Math.round(Number(l.amount_tzs)).toLocaleString('en-US')}</td>
                      <td><Badge variant={CONFIDENCE[l.confidence]?.variant ?? 'gray'}>{CONFIDENCE[l.confidence]?.label ?? l.confidence}</Badge></td>
                    </tr>
                  )),
                  <tr key={`${g}-t`} className="lc-total"><td colSpan={2}>Total {(GROUP_LABEL[g] ?? g).toLowerCase()}</td><td className="r lc-num">{sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td className="r lc-num">{Math.round(sum * fxRate).toLocaleString('en-US')}</td><td /></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Per line" collapsible={false}>
        <div className="lc-table-wrap">
          <table className="lc-table">
            <thead><tr><th scope="col">Item</th><th scope="col">HS code</th><th scope="col" className="r">Qty</th><th scope="col" className="r">Duty</th><th scope="col" className="r">Landed per unit</th><th scope="col" className="r">Landed total</th></tr></thead>
            <tbody>{items.map((i, k) => (
              <tr key={k}>
                <td>{i.description}</td><td className="lc-num">{i.hs_code}</td><td className="r lc-num">{i.qty}</td>
                <td className="r"><span className="lc-num">{i.duty_rate}%</span>{i.duty_rate_status !== 'confirmed' && <span className="lc-sub">unconfirmed</span>}</td>
                <td className="r lc-num">{usd(i.landed_unit_usd)}</td><td className="r lc-num">{usd(i.landed_total_usd)}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
        <p className="lc-sub">Freight, insurance and every charge are shared across the lines by their share of FOB.</p>
      </SectionCard>

      {sensitivity.length > 0 && (
        <SectionCard title="If TRA assesses a different duty rate" collapsible={false}>
          <p className="lc-sub">The unconfirmed lines at each rate. Confirm the rate in TANCIS before the final invoice.</p>
          <div className="lc-headline">
            {sensitivity.map(s => <div key={s.duty_rate} className="lc-stat"><span className="lc-stat-label">At {s.duty_rate}% duty</span><span className="lc-stat-value">{usd(s.landed_cost_usd)}</span></div>)}
          </div>
        </SectionCard>
      )}
    </div>
  );
}

export function CheckList({ checks, onResolve }: { checks: { id?: string; code: string; severity: string; message: string; resolved?: boolean; resolution?: string | null }[]; onResolve?: (id: string) => void }) {
  if (!checks.length) return <p className="lc-sub">No document problems found.</p>;
  return (
    <ul className="lc-checklist">
      {checks.map((c, i) => (
        <li key={c.id ?? `${c.code}-${i}`} className={`lc-sev-${c.severity}${c.resolved ? ' lc-resolved' : ''}`}>
          <div className="lc-check-body">
            <span>{c.message}</span>
            {c.resolved && c.resolution && <span className="lc-sub">Resolved: {c.resolution}</span>}
            {!c.resolved && onResolve && c.id && c.code !== 'DUTY_UNCONFIRMED' && (
              <span><Button type="button" variant="link" size="xs" onClick={() => onResolve(c.id!)}>Mark as resolved</Button></span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
