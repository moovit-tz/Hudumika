// Scheduled jobs run once at a time across instances (lib/job-lock.ts).
import { describe, it, expect, afterAll } from 'vitest';
import { runExclusive, closeJobLocks } from '../lib/job-lock.js';

describe('runExclusive', () => {
  afterAll(async () => { await closeJobLocks(); });

  it('a second run of the same job is skipped while the first is going', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    let runs = 0;
    const first = runExclusive('test-lock-a', async () => { runs++; await gate; });
    await new Promise(r => setTimeout(r, 200));
    const second = await runExclusive('test-lock-a', async () => { runs++; });
    release();
    expect(await first).toBe('ran');
    expect(second).toBe('busy');
    expect(runs).toBe(1);
  });

  it('different jobs do not block each other, and the lock is released afterwards', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const slow = runExclusive('test-lock-b', async () => { await gate; });
    await new Promise(r => setTimeout(r, 200));
    expect(await runExclusive('test-lock-c', async () => {})).toBe('ran');
    release();
    await slow;
    expect(await runExclusive('test-lock-b', async () => {})).toBe('ran');
  });

  it('a failing job still releases its lock', async () => {
    let threw = false;
    try { await runExclusive('test-lock-d', async () => { throw new Error('boom'); }); } catch { threw = true; }
    expect(threw).toBe(true);
    expect(await runExclusive('test-lock-d', async () => {})).toBe('ran');
  });
});
