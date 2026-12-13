import type { OfflineDraftMutation } from '@gulax/contracts';

export interface QueueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface OfflineQueueScope {
  userId: string;
  tenantId: string;
}

const LEGACY_UNSCOPED_QUEUE_KEY = 'gulax.offline.queue.v1';
const LEGACY_QUARANTINE_KEY = 'gulax.offline.queue.legacy_quarantine.v1';

export function scopedQueueKey(scope: OfflineQueueScope): string {
  return `gulax.offline.queue.v2.${scope.tenantId}.${scope.userId}`;
}

/**
 * Only non-financial field evidence/reading drafts may be queued offline.
 * Authorization, payments, loan funding, and policy binding MUST stay online.
 */
const ALLOWED_OFFLINE_KINDS = new Set<OfflineDraftMutation['kind']>([
  'meter_reading',
  'inspection_draft',
  'booking_progress',
  'evidence_note',
]);

export function assertAllowedOfflineKind(kind: OfflineDraftMutation['kind']): void {
  if (!ALLOWED_OFFLINE_KINDS.has(kind)) {
    throw new Error(`Mutation kind "${kind}" cannot be queued offline`);
  }
}

function normalizeScope(scope?: OfflineQueueScope): OfflineQueueScope {
  if (!scope || !scope.userId || !scope.tenantId) {
    throw new Error('Offline queue requires an authenticated userId and tenantId scope');
  }
  return scope;
}

export class OfflineSyncQueue {
  private readonly key: string;
  private readonly scope: OfflineQueueScope;
  private opChain: Promise<unknown> = Promise.resolve();
  private flushInFlight: Promise<{ synced: number; conflicts: number; blockedAuth: number; failed: number }> | null = null;

