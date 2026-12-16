import { withTenant, type Database } from '../db/client.js';
import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import { toDateParam } from '../utils/dates.js';
import type {
  PostingRequest,
  TrialBalanceReport,
  BalanceSheetReport,
  ProfitLossReport,
  LedgerReport,
  AgedReport
} from '@hudumika/types';

// Standard chart of accounts every tenant needs for GLService.post() to be
// able to resolve the account codes it posts against (AR/cash/VAT/etc.) —
// same set migration 021_finance_gl.sql seeded for tenants that existed at
// the time, but nothing seeds this for a tenant created afterward. Every
// tenant onboarded since then has had zero chart_of_accounts rows, meaning
// any GL posting (recording an invoice or bill payment) throws a 500
// ("null value in column account_id violates not-null constraint") the
// first time it's attempted.
const STANDARD_COA: { code: string; name: string; type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'; subtype: string; parentCode?: string; normalBalance: 'DEBIT' | 'CREDIT' }[] = [
  { code: '1000', name: 'Cash and Cash Equivalents', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  { code: '1001', name: 'Cash on Hand', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1010', name: 'Bank Account (TZS)', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1011', name: 'Bank Account (USD)', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1020', name: 'Card Settlement Clearing', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1021', name: 'Mobile Money Clearing', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1022', name: 'Other Payment Clearing', type: 'ASSET', subtype: 'CURRENT_ASSET', parentCode: '1000', normalBalance: 'DEBIT' },
  { code: '1100', name: 'Accounts Receivable', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  // Recoverable input tax is money the revenue authority owes you, so it is an
  // asset in its own right. It used to be posted as a debit against 2200 (the
  // output-tax liability), which netted the two halves of a VAT return into one
  // balance and made neither reportable. See migration 181.
  { code: '1150', name: 'VAT Input (Recoverable)', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  // Construction progress certificates (M12) — the retention a client holds
  // back from a certified payment is genuinely collectible later (once the
  // defects-liability period ends), so it is a real receivable, kept
  // distinct from 1100 so it doesn't get reported as money due now.
  // Backfilled to existing tenants by migration 738.
  { code: '1130', name: 'Retention Receivable', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  // Customer loans (FinOps lending, Gulax financing): Dr on disbursement, Cr by the principal
  // part of each repayment. Backfilled to existing tenants by migration 961.
  { code: '1140', name: 'Loans Receivable (Customer Financing)', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  { code: '1200', name: 'Prepaid Expenses', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  // Deferred tax (M3) — fixed-asset timing differences only. Backfilled to
  // existing tenants by migration 333.
  { code: '1250', name: 'Deferred Tax Asset', type: 'ASSET', subtype: 'DEFERRED_TAX', normalBalance: 'DEBIT' },
  { code: '1300', name: 'Inventory', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  { code: '1310', name: 'Production work in progress', type: 'ASSET', subtype: 'CURRENT_ASSET', normalBalance: 'DEBIT' },
  { code: '1500', name: 'Fixed Assets (net)', type: 'ASSET', subtype: 'FIXED_ASSET', normalBalance: 'DEBIT' },
  { code: '1501', name: 'Office Equipment', type: 'ASSET', subtype: 'FIXED_ASSET', parentCode: '1500', normalBalance: 'DEBIT' },
  { code: '1502', name: 'Motor Vehicles', type: 'ASSET', subtype: 'FIXED_ASSET', parentCode: '1500', normalBalance: 'DEBIT' },
  { code: '1503', name: 'Accumulated Depreciation', type: 'ASSET', subtype: 'FIXED_ASSET', parentCode: '1500', normalBalance: 'CREDIT' },
  { code: '2000', name: 'Accounts Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // A receipt physically arrives before the supplier's bill does — not yet
  // an Accounts Payable line (no bill to pay against), but a real clearing
  // liability until bill-matching flips it. Backfilled to existing tenants
  // by migration 486.
  { code: '2050', name: 'Goods Received Not Invoiced', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2100', name: 'Accrued Liabilities', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Unapplied customer overpayments (M10) — kept off 2100/2200, its own
  // liability until applied to a future invoice. Backfilled to existing
  // tenants by migration 339.
  { code: '2150', name: 'Customer Credits Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2160', name: 'Gift Card Liability', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2170', name: 'Loyalty Points Liability', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Refundable deposits held (Gulax hire): Cr when received, Dr when applied to the invoice
  // or refunded. Backfilled to existing tenants by migration 962.
  { code: '2180', name: 'Customer Deposits Held', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Gulax insurance marketplace: premium a distributor collected and still owes the insurer.
  // Backfilled to existing tenants by migration 994 (as are 4620, 4630, 5720 and 5730).
  { code: '2190', name: 'Insurance Premiums Held for Insurers', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2200', name: 'VAT Output (Payable)', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2300', name: 'Withholding Tax Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Payroll's own liability accounts — kept separate from 2300 (WHT on
  // supplier payments, a different tax) and from each other, since PAYE and
  // statutory contributions (NSSF/NHIF/WCF/etc — payroll aggregates every
  // employee-side scheme into one figure) are remitted separately.
  // Backfilled to existing tenants by migration 294.
  { code: '2110', name: 'PAYE Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2120', name: 'Statutory Contributions Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Corporate income tax (M2) — kept off 2100/5900 the way WHT/PAYE already
  // are, and given its own subtype (not OPERATING_EXPENSE) so the P&L can
  // bucket it onto its own "after tax" line rather than folding into
  // ordinary operating costs. Backfilled to existing tenants by migration 332.
  { code: '2400', name: 'Income Tax Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2450', name: 'Deferred Tax Liability', type: 'LIABILITY', subtype: 'DEFERRED_TAX', normalBalance: 'CREDIT' },
  { code: '2500', name: 'Long-term Loans', type: 'LIABILITY', subtype: 'LONG_TERM_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2550', name: 'Amounts Due to Owners and Directors', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2700', name: 'Client Trust Funds Held', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '2710', name: 'Agent Float Held', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Fintech wallets (M29) — money a customer holds in their platform wallet
  // is owed BACK to them, so it is a liability, not the business's own cash
  // (contrast Petti's per-wallet accounts, which are internal company
  // float and sit on the asset side). Backfilled to existing tenants by
  // migration 727.
  { code: '2720', name: 'Customer Wallet Liability', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  // Dividends (M6) — declared/paid as two distinct events. Backfilled to
  // existing tenants by migration 335.
  { code: '2600', name: 'Dividends Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normalBalance: 'CREDIT' },
  { code: '3000', name: 'Share Capital', type: 'EQUITY', subtype: 'EQUITY', normalBalance: 'CREDIT' },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY', subtype: 'RETAINED_EARNINGS', normalBalance: 'CREDIT' },
  { code: '4000', name: 'Sales Revenue', type: 'REVENUE', subtype: 'OPERATING_REVENUE', normalBalance: 'CREDIT' },
  { code: '4100', name: 'Customs Clearance Fees', type: 'REVENUE', subtype: 'OPERATING_REVENUE', normalBalance: 'CREDIT' },
  { code: '4200', name: 'Port Handling Revenue', type: 'REVENUE', subtype: 'OPERATING_REVENUE', normalBalance: 'CREDIT' },
  { code: '4300', name: 'Transport Revenue', type: 'REVENUE', subtype: 'OPERATING_REVENUE', normalBalance: 'CREDIT' },
  { code: '4500', name: 'Other Revenue', type: 'REVENUE', subtype: 'OTHER_REVENUE', normalBalance: 'CREDIT' },
  // Fintech wallets (M29) — fee income on wallet transactions (deposit/
  // withdrawal/transfer fees), kept separate from 4500 so it's reportable
  // on its own line. Backfilled to existing tenants by migration 727.
  { code: '4600', name: 'Fintech Transaction Fee Income', type: 'REVENUE', subtype: 'OPERATING_REVENUE', normalBalance: 'CREDIT' },
  // Interest part of loan repayments. Backfilled to existing tenants by migration 961.
  { code: '4610', name: 'Loan Interest Income', type: 'REVENUE', subtype: 'OTHER_REVENUE', normalBalance: 'CREDIT' },
  { code: '4620', name: 'Insurance Premium Income', type: 'REVENUE', subtype: 'OTHER_REVENUE', normalBalance: 'CREDIT' },
  { code: '4630', name: 'Insurance Commission Income', type: 'REVENUE', subtype: 'OTHER_REVENUE', normalBalance: 'CREDIT' },
  { code: '4640', name: 'Insurance Claim Proceeds', type: 'REVENUE', subtype: 'OTHER_REVENUE', normalBalance: 'CREDIT' },
  { code: '5000', name: 'Direct Purchase & Service Costs', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  { code: '5001', name: 'Freight Costs', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  { code: '5002', name: 'Transport Costs', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  { code: '5003', name: 'Storage & Demurrage', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  // Posts against 1300 Inventory (already seeded, unused until this) on
  // every 'issue' movement, at the item's running weighted-average cost.
  { code: '5010', name: 'Cost of Goods Sold', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  { code: '5020', name: 'Direct engagement costs', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  // A negative count correction (stock physically missing) debits this and
  // credits 1300; a positive one (stock physically found) does the reverse —
  // one account for both directions, same convention as 5202 below.
  // Backfilled to existing tenants by migration 486.
  { code: '5011', name: 'Inventory Shrinkage/Write-off', type: 'EXPENSE', subtype: 'COST_OF_SERVICES', normalBalance: 'DEBIT' },
  { code: '5720', name: 'Insurance Commission Expense', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5730', name: 'Insurance Claims Paid', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5740', name: 'Insurance Expense', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5100', name: 'Salaries & Wages', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  // Employer-side cost of employing people (contributions matched/paid on
  // top of gross pay), kept out of 5100 for the same "spelled out, not
  // blended" reason payroll.routes.ts's own totals breakdown gives.
  { code: '5110', name: 'Employer Payroll Contributions', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  // Posts against 1501/1502 (asset cost, already seeded) and 1503
  // (Accumulated Depreciation, already seeded but unused until this).
  { code: '5111', name: 'Depreciation Expense', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5101', name: 'Office Rent', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5102', name: 'Utilities', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  // Platform subscription/software fees (Hudumika's own invoice, when paid
  // from a Petti wallet — billing.routes.ts). Backfilled to existing
  // tenants by migration 391.
  { code: '5103', name: 'Software & Subscription Fees', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5200', name: 'Bank Charges', type: 'EXPENSE', subtype: 'FINANCE_COST', normalBalance: 'DEBIT' },
  { code: '5201', name: 'Interest Expense', type: 'EXPENSE', subtype: 'FINANCE_COST', normalBalance: 'DEBIT' },
  // Period-end FX revaluation (M7) — one net line for both directions
  // (a loss debits it, a gain credits it), same shape the plan specified.
  // Backfilled to existing tenants by migration 336.
  { code: '5202', name: 'Foreign Exchange Gain/(Loss)', type: 'EXPENSE', subtype: 'FINANCE_COST', normalBalance: 'DEBIT' },
  // Cent-level residue when a caller rounds gross, net and tax separately
  // (GLService.post books it here rather than posting an unbalanced entry).
  // Backfilled to existing tenants by migration 936.
  { code: '5203', name: 'Rounding Differences', type: 'EXPENSE', subtype: 'FINANCE_COST', normalBalance: 'DEBIT' },
  // Catch-all for a directly-recorded expense whose category maps to nothing
  // more specific (e.g. "Miscellaneous"). Without it those expenses would have
  // no GL account to post to. Backfilled to existing tenants by migration 216.
  { code: '5900', name: 'Other Operating Expenses', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5910', name: 'Loyalty Points Expense', type: 'EXPENSE', subtype: 'OPERATING_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5950', name: 'Income Tax Expense', type: 'EXPENSE', subtype: 'TAX_EXPENSE', normalBalance: 'DEBIT' },
  { code: '5951', name: 'Deferred Tax Expense', type: 'EXPENSE', subtype: 'TAX_EXPENSE', normalBalance: 'DEBIT' },
];

/** Rounding residue larger than this is a real imbalance, not rounding. */
const MAX_ROUNDING_CENTS_PER_LINE = 1;

/**
 * Rounds every line to the cent (journal_lines stores NUMERIC(18,2), so this
 * is what the database would keep anyway) and books any leftover cent to
 * 5203 Rounding Differences, so the stored entry balances exactly. A gap
 * bigger than one cent per line is a real imbalance and is refused.
 */
export function balanceToTheCent(input: PostingRequest['lines']): (PostingRequest['lines'][number] & { debit: number; credit: number })[] {
  const cents = (v: number | undefined) => Math.round((Number(v) || 0) * 100);
  const lines = input.map(l => ({ ...l, debit: cents(l.debit) / 100, credit: cents(l.credit) / 100 }));
  const dr = input.reduce((s, l) => s + cents(l.debit), 0);
  const cr = input.reduce((s, l) => s + cents(l.credit), 0);
  const diff = dr - cr;
  if (diff === 0) return lines;
  if (Math.abs(diff) > Math.max(1, input.length * MAX_ROUNDING_CENTS_PER_LINE)) {
    throw new Error(`Journal entry does not balance: DR ${(dr / 100).toFixed(2)} ≠ CR ${(cr / 100).toFixed(2)}`);
  }
  const first = input.find(l => l.currency) ?? {};
  return [...lines, {
    accountCode: '5203', debit: diff < 0 ? -diff / 100 : 0, credit: diff > 0 ? diff / 100 : 0,
    description: 'Rounding difference', currency: (first as any).currency, exchangeRate: (first as any).exchangeRate,
  }];
}

export class GLService {
  /**
   * Seeds the standard chart of accounts for a tenant. Idempotent — safe to
   * call on every tenant creation and re-runnable via backfill migration,
   * since (tenant_id, code) is unique and conflicts are ignored.
   */
  static async seedChartOfAccounts(trx: Transaction<Database> | Kysely<Database>, tenantId: string): Promise<void> {
    const existing = await trx.selectFrom('chart_of_accounts').select('code').where('tenant_id', '=', tenantId).execute();
    if (existing.length > 0) return;

    const codeToId = new Map<string, string>();
    for (const acc of STANDARD_COA) {
      const row = await trx.insertInto('chart_of_accounts').values({
        tenant_id: tenantId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        subtype: acc.subtype,
        parent_id: acc.parentCode ? (codeToId.get(acc.parentCode) ?? null) : null,
        normal_balance: acc.normalBalance,
        is_system: true,
      }).onConflict(oc => oc.columns(['tenant_id', 'code']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (row) codeToId.set(acc.code, row.id);
    }
  }

  /** Core posting engine — the ONLY path that writes to journal_lines */
  static async post(tenantId: string, req: PostingRequest, transaction?: Transaction<Database>): Promise<string> {
    const execute = async (trx: Transaction<Database>) => {
      // Serialize numbering, including callers posting inside a larger business transaction.
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`gl:${tenantId}`}, 0))`.execute(trx);
      // 0. Same business event posted again (a retry, a double click): hand
      //    back the live entry instead of booking it twice.
      if (req.postingKey) {
        const live = await trx.selectFrom('journal_entries').select('id')
          .where('tenant_id', '=', tenantId).where('posting_key', '=', req.postingKey).where('status', '=', 'POSTED')
          .executeTakeFirst();
        if (live) return live.id;
      }

      // 1. Validate: lines must balance, to the cent as stored.
      const lines = balanceToTheCent(req.lines);

      // 1.5. A closed GL period blocks every posting path in one place —
      // deliberately here, not replicated per-route the way vat_periods'
      // assertPeriodOpen() is called from each of invoices/bills
      // individually. This is the one chokepoint every module in the
      // platform already posts through, so a single check here covers all
      // of them for free. closeGlPeriod() posts its own closing entry
      // *before* marking the period closed, so it never trips this itself.
      const entryDateOnly = req.entryDate.slice(0, 10);
      const closedPeriod = await trx.selectFrom('gl_periods').select(['id', 'name'])
        .where('tenant_id', '=', tenantId).where('status', '=', 'closed')
        .where('period_start', '<=', entryDateOnly).where('period_end', '>=', entryDateOnly)
        .executeTakeFirst();
      if (closedPeriod) {
        throw new Error(`The period "${closedPeriod.name}" is closed — this date falls inside it. Reopen the period before posting here.`);
      }

      // 2. Resolve account IDs from codes
      const codes = lines.map(l => l.accountCode);
      const accounts = await trx
        .selectFrom('chart_of_accounts')
        .select(['id', 'code'])
        .where('tenant_id', '=', tenantId)
        .where('code', 'in', codes)
        .execute();
      
      const codeToId = Object.fromEntries(accounts.map(a => [a.code, a.id]));
      // A workspace set up before an account joined the standard chart doesn't have it yet. Add it
      // the first time it's needed; a code that isn't standard is still refused below.
      for (const code of new Set(codes)) {
        const std = codeToId[code] ? undefined : STANDARD_COA.find(a => a.code === code);
        if (!std) continue;
        const added = await trx.insertInto('chart_of_accounts').values({
          tenant_id: tenantId, code: std.code, name: std.name, type: std.type, subtype: std.subtype,
          parent_id: null, normal_balance: std.normalBalance, is_system: true,
        }).onConflict(oc => oc.columns(['tenant_id', 'code']).doUpdateSet({ code: std.code })).returning('id').executeTakeFirstOrThrow();
        codeToId[code] = added.id;
      }
      const unknown = [...new Set(codes.filter(c => !codeToId[c]))];
      if (unknown.length) throw new Error(`Unknown account code${unknown.length > 1 ? 's' : ''} in the chart of accounts: ${unknown.join(', ')}`);

      // 3. Generate entry number (JE-YYYY-NNNN)
      //
      // MAX-of-existing-suffixes, not COUNT(*) — a count undercounts once any
      // row in the sequence has ever been deleted (reverseBySource() hard-
      // deletes; a voided credit note, or any edited-and-reposted document,
      // does exactly that), so COUNT+1 can recompute a number that still
      // exists further up the sequence and collide on the unique constraint.
      // Confirmed live: deleting JE-2026-0006 while 0001-0005 and 0007
      // remained left COUNT=6, so the next post tried to reuse 0007 and
      // failed. A gap in the sequence is fine and expected; a duplicate is not.
      const year = new Date(req.entryDate).getFullYear();
      const existing = await trx
        .selectFrom('journal_entries')
        .select('entry_number')
        .where('tenant_id', '=', tenantId)
        .where('entry_number', 'like', `JE-${year}-%`)
        .execute();
      const maxSeq = existing.reduce((max, row) => {
        const n = Number(row.entry_number.slice(`JE-${year}-`.length));
        return Number.isFinite(n) && n > max ? n : max;
      }, 0);
      const seq = String(maxSeq + 1).padStart(4, '0');
      const entryNumber = `JE-${year}-${seq}`;

      // 4. Insert header
      const [entry] = await trx
        .insertInto('journal_entries')
        .values({
          tenant_id:     tenantId,
          entry_number:  entryNumber,
          entry_date:    new Date(req.entryDate),
          reference:     req.reference ?? null,
          description:   req.description,
          status:        'POSTED',
          source_module: req.sourceModule,
          source_id:     req.sourceId ?? null,
          created_by:    req.createdBy ?? null,
          entity_id:     req.entityId ?? null,
          posting_key:   req.postingKey ?? null,
          posted_at:     new Date(),
        })
        .returning('id')
        .execute();

      // 5. Insert lines
      await trx
        .insertInto('journal_lines')
        .values(
          lines.map((l, i) => ({
            journal_entry_id: entry.id,
            account_id:       codeToId[l.accountCode],
            debit:            l.debit,
            credit:           l.credit,
            description:      l.description ?? null,
            currency:         l.currency ?? 'TZS',
            exchange_rate:    l.exchangeRate ?? 1,
            dimensions:       l.dimensions ?? {},
            sort_order:       i,
          }))
        )
        .execute();

      return entry.id;
    };
    return transaction ? execute(transaction) : withTenant(tenantId, execute);
  }

  /**
   * Reverse every journal entry previously posted for a given source record,
   * so the caller can re-post the corrected figures without double-counting.
   * Used when a source document is edited or deleted — e.g. an expense's
   * amount changes, or it is removed entirely. Scoped to the one source, so
   * it can never touch another module's entries.
   *
   * Used to hard-DELETE journal_lines/journal_entries instead of reversing
   * them — the only place in this codebase that ever did that (every other
   * undo path, e.g. voidEntry below, posts a mirror-image reversal and marks
   * the original VOIDED). That silently destroyed the audit trail for
   * exactly the entries most likely to need correcting, and left a
   * permanent gap in that tenant's entry-number sequence (see the
   * MAX-of-suffix comment on post() above — it must stay even after this
   * fix, since it guards against damage already done, not just future
   * deletes). Now delegates to voidEntry() per matching, not-yet-voided
   * entry — same reversal shape as every other undo path.
   */
  static async reverseBySource(tenantId: string, sourceModule: string, sourceId: string, actorId: string | null, reason: string, transaction?: Transaction<Database>): Promise<void> {
    const findEntries = async (trx: Transaction<Database>) =>
      trx.selectFrom('journal_entries').select('id')
        .where('tenant_id', '=', tenantId)
        .where('source_module', '=', sourceModule)
        .where('source_id', '=', sourceId)
        .where('voided_at', 'is', null)
        .where('reverses_entry_id', 'is', null)
        .execute();
    const entries = transaction ? await findEntries(transaction) : await withTenant(tenantId, findEntries);
    for (const entry of entries) {
      await this.voidEntry(tenantId, entry.id, actorId, reason, transaction);
    }
  }

  /**
   * Void a single, specific journal entry by posting its mirror image
   * (debits/credits swapped) and marking the original VOIDED — same
   * reversal-not-deletion shape as vat-period.service.ts's
   * reverseDocumentJournals, generalized to any entry by id rather than
   * scoped to one (sourceModule, sourceId) pair. This is what
   * POST /journal-entries/:id/void uses: a manually-posted entry had no way
   * to be undone through the API at all before this existed.
   */
  static async voidEntry(tenantId: string, entryId: string, actorId: string | null, reason: string, transaction?: Transaction<Database>): Promise<string> {
    const execute = async (trx: Transaction<Database>) => {
      await sql`select pg_advisory_xact_lock(hashtextextended(${`gl:${tenantId}`}, 0))`.execute(trx);
      const entry = await trx.selectFrom('journal_entries')
        .select(['id', 'entry_number', 'reference', 'description', 'source_module', 'source_id', 'voided_at'])
        .where('tenant_id', '=', tenantId).where('id', '=', entryId).forUpdate().executeTakeFirst();
      if (!entry) throw new Error('Journal entry not found');
      if (entry.voided_at) throw new Error('This entry has already been voided');
      if (entry.source_module === 'AP') {
        const attachedCredit = await trx.selectFrom('supplier_return_credit_evidence').select('return_id')
          .where('tenant_id', '=', tenantId).where('journal_entry_id', 'is not', null)
          .where(eb => eb.or([
            eb('journal_entry_id', '=', entryId),
            ...(entry.source_id ? [eb('bill_id', '=', entry.source_id)] : []),
          ])).executeTakeFirst();
        if (attachedCredit) throw new Error('This journal belongs to a bill or supplier return with an applied credit.');
      } else if (entry.source_module === 'EXPENSE' && entry.reference && /^\d+$/.test(entry.reference)) {
        const attachedReturn = await trx.selectFrom('purchase_order_returns').select('id')
          .where('tenant_id', '=', tenantId).where('stock_movement_id', '=', entry.reference)
          .where('posted_at', 'is not', null).executeTakeFirst();
        if (attachedReturn) throw new Error('This journal belongs to a posted supplier return.');
      }

      const allocations = await trx.selectFrom('finance_work_cost_allocations as c')
        .innerJoin('journal_lines as l', 'l.id', 'c.source_journal_line_id')
        .select('c.allocation_journal_id').where('c.tenant_id', '=', tenantId)
        .where('l.journal_entry_id', '=', entryId).where('c.reversed_at', 'is', null).execute();
      for (const allocation of allocations) await this.voidEntry(tenantId, allocation.allocation_journal_id, actorId, `Source reversed: ${reason}`, trx);

      const lines = await trx.selectFrom('journal_lines as jl')
        .innerJoin('chart_of_accounts as a', 'a.id', 'jl.account_id')
        .select(['a.code', 'jl.debit', 'jl.credit', 'jl.description', 'jl.currency', 'jl.exchange_rate', 'jl.dimensions'])
        .where('a.tenant_id', '=', tenantId)
        .where('jl.journal_entry_id', '=', entry.id)
        .execute();

      const reversalId = await this.post(tenantId, {
        entryDate: new Date().toISOString().slice(0, 10),
        description: `Reversal of ${entry.description ?? entry.entry_number}`,
        reference: entry.reference ?? entry.entry_number,
        sourceModule: (entry.source_module as PostingRequest['sourceModule']) ?? 'MANUAL',
        sourceId: entry.source_id ?? undefined,
        createdBy: actorId ?? undefined,
        lines: lines.map(l => ({
          accountCode: l.code,
          debit: Number(l.credit) || 0,
          credit: Number(l.debit) || 0,
          currency: l.currency,
          exchangeRate: Number(l.exchange_rate),
          dimensions: l.dimensions,
          description: `Reversal: ${l.description ?? ''}`.trim(),
        })),
      }, trx);

      await trx.updateTable('journal_entries')
        .set({ voided_at: new Date(), voided_by: actorId, void_reason: reason, status: 'VOIDED', updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', entry.id).execute();

      // Tag the reversal so reverseBySource() can tell it apart from a real
      // source-tagged entry on a future edit of the same document — without
      // this, the reversal (which carries the same source_module/source_id
      // as the entry it reverses) would itself get caught and re-reversed
      // on the next edit, cascading indefinitely.
      await trx.updateTable('journal_entries')
        .set({ reverses_entry_id: entry.id })
        .where('tenant_id', '=', tenantId).where('id', '=', reversalId).execute();

      await trx.updateTable('finance_work_cost_allocations').set({ reversed_at: new Date() })
        .where('tenant_id', '=', tenantId).where('allocation_journal_id', '=', entryId).where('reversed_at', 'is', null).execute();

      return reversalId;
    };
    return transaction ? execute(transaction) : withTenant(tenantId, execute);
  }

  /** Trial balance — net movement per account for the period */
  static async trialBalance(tenantId: string, fromStr: string, toStr: string, transaction?: Transaction<Database>): Promise<TrialBalanceReport> {
    const from = new Date(fromStr);
    const to = new Date(toStr);

    const execute = async (trx: Transaction<Database>) => {
      // Get all accounts
      const accounts = await trx
        .selectFrom('chart_of_accounts')
        .select(['id', 'code', 'name', 'type', 'normal_balance'])
        .where('tenant_id', '=', tenantId)
        .orderBy('code', 'asc')
        .execute();

      // Get opening balances (before 'from' date)
      const openingBalances = await trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select(['journal_lines.account_id', trx.fn.sum('journal_lines.debit').as('debits'), trx.fn.sum('journal_lines.credit').as('credits')])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_entries.entry_date', '<', toDateParam(from))
        .groupBy('journal_lines.account_id')
        .execute();

      const openingMap = Object.fromEntries(openingBalances.map(b => [b.account_id, {
        debit: Number(b.debits || 0),
        credit: Number(b.credits || 0)
      }]));

      // Get period movements
      const periodMovements = await trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select(['journal_lines.account_id', trx.fn.sum('journal_lines.debit').as('debits'), trx.fn.sum('journal_lines.credit').as('credits')])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_entries.entry_date', '>=', toDateParam(from))
        .where('journal_entries.entry_date', '<=', toDateParam(to))
        .groupBy('journal_lines.account_id')
        .execute();

      const periodMap = Object.fromEntries(periodMovements.map(m => [m.account_id, {
        debit: Number(m.debits || 0),
        credit: Number(m.credits || 0)
      }]));

      const rows = accounts.map(a => {
        const op = openingMap[a.id] || { debit: 0, credit: 0 };
        const pe = periodMap[a.id] || { debit: 0, credit: 0 };

        const opening_debit = op.debit;
        const opening_credit = op.credit;
        const period_debit = pe.debit;
        const period_credit = pe.credit;
        const closing_debit = opening_debit + period_debit;
        const closing_credit = opening_credit + period_credit;

        return {
          account_id: a.id,
          account_code: a.code,
          account_name: a.name,
          account_type: a.type,
          opening_debit,
          opening_credit,
          period_debit,
          period_credit,
          closing_debit,
          closing_credit
        };
      });

      const totals = {
        debit: rows.reduce((s, r) => s + r.closing_debit, 0),
        credit: rows.reduce((s, r) => s + r.closing_credit, 0)
      };

      return {
        period: { from: fromStr, to: toStr },
        rows,
        totals
      };
    };
    return transaction ? execute(transaction) : withTenant(tenantId, execute);
  }

  /** Balance sheet — cumulative balances as at a date */
  static async balanceSheet(tenantId: string, dateStr: string): Promise<BalanceSheetReport> {
    const date = new Date(dateStr);

    return withTenant(tenantId, async (trx) => {
      // Get asset, liability, equity accounts
      const accounts = await trx
        .selectFrom('chart_of_accounts')
        .select(['id', 'code', 'name', 'type', 'subtype', 'normal_balance'])
        .where('tenant_id', '=', tenantId)
        .where('type', 'in', ['ASSET', 'LIABILITY', 'EQUITY'])
        .orderBy('code', 'asc')
        .execute();

      // Get cumulative balances
      const balances = await trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select(['journal_lines.account_id', trx.fn.sum('journal_lines.debit').as('debits'), trx.fn.sum('journal_lines.credit').as('credits')])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_entries.entry_date', '<=', toDateParam(date))
        .groupBy('journal_lines.account_id')
        .execute();

      const balanceMap = Object.fromEntries(balances.map(b => [b.account_id, {
        debit: Number(b.debits || 0),
        credit: Number(b.credits || 0)
      }]));

      const assets: any[] = [];
      const liabilities: any[] = [];
      const equity: any[] = [];

      accounts.forEach(a => {
        const bal = balanceMap[a.id] || { debit: 0, credit: 0 };
        // Net balance depending on normal balance type
        const netBalance = a.normal_balance === 'CREDIT'
          ? bal.credit - bal.debit
          : bal.debit - bal.credit;

        const row = {
          account_id: a.id,
          account_code: a.code,
          account_name: a.name,
          subtype: a.subtype as any,
          balance: netBalance
        };

        if (a.type === 'ASSET') assets.push(row);
        else if (a.type === 'LIABILITY') liabilities.push(row);
        else if (a.type === 'EQUITY') equity.push(row);
      });

      const totalAssets = assets.reduce((s, a) => s + a.balance, 0);
      const totalLiabilities = liabilities.reduce((s, l) => s + l.balance, 0);
      const totalEquity = equity.reduce((s, e) => s + e.balance, 0);

      return {
        date: dateStr,
        assets,
        liabilities,
        equity,
        totals: {
          assets: totalAssets,
          liabilities: totalLiabilities,
          equity: totalEquity
        }
      };
    });
  }

  /** Profit & loss — revenue and expense movements for a period */
  /** entityId: a real id restricts to one accounting_entities branch (M8); `null` restricts to entries never tagged to any entity; omit (undefined) for the tenant-wide consolidated view, which eliminates intercompany activity (see below) — every report's existing, unchanged default. */
  static async profitLoss(tenantId: string, fromStr: string, toStr: string, entityId?: string | null, businessLineId?: string): Promise<ProfitLossReport> {
    const from = new Date(fromStr);
    const to = new Date(toStr);

    return withTenant(tenantId, async (trx) => {
      let businessLine: { id: string; name: string; code: string } | undefined;
      if (businessLineId) {
        businessLine = await trx.selectFrom('finance_business_lines')
          .select(['id', 'name', 'code'])
          .where('tenant_id', '=', tenantId)
          .where('id', '=', businessLineId)
          .executeTakeFirst();
        if (!businessLine) throw new Error('Business line not found');
      }
      const accounts = await trx
        .selectFrom('chart_of_accounts')
        .select(['id', 'code', 'name', 'type', 'subtype', 'normal_balance'])
        .where('tenant_id', '=', tenantId)
        .where('type', 'in', ['REVENUE', 'EXPENSE'])
        .orderBy('code', 'asc')
        .execute();

      let movementsQuery = trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select(['journal_lines.account_id', trx.fn.sum('journal_lines.debit').as('debits'), trx.fn.sum('journal_lines.credit').as('credits')])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_entries.entry_date', '>=', toDateParam(from))
        .where('journal_entries.entry_date', '<=', toDateParam(to));
      if (businessLineId) {
        movementsQuery = movementsQuery.where(sql<boolean>`journal_lines.dimensions ->> 'business_line_id' = ${businessLineId}`);
      }
      if (entityId === null) {
        // Explicitly "unassigned" — entries never tagged to any entity.
        // Every intercompany leg is entity-tagged by construction, so this
        // slice can never contain one; no elimination needed here either
        // way. consolidatedProfitLoss() uses this instead of deriving
        // "Unassigned" by subtracting entity totals from the consolidated
        // total, which broke once the consolidated total below started
        // excluding intercompany activity that per-entity totals correctly
        // still include.
        movementsQuery = movementsQuery.where('journal_entries.entity_id', 'is', null);
      } else if (entityId) {
        movementsQuery = movementsQuery.where('journal_entries.entity_id', '=', entityId);
      } else {
        // Consolidated (no entity filter): postIntercompanyTransaction()
        // posts two real legs — the selling entity's revenue leg and the
        // buying entity's expense leg — each correct from that entity's
        // own book (which is why entityId-scoped calls above don't
        // exclude them), but not from the tenant's, where trade between
        // its own entities must eliminate rather than inflate both sides
        // of consolidated revenue and expenses (M2 of the corporate-tax
        // build-out; found while wiring CIT to read this total).
        movementsQuery = movementsQuery.where(sql<boolean>`NOT EXISTS (
          SELECT 1 FROM intercompany_transactions ic
          WHERE ic.tenant_id = journal_entries.tenant_id
            AND ic.status = 'posted'
            AND (ic.ar_journal_entry_id = journal_entries.id OR ic.ap_journal_entry_id = journal_entries.id)
        )`);
      }
      const movements = await movementsQuery.groupBy('journal_lines.account_id').execute();

      const movementMap = Object.fromEntries(movements.map(m => [m.account_id, {
        debit: Number(m.debits || 0),
        credit: Number(m.credits || 0)
      }]));

      const revenue: any[] = [];
      const expenses: any[] = [];

      accounts.forEach(a => {
        const mov = movementMap[a.id] || { debit: 0, credit: 0 };
        const netAmount = a.normal_balance === 'CREDIT'
          ? mov.credit - mov.debit
          : mov.debit - mov.credit;

        const row = {
          account_id: a.id,
          account_code: a.code,
          account_name: a.name,
          subtype: a.subtype as any,
          amount: netAmount
        };

        if (a.type === 'REVENUE') revenue.push(row);
        else if (a.type === 'EXPENSE') expenses.push(row);
      });

      const totalRevenue = revenue.reduce((s, r) => s + r.amount, 0);
      const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);

      return {
        period: { from: fromStr, to: toStr },
        business_line: businessLine ?? null,
        revenue,
        expenses,
        totals: {
          revenue: totalRevenue,
          expenses: totalExpenses,
          net: totalRevenue - totalExpenses
        }
      };
    });
  }

  /** Ledger — all movements for a single account */
  static async ledger(tenantId: string, accountCode: string, fromStr: string, toStr: string): Promise<LedgerReport> {
    const from = new Date(fromStr);
    const to = new Date(toStr);

    return withTenant(tenantId, async (trx) => {
      // Find the account
      const account = await trx
        .selectFrom('chart_of_accounts')
        .select(['id', 'code', 'name', 'type', 'normal_balance'])
        .where('tenant_id', '=', tenantId)
        .where('code', '=', accountCode)
        .executeTakeFirstOrThrow();

      // Opening balance (sum before 'from' date)
      const openingSum = await trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select([trx.fn.sum('journal_lines.debit').as('debits'), trx.fn.sum('journal_lines.credit').as('credits')])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_lines.account_id', '=', account.id)
        .where('journal_entries.entry_date', '<', toDateParam(from))
        .executeTakeFirst();

      const opDebits = Number(openingSum?.debits || 0);
      const opCredits = Number(openingSum?.credits || 0);
      const opening_balance = account.normal_balance === 'CREDIT'
        ? opCredits - opDebits
        : opDebits - opCredits;

      // Period entries
      const lines = await trx
        .selectFrom('journal_lines')
        .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
        .select([
          'journal_lines.id',
          'journal_entries.entry_date as date',
          'journal_entries.entry_number',
          'journal_entries.reference',
          'journal_entries.description',
          'journal_lines.debit',
          'journal_lines.credit',
          'journal_entries.source_module'
        ])
        .where('journal_entries.tenant_id', '=', tenantId)
        .where('journal_lines.account_id', '=', account.id)
        .where('journal_entries.entry_date', '>=', toDateParam(from))
        .where('journal_entries.entry_date', '<=', toDateParam(to))
        .orderBy('journal_entries.entry_date', 'asc')
        .orderBy('journal_entries.entry_number', 'asc')
        .orderBy('journal_lines.sort_order', 'asc')
        .execute();

      let currentBalance = opening_balance;
      const entries = lines.map(l => {
        const dr = Number(l.debit || 0);
        const cr = Number(l.credit || 0);
        const net = account.normal_balance === 'CREDIT' ? cr - dr : dr - cr;
        currentBalance += net;

        return {
          id: l.id,
          // entry_date is a DATE, which the driver now hands back as the
          // literal 'YYYY-MM-DD' (see the type parser in db/client.ts) rather
          // than a Date at local midnight that JSON-serialised a day early.
          date: String(l.date).slice(0, 10),
          entry_number: l.entry_number,
          reference: l.reference,
          description: l.description || '',
          debit: dr,
          credit: cr,
          running_balance: currentBalance,
          source_module: l.source_module as any
        };
      });

      return {
        account: {
          id: account.id,
          code: account.code,
          name: account.name,
          type: account.type,
          normal_balance: account.normal_balance as any
        },
        period: { from: fromStr, to: toStr },
        opening_balance,
        entries,
        closing_balance: currentBalance
      };
    });
  }

  /**
   * Statement of Changes in Equity (M6 of the corporate-tax build-out).
   * Reuses `ledger()` unmodified for each EQUITY-type account's real
   * opening/closing balance — that math is already correct and shared
   * with every other report. Movement *attribution* (how much of the
   * period's change came from net income vs. dividends vs. something
   * else) runs as a separate targeted query per account, keyed off real
   * FKs — `gl_periods.closing_entry_id` for the year-end-close sweep,
   * `dividends.journal_entry_id`/`paid_journal_entry_id` for dividend
   * postings — never text/description matching. Anything posted to an
   * equity account outside those two known paths (a manual `GLService.post()`
   * doesn't prevent that) lands in an explicit "Other equity movements"
   * bucket rather than being silently folded into net income or dropped.
   */
  static async statementOfChangesInEquity(tenantId: string, periodStart: string, periodEnd: string) {
    return withTenant(tenantId, async (trx) => {
      const equityAccounts = await trx.selectFrom('chart_of_accounts')
        .select(['id', 'code', 'name', 'normal_balance'])
        .where('tenant_id', '=', tenantId).where('type', '=', 'EQUITY')
        .orderBy('code', 'asc').execute();

      const closingEntries = await trx.selectFrom('gl_periods').select('closing_entry_id')
        .where('tenant_id', '=', tenantId).where('closing_entry_id', 'is not', null)
        .where('period_end', '>=', periodStart).where('period_end', '<=', periodEnd).execute();
      const closingEntryIds = new Set(closingEntries.map(c => c.closing_entry_id).filter((id): id is string => !!id));

      const dividendRows = await trx.selectFrom('dividends').select(['journal_entry_id', 'paid_journal_entry_id'])
        .where('tenant_id', '=', tenantId).execute();
      const dividendEntryIds = new Set(
        dividendRows.flatMap(d => [d.journal_entry_id, d.paid_journal_entry_id]).filter((id): id is string => !!id)
      );

      const accounts = [];
      let totalOpening = 0, totalFromNetIncome = 0, totalDividends = 0, totalOther = 0, totalClosing = 0;

      for (const acct of equityAccounts) {
        const ledger = await GLService.ledger(tenantId, acct.code, periodStart, periodEnd);

        const movementLines = await trx.selectFrom('journal_lines')
          .innerJoin('journal_entries', 'journal_entries.id', 'journal_lines.journal_entry_id')
          .select(['journal_lines.journal_entry_id', 'journal_lines.debit', 'journal_lines.credit'])
          .where('journal_entries.tenant_id', '=', tenantId)
          .where('journal_lines.account_id', '=', acct.id)
          .where('journal_entries.entry_date', '>=', toDateParam(new Date(periodStart)))
          .where('journal_entries.entry_date', '<=', toDateParam(new Date(periodEnd)))
          .execute();

        let fromNetIncome = 0, dividendMovement = 0, other = 0;
        for (const l of movementLines) {
          const net = acct.normal_balance === 'CREDIT' ? Number(l.credit) - Number(l.debit) : Number(l.debit) - Number(l.credit);
          if (closingEntryIds.has(l.journal_entry_id)) fromNetIncome += net;
          else if (dividendEntryIds.has(l.journal_entry_id)) dividendMovement += net;
          else other += net;
        }

        accounts.push({
          code: acct.code, name: acct.name,
          opening: ledger.opening_balance, fromNetIncome, dividends: dividendMovement, other,
          closing: ledger.closing_balance,
        });
        totalOpening += ledger.opening_balance;
        totalFromNetIncome += fromNetIncome;
        totalDividends += dividendMovement;
        totalOther += other;
        totalClosing += ledger.closing_balance;
      }

      return {
        period: { from: periodStart, to: periodEnd },
        accounts,
        totals: {
          opening: totalOpening, fromNetIncome: totalFromNetIncome,
          dividends: totalDividends, other: totalOther, closing: totalClosing,
        },
      };
    });
  }

  /** Aged receivables — from unpaid/partial sales invoices */
  static async agedReceivables(tenantId: string): Promise<AgedReport> {
    return withTenant(tenantId, async (trx) => {
      const todayStr = new Date().toISOString().split('T')[0];
      const today = new Date(todayStr);

      // Fetch sales invoices that are Draft, Unpaid, Partial or Overdue
      const invoices = await trx
        .selectFrom('sales_invoices')
        .select(['id', 'client_name', 'received', 'due_date', 'bill_date', 'exchange_rate'])
        .where('tenant_id', '=', tenantId)
        .where('status', 'in', ['Unpaid', 'Partial', 'Overdue'])
        .execute();

      const customerMap: Record<string, any> = {};

      if (invoices.length > 0) {
        const invoiceIds = invoices.map(i => i.id);
        const allLines = await trx
          .selectFrom('sales_invoice_lines')
          .selectAll()
          .where('invoice_id', 'in', invoiceIds)
          .execute();

        // Fetch POSTED credit totals per invoice
        const creditTotals = new Map<string, number>();
        const creditResult = await sql<{ original_invoice_id: string; credited: string }>`
          SELECT cn.original_invoice_id, round(sum(cl.rate * cl.qty * (1 + coalesce(cl.tax_pct, 0) / 100)), 2) credited
          FROM credit_note_lines cl
          JOIN credit_notes cn ON cn.id = cl.credit_note_id
          WHERE cn.original_invoice_id = ANY(${sql`ARRAY[${sql.join(invoiceIds.map(id => sql`${id}::uuid`), sql`, `)}]`})
            AND cn.status = 'POSTED' AND cn.tenant_id = ${tenantId}
          GROUP BY cn.original_invoice_id
        `.execute(trx);
        for (const cr of creditResult.rows) {
          creditTotals.set(cr.original_invoice_id, Number(cr.credited) || 0);
        }

        invoices.forEach(inv => {
          const invLines = allLines.filter(l => l.invoice_id === inv.id);
          const clearingLines = invLines.filter(l => l.line_group === 'clearing' || l.line_group === 'other');
          const shippingLines = invLines.filter(l => l.line_group === 'shipping');
          const exRate = Number(inv.exchange_rate) || 1;

          const total_amount = clearingLines.reduce((s, l) => s + Number(l.qty) * Number(l.rate) * (1 + Number(l.tax_pct) / 100), 0)
            + shippingLines.reduce((s, l) => s + Number(l.qty) * Number(l.rate) * (1 + Number(l.tax_pct) / 100), 0) * exRate;

          const creditedAmount = creditTotals.get(inv.id) ?? 0;
          const unpaid = total_amount - Number(inv.received || 0) - creditedAmount;
          if (unpaid <= 0) return;

          const name = inv.client_name || 'Unknown Client';
          if (!customerMap[name]) {
            customerMap[name] = {
              entity_id: name,
              entity_name: name,
              current: 0,
              days_1_30: 0,
              days_31_60: 0,
              days_61_90: 0,
              days_90_plus: 0,
              total: 0,
              oldest_invoice_date: null as string | null
            };
          }

          const c = customerMap[name];
          c.total += unpaid;

          // Keep track of oldest invoice date
          const invBillDate = inv.bill_date ? new Date(inv.bill_date).toISOString().split('T')[0] : null;
          if (invBillDate) {
            if (!c.oldest_invoice_date || invBillDate < c.oldest_invoice_date) {
              c.oldest_invoice_date = invBillDate;
            }
          }

          // Age based on due_date
          const dueDate = inv.due_date ? new Date(inv.due_date) : today;
          const diffTime = today.getTime() - dueDate.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

          if (diffDays <= 0) {
            c.current += unpaid;
          } else if (diffDays <= 30) {
            c.days_1_30 += unpaid;
          } else if (diffDays <= 60) {
            c.days_31_60 += unpaid;
          } else if (diffDays <= 90) {
            c.days_61_90 += unpaid;
          } else {
            c.days_90_plus += unpaid;
          }
        });
      }

      const rows = Object.values(customerMap);
      const totals = {
        current: rows.reduce((s, r) => s + r.current, 0),
        days_1_30: rows.reduce((s, r) => s + r.days_1_30, 0),
        days_31_60: rows.reduce((s, r) => s + r.days_31_60, 0),
        days_61_90: rows.reduce((s, r) => s + r.days_61_90, 0),
        days_90_plus: rows.reduce((s, r) => s + r.days_90_plus, 0),
        total: rows.reduce((s, r) => s + r.total, 0),
      };

      return {
        as_of: todayStr,
        rows,
        totals
      };
    });
  }

  /** Aged payables — from unpaid/partial supplier bills */
  static async agedPayables(tenantId: string): Promise<AgedReport> {
    return withTenant(tenantId, async (trx) => {
      const todayStr = new Date().toISOString().split('T')[0];
      const today = new Date(todayStr);

      // Fetch supplier bills
      const bills = await trx
        .selectFrom('supplier_bills')
        .select(['id', 'supplier_name', 'total', 'paid_amount', 'credited_amount', 'due_date', 'bill_date'])
        .where('tenant_id', '=', tenantId)
        .where('status', 'in', ['POSTED', 'UNPAID', 'PARTIAL', 'OVERDUE'])
        .execute();

      const supplierMap: Record<string, any> = {};

      bills.forEach(b => {
        const unpaid = Number(b.total) - Number(b.paid_amount || 0) - Number(b.credited_amount);
        if (unpaid <= 0) return;

        const name = b.supplier_name || 'Unknown Supplier';
        if (!supplierMap[name]) {
          supplierMap[name] = {
            entity_id: name,
            entity_name: name,
            current: 0,
            days_1_30: 0,
            days_31_60: 0,
            days_61_90: 0,
            days_90_plus: 0,
            total: 0,
            oldest_invoice_date: null as string | null
          };
        }

        const s = supplierMap[name];
        s.total += unpaid;

        const billDate = b.bill_date ? new Date(b.bill_date).toISOString().split('T')[0] : null;
        if (billDate) {
          if (!s.oldest_invoice_date || billDate < s.oldest_invoice_date) {
            s.oldest_invoice_date = billDate;
          }
        }

        const dueDate = b.due_date ? new Date(b.due_date) : today;
        const diffTime = today.getTime() - dueDate.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays <= 0) {
          s.current += unpaid;
        } else if (diffDays <= 30) {
          s.days_1_30 += unpaid;
        } else if (diffDays <= 60) {
          s.days_31_60 += unpaid;
        } else if (diffDays <= 90) {
          s.days_61_90 += unpaid;
        } else {
          s.days_90_plus += unpaid;
        }
      });

      const rows = Object.values(supplierMap);
      const totals = {
        current: rows.reduce((s, r) => s + r.current, 0),
        days_1_30: rows.reduce((s, r) => s + r.days_1_30, 0),
        days_31_60: rows.reduce((s, r) => s + r.days_31_60, 0),
        days_61_90: rows.reduce((s, r) => s + r.days_61_90, 0),
        days_90_plus: rows.reduce((s, r) => s + r.days_90_plus, 0),
        total: rows.reduce((s, r) => s + r.total, 0),
      };

      return {
        as_of: todayStr,
        rows,
        totals
      };
    });
  }

  // ── Multi-entity accounting (M8) ────────────────────────────────────────
  // Additive on top of everything above: a tenant that never creates an
  // accounting_entities row keeps posting/reporting exactly as before —
  // entity_id stays NULL everywhere, and every report method's existing
  // no-filter behavior already IS the consolidated-across-everything view.

  static async listEntities(tenantId: string) {
    return withTenant(tenantId, (trx) =>
      trx.selectFrom('accounting_entities').selectAll()
        .where('tenant_id', '=', tenantId)
        .orderBy('name', 'asc')
        .execute()
    );
  }

  static async createEntity(tenantId: string, userId: string, data: { name: string; entityCode: string; countryCode?: string; currency?: string; taxId?: string; registeredAddress?: string }) {
    return withTenant(tenantId, (trx) =>
      trx.insertInto('accounting_entities').values({
        tenant_id: tenantId,
        name: data.name,
        entity_code: data.entityCode.trim().toUpperCase(),
        country_code: data.countryCode ?? null,
        currency: data.currency || 'TZS',
        tax_id: data.taxId ?? null,
        registered_address: data.registeredAddress ?? null,
        created_by: userId,
      }).returningAll().executeTakeFirstOrThrow()
    );
  }

  static async updateEntity(tenantId: string, id: string, data: Partial<{ name: string; countryCode: string | null; currency: string; taxId: string | null; registeredAddress: string | null; active: boolean }>) {
    return withTenant(tenantId, (trx) =>
      trx.updateTable('accounting_entities')
        .set({
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.countryCode !== undefined ? { country_code: data.countryCode } : {}),
          ...(data.currency !== undefined ? { currency: data.currency } : {}),
          ...(data.taxId !== undefined ? { tax_id: data.taxId } : {}),
          ...(data.registeredAddress !== undefined ? { registered_address: data.registeredAddress } : {}),
          ...(data.active !== undefined ? { active: data.active } : {}),
          updated_at: new Date(),
        })
        .where('id', '=', id).where('tenant_id', '=', tenantId)
        .returningAll().executeTakeFirstOrThrow()
    );
  }

  /**
   * Consolidated P&L, broken down by entity plus a Total column — the real
   * "consolidated multi-branch reporting" deliverable. Entries never tagged
   * to an entity (every entry, for a tenant that hasn't adopted branches)
   * land in an "Unassigned" bucket, so this is meaningful even for a
   * single-entity tenant — it just has one bucket.
   */
  static async consolidatedProfitLoss(tenantId: string, fromStr: string, toStr: string) {
    const entities = await GLService.listEntities(tenantId);
    // "Unassigned" used to be derived as consolidated-minus-entities rather
    // than queried directly — that identity broke once the consolidated
    // total (below) started excluding intercompany activity that each
    // entity's own total correctly still includes (M2 of the corporate-tax
    // build-out): the subtraction would then show a *negative* Unassigned
    // figure equal to the eliminated intercompany amount, for a tenant with
    // zero genuinely untagged entries. Queried directly (entityId: null)
    // instead, so it reads zero when it should.
    const [consolidated, unassigned, ...perEntity] = await Promise.all([
      GLService.profitLoss(tenantId, fromStr, toStr),
      GLService.profitLoss(tenantId, fromStr, toStr, null).then(pl => ({ entityId: null as string | null, entityName: 'Unassigned', totals: pl.totals })),
      ...entities.map(e => GLService.profitLoss(tenantId, fromStr, toStr, e.id).then(pl => ({ entityId: e.id as string | null, entityName: e.name, totals: pl.totals }))),
    ]);
    return {
      period: { from: fromStr, to: toStr },
      entities: [unassigned, ...perEntity],
      total: consolidated.totals,
    };
  }

  /**
   * Auto-creates the two intercompany clearing accounts for a tenant if
   * they don't already exist — same idempotent, code-based pattern as
   * seedChartOfAccounts, but using non-numeric codes ('IC-AR'/'IC-AP') so
   * they can never collide with a tenant's own numeric COA.
   *
   * Deliberately its own top-level withTenant call (its own committed
   * transaction), NOT run inside another still-open transaction: this
   * codebase's GLService.post() always opens its own separate transaction
   * (withTenant → db.transaction()), on its own DB connection — so an
   * account created but not yet committed in an outer transaction is
   * invisible to it under Postgres's default READ COMMITTED isolation.
   * Found live: posting an intercompany transaction failed with a NULL
   * account_id because the just-inserted IC-AR account, still sitting in
   * an uncommitted outer transaction, couldn't be seen by post()'s own
   * fresh transaction. Fixed by making every step here its own committed
   * step, in sequence, rather than one nested attempt.
   */
  private static async ensureIntercompanyAccounts(tenantId: string): Promise<void> {
    await withTenant(tenantId, async (trx) => {
      const existing = await trx.selectFrom('chart_of_accounts').select(['code'])
        .where('tenant_id', '=', tenantId).where('code', 'in', ['IC-AR', 'IC-AP']).execute();
      const codes = new Set(existing.map(a => a.code));

      if (!codes.has('IC-AR')) {
        await trx.insertInto('chart_of_accounts').values({
          tenant_id: tenantId, code: 'IC-AR', name: 'Intercompany Receivable', type: 'ASSET', subtype: 'CURRENT_ASSET', normal_balance: 'DEBIT', is_system: true,
        }).execute();
      }
      if (!codes.has('IC-AP')) {
        await trx.insertInto('chart_of_accounts').values({
          tenant_id: tenantId, code: 'IC-AP', name: 'Intercompany Payable', type: 'LIABILITY', subtype: 'CURRENT_LIABILITY', normal_balance: 'CREDIT', is_system: true,
        }).execute();
      }
    });
  }

  /**
   * Posts an intercompany transaction as two individually-balanced journal
   * entries — an AR-shaped entry in the selling (from) entity's books, an
   * AP-shaped entry in the buying (to) entity's — linked by this row rather
   * than one shared cross-entity entry, matching how the DB's own
   * check_journal_balance trigger already requires each entry to balance on
   * its own (021_finance_gl.sql).
   */
  static async postIntercompanyTransaction(tenantId: string, userId: string, data: {
    fromEntityId: string; toEntityId: string; description: string; amount: number; currency?: string;
    fromAccountCode: string; toAccountCode: string; entryDate?: string;
  }) {
    if (data.fromEntityId === data.toEntityId) throw new Error('An intercompany transaction must be between two different entities.');
    if (data.amount <= 0) throw new Error('Amount must be positive.');
    const entryDate = data.entryDate || new Date().toISOString().slice(0, 10);
    const currency = data.currency || 'TZS';

    const entities = await withTenant(tenantId, (trx) =>
      trx.selectFrom('accounting_entities').select(['id', 'name'])
        .where('tenant_id', '=', tenantId).where('id', 'in', [data.fromEntityId, data.toEntityId]).execute()
    );
    const fromEntity = entities.find(e => e.id === data.fromEntityId);
    const toEntity = entities.find(e => e.id === data.toEntityId);
    if (!fromEntity || !toEntity) throw new Error('Both entities must belong to this tenant.');

    // Account seeding is its own committed transaction (see ensureIntercompanyAccounts
    // doc) — GLService.post needs the accounts visible on its own connection.
    await GLService.ensureIntercompanyAccounts(tenantId);

    // Both journal entries and the linking record must commit or roll back together.
    return withTenant(tenantId, async (trx) => {
      const arEntryId = await GLService.post(tenantId, {
        entryDate, description: `Intercompany: ${data.description} (to ${toEntity.name})`,
        sourceModule: 'MANUAL', entityId: data.fromEntityId, createdBy: userId,
        lines: [
          { accountCode: 'IC-AR', debit: data.amount, credit: 0, currency },
          { accountCode: data.fromAccountCode, debit: 0, credit: data.amount, currency },
        ],
      }, trx);

      const apEntryId = await GLService.post(tenantId, {
        entryDate, description: `Intercompany: ${data.description} (from ${fromEntity.name})`,
        sourceModule: 'MANUAL', entityId: data.toEntityId, createdBy: userId,
        lines: [
          { accountCode: data.toAccountCode, debit: data.amount, credit: 0, currency },
          { accountCode: 'IC-AP', debit: 0, credit: data.amount, currency },
        ],
      }, trx);

      return trx.insertInto('intercompany_transactions').values({
        tenant_id: tenantId,
        from_entity_id: data.fromEntityId,
        to_entity_id: data.toEntityId,
        description: data.description,
        amount: data.amount,
        currency,
        from_account_code: data.fromAccountCode,
        to_account_code: data.toAccountCode,
        ar_journal_entry_id: arEntryId,
        ap_journal_entry_id: apEntryId,
        created_by: userId,
      }).returningAll().executeTakeFirstOrThrow();
    });
  }

  static async listIntercompanyTransactions(tenantId: string) {
    return withTenant(tenantId, (trx) =>
      trx.selectFrom('intercompany_transactions')
        .leftJoin('accounting_entities as from_e', 'from_e.id', 'intercompany_transactions.from_entity_id')
        .leftJoin('accounting_entities as to_e', 'to_e.id', 'intercompany_transactions.to_entity_id')
        .where('intercompany_transactions.tenant_id', '=', tenantId)
        .select([
          'intercompany_transactions.id', 'intercompany_transactions.description', 'intercompany_transactions.amount',
          'intercompany_transactions.currency', 'intercompany_transactions.status', 'intercompany_transactions.created_at',
          'from_e.name as from_entity_name', 'to_e.name as to_entity_name',
        ])
        .orderBy('intercompany_transactions.created_at', 'desc')
        .execute()
    );
  }
}
