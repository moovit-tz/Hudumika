/**
 * Starting rate cards for a tenant, from the provider documents and quotes
 * reviewed in the landed cost workbooks (docs/landed-cost/workflow.md,
 * "Seed data"). Anything not read off a provider document is `estimate`; DG
 * surcharges are placeholders because Swissport doesn't publish them.
 *
 * Agent fees carry 18% VAT here, per the workflow doc's invoicing rules. The
 * reference workbooks showed agent fees without VAT — a tenant that quotes
 * that way switches VAT off on those items.
 */
import type { LcMode, LcRateItem } from './engine.js';

export interface SeedCard {
  provider_kind: 'TPA' | 'ICD' | 'SWISSPORT' | 'SHIPPING_LINE' | 'COURIER' | 'TBS' | 'AGENT';
  provider_name: string;
  source_document: string;
  currency: string;
  billing_fx_rate: number | null;
  effective_from: string;
  items: LcRateItem[];
}

const SEA: LcMode[] = ['FCL', 'LCL'];
const FCL: LcMode[] = ['FCL'];
const AIR: LcMode[] = ['AIR'];

export const SEED_CARDS: SeedCard[] = [
  {
    provider_kind: 'TPA', provider_name: 'Tanzania Ports Authority', currency: 'USD', billing_fx_rate: null,
    effective_from: '2026-01-01', source_document: 'TPA Tariff Book (Sea Ports) Jan 2026; Finance Act 2026',
    items: [
      { code: 'TPA_WHARFAGE', label: 'Wharfage', group: 'TPA', unit: 'pct', pct_basis: 'CIF', rate: 1.6, currency: 'USD', vat_applies: true, modes: SEA, include: 'base', confidence: 'confirmed', source: 'TPA Tariff Book Jan 2026, Clause 12.3(a) — containerised imports' },
      { code: 'TPA_PIDL', label: 'Port Infrastructure Development Levy', group: 'TPA', unit: 'pct', pct_basis: 'CUSTOMS_TAXES', rate: 4.5, currency: 'USD', vat_applies: true, modes: SEA, include: 'base', confidence: 'confirmed', source: 'Finance Act 2026 (the Jan 2026 tariff book still shows 9%)' },
      { code: 'TPA_GREEN_PORT', label: 'Green Port Initiatives', group: 'TPA', unit: 'per_container', rate: 50, rate_40ft: 100, currency: 'USD', vat_applies: true, modes: FCL, include: 'base', confidence: 'confirmed', source: 'TPA Tariff Book Jan 2026, Clause 15.1(b)' },
      { code: 'TPA_GREEN_PORT_LCL', label: 'Green Port Initiatives (general cargo)', group: 'TPA', unit: 'per_mt', rate: 0.25, currency: 'USD', vat_applies: true, modes: ['LCL'], include: 'base', confidence: 'confirmed', source: 'TPA Tariff Book Jan 2026, Clause 15.1(b)' },
    ],
  },
  {
    provider_kind: 'ICD', provider_name: 'Luna Trading & Logistics', currency: 'USD', billing_fx_rate: null,
    effective_from: '2026-10-01', source_document: 'Luna Trading & Logistics ICD invoice (20ft)',
    items: ([
      ['ICD_CORRIDOR', 'Corridor levy', 6],
      ['ICD_VERIFICATION', 'Customs verification fee', 90],
      ['ICD_MOVEMENT', 'ICD movement', 70],
      ['ICD_PORT_HANDLING', 'Port handling (TEAGTL)', 90],
      ['ICD_TRANSFER', 'Transfer, port to ICD', 150],
    ] as const).map(([code, label, rate]): LcRateItem => ({
      code, label, group: 'ICD', unit: 'per_container', rate, rate_40ft: rate * 2, currency: 'USD', vat_applies: true,
      modes: FCL, include: 'base', confidence: 'estimate', source: 'Luna Trading & Logistics ICD invoice (20ft rate)',
      assumption: '20ft rate from the Luna invoice. The 40ft rate is assumed to be twice the 20ft rate until an ICD quote confirms it.',
    })),
  },
  {
    provider_kind: 'SHIPPING_LINE', provider_name: 'MSC Tanzania', currency: 'USD', billing_fx_rate: null,
    effective_from: '2026-10-01', source_document: 'Standard estimate',
    items: [
      { code: 'SL_DELIVERY_ORDER', label: 'Delivery order and services fee', group: 'SHIPPING_LINE', unit: 'per_bl', rate: 400, currency: 'USD', vat_applies: false, modes: SEA, include: 'base', confidence: 'estimate', source: 'Standard estimate — replace with the shipping line invoice' },
      { code: 'SL_CONTAINER_DEPOSIT', label: 'Container deposit (refundable)', group: 'DEPOSIT', unit: 'per_container', rate: 500, rate_40ft: 1000, currency: 'USD', vat_applies: false, modes: FCL, include: 'base', confidence: 'estimate', source: 'Previous deposits: USD 500 per 20ft, USD 1,000 per 40ft' },
    ],
  },
  {
    provider_kind: 'TBS', provider_name: 'Tanzania Bureau of Standards', currency: 'TZS', billing_fx_rate: null,
    effective_from: '2026-07-01', source_document: 'TBS destination inspection fee',
    items: [
      { code: 'TBS_INSPECTION', label: 'TBS destination inspection', group: 'TBS', unit: 'per_bl', rate: 150_000, currency: 'TZS', vat_applies: false, modes: ['FCL', 'LCL', 'AIR', 'COURIER'], include: 'if_applicable', confidence: 'estimate', source: 'TBS flat fee per B/L' },
    ],
  },
  {
    provider_kind: 'SWISSPORT', provider_name: 'Swissport Tanzania (JNIA)', currency: 'USD', billing_fx_rate: 2750,
    effective_from: '2026-11-01', source_document: 'Swissport invoice 1516200 and storage invoice, AWB 176-69667581 (237 kg)',
    items: [
      { code: 'SP_0008', label: '0008 Documentation', group: 'AIRPORT', unit: 'per_awb', rate: 20, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200' },
      { code: 'SP_0035', label: '0035 Notification', group: 'AIRPORT', unit: 'per_awb', rate: 1, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200' },
      { code: 'SP_0036', label: '0036 Handling', group: 'AIRPORT', unit: 'per_awb', rate: 22, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'estimate', source: 'Swissport invoice 1516200', assumption: 'Charged per AWB on the reference invoice. It may be a minimum with a per-kg rate above it — confirm with Swissport.' },
      { code: 'SP_0045', label: '0045 Equipment', group: 'AIRPORT', unit: 'per_kg', rate: 0.113, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200' },
      { code: 'SP_0048', label: '0048 Security surcharge', group: 'AIRPORT', unit: 'per_kg', rate: 0.026, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200' },
      { code: 'SP_0529', label: '0529 TANCIS data entry', group: 'AIRPORT', unit: 'per_awb', rate: 2, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200' },
      { code: 'SP_0017', label: '0017 General cargo storage', group: 'AIRPORT', unit: 'per_kg', rate: 0.206, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, include: 'base', confidence: 'estimate', source: 'Swissport storage invoice, AWB 176-69667581', assumption: 'Based on a 7-day dwell. Free days and the daily rate are not published — confirm with Swissport.' },
      { code: 'SP_0012', label: '0012 Airport authority (TAA)', group: 'AIRPORT', unit: 'per_kg', rate: 0.04, currency: 'USD', billing_fx: 2750, vat_applies: false, modes: AIR, include: 'base', confidence: 'confirmed', source: 'Swissport invoice 1516200 (no VAT on TAA)' },
      { code: 'SP_DG_ACCEPTANCE', label: 'Dangerous goods acceptance', group: 'AIRPORT', unit: 'per_awb', rate: 0, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, dg_only: true, include: 'if_applicable', confidence: 'placeholder', source: 'Not published by Swissport DAR — ask for the DG tariff' },
      { code: 'SP_DG_SURCHARGE', label: 'Dangerous goods surcharge', group: 'AIRPORT', unit: 'per_kg', rate: 0, currency: 'USD', billing_fx: 2750, vat_applies: true, modes: AIR, dg_only: true, include: 'if_applicable', confidence: 'placeholder', source: 'Not published by Swissport DAR — ask for the DG tariff' },
    ],
  },
  {
    provider_kind: 'COURIER', provider_name: 'Courier hub (JNIA)', currency: 'USD', billing_fx_rate: null,
    effective_from: '2026-11-01', source_document: 'Estimate',
    items: [
      { code: 'CR_HANDLING', label: 'Cargo handling and storage', group: 'AIRPORT', unit: 'per_kg', rate: 0.2, currency: 'USD', vat_applies: true, modes: ['COURIER'], include: 'base', confidence: 'estimate', source: 'Estimate — JNIA cargo handling and courier hub storage' },
      { code: 'CR_RELEASE', label: 'Courier release / delivery order', group: 'AIRPORT', unit: 'per_awb', rate: 50, currency: 'USD', vat_applies: true, modes: ['COURIER'], include: 'base', confidence: 'estimate', source: 'Estimate — courier agent release fee' },
    ],
  },
  {
    provider_kind: 'AGENT', provider_name: 'Our fees', currency: 'USD', billing_fx_rate: null,
    effective_from: '2026-11-01', source_document: 'Agency rate card',
    items: [
      { code: 'AG_AGENCY_CONTAINER', label: 'Agency fee', group: 'AGENT', unit: 'per_container', rate: 600, currency: 'USD', vat_applies: true, modes: FCL, include: 'base', confidence: 'confirmed', source: 'Agency rate card' },
      { code: 'AG_AGENCY_CONSIGNMENT', label: 'Agency fee', group: 'AGENT', unit: 'per_consignment', rate: 300, currency: 'USD', vat_applies: true, modes: ['LCL', 'AIR', 'COURIER'], include: 'base', confidence: 'confirmed', source: 'Agency rate card' },
      { code: 'AG_TRANSPORT_CONTAINER', label: 'Transport within Dar es Salaam', group: 'AGENT', unit: 'per_container', rate: 600, currency: 'USD', vat_applies: true, modes: FCL, include: 'base', confidence: 'estimate', source: 'Agency rate card' },
      { code: 'AG_TRANSPORT_CONSIGNMENT', label: 'Transport, JNIA to Dar es Salaam', group: 'AGENT', unit: 'per_consignment', rate: 100, currency: 'USD', vat_applies: true, modes: ['LCL', 'AIR', 'COURIER'], include: 'base', confidence: 'estimate', source: 'Agency rate card' },
      { code: 'AG_DISBURSEMENT', label: 'Disbursement fee', group: 'AGENT', unit: 'pct', pct_basis: 'DISBURSED', rate: 5, currency: 'USD', vat_applies: true, modes: ['FCL', 'LCL', 'AIR', 'COURIER'], include: 'base', confidence: 'confirmed', source: 'Agency rate card — 5% of taxes and third-party charges paid on the client\'s behalf' },
    ],
  },
];
