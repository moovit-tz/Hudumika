import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';

/**
 * Platform-wide Idempotency-Key support (migration 934).
 *
 * A POST that carries an `Idempotency-Key` header runs at most once per
 * tenant + actor + key within 24 hours:
 *   - first request: a row is claimed (state in_flight) and the handler runs;
 *     on a 2xx the response is stored, on anything else the row is deleted so
 *     a retry runs for real (a failure is never "replayed").
 *   - retry after success: the stored status and body are replayed with an
 *     `Idempotent-Replayed: true` header. The handler does not run again.
 *   - retry while the first is still running: 409, try again shortly.
 *   - same key, different request: 422 — that is a client bug, never a replay.
 *
 * Called from fastify.authenticate (middleware/auth.ts) after the caller is
 * known, because authentication runs in each route plugin's preHandler and a
 * global hook would not have the tenant yet. Requests without the header,
 * non-POST requests, multipart uploads and tenant-less tokens are untouched.
 *
 * Routes with their own key handling (invoice and bill payments) keep it —
 * this runs first and is consistent with it.
 */

const IN_FLIGHT_STALE_MS = 2 * 60 * 1000;
const MAX_STORED_BODY = 256 * 1024;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

declare module 'fastify' {
  interface FastifyRequest {
    idempotencyRowId?: string;
    idempotencyChecked?: boolean;
  }
}

export function requestHash(method: string, route: string, params: unknown, body: unknown): string {
  return createHash('sha256').update(JSON.stringify([method, route, params ?? null, body ?? null])).digest('hex');
}

/** Returns true when it has already sent the reply (replay or refusal). */
export async function enforceIdempotency(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (request.method !== 'POST') return false;
  // authenticate can run twice on one request (plugin hook + route preHandler); check once.
  if (request.idempotencyChecked) return false;
  request.idempotencyChecked = true;
  const raw = request.headers['idempotency-key'];
  if (typeof raw !== 'string' || raw.length === 0) return false;
  const tenantId = request.user?.tenant_id;
  if (!tenantId) return false;
  if (String(request.headers['content-type'] || '').startsWith('multipart/')) return false;
  const key = raw.trim();
  if (!KEY_RE.test(key)) {
    reply.status(400).send({ error: 'Idempotency-Key must be 1–128 letters, digits or . _ : -' });
    return true;
  }

  const actor = String(request.user.sub);
  const hash = requestHash(request.method, request.routeOptions?.url || request.url.split('?')[0], request.params, request.body);

  const outcome = await withTenant(tenantId, async (trx) => {
    const inserted = await trx.insertInto('http_idempotency_keys')
      .values({ tenant_id: tenantId, actor, idem_key: key, request_hash: hash })
      .onConflict(oc => oc.columns(['tenant_id', 'actor', 'idem_key']).doNothing())
      .returning('id').executeTakeFirst();
    if (inserted) return { kind: 'claimed' as const, id: inserted.id };

    const existing = await trx.selectFrom('http_idempotency_keys').selectAll()
      .where('tenant_id', '=', tenantId).where('actor', '=', actor).where('idem_key', '=', key)
      .forUpdate().executeTakeFirst();
    if (!existing) return { kind: 'retry' as const };
    const expired = Date.now() - new Date(existing.created_at).getTime() > 24 * 60 * 60 * 1000;
    const stale = existing.state === 'in_flight' && Date.now() - new Date(existing.created_at).getTime() > IN_FLIGHT_STALE_MS;
    if (expired || stale) {
      // The earlier attempt is gone (expired, or its process died mid-request): take the row over.
      await trx.updateTable('http_idempotency_keys')
        .set({ request_hash: hash, state: 'in_flight', response_status: null, content_type: null, response_body: null, created_at: new Date(), completed_at: null })
        .where('id', '=', existing.id).execute();
      return { kind: 'claimed' as const, id: existing.id };
    }
    if (existing.request_hash !== hash) return { kind: 'mismatch' as const };
    if (existing.state === 'in_flight') return { kind: 'in_flight' as const };
    return { kind: 'replay' as const, row: existing };
  });

  if (outcome.kind === 'retry') { request.idempotencyChecked = false; return enforceIdempotency(request, reply); } // the conflicting row vanished between insert and select
  if (outcome.kind === 'claimed') {
    request.idempotencyRowId = outcome.id;
    // Opportunistic cleanup so the table stays small without a job.
    if (Math.random() < 0.02) {
      withTenant(tenantId, trx => trx.deleteFrom('http_idempotency_keys')
        .where('tenant_id', '=', tenantId).where('created_at', '<', sql<Date>`now() - interval '24 hours'`).execute()).catch(() => {});
    }
    return false;
  }
  if (outcome.kind === 'mismatch') {
    reply.status(422).send({ error: 'This Idempotency-Key was already used for a different request.' });
    return true;
  }
  if (outcome.kind === 'in_flight') {
    reply.status(409).send({ error: 'The first request with this Idempotency-Key is still being processed. Try again in a moment.' });
    return true;
  }
  const row = outcome.row;
  reply.header('Idempotent-Replayed', 'true');
  if (row.content_type) reply.type(row.content_type);
  reply.status(row.response_status ?? 200).send(row.response_body ?? '');
  return true;
}

/** Stores a successful response for replay, or releases the key on failure. */
export function registerIdempotencyHooks(fastify: FastifyInstance) {
  fastify.addHook('onSend', async (request, reply, payload) => {
    const id = request.idempotencyRowId;
    const tenantId = request.user?.tenant_id;
    if (!id || !tenantId) return payload;
    request.idempotencyRowId = undefined;
    const ok = reply.statusCode >= 200 && reply.statusCode < 300;
    const body = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) ? payload.toString('utf8') : null;
    try {
      if (ok && body !== null && Buffer.byteLength(body) <= MAX_STORED_BODY) {
        await withTenant(tenantId, trx => trx.updateTable('http_idempotency_keys').set({
          state: 'done', response_status: reply.statusCode, response_body: body,
          content_type: String(reply.getHeader('content-type') ?? 'application/json'), completed_at: new Date(),
        }).where('id', '=', id).execute());
      } else {
        // A failure, a stream, or a body too large to keep: let a retry run for real.
        await withTenant(tenantId, trx => trx.deleteFrom('http_idempotency_keys').where('id', '=', id).execute());
      }
    } catch (err) {
      request.log.error({ err }, 'idempotency key bookkeeping failed');
    }
    return payload;
  });
}
