import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * One request id end to end (Uber review, NOW theme 10). The id the gateway
 * assigned (nginx $request_id, forwarded as X-Request-ID; the Next server
 * passes it on for its own API calls) or a new one; it is echoed on every
 * response, carried in every log line (pino's reqId) and, through
 * withTenant(), set as the Postgres application_name of the request's
 * transactions, so a slow query in pg_stat_activity names its request.
 */
export interface RequestContext { requestId: string }

const store = new AsyncLocalStorage<RequestContext>();

/** A client-supplied id is used only when it is a plain token. */
const VALID_ID = /^[A-Za-z0-9._:-]{8,64}$/;

export function requestIdFrom(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value && VALID_ID.test(value) ? value : randomUUID();
}

/** Runs `fn` (the rest of a request's lifecycle) inside its context. */
export const runWithRequest = (ctx: RequestContext, fn: () => void) => store.run(ctx, fn);

/** The current request's id, or undefined outside a request (jobs, boot). */
export const currentRequestId = (): string | undefined => store.getStore()?.requestId;
