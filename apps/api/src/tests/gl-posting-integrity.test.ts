// GL posting integrity (migration 936): entries balance to the cent with any
// rounding residue booked to 5203, a posting key books an event once, and
// posted entries can only be voided, never edited or deleted.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { GLService, balanceToTheCent } from '../services/gl.service.js';
import { createTestTenant, type TestTenant } from './helpers.js';

describe('balanceToTheCent', () => {
  it('books the one-cent residue of separately rounded gross/net/tax to 5203', () => {
    // 118.01 gross vs 100.00 net + 18.00 tax — the live AR case.
    const out = balanceToTheCent([
      { accountCode: '1100', debit: 118.01, credit: 0 },
      { accountCode: '4000', debit: 0, credit: 100 },
      { accountCode: '2200', debit: 0, credit: 18 },
    ]);
    const r = out.find(l => l.accountCode === '5203')!;
    expect(r.credit).toBe(0.01);
    const dr = out.reduce((s, l) => s + Math.round(l.debit * 100), 0);
    const cr = out.reduce((s, l) => s + Math.round(l.credit * 100), 0);
    expect(dr).toBe(cr);
  });
  it('rounds lines to the cent and adds nothing when they already balance', () => {
    const out = balanceToTheCent([{ accountCode: 'a', debit: 10.004, credit: 0 }, { accountCode: 'b', debit: 0, credit: 10 }]);
    expect(out.length).toBe(2);
    expect(out[0].debit).toBe(10);
  });
  it('refuses a real imbalance', () => {
    let msg = '';
    try { balanceToTheCent([{ accountCode: 'a', debit: 100, credit: 0 }, { accountCode: 'b', debit: 0, credit: 99 }]); } catch (e: any) { msg = e.message; }
    expect(msg.startsWith('Journal entry does not balance')).toBe(true);
  });
});

describe('GL posting in the database', () => {
  let A: TestTenant;
  beforeAll(async () => {
    A = await createTestTenant('TENANT_ADMIN');
    await withTenant(A.tenantId, trx => GLService.seedChartOfAccounts(trx, A.tenantId));
  }, 180_000);
  afterAll(async () => { await A?.cleanup(); }, 240_000);

  const entry = (key?: string) => GLService.post(A.tenantId, {
    entryDate: '2026-11-30', description: 'Test sale', sourceModule: 'AR', postingKey: key,
    lines: [
      { accountCode: '1100', debit: 118.01, credit: 0 },
      { accountCode: '4000', debit: 0, credit: 100 },
      { accountCode: '2200', debit: 0, credit: 18 },
    ],
  });

  it('posts the cent-out AR entry balanced, with a 5203 line', async () => {
    const id = await entry();
    const rows = await withTenant(A.tenantId, trx => trx.selectFrom('journal_lines as l').innerJoin('chart_of_accounts as a', 'a.id', 'l.account_id')
      .select(['a.code', 'l.debit', 'l.credit']).where('a.tenant_id', '=', A.tenantId).where('l.journal_entry_id', '=', id).execute());
    expect(rows.some(r => r.code === '5203' && Number(r.credit) === 0.01)).toBe(true);
  });

  it('the same posting key books once; voiding frees it', async () => {
    const a = await entry('test.event:1');
    const b = await entry('test.event:1');
    expect(b).toBe(a);
    await GLService.voidEntry(A.tenantId, a, A.userId, 'test');
    const c = await entry('test.event:1');
    expect(c === a).toBe(false);
  });

  it('a posted entry cannot be edited or deleted', async () => {
    const id = await entry();
    const tryIt = async (q: (trx: any) => Promise<unknown>) => { try { await withTenant(A.tenantId, q); return 'ok'; } catch (e: any) { return String(e.message); } };
    expect((await tryIt(trx => sql`UPDATE journal_lines SET debit = debit WHERE journal_entry_id = ${id}`.execute(trx))).includes('immutable')).toBe(true);
    expect((await tryIt(trx => trx.updateTable('journal_entries').set({ description: 'changed' }).where('tenant_id', '=', A.tenantId).where('id', '=', id).execute())).includes('only voiding')).toBe(true);
    expect((await tryIt(trx => trx.deleteFrom('journal_entries').where('tenant_id', '=', A.tenantId).where('id', '=', id).execute())).includes('cannot be deleted')).toBe(true);
  });
});
