/**
 * Default tax settings for an estimate, taken from the dated rule set that
 * governs its declaration date (customs.service.ts TAX_RULES): CPF 0.6% before
 * 1 Jul 2026 and 1% from then, and so on. The bases follow what ClearOS has
 * always used (CPF on FOB, VAT base including CPF). Every value is stored on
 * the estimate, so a later rule change never rewrites an issued one.
 */
import { getTaxRules } from '../customs.service.js';
import type { LcTaxSettings } from './engine.js';

export function defaultTaxSettings(declarationDate?: string | null): LcTaxSettings & { rule_set_id: string; rule_set_source: string } {
  const rules = getTaxRules(declarationDate ?? null);
  return {
    rdl_rate: rules.fallback_rdl_rate,
    cpf_rate: rules.fallback_cpf_rate,
    cpf_basis: 'FOB',
    vat_rate: rules.fallback_vat_rate,
    vat_base_includes_cpf: true,
    charges_vat_rate: rules.fallback_vat_rate,
    tbs_penalty: false,
    tbs_penalty_rate: 15,
    rule_set_id: rules.id,
    rule_set_source: rules.source_document,
  };
}
