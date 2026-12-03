/** FinOps ▸ Landed cost — shared types and helpers for the pages in this folder. */
export const LC_API = '/v1/finops/landed-cost';

export type LcMode = 'FCL' | 'LCL' | 'AIR' | 'COURIER';
export type Confidence = 'confirmed' | 'estimate' | 'placeholder';

export const MODE_LABEL: Record<LcMode, string> = { FCL: 'Sea, full container', LCL: 'Sea, shared container', AIR: 'Air (Swissport)', COURIER: 'Air courier' };

export const GROUP_LABEL: Record<string, string> = {
  GOODS: 'Goods value (CIF)', TRA: 'Customs duties and taxes (TRA)', TPA: 'Port charges (TPA)', ICD: 'ICD charges',
  SHIPPING_LINE: 'Shipping line', AIRPORT: 'Airport and courier charges', TBS: 'TBS', AGENT: 'Agency, transport and disbursement fee', DEPOSIT: 'Refundable deposits',
};

export const CONFIDENCE: Record<Confidence, { label: string; variant: 'success' | 'warning' | 'gray' }> = {
  confirmed: { label: 'Confirmed', variant: 'success' },
  estimate: { label: 'Estimate', variant: 'warning' },
  placeholder: { label: 'No rate yet', variant: 'gray' },
};

export const STATUS: Record<string, { label: string; variant: 'info' | 'success' | 'warning' | 'gray' | 'error' }> = {
  draft: { label: 'Draft', variant: 'gray' }, quoted: { label: 'Quoted', variant: 'info' }, accepted: { label: 'Accepted', variant: 'success' },
  proforma: { label: 'Advance requested', variant: 'warning' }, invoiced: { label: 'Invoiced', variant: 'success' },
  superseded: { label: 'Superseded', variant: 'gray' }, cancelled: { label: 'Cancelled', variant: 'error' },
};

export interface ItemForm { description: string; hs_code: string; qty: string; unit_price: string; duty_rate: string; duty_rate_status: 'confirmed' | 'unconfirmed'; origin_certificate: boolean }
export interface EstimateForm {
  customer_id: string; client_name: string; consignee_name: string; consignee_tin: string; incoterm: string; origin: string; destination: string;
  transport_doc_no: string; declaration_date: string; mode: LcMode;
  containers20: string; containers40: string; bills: string; awbs: string; cbm: string; gross_kg: string; chargeable_kg: string;
  invoice_currency: string; invoice_to_usd: string;
  freight_basis: 'none' | 'amount' | 'per_kg' | 'per_container'; freight_value: string;
  insurance_basis: 'none' | 'amount' | 'pct_of_fob' | 'pct_of_cfr'; insurance_value: string;
  dg: boolean; tbs_penalty: boolean; cpf_basis: 'FOB' | 'CIF'; vat_base_includes_cpf: boolean;
  fx_rate: string; fx_source: string; confidential: boolean; notes: string;
  include: Record<string, boolean>;
  facts: { invoice_consignee: string; transport_doc_consignee: string; supplier_name: string; payee_bank_account_name: string; supplier_invoice_type: '' | 'commercial' | 'proforma'; invoice_includes_freight: boolean; weight_is_estimate: boolean };
  items: ItemForm[];
}

export const blankItem = (): ItemForm => ({ description: '', hs_code: '', qty: '1', unit_price: '', duty_rate: '', duty_rate_status: 'unconfirmed', origin_certificate: false });

export const blankForm = (): EstimateForm => ({
  customer_id: '', client_name: '', consignee_name: '', consignee_tin: '', incoterm: '', origin: '', destination: 'Dar es Salaam',
  transport_doc_no: '', declaration_date: '', mode: 'FCL', containers20: '1', containers40: '0', bills: '1', awbs: '1', cbm: '', gross_kg: '', chargeable_kg: '',
  invoice_currency: 'USD', invoice_to_usd: '1', freight_basis: 'amount', freight_value: '', insurance_basis: 'pct_of_fob', insurance_value: '1.5',
  dg: false, tbs_penalty: false, cpf_basis: 'FOB', vat_base_includes_cpf: true, fx_rate: '', fx_source: '', confidential: false, notes: '', include: {},
  facts: { invoice_consignee: '', transport_doc_consignee: '', supplier_name: '', payee_bank_account_name: '', supplier_invoice_type: '', invoice_includes_freight: false, weight_is_estimate: false },
  items: [blankItem()],
});

const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
const str = (s: string) => (s.trim() === '' ? undefined : s.trim());

