/**
 * Document checks for a landed cost estimate — what the reviewed workbooks
 * listed on their "Document Checks" sheet, made automatic. A check never
 * changes a figure; it tells staff (and the agent) what to fix before the
 * documents go out. 'blocker' checks stop a final invoice.
 */
import type { LcEngineInput, LcResult } from './engine.js';

export interface DocumentFacts {
  /** Consignee as written on the commercial invoice. */
  invoice_consignee?: string | null;
  invoice_consignee_tin?: string | null;
  /** Consignee as written on the B/L or AWB. */
  transport_doc_consignee?: string | null;
  transport_doc_consignee_tin?: string | null;
  supplier_name?: string | null;
  payee_bank_account_name?: string | null;
  /** 'proforma' when only a supplier proforma has been seen. */
  supplier_invoice_type?: 'commercial' | 'proforma' | null;
  supplier_invoice_valid_until?: string | null;
  /** The supplier's invoice already includes freight (CFR/CIF terms or a freight line). */
  invoice_includes_freight?: boolean | null;
  weight_is_estimate?: boolean | null;
}

export interface CheckResult {
  code: string;
  severity: 'info' | 'warning' | 'blocker';
  message: string;
  field?: string | null;
}

const norm = (s: string | null | undefined) =>
  (s ?? '').toUpperCase().replace(/\b(LIMITED|LTD|CO|COMPANY|GROUP|THE)\b/g, '').replace(/[^A-Z0-9]/g, '');

export function runDocumentChecks(args: {
  input: LcEngineInput;
  result: LcResult;
  facts: DocumentFacts;
  incoterm?: string | null;
  /** HS code → whether PVoC/CoC applies, from the tariff table. */
  pvoc: Map<string, boolean>;
  /** Rate cards with an effective date, to flag stale ones. */
  cards?: { provider_name: string; effective_from: string }[];
  today?: Date;
}): CheckResult[] {
  const { input, result, facts } = args;
  const out: CheckResult[] = [];
  const today = args.today ?? new Date();

  if (facts.invoice_consignee && facts.transport_doc_consignee && norm(facts.invoice_consignee) !== norm(facts.transport_doc_consignee)) {
    out.push({ code: 'CONSIGNEE_MISMATCH', severity: 'warning', field: 'consignee',
      message: `The invoice is made out to "${facts.invoice_consignee}" but the transport document names "${facts.transport_doc_consignee}". TRA needs the importer's name to match on both.` });
  }
  if (facts.invoice_consignee_tin && facts.transport_doc_consignee_tin && facts.invoice_consignee_tin.replace(/\D/g, '') !== facts.transport_doc_consignee_tin.replace(/\D/g, '')) {
    out.push({ code: 'TIN_MISMATCH', severity: 'warning', field: 'consignee_tin',
      message: `The consignee TIN differs between the invoice (${facts.invoice_consignee_tin}) and the transport document (${facts.transport_doc_consignee_tin}).` });
  }
  if (facts.supplier_invoice_type === 'proforma') {
    out.push({ code: 'PROFORMA_ONLY', severity: 'warning', field: 'supplier_invoice',
      message: 'Only a supplier proforma has been seen. TRA needs the final commercial invoice for the declaration.' });
  }
  if (facts.supplier_invoice_valid_until && new Date(facts.supplier_invoice_valid_until) < today) {
    out.push({ code: 'SUPPLIER_INVOICE_EXPIRED', severity: 'warning', field: 'supplier_invoice',
      message: `The supplier's invoice was valid until ${facts.supplier_invoice_valid_until}. Ask for a current one.` });
  }
  if (facts.supplier_name && facts.payee_bank_account_name && norm(facts.supplier_name) !== norm(facts.payee_bank_account_name)) {
    out.push({ code: 'PAYEE_MISMATCH', severity: 'warning', field: 'payee',
      message: `The bank account name "${facts.payee_bank_account_name}" is not the supplier "${facts.supplier_name}". Confirm the payee before anyone pays.` });
  }
  if (facts.invoice_includes_freight && input.shipment.freight.basis !== 'none') {
    out.push({ code: 'FREIGHT_DOUBLE_COUNT', severity: 'warning', field: 'freight',
      message: 'The supplier invoice already includes freight, and freight is added again here. Set freight to "none" or remove it from the FOB.' });
  }
  if (!args.incoterm) {
    out.push({ code: 'INCOTERM_MISSING', severity: 'info', field: 'incoterm',
      message: 'No Incoterm is stated. Ask the shipper, so freight and insurance are not missed or counted twice.' });
  }

  input.items.forEach((it, i) => {
    const label = `Line ${i + 1} (${it.description || it.hs_code})`;
    if (it.duty_rate_status !== 'confirmed') {
      out.push({ code: 'DUTY_UNCONFIRMED', severity: 'blocker', field: `items.${i}.duty_rate`,
        message: `${label}: the ${it.duty_rate}% duty rate is not confirmed against TANCIS. Confirm it before the final invoice.` });
    }
    if (it.duty_rate === 0 && !it.origin_certificate) {
      out.push({ code: 'ZERO_DUTY_NO_ORIGIN', severity: 'warning', field: `items.${i}.origin_certificate`,
        message: `${label}: 0% duty needs a valid certificate of origin (SADC or EAC). Without one TRA applies the full rate.` });
    }
    if (args.pvoc.get(it.hs_code.trim())) {
      out.push({ code: 'PVOC_REQUIRED', severity: 'warning', field: `items.${i}.hs_code`,
        message: `${label}: needs a PVoC certificate of conformity. Without it TBS charges a penalty (15% of CIF).` });
    }
  });

  const air = input.shipment.mode === 'AIR' || input.shipment.mode === 'COURIER';
  if (air && result.totals.chargeable_kg == null) {
    out.push({ code: 'WEIGHT_MISSING', severity: 'warning', field: 'shipment.chargeable_kg',
      message: 'No weight is given, so per-kg airport charges are 0. Get the AWB weight.' });
  } else if (air && facts.weight_is_estimate) {
    out.push({ code: 'WEIGHT_ESTIMATED', severity: 'info', field: 'shipment.chargeable_kg',
      message: 'The chargeable weight is an estimate. Per-kg charges will change when the AWB arrives.' });
  }
  if (result.lines.some(l => l.confidence === 'placeholder')) {
    out.push({ code: 'PLACEHOLDER_RATES', severity: 'warning', field: 'rates',
      message: 'Some charges have no rate on file and count as 0 (for example dangerous goods surcharges). Get the provider\'s rate.' });
  }
  const sixMonthsAgo = new Date(today); sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  for (const c of args.cards ?? []) {
    if (new Date(c.effective_from) < sixMonthsAgo) {
      out.push({ code: 'RATE_CARD_STALE', severity: 'info', field: 'rates',
        message: `The ${c.provider_name} rate card dates from ${c.effective_from}, more than 6 months ago. Check it against a recent invoice.` });
    }
  }
  return out;
}
