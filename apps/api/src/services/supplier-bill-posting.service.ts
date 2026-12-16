import type { Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { addBillCost } from './supplier-bill-accounts.js';
import { resolveTaxCode, splitInputTax } from './tax-code.service.js';

/** Rebuilds the same byAccount/recoverable/nonRecoverable shape
 * buildBillLines() produces at creation time, but from the *stored* lines
 * of an already-persisted bill (M9's approve step posts off what was
 * actually saved, not off a fresh copy of the original request body). */
export async function recomputeBillPosting(trx: Transaction<Database>, tenantId: string, billId: string) {
  const lines = await trx.selectFrom('supplier_bill_lines').selectAll().where('bill_id', '=', billId).execute();
  const codeIds = [...new Set(lines.map(l => l.tax_code_id).filter(Boolean))] as string[];
  const recoverableByCode = new Map<string, boolean>();
  for (const cid of codeIds) {
    try {
      const c = await resolveTaxCode(trx, tenantId, cid, 'PURCHASE');
      recoverableByCode.set(cid, c.input_tax_recoverable);
    } catch { /* a code deleted after posting shouldn't block approval; treat as non-recoverable */ }
  }
  let recoverable = 0, nonRecoverable = 0;
  const byAccount = new Map<string, number>();
  for (const l of lines) {
    const net = Number(l.qty) * Number(l.unit_price);
    const lineTax = net * (Number(l.tax_rate) / 100);
    const split = splitInputTax(lineTax, l.tax_code_id ? { input_tax_recoverable: recoverableByCode.get(l.tax_code_id) ?? false } : null);
    recoverable += split.recoverable; nonRecoverable += split.nonRecoverable;
    addBillCost(byAccount, l.category, net, split.nonRecoverable);
  }
  return { recoverable, nonRecoverable, byAccount };
}

/**
 * The journal for a posted bill.
 *
 * Recoverable input tax goes to `1150 VAT Input (Recoverable)` — an asset,
 * because it is money the revenue authority owes you. Non-recoverable input tax
 * is not an asset and never becomes one, so it is added to the cost of what was
 * bought.
 *
 * Before migration 181 both went as a debit to `2200 VAT Payable`, the output
 * tax liability. That netted the two halves of the return into a single balance
 * (so neither could be reported), and it reclaimed blocked tax by construction,
 * understating what was owed.
 */
export function billJournalLines(args: {
  byAccount: Map<string, number>; recoverable: number; nonRecoverable: number; total: number; businessLineId?: string | null;
  currency?: string; exchangeRate?: number;
}) {
  const { byAccount, recoverable, nonRecoverable, total, businessLineId, currency, exchangeRate } = args;
  const dimensions = businessLineId ? { business_line_id: businessLineId } : undefined;
  const fxMeta = currency ? { currency, exchangeRate: exchangeRate ?? 1 } : {};
  return [
    ...[...byAccount.entries()]
      .filter(([, amount]) => amount !== 0)
      .map(([accountCode, amount]) => ({
        accountCode, debit: amount, credit: 0,
        description: nonRecoverable > 0 ? 'Purchase (incl. non-recoverable tax)' : 'Purchase', dimensions, ...fxMeta,
      })),
    ...(recoverable > 0
      ? [{ accountCode: '1150', debit: recoverable, credit: 0, description: 'VAT input tax (recoverable)', dimensions, ...fxMeta }]
      : []),
    { accountCode: '2000', debit: 0, credit: total, description: 'Accounts Payable', dimensions, ...fxMeta },
  ];
}

