/**
 * FinOps landed cost engine — a pure function, no database, no clock, no network.
 *
 *   estimate = calculate({ shipment, items, rateItems, tax, switches, fx })
 *
 * Method (docs/landed-cost/workflow.md, "Lessons the feature must keep"):
 *   - every charge is a rate × a basis from a rate card item or a tax setting,
 *     never a typed amount;
 *   - a third-party invoice is a rate source (rate-cards derive tool), never a
 *     line copied across;
 *   - every output line carries its basis text, source and confidence;
 *   - confirmed / estimate / placeholder stay distinct all the way to the PDF.
 *
 * Money is USD at full precision; TZS is USD × fx. Nothing is rounded here —
 * rounding happens on display and on invoice lines. The golden tests
 * (tests/landed-cost-golden.test.ts) hold this to the reviewed workbooks to
 * the cent.
 *
 * TRA taxes per invoice line come from ./tax.ts, the same function ClearOS's
 * calculators use.
 */
import { assessLineTaxes } from './tax.js';

export type LcMode = 'FCL' | 'LCL' | 'AIR' | 'COURIER';
export type LcContainerSize = '20ft' | '40ft';
export type LcChargeGroup = 'TPA' | 'ICD' | 'SHIPPING_LINE' | 'AIRPORT' | 'TBS' | 'AGENT' | 'DEPOSIT';
export type LcGroup = 'GOODS' | 'TRA' | LcChargeGroup;
export type LcUnit = 'per_awb' | 'per_bl' | 'per_kg' | 'per_cbm' | 'per_mt' | 'per_container' | 'per_consignment' | 'pct';
export type LcPctBasis = 'CIF' | 'FOB' | 'CUSTOMS_TAXES' | 'DISBURSED';
export type LcConfidence = 'confirmed' | 'estimate' | 'placeholder';
export type LcLineClass = 'goods' | 'statutory' | 'third_party' | 'agent_revenue' | 'deposit';

export const LC_GROUP_LABELS: Record<LcGroup, string> = {
  GOODS: 'Goods value (CIF)',
  TRA: 'Customs duties and taxes (TRA)',
  TPA: 'Port charges (TPA)',
  ICD: 'ICD charges',
  SHIPPING_LINE: 'Shipping line',
  AIRPORT: 'Airport and courier charges',
  TBS: 'TBS',
  AGENT: 'Agency, transport and disbursement fee',
  DEPOSIT: 'Refundable deposits',
};

const CLASS_BY_GROUP: Record<LcChargeGroup, LcLineClass> = {
  TPA: 'third_party', ICD: 'third_party', SHIPPING_LINE: 'third_party', AIRPORT: 'third_party',
  TBS: 'third_party', AGENT: 'agent_revenue', DEPOSIT: 'deposit',
};

/** One priced charge from a rate card. */
export interface LcRateItem {
  code: string;
  label: string;
  group: LcChargeGroup;
  unit: LcUnit;
  /** Per unit, in `currency` (or a percentage when unit is 'pct'). For per_container this is the 20ft rate. */
  rate: number;
  /** 40ft rate when it differs from `rate`; null/undefined uses `rate`. */
  rate_40ft?: number | null;
  currency: string;
  /** The provider bills `rate × billing_fx` TZS (Swissport bills USD tariffs at TZS 2,750). */
  billing_fx?: number | null;
  pct_basis?: LcPctBasis | null;
  minimum?: number | null;
  vat_applies: boolean;
  modes: LcMode[];
  /** Only charged when the shipment is dangerous goods. */
  dg_only?: boolean;
  /** 'base' is charged unless switched off; 'if_applicable' only when switched on. */
  include: 'base' | 'if_applicable';
  confidence: LcConfidence;
  source: string;
  assumption?: string | null;
  provider?: string | null;
}

export interface LcItemInput {
  description: string;
  hs_code: string;
  qty: number;
  /** In the shipment's invoice currency. */
  unit_price: number;
  /** Percentage. */
  duty_rate: number;
  duty_rate_status: 'confirmed' | 'unconfirmed';
  excise_rate?: number;
  origin_certificate?: boolean;
}

export interface LcPackage { count: number; gross_kg: number; l_cm: number; w_cm: number; h_cm: number }

