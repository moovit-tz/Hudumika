/**
 * TRA import taxes for one invoice line — the one place this arithmetic lives.
 *
 * Shared by ClearOS's two calculators (customs.service.ts calculateLandedCost
 * and calculateMultiItemLandedCost) and the FinOps landed cost engine
 * (./engine.ts), so a quote in ClearOS and an invoice in FinOps can't assess
 * the same line differently. The two ClearOS calculators had already drifted
 * once when each held its own copy.
 *
 * Bases (defaults reproduce what ClearOS has always done):
 *   duty   = CIF × duty%
 *   excise = (CIF + duty) × excise%   — Excise Act Cap.147 s.141(1)(a)
 *   RDL    = CIF × RDL%
 *   CPF    = FOB × CPF%  (or CIF when cpfBasis is 'CIF')
 *   VAT    = (CIF + duty + excise + RDL [+ CPF]) × VAT%
 *
 * The two settings exist because the reviewed workbooks differ: Ecoa charged
 * CPF on CIF, and the VAT base question (with or without CPF) is still open
 * (docs/landed-cost/workflow.md, open items 1 and 2). They're per-estimate
 * settings, never code branches.
 *
 * All rates are percentages (1.6 means 1.6%). Amounts come back unrounded in
 * whatever currency cif/fob were given in.
 */

export interface LineTaxRates {
  duty: number;
  excise: number;
  rdl: number;
  cpf: number;
  vat: number;
}

export interface LineTaxOptions {
  cpfBasis?: 'FOB' | 'CIF';
  vatIncludesCpf?: boolean;
}

export interface LineTaxes {
  duty: number;
  excise: number;
  rdl: number;
  cpf: number;
  vat: number;
  /** duty + excise + rdl + cpf + vat */
  total: number;
}

export function assessLineTaxes(cif: number, fob: number, rates: LineTaxRates, opts: LineTaxOptions = {}): LineTaxes {
  const duty = cif * rates.duty / 100;
  const excise = (cif + duty) * rates.excise / 100;
  const rdl = cif * rates.rdl / 100;
  const cpf = ((opts.cpfBasis ?? 'FOB') === 'CIF' ? cif : fob) * rates.cpf / 100;
  const vat = (cif + duty + excise + rdl + ((opts.vatIncludesCpf ?? true) ? cpf : 0)) * rates.vat / 100;
  return { duty, excise, rdl, cpf, vat, total: duty + excise + rdl + cpf + vat };
}
