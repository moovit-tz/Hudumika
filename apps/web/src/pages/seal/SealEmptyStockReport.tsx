import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/button.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../../components/ui/date-picker.js';
import { CarrierLogo } from '../../components/container/CarrierLogo.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import { SealSection, SealEmpty, SealNote, sealDate } from './SealKit.js';

interface Line { ownerId: string; line: string; size: string; opening: number; in: number; out: number; closing: number; inYard: string[] }
interface Report { facility: string; day: string; lines: Line[]; totals: { opening: number; in: number; out: number; closing: number } }
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Daily empty-container stock per shipping line and size, the report an ECD
 * owes each line's agent (TZ Dry Port Regulations 2016 reg 7(b)(vi);
 * KE Maritime Service Provider Regulations 2011, First Schedule para 5(f)).
 */
export function SealEmptyStockReport({ compartmentId }: { compartmentId: string }) {
  const [day, setDay] = useState(today());
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReport(null); setError(null);
    apiFetch<Report>(`/v1/seal/compartments/${compartmentId}/empty-stock-report?date=${day}`).then(setReport).catch(e => setError(e.message));
  }, [compartmentId, day]);

  async function copy(l: Line) {
    if (!report) return;
    const text = [`Empty container stock, ${report.facility}, ${report.day}`, `Line: ${l.line}, ${l.size}`, `Opening ${l.opening}, in ${l.in}, out ${l.out}, closing ${l.closing}`, l.inYard.length ? `In yard: ${l.inYard.join(', ')}` : 'None in yard'].join('\n');
    try { await navigator.clipboard.writeText(text); showAlert('Copied. Paste it into your message to the line’s agent.', { variant: 'success' }); } catch { showAlert(text); }
  }

  return (
    <SealSection title="Empty container stock" flush description="Stock per shipping line for the day, as reported to each line's agent."
      actions={<div className="sk-date"><DatePicker date={parseDateOnly(day)} onChange={x => setDay(toDateOnlyString(x) || today())} triggerClassName="w-full" aria-label="Report date" /></div>}>
      {error ? <div className="sk-section-body"><SealNote tone="error">{error}</SealNote></div> : !report ? <SectionLoading label="Counting empties…" /> : report.lines.length === 0 ? (
        <SealEmpty icon="container" title="No empties moved" message={`No empty containers were in the depot or moved on ${sealDate(report.day)}.`} compact />
      ) : (
        <div className="sk-scroll">
          <table className="settings-table">
            <thead><tr><th>Line</th><th>Size</th><th className="sk-num">Opening</th><th className="sk-num">In</th><th className="sk-num">Out</th><th className="sk-num">Closing</th><th><span className="sr-only">Copy</span></th></tr></thead>
            <tbody>
              {report.lines.map(l => (
                <tr key={`${l.ownerId}-${l.size}`}>
                  <td><span className="sk-row"><CarrierLogo carrier={l.line} size={22} />{l.line}</span></td>
                  <td className="sk-mono">{l.size}</td>
                  <td className="sk-num">{l.opening}</td><td className="sk-num">{l.in}</td><td className="sk-num">{l.out}</td><td className="sk-num"><strong>{l.closing}</strong></td>
                  <td className="sk-num"><Button variant="ghost" size="sm" onClick={() => copy(l)}><Icon name="copy" size={14} /><span>Copy</span></Button></td>
                </tr>
              ))}
              <tr><td colSpan={2}><strong>All lines</strong></td><td className="sk-num"><strong>{report.totals.opening}</strong></td><td className="sk-num"><strong>{report.totals.in}</strong></td><td className="sk-num"><strong>{report.totals.out}</strong></td><td className="sk-num"><strong>{report.totals.closing}</strong></td><td /></tr>
            </tbody>
          </table>
        </div>
      )}
    </SealSection>
  );
}