/** The form → the API's estimate input. */
export function toPayload(f: EstimateForm) {
  const containers = f.mode === 'FCL' ? [{ size: '20ft', count: Number(f.containers20 || 0) }, { size: '40ft', count: Number(f.containers40 || 0) }].filter(c => c.count > 0) : undefined;
  const fv = num(f.freight_value);
  const iv = num(f.insurance_value);
  return {
    customer_id: f.customer_id || null, client_name: str(f.client_name), consignee_name: str(f.consignee_name), consignee_tin: str(f.consignee_tin),
    incoterm: str(f.incoterm), origin: str(f.origin), destination: str(f.destination), transport_doc_no: str(f.transport_doc_no),
    declaration_date: f.declaration_date || null, mode: f.mode,
    shipment: {
      containers, bills: num(f.bills), awbs: num(f.awbs), cbm: num(f.cbm) ?? null, gross_kg: num(f.gross_kg) ?? null, chargeable_kg: num(f.chargeable_kg) ?? null,
      invoice_currency: f.invoice_currency || 'USD', invoice_to_usd: num(f.invoice_to_usd) ?? 1, dg: f.dg,
      freight: f.freight_basis === 'none' ? { basis: 'none' } : f.freight_basis === 'amount' ? { basis: 'amount', amount: fv ?? 0 } : { basis: f.freight_basis, rate: fv ?? 0 },
      insurance: f.insurance_basis === 'none' ? { basis: 'none' } : f.insurance_basis === 'amount' ? { basis: 'amount', amount: iv ?? 0 } : { basis: f.insurance_basis, rate: iv ?? 0 },
    },
    items: f.items.filter(i => i.description.trim() || i.hs_code.trim()).map(i => ({
      description: i.description.trim(), hs_code: i.hs_code.trim(), qty: Number(i.qty || 0), unit_price: Number(i.unit_price || 0),
      duty_rate: num(i.duty_rate), duty_rate_status: i.duty_rate_status, origin_certificate: i.origin_certificate,
    })),
    tax: { cpf_basis: f.cpf_basis, vat_base_includes_cpf: f.vat_base_includes_cpf, tbs_penalty: f.tbs_penalty },
    switches: { include: f.include },
    fx_rate: num(f.fx_rate), fx_source: str(f.fx_source),
    document_facts: {
      invoice_consignee: str(f.facts.invoice_consignee) ?? null, transport_doc_consignee: str(f.facts.transport_doc_consignee) ?? null,
      supplier_name: str(f.facts.supplier_name) ?? null, payee_bank_account_name: str(f.facts.payee_bank_account_name) ?? null,
      supplier_invoice_type: f.facts.supplier_invoice_type || null, invoice_includes_freight: f.facts.invoice_includes_freight, weight_is_estimate: f.facts.weight_is_estimate,
    },
    confidential: f.confidential, notes: str(f.notes),
  };
}

/** A saved estimate's input → the form (for a revision). */
export function fromInput(i: any): EstimateForm {
  const f = blankForm();
  const s = i.shipment ?? {};
  const c20 = (s.containers ?? []).find((c: any) => c.size === '20ft')?.count ?? 0;
  const c40 = (s.containers ?? []).find((c: any) => c.size === '40ft')?.count ?? 0;
  const sv = (v: unknown) => (v == null ? '' : String(v));
  return {
    ...f,
    customer_id: i.customer_id ?? '', client_name: i.client_name ?? '', consignee_name: i.consignee_name ?? '', consignee_tin: i.consignee_tin ?? '',
    incoterm: i.incoterm ?? '', origin: i.origin ?? '', destination: i.destination ?? '', transport_doc_no: i.transport_doc_no ?? '',
    declaration_date: i.declaration_date ?? '', mode: i.mode ?? 'FCL', containers20: String(c20), containers40: String(c40),
    bills: sv(s.bills ?? 1), awbs: sv(s.awbs ?? 1), cbm: sv(s.cbm), gross_kg: sv(s.gross_kg), chargeable_kg: sv(s.chargeable_kg),
    invoice_currency: s.invoice_currency ?? 'USD', invoice_to_usd: sv(s.invoice_to_usd ?? 1),
    freight_basis: s.freight?.basis ?? 'none', freight_value: sv(s.freight?.basis === 'amount' ? s.freight?.amount : s.freight?.rate),
    insurance_basis: s.insurance?.basis ?? 'none', insurance_value: sv(s.insurance?.basis === 'amount' ? s.insurance?.amount : s.insurance?.rate),
    dg: !!s.dg, tbs_penalty: !!i.tax?.tbs_penalty, cpf_basis: i.tax?.cpf_basis ?? 'FOB', vat_base_includes_cpf: i.tax?.vat_base_includes_cpf ?? true,
    fx_rate: sv(i.fx_rate), fx_source: i.fx_source ?? '', confidential: !!i.confidential, notes: i.notes ?? '',
    include: i.switches?.include ?? {},
    facts: { ...f.facts, ...Object.fromEntries(Object.entries(i.document_facts ?? {}).map(([k, v]) => [k, v ?? (typeof (f.facts as any)[k] === 'boolean' ? false : '')])) } as EstimateForm['facts'],
    items: (i.items ?? []).map((x: any) => ({ description: x.description, hs_code: x.hs_code, qty: String(x.qty), unit_price: String(x.unit_price), duty_rate: String(x.duty_rate), duty_rate_status: x.duty_rate_status, origin_certificate: !!x.origin_certificate })),
  };
}

export const usd = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? '—' : `USD ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const tzs = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? '—' : `TZS ${Math.round(Number(n)).toLocaleString('en-US')}`;
export const fmtDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
