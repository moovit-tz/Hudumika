import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader.js';
import { Card } from '../components/ui/card.js';
import { Badge } from '../components/ui/badge.js';
import { Banner } from '../components/ui/alert.js';
import { Button } from '../components/ui/button.js';
import { Input } from '../components/ui/input.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { FeaturedIcon } from '../components/ui/featured-icon.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { DatePicker, toDateOnlyString } from '../components/ui/date-picker.js';
import { Icon } from '../components/Icon.js';
import { apiFetch } from '../lib/api.js';
import { showAlert } from '../lib/alert.js';
import { SealPage, SealSection, SealField, SealFormGrid, SealFormActions, SealEmpty, SealNote, sealDate, sealMoney } from './seal/SealKit.js';

interface Guarantee {
  id: string; instrument_type: string; issuer: string | null; reference: string; face_value: number; currency: string;
  effective_from: string; expires_on: string; status: string; currently_at_risk: number; headroom: number;
}
const INSTRUMENTS: Record<string, string> = { bank_guarantee: 'Bank guarantee', insurance_bond: 'Insurance bond', cash: 'Cash deposit', corporate_undertaking: 'Corporate undertaking' };

/** Customs bonds that secure duty on goods held suspended. SEAL checks headroom whenever goods enter bond. */
export function SealGuarantees() {
  const [rows, setRows] = useState<Guarantee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({ reference: '', instrument: 'bank_guarantee', issuer: '', value: '', currency: 'TZS', from: new Date() as Date | undefined, to: undefined as Date | undefined });

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<Guarantee[]>('/v1/seal/guarantees').then(r => { setRows(r); setError(null); }).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!f.reference.trim() || !(Number(f.value) > 0) || !f.from || !f.to) return;
    if (f.to < f.from) { showAlert('The expiry date is before the start date.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/seal/guarantees', { method: 'POST', body: JSON.stringify({ reference: f.reference.trim(), instrumentType: f.instrument, issuer: f.issuer.trim() || null, faceValue: Number(f.value), currency: f.currency, effectiveFrom: toDateOnlyString(f.from), expiresOn: toDateOnlyString(f.to) }) });
      setF(x => ({ ...x, reference: '', issuer: '', value: '' })); setShowNew(false); load();
    } catch (err: any) { showAlert(err.message || 'The guarantee could not be added.'); } finally { setSaving(false); }
  }

  return (
    <SealPage>
      <PageHeader crumbs={['SEAL', 'Customs', 'Bonds and guarantees']} titlePlain="Bonds and" titleEm="guarantees"
        subtitle="The security behind duty-suspended goods. Receipts into bond are checked against the remaining headroom."
        actions={<Button onClick={() => setShowNew(v => !v)} aria-expanded={showNew}><Icon name="plus" size={14} /><span>Add guarantee</span></Button>} />
      {error && <Banner variant="error">{error}</Banner>}
      {showNew && (
        <SealSection title="Add a guarantee">
          <form onSubmit={create} className="sk-form">
            <SealFormGrid columns={3}>
              <SealField label="Reference" htmlFor="g-ref" required><Input id="g-ref" value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} placeholder="BG-2026-0041" /></SealField>
              <SealField label="Type" htmlFor="g-type">
                <Select value={f.instrument} onValueChange={v => setF({ ...f, instrument: v })}><SelectTrigger id="g-type" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(INSTRUMENTS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
              </SealField>
              <SealField label="Issued by" htmlFor="g-iss"><Input id="g-iss" value={f.issuer} onChange={e => setF({ ...f, issuer: e.target.value })} placeholder="Bank or insurer" /></SealField>
              <SealField label="Amount" htmlFor="g-val" required><Input id="g-val" type="number" min="0" step="any" value={f.value} onChange={e => setF({ ...f, value: e.target.value })} /></SealField>
              <SealField label="Currency" htmlFor="g-cur"><Input id="g-cur" value={f.currency} maxLength={3} onChange={e => setF({ ...f, currency: e.target.value.toUpperCase() })} /></SealField>
              <SealField label="Valid from" required><DatePicker date={f.from} onChange={d => setF({ ...f, from: d })} triggerClassName="w-full" aria-label="Valid from" /></SealField>
              <SealField label="Expires" required><DatePicker date={f.to} onChange={d => setF({ ...f, to: d })} triggerClassName="w-full" aria-label="Expires" /></SealField>
            </SealFormGrid>
            <SealFormActions><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" loading={saving} disabled={!f.reference.trim() || !(Number(f.value) > 0) || !f.to}>Add guarantee</Button></SealFormActions>
          </form>
        </SealSection>
      )}
      {loading ? <SectionLoading label="Loading guarantees…" /> : rows.length === 0 ? (
        <SealSection><SealEmpty icon="shield" title="No guarantees yet" message="Without one, receipts into bond skip the headroom check. Add the customs bond that secures your facility." action={<Button onClick={() => setShowNew(true)}>Add guarantee</Button>} /></SealSection>
      ) : (
        <div className="sk-card-grid">
          {rows.map(g => {
            const pct = g.face_value > 0 ? Math.min(100, (g.currently_at_risk / g.face_value) * 100) : 0;
            const low = g.headroom < g.face_value * 0.15;
            const days = Math.ceil((new Date(g.expires_on).getTime() - Date.now()) / 86400000);
            return (
              <Card key={g.id} className="sk-shipment-card">
                <div className="sk-row sk-between sk-top">
                  <span className="sk-row"><FeaturedIcon variant={low ? 'warning' : 'brand'} size="md"><Icon name="shield" size={16} /></FeaturedIcon>
                    <span className="sk-stack"><strong className="sk-mono">{g.reference}</strong><span className="sk-sub">{INSTRUMENTS[g.instrument_type] ?? g.instrument_type}{g.issuer ? ` · ${g.issuer}` : ''}</span></span></span>
                  <Badge variant={days < 0 ? 'error' : days <= 30 ? 'warning' : 'success'}>{days < 0 ? 'Expired' : days <= 30 ? `Expires in ${days} d` : 'Active'}</Badge>
                </div>
                <div className="sk-progress-row">
                  <span className="sk-row sk-between"><span>Duty secured</span><strong>{pct.toFixed(0)}% used</strong></span>
                  <span className={`sk-bar${low ? ' sk-bar-low' : ''}`} aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
                </div>
                <dl className="sk-mini-facts">
                  <div><dt>Amount</dt><dd>{sealMoney(g.face_value, g.currency)}</dd></div>
                  <div><dt>At stake</dt><dd>{sealMoney(g.currently_at_risk, g.currency)}</dd></div>
                  <div><dt>Headroom</dt><dd className={low ? 'sk-out-of-range' : undefined}>{sealMoney(g.headroom, g.currency)}</dd></div>
                </dl>
                <span className="sk-sub">Valid {sealDate(g.effective_from)} to {sealDate(g.expires_on)}</span>
                {low && <SealNote tone="warning">Less than 15% headroom left. New receipts into bond may be refused.</SealNote>}
              </Card>
            );
          })}
        </div>
      )}
    </SealPage>
  );
}
