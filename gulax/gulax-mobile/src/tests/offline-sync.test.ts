import { describe, it, expect, vi } from 'vitest';
import { OfflineSyncQueue, assertAllowedOfflineKind, type QueueStorage } from '../offline/sync-queue.js';
import { createMobileApiClients } from '../api/gulax.js';

function memQueue(initial?: Record<string, string>): QueueStorage & { dump: () => Record<string, string> } {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => { map.set(k, v); },
    removeItem: async (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('Mobile Offline Sync Queue & Route Contracts', () => {
  it('blocks disallowed non-draft / financial mutation types offline', () => {
    expect(() => assertAllowedOfflineKind('payment_capture' as never)).toThrow(/cannot be queued offline/);
  });

  it('deduplicates repeated request_key and handles 409 conflicts vs 403 authorization denials', async () => {
    const queue = new OfflineSyncQueue(memQueue(), { userId: 'user-1', tenantId: 'tenant-1' });

    await queue.enqueue({
      clientDraftId: 'd-1',
      requestKey: 'rk-meter-1',
      kind: 'meter_reading',
      targetId: 'asset-1',
      baseVersion: 2,
      payload: { reading_value: 14500, unit: 'km', source: 'manual' },
    });
    await queue.enqueue({
      clientDraftId: 'd-1-dup',
      requestKey: 'rk-meter-1',
      kind: 'meter_reading',
      targetId: 'asset-1',
      baseVersion: 2,
      payload: { reading_value: 14500, unit: 'km', source: 'manual' },
    });
    await queue.enqueue({
      clientDraftId: 'd-2',
      requestKey: 'rk-note-2',
      kind: 'evidence_note',
      targetId: 'booking-2',
      baseVersion: 1,
      payload: { action: 'record_evidence', notes: 'Brake wear spotted' },
    });
    await queue.enqueue({
      clientDraftId: 'd-3',
      requestKey: 'rk-prog-3',
      kind: 'booking_progress',
      targetId: 'booking-3',
      baseVersion: 1,
      payload: { action: 'start_work' },
    });

    expect((await queue.list()).length).toBe(3);

    const summary = await queue.flush(async (item) => {
      if (item.clientDraftId === 'd-1') return { ok: false, status: 409, error: 'Stale asset meter version' };
      if (item.clientDraftId === 'd-2') return { ok: true };
      return { ok: false, status: 403, error: 'Contractor assignment revoked' };
    });

    expect(summary).toEqual({ synced: 1, conflicts: 1, blockedAuth: 1, failed: 0 });
    const rows = await queue.list();
    expect(rows.find((r) => r.clientDraftId === 'd-1')?.status).toBe('conflict');
    expect(rows.find((r) => r.clientDraftId === 'd-2')?.status).toBe('synced');
    expect(rows.find((r) => r.clientDraftId === 'd-3')?.status).toBe('failed');
  });

  it('isolates offline drafts by user+tenant and quarantines legacy unscoped v1 drafts without assigning them', async () => {
    const storage = memQueue({
      'gulax.offline.queue.v1': JSON.stringify([
        {
          clientDraftId: 'legacy-1',
          requestKey: 'rk-legacy-1',
          kind: 'meter_reading',
          targetId: 'asset-legacy',
          baseVersion: 1,
          payload: { reading: 99999, unit: 'km' },
          createdAtUtc: '2026-12-09T00:00:00Z',
          attempts: 0,
          status: 'queued',
          lastError: null,
        },
      ]),
    });

    // User A logs in -> legacy v1 draft is quarantined (never added to User A) and User A queues own draft
    const queueA = new OfflineSyncQueue(storage, { userId: 'user-a', tenantId: 'tenant-1' });
    const quarantined = await queueA.quarantineLegacyUnscopedDrafts();
    expect(quarantined).toBe(1);
    expect(await queueA.listQuarantinedLegacyBatches()).toBe(1);
    expect(await queueA.list()).toEqual([]);

    await queueA.enqueue({
      clientDraftId: 'u-a-meter',
      requestKey: 'rk-ua-1',
      kind: 'meter_reading',
      targetId: 'asset-a1',
      baseVersion: 1,
      payload: { reading_value: 46200, unit: 'km', source: 'manual' },
    });

    // Switch to User B (different account on same device) -> sees zero drafts & flushes nothing from User A or legacy
    const queueB = new OfflineSyncQueue(storage, { userId: 'user-b', tenantId: 'tenant-2' });
    expect(await queueB.list()).toEqual([]);
    const dispatchedByB: string[] = [];
    const flushB = await queueB.flush(async (item) => {
      dispatchedByB.push(item.clientDraftId);
      return { ok: true };
    });
    expect(flushB).toEqual({ synced: 0, conflicts: 0, blockedAuth: 0, failed: 0 });
    expect(dispatchedByB).toEqual([]);

    // Return to User A -> User A's draft is intact & syncs cleanly
    const queueAReloaded = new OfflineSyncQueue(storage, { userId: 'user-a', tenantId: 'tenant-1' });
    const loadedA = await queueAReloaded.list();
    expect(loadedA.map((i) => i.clientDraftId)).toEqual(['u-a-meter']);
    expect(loadedA[0].ownerUserId).toBe('user-a');
    expect(loadedA[0].ownerTenantId).toBe('tenant-1');
  });

  it('preserves concurrently enqueued drafts during an active network flush', async () => {
    const queue = new OfflineSyncQueue(memQueue(), { userId: 'user-1', tenantId: 'tenant-1' });
    await queue.enqueue({
      clientDraftId: 'first',
      requestKey: 'rk-first',
      kind: 'meter_reading',
      targetId: 'asset-1',
      baseVersion: 1,
      payload: { reading_value: 15000, unit: 'km', source: 'manual' },
    });

    let releaseFirst!: () => void;
    const gate = new Promise<void>((res) => { releaseFirst = res; });

    const flushPromise = queue.flush(async () => {
      await gate;
      return { ok: true };
    });

    // While first draft is in-flight over the network, concurrently enqueue a second draft
    await queue.enqueue({
      clientDraftId: 'second-during-flush',
      requestKey: 'rk-second',
      kind: 'evidence_note',
      targetId: 'booking-1',
      baseVersion: 1,
      payload: { action: 'record_evidence', notes: 'Observed oil seepage' },
    });

    releaseFirst();
    const res = await flushPromise;
    expect(res.synced).toBe(1);

    const items = await queue.list();
    expect(items.length).toBe(2);
    expect(items.find((i) => i.clientDraftId === 'first')?.status).toBe('synced');
    expect(items.find((i) => i.clientDraftId === 'second-during-flush')?.status).toBe('queued');
  });

  it('sends meter_reading to /v1/gulax/service-plans/assets/:assetId/readings with reading_value, unit & valid source', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: any }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ reading: { id: 'r1' } }), { status: 201 });
    }) as any;

    try {
      const api = createMobileApiClients(
        {
          appEnv: 'development',
          ondiIssuer: 'http://localhost:3001',
          ondiClientId: 'gulax-mobile',
          hudumikaApiUrl: 'http://localhost:3001',
          gulaxApiUrl: 'http://localhost:3003',
        },
        async () => 'tok-123',
        () => ({ userId: 'user-1', tenantId: 'tenant-1' }),
      );

      const out = await api.dispatchOfflineMutation(
        {
          clientDraftId: 'd-meter',
          requestKey: 'rk-meter-api-1',
          kind: 'meter_reading',
          targetId: 'asset-uuid-1',
          ownerUserId: 'user-1',
          ownerTenantId: 'tenant-1',
          baseVersion: 3,
          payload: { reading_value: 52100, unit: 'km', source: 'service_visit' },
          createdAtUtc: new Date().toISOString(),
          attempts: 1,
          status: 'syncing',
          lastError: null,
        },
        { userId: 'user-1', tenantId: 'tenant-1' },
      );

      expect(out).toEqual({ ok: true });
      expect(calls[0].url).toBe('http://localhost:3003/v1/gulax/service-plans/assets/asset-uuid-1/readings');
      expect(calls[0].body).toMatchObject({
        reading_value: 52100,
        unit: 'km',
        source: 'service_visit',
        base_version: 3,
        request_key: 'rk-meter-api-1',
      });

      // Mismatched owner user is blocked before any network call
      const blocked = await api.dispatchOfflineMutation(
        {
          clientDraftId: 'd-foreign',
          requestKey: 'rk-foreign',
          kind: 'meter_reading',
          targetId: 'asset-uuid-1',
          ownerUserId: 'other-user',
          ownerTenantId: 'tenant-1',
          baseVersion: 1,
          payload: { reading_value: 60000, unit: 'km' },
          createdAtUtc: new Date().toISOString(),
          attempts: 1,
          status: 'syncing',
          lastError: null,
        },
        { userId: 'user-1', tenantId: 'tenant-1' },
      );
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.status).toBe(403);
      expect(calls.length).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