export interface LcShipmentInput {
  mode: LcMode;
  declaration_date?: string | null;
  containers?: { size: LcContainerSize; count: number }[];
  bills?: number;
  awbs?: number;
  cbm?: number | null;
  gross_kg?: number | null;
  packages?: LcPackage[];
  /** Overrides the computed chargeable weight (e.g. from the AWB). */
  chargeable_kg?: number | null;
  invoice_currency?: string;
  /** USD per one unit of the invoice currency (AUD 0.71). 1 for a USD invoice. */
  invoice_to_usd?: number;
  /** USD. */
  freight: { basis: 'none' | 'amount' | 'per_kg' | 'per_container'; amount?: number; rate?: number };
  insurance: { basis: 'none' | 'amount' | 'pct_of_fob' | 'pct_of_cfr'; amount?: number; rate?: number };
  dg?: boolean;
}

export interface LcTaxSettings {
  rdl_rate: number;
  cpf_rate: number;
  cpf_basis: 'FOB' | 'CIF';
  vat_rate: number;
  vat_base_includes_cpf: boolean;
  /** VAT the provider charges on its own port, ICD, airport and agent lines. */
  charges_vat_rate: number;
  tbs_penalty: boolean;
  tbs_penalty_rate: number;
}

export interface LcSwitches {
  /** code → on/off. Turns an if_applicable item on, or a base item off. */
  include?: Record<string, boolean>;
  /** code → replacement rate / VAT flag, recorded as a manual figure. */
  overrides?: Record<string, { rate?: number; rate_40ft?: number; vat_applies?: boolean }>;
}

export interface LcEngineInput {
  shipment: LcShipmentInput;
  items: LcItemInput[];
  rateItems: LcRateItem[];
  tax: LcTaxSettings;
  switches?: LcSwitches;
  fx: { tzs_per_usd: number };
}

export interface LcLine {
  group: LcGroup;
  code: string;
  label: string;
  basis: string;
  qty: number;
  rate: number;
  amount_usd: number;
  amount_tzs: number;
  /** Whether a VAT line in this section was charged on this line. */
  vat_applies: boolean;
  line_class: LcLineClass;
  source: string;
  confidence: LcConfidence;
  assumption?: string | null;
  /** True when the rate or VAT flag was typed over the rate card's. */
  overridden?: boolean;
}

export interface LcItemResult {
  index: number;
  description: string;
  hs_code: string;
  qty: number;
  fob_usd: number;
  freight_usd: number;
  insurance_usd: number;
  cif_usd: number;
  duty_rate: number;
  duty_rate_status: 'confirmed' | 'unconfirmed';
  duty: number;
  excise: number;
  rdl: number;
  cpf: number;
  vat: number;
  taxes_usd: number;
  landed_total_usd: number;
  landed_unit_usd: number;
}

export interface LcTotals {
  fob_usd: number;
  freight_usd: number;
  insurance_usd: number;
  cif_usd: number;
  sections: Record<LcGroup, number>;
  tra_usd: number;
  third_party_usd: number;
  agent_usd: number;
  deposits_usd: number;
  landed_cost_usd: number;
  landed_cost_tzs: number;
  /** Landed cost minus goods, freight and insurance. */
  paid_to_agent_usd: number;
  /** Landed cost plus refundable deposits. */
  cash_upfront_usd: number;
  /** Landed cost ÷ FOB − 1. */
  uplift_on_fob: number;
  /** Import VAT plus VAT on charges — recoverable for a VAT-registered importer. */
  vat_recoverable_usd: number;
  chargeable_kg: number | null;
}

export interface LcResult {
  lines: LcLine[];
  items: LcItemResult[];
  totals: LcTotals;
  warnings: string[];
}

const sumBy = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const fmtN = (n: number, dp = 2) => n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: dp });

/** IATA volumetric weight: L × W × H (cm) ÷ 6,000 per kg. */
export const IATA_VOLUMETRIC_DIVISOR = 6000;

export function chargeableWeight(s: LcShipmentInput): number | null {
  if (s.chargeable_kg != null && s.chargeable_kg > 0) return s.chargeable_kg;
  const pk = s.packages ?? [];
  const gross = pk.length ? sumBy(pk, p => p.count * p.gross_kg) : (s.gross_kg ?? 0);
  const volumetric = pk.length
    ? sumBy(pk, p => p.count * (p.l_cm * p.w_cm * p.h_cm) / IATA_VOLUMETRIC_DIVISOR)
    : (s.cbm ?? 0) * 1_000_000 / IATA_VOLUMETRIC_DIVISOR;
  const w = Math.max(gross, volumetric);
  return w > 0 ? w : null;
}