  constructor(
    private readonly storage: QueueStorage,
    scope: OfflineQueueScope,
  ) {
    this.scope = normalizeScope(scope);
    this.key = scopedQueueKey(this.scope);
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn);
    this.opChain = run.catch(() => undefined);
    return run;
  }

  /**
   * Moves any legacy unscoped v1 device drafts into an isolated quarantine key
   * so they are never implicitly attributed to or dispatched by the next user.
   */
  async quarantineLegacyUnscopedDrafts(): Promise<number> {
    return this.withLock(async () => {
      const legacyRaw = await this.storage.getItem(LEGACY_UNSCOPED_QUEUE_KEY);
      if (!legacyRaw) return 0;
      let legacyItems: unknown[] = [];
      try {
        const parsed = JSON.parse(legacyRaw);
        legacyItems = Array.isArray(parsed) ? parsed : [];
      } catch {
        legacyItems = [];
      }
      if (legacyItems.length > 0) {
        const existingQuarantineRaw = await this.storage.getItem(LEGACY_QUARANTINE_KEY);
        let existingQuarantine: unknown[] = [];
        try {
          const parsedQ = existingQuarantineRaw ? JSON.parse(existingQuarantineRaw) : [];
          existingQuarantine = Array.isArray(parsedQ) ? parsedQ : [];
        } catch {
          existingQuarantine = [];
        }
        const merged = [
          ...existingQuarantine,
          {
            quarantinedAtUtc: new Date().toISOString(),
            reason: 'Legacy unscoped v1 drafts quarantined on account switch/login',
            items: legacyItems,
          },
        ];
        await this.storage.setItem(LEGACY_QUARANTINE_KEY, JSON.stringify(merged));
      }
      if (this.storage.removeItem) {
        await this.storage.removeItem(LEGACY_UNSCOPED_QUEUE_KEY);
      } else {
        await this.storage.setItem(LEGACY_UNSCOPED_QUEUE_KEY, '');
      }
      return legacyItems.length;
    });
  }

  async listQuarantinedLegacyBatches(): Promise<number> {
    const raw = await this.storage.getItem(LEGACY_QUARANTINE_KEY);
    if (!raw) return 0;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }

  private async readUnsafe(): Promise<OfflineDraftMutation[]> {
    const raw = await this.storage.getItem(this.key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item: OfflineDraftMutation) =>
          (!item.ownerUserId || item.ownerUserId === this.scope.userId) &&
          (!item.ownerTenantId || item.ownerTenantId === this.scope.tenantId),
      );
    } catch {
      return [];
    }
  }

  private async saveUnsafe(items: OfflineDraftMutation[]): Promise<void> {
    await this.storage.setItem(this.key, JSON.stringify(items));
  }

  async list(): Promise<OfflineDraftMutation[]> {
    return this.withLock(() => this.readUnsafe());
  }

  async enqueue(input: {
    clientDraftId: string;
    requestKey: string;
    kind: OfflineDraftMutation['kind'];
    targetId: string;
    baseVersion?: number | null;
    payload: Record<string, unknown>;
  }): Promise<OfflineDraftMutation> {
    assertAllowedOfflineKind(input.kind);
    return this.withLock(async () => {
      const items = await this.readUnsafe();
      const existing = items.find((i) => i.requestKey === input.requestKey);
      if (existing) return existing;

      const record: OfflineDraftMutation = {
        clientDraftId: input.clientDraftId,
        requestKey: input.requestKey,
        kind: input.kind,
        targetId: input.targetId,
        ownerUserId: this.scope.userId,
        ownerTenantId: this.scope.tenantId,
        baseVersion: input.baseVersion ?? null,
        payload: input.payload,
        createdAtUtc: new Date().toISOString(),
        attempts: 0,
        status: 'queued',
        lastError: null,
      };
      items.push(record);
      await this.saveUnsafe(items);
      return record;
    });
  }

  async flush(
    dispatcher: (
      item: OfflineDraftMutation,
      scope: OfflineQueueScope,
    ) => Promise<{ ok: true } | { ok: false; status: number; error: string }>,
  ): Promise<{ synced: number; conflicts: number; blockedAuth: number; failed: number }> {
    if (this.flushInFlight) return this.flushInFlight;

    const task = (async () => {
      const claimed = await this.withLock(async () => {
        const items = await this.readUnsafe();
        const toDispatch: OfflineDraftMutation[] = [];
        for (const item of items) {
          if (item.status === 'synced' || item.status === 'conflict') continue;
          item.status = 'syncing';
          item.attempts += 1;
          toDispatch.push({ ...item });
        }
        await this.saveUnsafe(items);
        return toDispatch;
      });

      let synced = 0;
      let conflicts = 0;
      let blockedAuth = 0;
      let failed = 0;

      const outcomes = new Map<
        string,
        { status: OfflineDraftMutation['status']; lastError: string | null }
      >();

      for (const item of claimed) {
        if (
          (item.ownerUserId && item.ownerUserId !== this.scope.userId) ||
          (item.ownerTenantId && item.ownerTenantId !== this.scope.tenantId)
        ) {
          outcomes.set(item.clientDraftId, {
            status: 'failed',
            lastError: 'Scope mismatch: draft does not belong to signed-in account/workspace',
          });
          blockedAuth += 1;
          continue;
        }

        const result = await dispatcher(item, this.scope);
        if (result.ok) {
          outcomes.set(item.clientDraftId, { status: 'synced', lastError: null });
          synced += 1;
        } else if (result.status === 409) {
          outcomes.set(item.clientDraftId, { status: 'conflict', lastError: result.error });
          conflicts += 1;
        } else if (result.status === 401 || result.status === 403) {
          outcomes.set(item.clientDraftId, { status: 'failed', lastError: result.error });
          blockedAuth += 1;
        } else {
          outcomes.set(item.clientDraftId, { status: 'queued', lastError: result.error });
          failed += 1;
        }
      }

      if (outcomes.size > 0) {
        // Re-read under lock and merge by clientDraftId so any concurrent enqueue()
        // called while network requests were in-flight is strictly preserved.
        await this.withLock(async () => {
          const latest = await this.readUnsafe();
          for (const entry of latest) {
            const out = outcomes.get(entry.clientDraftId);
            if (out) {
              entry.status = out.status;
              entry.lastError = out.lastError;
            }
          }
          await this.saveUnsafe(latest);
        });
      }

      return { synced, conflicts, blockedAuth, failed };
    })();

    this.flushInFlight = task;
    try {
      return await task;
    } finally {
      if (this.flushInFlight === task) this.flushInFlight = null;
    }
  }

  async resolveConflictDiscard(clientDraftId: string): Promise<void> {
    await this.withLock(async () => {
      const items = (await this.readUnsafe()).filter((i) => i.clientDraftId !== clientDraftId);
      await this.saveUnsafe(items);
    });
  }
}
