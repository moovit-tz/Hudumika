// Dead letters (migration 935, services/dead-letters.service.ts): every
// queue's given-up rows in one list, replay puts them back once, discard
// hides them, and accounting sync is never replayed from the console.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, type TestTenant } from './helpers.js';
import { listDeadLetters, replayDeadLetter, discardDeadLetter } from '../services/dead-letters.service.js';

describe('dead letters', () => {
  let A: TestTenant;
  let emailId: string, jobId: string, lensId: string, liveEmailId: string;

  beforeAll(async () => {
    A = await createTestTenant('TENANT_ADMIN');
    const mk = (status: string, attempts: number) => withTenant(A.tenantId, trx => trx.insertInto('email_outbox').values({
      tenant_id: A.tenantId, to_address: 'someone@example.com', subject: 'Test', body_html: '<p>x</p>', template_key: 'dl_test',
      status: status as any, attempts, max_attempts: 5, last_error: 'SMTP 550',
    } as any).returning('id').executeTakeFirstOrThrow());
    emailId = (await mk('failed', 5)).id;
    liveEmailId = (await mk('failed', 2)).id; // still retrying — not dead
    jobId = (await withTenant(A.tenantId, trx => trx.insertInto('durable_jobs').values({
      tenant_id: A.tenantId, job_type: 'dl_test_job', status: 'failed', retry_count: 3, max_retries: 3, error_message: 'boom',
    } as any).returning('id').executeTakeFirstOrThrow())).id;
    lensId = (await dbPlatform.insertInto('lens_outbox_events').values({
      event_name: 'dl_test', aggregate_id: 'x', payload: JSON.stringify({}), status: 'dead', attempts: 6, error_message: 'lens down',
    } as any).returning('id').executeTakeFirstOrThrow()).id;
  }, 180_000);

  afterAll(async () => {
    await dbPlatform.deleteFrom('lens_outbox_events').where('id', '=', lensId).execute().catch(() => {});
    await dbPlatform.deleteFrom('dead_letter_actions').where('item_id', 'in', [emailId, jobId, lensId]).execute().catch(() => {});
    await A?.cleanup();
  }, 240_000);

  const ids = async () => (await listDeadLetters({ limit: 500 })).items.map(i => i.id);

  it('lists given-up rows from each queue, and only those', async () => {
    const list = await ids();
    expect(list).toEqual(expect.arrayContaining([emailId, jobId, lensId]));
    expect(list).not.toContain(liveEmailId);
    const email = (await listDeadLetters({ queue: 'email', limit: 500 })).items.find(i => i.id === emailId)!;
    expect(email.label).toBe('dl_test · to @example.com'); // no full recipient, no body
    expect(email.tenant_id).toBe(A.tenantId);
  });

  it('replays an email once: back to pending with a fresh budget, then gone from the list', async () => {
    await replayDeadLetter('email', emailId, A.userId, 'provider fixed');
    const row = await withTenant(A.tenantId, trx => trx.selectFrom('email_outbox').select(['status', 'attempts', 'last_error']).where('tenant_id', '=', A.tenantId).where('id', '=', emailId).executeTakeFirstOrThrow());
    expect(row).toEqual({ status: 'pending', attempts: 0, last_error: null });
    expect(await ids()).not.toContain(emailId);
    await expect(replayDeadLetter('email', emailId, A.userId)).rejects.toMatchObject({ status: 404 });
  });

  it('replays a platform (lens) row and a tenant background job', async () => {
    await replayDeadLetter('lens', lensId, A.userId);
    await replayDeadLetter('durable_job', jobId, A.userId);
    const lens = await dbPlatform.selectFrom('lens_outbox_events').select(['status', 'attempts']).where('id', '=', lensId).executeTakeFirstOrThrow();
    expect(lens).toEqual({ status: 'pending', attempts: 0 });
    const job = await withTenant(A.tenantId, trx => trx.selectFrom('durable_jobs').select(['status', 'retry_count']).where('tenant_id', '=', A.tenantId).where('id', '=', jobId).executeTakeFirstOrThrow());
    expect(job).toEqual({ status: 'pending', retry_count: 0 });
  });

  it('discard hides a row; if it is replayed and dies again it shows again', async () => {
    await withTenant(A.tenantId, trx => trx.updateTable('durable_jobs').set({ status: 'failed' } as any).where('tenant_id', '=', A.tenantId).where('id', '=', jobId).execute());
    expect(await ids()).toContain(jobId);
    await discardDeadLetter('durable_job', jobId, A.userId, 'test job, not needed');
    expect(await ids()).not.toContain(jobId);
    const actions = await dbPlatform.selectFrom('dead_letter_actions').select(['action', 'reason']).where('item_id', '=', jobId).orderBy('created_at').execute();
    expect(actions.map(a => a.action)).toEqual(['replay', 'discard']);
  });

  it('never replays accounting sync', async () => {
    await expect(replayDeadLetter('accounting', '00000000-0000-0000-0000-000000000000', A.userId)).rejects.toMatchObject({ status: 409 });
  });
});
