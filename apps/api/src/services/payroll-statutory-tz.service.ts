import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';

/**
 * Tanzanian statutory payroll rates, and the one function that gives them to a workspace.
 *
 * In force since 1 July 2025. Checked again on 2026-12-16: the PAYE bands match PwC's current table and
 * the Finance Act 2026 left the payroll rates unchanged for 2026/27. The Skills Development Levy applies
 * from 10 employees. Rates are effective-dated and belong to the workspace, so it can correct its own
 * and last year's payslips still reproduce.
 */
export const TZ_JURISDICTION = 'TZ';
export const TZ_EFFECTIVE_FROM = '2025-07-01';   // Tanzanian fiscal year start

/**
 * Monthly PAYE, resident employees. fixed_amount is the cumulative tax at the
 * foot of each band, exactly as the published table states it.
 */
const RESIDENT_BANDS = [
  { seq: 1, lower: 0,         upper: 270000,  rate: 0,  fixed: 0 },
  { seq: 2, lower: 270000,    upper: 520000,  rate: 8,  fixed: 0 },
  { seq: 3, lower: 520000,    upper: 760000,  rate: 20, fixed: 20000 },
  { seq: 4, lower: 760000,    upper: 1000000, rate: 25, fixed: 68000 },
  { seq: 5, lower: 1000000,   upper: null,    rate: 30, fixed: 128000 },
];

/** Non-residents pay a flat rate on Tanzanian-sourced employment income, with
 *  no tax-free band at all — hence one row starting at zero. */
const NON_RESIDENT_BANDS = [
  { seq: 1, lower: 0, upper: null, rate: 15, fixed: 0 },
];

const SCHEMES = [
  {
    code: 'NSSF', name: 'Social Security (NSSF / PSSSF)',
    employeePct: 10, employerPct: 10, base: 'BASIC',
    // The one flag that decides whether every payslip in the country is right.
    reducesTaxBase: true, minEmployees: 0, onPayslip: true,
  },
  {
    code: 'NHIF', name: 'Health Insurance (NHIF)',
    employeePct: 3, employerPct: 3, base: 'GROSS',
    // Not deductible against income tax, unlike the retirement fund above.
    reducesTaxBase: false, minEmployees: 0, onPayslip: true,
  },
  {
    code: 'WCF', name: "Workers' Compensation Fund",
    employeePct: 0, employerPct: 0.5, base: 'GROSS',
    reducesTaxBase: false, minEmployees: 0, onPayslip: false,
  },
  {
    code: 'SDL', name: 'Skills Development Levy',
    employeePct: 0, employerPct: 3.5, base: 'GROSS',
    // Applies only from 10 employees. As data, a tenant that grows across the
    // line starts owing it without anyone having to remember.
    reducesTaxBase: false, minEmployees: 10, onPayslip: false,
  },
];

const COMPONENT_TYPES = [
  { code: 'HOUSING',   name: 'Housing Allowance',   direction: 'EARNING',   taxable: true,  statutory: false },
  { code: 'TRANSPORT', name: 'Transport Allowance', direction: 'EARNING',   taxable: true,  statutory: false },
  { code: 'SPECIAL',   name: 'Special Allowance',   direction: 'EARNING',   taxable: true,  statutory: false },
  // Genuinely non-taxable, so it exercises the taxable/non-taxable split rather
  // than leaving that path unproven.
  { code: 'PER_DIEM',  name: 'Per Diem',            direction: 'EARNING',   taxable: false, statutory: false },
  { code: 'HESLB',     name: 'HESLB Loan Repayment', direction: 'DEDUCTION', taxable: false, statutory: false },
  { code: 'SALARY_ADV', name: 'Salary Advance',     direction: 'DEDUCTION', taxable: false, statutory: false },
];

/** Adds what is missing and never changes a rate that is already there. Says whether the bands were added. */
export async function loadTanzaniaPayrollRates(trx: Transaction<Database>, tenantId: string): Promise<boolean> {
  const has = await trx.selectFrom('payroll_tax_bands').select('id')
    .where('tenant_id', '=', tenantId).where('jurisdiction', '=', TZ_JURISDICTION).limit(1).executeTakeFirst();
  if (!has) {
    for (const [residency, bands] of [['RESIDENT', RESIDENT_BANDS], ['NON_RESIDENT', NON_RESIDENT_BANDS]] as const) {
      await trx.insertInto('payroll_tax_bands').values(bands.map(b => ({
        tenant_id: tenantId, jurisdiction: TZ_JURISDICTION, residency,
        seq: b.seq, lower_bound: b.lower, upper_bound: b.upper,
        rate_pct: b.rate, fixed_amount: b.fixed, effective_from: TZ_EFFECTIVE_FROM,
      })) as any).execute();
    }
  }
  const schemes = new Set((await trx.selectFrom('payroll_contribution_schemes').select('code')
    .where('tenant_id', '=', tenantId).where('jurisdiction', '=', TZ_JURISDICTION).execute()).map(s => s.code));
  const newSchemes = SCHEMES.filter(s => !schemes.has(s.code));
  if (newSchemes.length) await trx.insertInto('payroll_contribution_schemes').values(newSchemes.map(s => ({
    tenant_id: tenantId, jurisdiction: TZ_JURISDICTION, code: s.code, name: s.name,
    employee_pct: s.employeePct, employer_pct: s.employerPct, calc_base: s.base,
    reduces_tax_base: s.reducesTaxBase, min_employees: s.minEmployees,
    on_payslip: s.onPayslip, active: true, effective_from: TZ_EFFECTIVE_FROM,
  })) as any).execute();
  const types = new Set((await trx.selectFrom('payroll_component_types').select('code')
    .where('tenant_id', '=', tenantId).execute()).map(c => c.code));
  const newTypes = COMPONENT_TYPES.filter(c => !types.has(c.code));
  if (newTypes.length) await trx.insertInto('payroll_component_types').values(newTypes.map(c => ({
    tenant_id: tenantId, code: c.code, name: c.name, direction: c.direction,
    taxable: c.taxable, statutory: c.statutory, frequency: 'MONTHLY', active: true,
  })) as any).execute();
  return !has;
}