function containerCount(s: LcShipmentInput): number {
  return sumBy(s.containers ?? [], c => Math.max(0, c.count));
}

export function calculate(input: LcEngineInput): LcResult {
  const { shipment: s, tax, fx } = input;
  const sw = input.switches ?? {};
  const fxRate = fx.tzs_per_usd;
  if (!(fxRate > 0)) throw new Error('The exchange rate must be a positive number.');
  const items = input.items.filter(it => it.qty > 0);
  if (items.length === 0) throw new Error('Add at least one invoice line with a quantity.');

  const toUsd = s.invoice_to_usd && s.invoice_to_usd > 0 ? s.invoice_to_usd : 1;
  const lines: LcLine[] = [];
  const warnings: string[] = [];
  const tzs = (usd: number) => usd * fxRate;
  const air = s.mode === 'AIR' || s.mode === 'COURIER';
  const kg = air ? chargeableWeight(s) : (s.gross_kg ?? null);
  const nContainers = containerCount(s);
  const bills = Math.max(1, s.bills ?? 1);
  const awbs = Math.max(1, s.awbs ?? 1);

  // ── Goods value ────────────────────────────────────────────────────────
  const fobPerItem = items.map(it => it.qty * it.unit_price * toUsd);
  const fob = sumBy(fobPerItem, x => x);
  if (!(fob > 0)) throw new Error('The invoice value (FOB) must be greater than zero.');

  let freight = 0;
  let freightBasis = 'Not included';
  if (s.freight.basis === 'amount') { freight = s.freight.amount ?? 0; freightBasis = 'Amount on the transport document or quote'; }
  else if (s.freight.basis === 'per_kg') {
    freight = (s.freight.rate ?? 0) * (kg ?? 0);
    freightBasis = `${fmtN(kg ?? 0)} kg × USD ${fmtN(s.freight.rate ?? 0)}`;
  } else if (s.freight.basis === 'per_container') {
    freight = (s.freight.rate ?? 0) * nContainers;
    freightBasis = `${nContainers} container${nContainers === 1 ? '' : 's'} × USD ${fmtN(s.freight.rate ?? 0)}`;
  }

  let insurance = 0;
  let insuranceBasis = 'Not included';
  if (s.insurance.basis === 'amount') { insurance = s.insurance.amount ?? 0; insuranceBasis = 'Amount on the insurance certificate or invoice'; }
  else if (s.insurance.basis === 'pct_of_fob') { insurance = fob * (s.insurance.rate ?? 0) / 100; insuranceBasis = `${fmtN(s.insurance.rate ?? 0, 3)}% of FOB`; }
  else if (s.insurance.basis === 'pct_of_cfr') { insurance = (fob + freight) * (s.insurance.rate ?? 0) / 100; insuranceBasis = `${fmtN(s.insurance.rate ?? 0, 3)}% of FOB + freight`; }
  const cif = fob + freight + insurance;

  const goods = (code: string, label: string, basis: string, amount: number, confidence: LcConfidence) =>
    lines.push({ group: 'GOODS', code, label, basis, qty: 1, rate: amount, amount_usd: amount, amount_tzs: tzs(amount),
      vat_applies: false, line_class: 'goods', source: 'Commercial invoice and transport documents', confidence });
  goods('FOB', 'FOB value', toUsd === 1 ? 'Commercial invoice' : `Commercial invoice in ${s.invoice_currency ?? 'its currency'} × ${toUsd} USD`, fob, 'confirmed');
  goods('FREIGHT', 'Freight', freightBasis, freight, s.freight.basis === 'amount' ? 'confirmed' : 'estimate');
  goods('INSURANCE', 'Insurance', insuranceBasis, insurance, s.insurance.basis === 'amount' ? 'confirmed' : 'estimate');

  // ── TRA, per invoice line ─────────────────────────────────────────────
  const itemResults: LcItemResult[] = items.map((it, i) => {
    const share = fobPerItem[i] / fob;
    const fr = freight * share;
    const ins = insurance * share;
    const lineCif = fobPerItem[i] + fr + ins;
    const t = assessLineTaxes(lineCif, fobPerItem[i],
      { duty: it.duty_rate, excise: it.excise_rate ?? 0, rdl: tax.rdl_rate, cpf: tax.cpf_rate, vat: tax.vat_rate },
      { cpfBasis: tax.cpf_basis, vatIncludesCpf: tax.vat_base_includes_cpf });
    return {
      index: i, description: it.description, hs_code: it.hs_code, qty: it.qty,
      fob_usd: fobPerItem[i], freight_usd: fr, insurance_usd: ins, cif_usd: lineCif,
      duty_rate: it.duty_rate, duty_rate_status: it.duty_rate_status,
      duty: t.duty, excise: t.excise, rdl: t.rdl, cpf: t.cpf, vat: t.vat, taxes_usd: t.total,
      landed_total_usd: 0, landed_unit_usd: 0,
    };
  });
  const anyUnconfirmed = items.some(it => it.duty_rate_status !== 'confirmed');
  const dutyRates = [...new Set(items.map(it => it.duty_rate))];
  const traSource = 'EAC CET (duty per HS line) · Finance Act rates as set on this estimate';
  const tra = (code: string, label: string, basis: string, amount: number, confidence: LcConfidence) => {
    if (amount === 0 && code === 'EXCISE') return;
    lines.push({ group: 'TRA', code, label, basis, qty: 1, rate: amount, amount_usd: amount, amount_tzs: tzs(amount),
      vat_applies: false, line_class: 'statutory', source: traSource, confidence });
  };
  const traConf: LcConfidence = anyUnconfirmed ? 'estimate' : 'confirmed';
  tra('DUTY', 'Import duty', dutyRates.length === 1 ? `${fmtN(dutyRates[0])}% of CIF` : 'Rate per HS line × line CIF', sumBy(itemResults, r => r.duty), traConf);
  tra('EXCISE', 'Excise duty', 'Rate per HS line × (CIF + duty)', sumBy(itemResults, r => r.excise), traConf);
  tra('RDL', 'Railway Development Levy', `${fmtN(tax.rdl_rate)}% of CIF`, sumBy(itemResults, r => r.rdl), 'confirmed');
  tra('CPF', 'Customs Processing Fee', `${fmtN(tax.cpf_rate, 3)}% of ${tax.cpf_basis}`, sumBy(itemResults, r => r.cpf), 'confirmed');
  tra('VAT', 'Import VAT', `${fmtN(tax.vat_rate)}% of (CIF + duty + excise + RDL${tax.vat_base_includes_cpf ? ' + CPF' : ''})`, sumBy(itemResults, r => r.vat), traConf);
  const customsTaxes = sumBy(itemResults, r => r.taxes_usd);

  // ── Charges from rate cards ───────────────────────────────────────────
  const active = input.rateItems.filter(ri => {
    if (!ri.modes.includes(s.mode)) return false;
    const toggled = sw.include?.[ri.code];
    if (ri.dg_only) return toggled ?? !!s.dg;
    if (ri.include === 'if_applicable') return toggled === true;
    return toggled !== false;
  });

  const sectionTotal = (g: LcGroup) => sumBy(lines.filter(l => l.group === g), l => l.amount_usd);

  const priceItem = (ri: LcRateItem): void => {
    const ov = sw.overrides?.[ri.code];
    const rate = ov?.rate ?? ri.rate;
    const rate40 = ov?.rate_40ft ?? ri.rate_40ft ?? rate;
    const vatApplies = ov?.vat_applies ?? ri.vat_applies;
    const overridden = !!ov && (ov.rate !== undefined || ov.rate_40ft !== undefined || ov.vat_applies !== undefined);
    const unitUsd = (r: number) => {
      if (ri.billing_fx && ri.billing_fx > 0) return r * ri.billing_fx / fxRate;
      return ri.currency === 'TZS' ? r / fxRate : r;
    };
    const cur = ri.currency === 'TZS' ? 'TZS' : 'USD';
    let qty = 1;
    let amount = 0;
    let basis = '';
    switch (ri.unit) {
      case 'per_awb': qty = awbs; amount = unitUsd(rate) * qty; basis = `${cur} ${fmtN(rate, 3)} per AWB${qty > 1 ? ` × ${qty}` : ''}`; break;
      case 'per_bl': qty = bills; amount = unitUsd(rate) * qty; basis = `${cur} ${fmtN(rate, 3)} per B/L${qty > 1 ? ` × ${qty}` : ''}`; break;
      case 'per_consignment': qty = 1; amount = unitUsd(rate); basis = `${cur} ${fmtN(rate, 3)} per consignment`; break;
      case 'per_kg': qty = kg ?? 0; amount = unitUsd(rate) * qty; basis = `${fmtN(qty)} kg × ${cur} ${fmtN(rate, 3)}`; break;
      case 'per_mt': qty = (s.gross_kg ?? 0) / 1000; amount = unitUsd(rate) * qty; basis = `${fmtN(qty, 3)} t × ${cur} ${fmtN(rate, 3)}`; break;
      case 'per_cbm': qty = s.cbm ?? 0; amount = unitUsd(rate) * qty; basis = `${fmtN(qty, 3)} CBM × ${cur} ${fmtN(rate, 3)}`; break;
      case 'per_container': {
        const parts: string[] = [];
        for (const c of s.containers ?? []) {
          if (c.count <= 0) continue;
          const r = c.size === '40ft' ? rate40 : rate;
          amount += unitUsd(r) * c.count;
          parts.push(`${c.count} × ${c.size} at ${cur} ${fmtN(r, 3)}`);
        }
        qty = nContainers;
        basis = parts.join(' + ') || 'No containers';
        break;
      }
      case 'pct': {
        const basisKey = ri.pct_basis ?? 'CIF';
        const base = basisKey === 'CIF' ? cif
          : basisKey === 'FOB' ? fob
          : basisKey === 'CUSTOMS_TAXES' ? customsTaxes
          // Taxes plus every third-party charge the agent pays out, VAT included.
          : customsTaxes + (['TPA', 'ICD', 'SHIPPING_LINE', 'AIRPORT', 'TBS'] as LcGroup[]).reduce((t, g) => t + sectionTotal(g), 0);
        qty = base;
        amount = base * rate / 100;
        const what = basisKey === 'CUSTOMS_TAXES' ? 'total customs taxes'
          : basisKey === 'DISBURSED' ? 'taxes and third-party charges paid out' : basisKey;
        basis = `${fmtN(rate, 3)}% of ${what}`;
        break;
      }
    }
    if (ri.minimum != null && ri.unit !== 'pct' && amount < unitUsd(ri.minimum)) {
      amount = unitUsd(ri.minimum);
      basis += ` (minimum ${cur} ${fmtN(ri.minimum, 3)})`;
    }
    if (ri.billing_fx && ri.billing_fx > 0) basis += ` billed at TZS ${fmtN(ri.billing_fx)}/USD`;
    const placeholder = ri.dg_only && rate === 0;
    if (placeholder) warnings.push(`${ri.label}: no rate on file, so it counts as 0 until the provider confirms it.`);
    lines.push({
      group: ri.group, code: ri.code, label: ri.label, basis, qty, rate, amount_usd: amount, amount_tzs: tzs(amount),
      vat_applies: vatApplies, line_class: CLASS_BY_GROUP[ri.group], source: ri.source,
      confidence: placeholder ? 'placeholder' : overridden ? 'estimate' : ri.confidence,
      assumption: ri.assumption ?? null, overridden,
    });
  };

  const vatLine = (g: LcChargeGroup) => {
    const taxable = sumBy(lines.filter(l => l.group === g && l.vat_applies), l => l.amount_usd);
    if (taxable <= 0) return;
    const amount = taxable * tax.charges_vat_rate / 100;
    lines.push({
      group: g, code: `${g}_VAT`, label: `VAT on ${LC_GROUP_LABELS[g].toLowerCase()}`,
      basis: `${fmtN(tax.charges_vat_rate)}% of the VAT-able lines above`, qty: taxable, rate: tax.charges_vat_rate,
      amount_usd: amount, amount_tzs: tzs(amount), vat_applies: false, line_class: CLASS_BY_GROUP[g],
      source: 'VAT Act — charged by the provider', confidence: 'confirmed',
    });
  };

  // Third-party sections first: the disbursement fee is a percentage of them.
  for (const g of ['TPA', 'ICD', 'SHIPPING_LINE', 'AIRPORT', 'TBS'] as LcChargeGroup[]) {
    for (const ri of active.filter(r => r.group === g)) priceItem(ri);
    if (g === 'TBS' && tax.tbs_penalty) {
      const amount = cif * tax.tbs_penalty_rate / 100;
      lines.push({
        group: 'TBS', code: 'TBS_PENALTY', label: 'TBS penalty (no certificate of conformity)',
        basis: `${fmtN(tax.tbs_penalty_rate)}% of CIF`, qty: cif, rate: tax.tbs_penalty_rate,
        amount_usd: amount, amount_tzs: tzs(amount), vat_applies: false, line_class: 'third_party',
        source: 'TBS destination inspection rules — confirm the current rate with TBS', confidence: 'estimate',
      });
    }
    vatLine(g);
  }
  // Agent: fixed fees, then the percentage fee on what was paid out.
  const agentItems = active.filter(r => r.group === 'AGENT');
  for (const ri of agentItems.filter(r => r.unit !== 'pct')) priceItem(ri);
  for (const ri of agentItems.filter(r => r.unit === 'pct')) priceItem(ri);
  vatLine('AGENT');
  for (const ri of active.filter(r => r.group === 'DEPOSIT')) priceItem(ri);

  // ── Totals ─────────────────────────────────────────────────────────────
  const sections = Object.fromEntries((Object.keys(LC_GROUP_LABELS) as LcGroup[]).map(g => [g, sectionTotal(g)])) as Record<LcGroup, number>;
  const thirdParty = sections.TPA + sections.ICD + sections.SHIPPING_LINE + sections.AIRPORT + sections.TBS;
  const landed = cif + sections.TRA + thirdParty + sections.AGENT;
  const chargesVat = sumBy(lines.filter(l => l.code.endsWith('_VAT') && l.group !== 'TRA'), l => l.amount_usd);

  for (const r of itemResults) {
    r.landed_total_usd = landed * r.fob_usd / fob;
    r.landed_unit_usd = r.landed_total_usd / r.qty;
  }

  if (anyUnconfirmed) warnings.push('One or more duty rates are unconfirmed. The total moves with them — see the duty sensitivity.');
  if (air && kg == null) warnings.push('No weight was given, so per-kg charges are 0.');

  return {
    lines,
    items: itemResults,
    warnings,
    totals: {
      fob_usd: fob, freight_usd: freight, insurance_usd: insurance, cif_usd: cif, sections,
      tra_usd: sections.TRA, third_party_usd: thirdParty, agent_usd: sections.AGENT, deposits_usd: sections.DEPOSIT,
      landed_cost_usd: landed, landed_cost_tzs: tzs(landed),
      paid_to_agent_usd: landed - cif,
      cash_upfront_usd: landed + sections.DEPOSIT,
      uplift_on_fob: landed / fob - 1,
      vat_recoverable_usd: sumBy(itemResults, r => r.vat) + chargesVat,
      chargeable_kg: air ? kg : null,
    },
  };
}

