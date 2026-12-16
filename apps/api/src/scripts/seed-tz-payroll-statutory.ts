/**
 * Tanzanian statutory payroll reference data.
 *
 * Rates as published for 2025/26 and confirmed against TRA guidance and PwC's
 * Tanzania rate summaries, not copied from another product's screen. Where the
 * competitor's demo and the current law disagree, the law wins — its help text
 * still states the skills-levy threshold as 4 employees, which is the pre-2022
 * figure; it has been 10 since.
 *
 * Seeded per tenant and effective-dated, so a tenant may edit its own rates
 * without touching anyone else's, and last year's payslips still reproduce.
 *
 *   PROBE=1 npx tsx src/scripts/seed-tz-payroll-statutory.ts
 *   PROBE=1 npx tsx src/scripts/seed-tz-payroll-statutory.ts --clear
 */
import { db } from '../db/client.js';
import { TZ_JURISDICTION, TZ_EFFECTIVE_FROM, loadTanzaniaPayrollRates } from '../services/payroll-statutory-tz.service.js';

async function main() {
  if (process.env.PROBE !== '1') {
    console.log('This writes statutory reference data. Re-run with PROBE=1.');
    return;
  }

  const tenants = await db.selectFrom('tenants').select(['id', 'name']).execute();
  if (tenants.length === 0) { console.error('No tenants.'); await db.destroy(); return; }

  if (process.argv.includes('--clear')) {
    const b = await db.deleteFrom('payroll_tax_bands').where('jurisdiction', '=', TZ_JURISDICTION).returning('id').execute();
    const s = await db.deleteFrom('payroll_contribution_schemes').where('jurisdiction', '=', TZ_JURISDICTION).returning('id').execute();
    const c = await db.deleteFrom('payroll_component_types').returning('id').execute();
    console.log(`Removed ${b.length} bands, ${s.length} schemes, ${c.length} component types.`);
    await db.destroy();
    return;
  }

  for (const t of tenants) {
    const added = await db.transaction().execute(trx => loadTanzaniaPayrollRates(trx, t.id));
    console.log(added ? `  seeded ${t.name}` : `  skip  ${t.name} — already has tax bands`);
  }

  console.log(`\nTanzania, effective ${TZ_EFFECTIVE_FROM}:`);
  console.log('  PAYE resident   0–270,000 nil · 8% · 20,000+20% · 68,000+25% · 128,000+30%');
  console.log('  PAYE non-res    flat 15%, no tax-free band');
  console.log('  NSSF/PSSSF      10% + 10% of basic, deducted before income tax');
  console.log('  NHIF            3% + 3% of gross, NOT deducted before income tax');
  console.log('  WCF             0.5% of gross, employer only');
  console.log('  SDL             3.5% of gross, employer only, from 10 employees');
  console.log('\n  Undo with: PROBE=1 npx tsx src/scripts/seed-tz-payroll-statutory.ts --clear\n');
  await db.destroy();
}

main().catch(async (e) => { console.error(e); await db.destroy(); process.exit(1); });