/** Total landed cost with every unconfirmed duty rate set to each of `rates`. */
export function dutySensitivity(input: LcEngineInput, rates: number[] = [0, 10, 25]): { duty_rate: number; tra_usd: number; landed_cost_usd: number }[] {
  if (!input.items.some(it => it.duty_rate_status !== 'confirmed')) return [];
  return rates.map(rate => {
    const r = calculate({ ...input, items: input.items.map(it => it.duty_rate_status === 'confirmed' ? it : { ...it, duty_rate: rate }) });
    return { duty_rate: rate, tra_usd: r.totals.tra_usd, landed_cost_usd: r.totals.landed_cost_usd };
  });
}

/**
 * Works per-unit rates back from a provider invoice (the Swissport method):
 * each line's amount ÷ its units ÷ the provider's billing rate, then runs the
 * derived rates against the same invoice so the gap is visible.
 */
export interface DeriveLineInput { code: string; label: string; unit: 'per_awb' | 'per_kg'; amount_tzs: number; vat_applies: boolean }
export function deriveRatesFromInvoice(args: { billing_fx: number; awbs: number; kg: number; lines: DeriveLineInput[]; round_to?: number }) {
  const dp = args.round_to ?? 3;
  const derived = args.lines.map(l => {
    const units = l.unit === 'per_kg' ? args.kg : args.awbs;
    const exact = units > 0 ? l.amount_tzs / units / args.billing_fx : 0;
    const rate = Math.round(exact * 10 ** dp) / 10 ** dp;
    const recalculated = rate * units * args.billing_fx;
    return { ...l, units, exact_rate_usd: exact, rate_usd: rate, recalculated_tzs: recalculated, diff_tzs: recalculated - l.amount_tzs };
  });
  const invoiceTaxable = sumBy(args.lines.filter(l => l.vat_applies), l => l.amount_tzs);
  const recalcTaxable = sumBy(derived.filter(l => l.vat_applies), l => l.recalculated_tzs);
  return { lines: derived, invoice_taxable_tzs: invoiceTaxable, recalculated_taxable_tzs: recalcTaxable, gap_tzs: recalcTaxable - invoiceTaxable };
}
