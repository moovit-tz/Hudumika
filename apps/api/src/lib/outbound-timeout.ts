/**
 * A default timeout for every outbound HTTP call (Uber review, NOW theme 9).
 *
 * ~110 fetch() calls to providers (TRA, carriers, SMS, WhatsApp, banks, ads,
 * calendars…) pass no AbortSignal, so one provider that accepts a connection
 * and never answers holds a request, or a job worker, open indefinitely.
 *
 * Installed once at startup: a call with no signal of its own is aborted when
 * no response headers have arrived within DEFAULT_TIMEOUT_MS. Only the wait for
 * the response is bounded, not reading the body, so a streamed AI answer or a
 * long download is never cut off. Calls that pass a signal keep exactly their
 * own; large uploads (a stream, or a body over 1 MB) are left alone, since their
 * headers legitimately come only after the whole body is sent.
 */
export const DEFAULT_TIMEOUT_MS = 30_000;
const LARGE_BODY = 1024 * 1024;

function isLargeBody(body: unknown): boolean {
  if (!body || typeof body === 'string' && body.length <= LARGE_BODY) return false;
  if (typeof body === 'string') return true;
  if (typeof (body as any).getReader === 'function' || typeof (body as any).pipe === 'function') return true; // a stream
  const size = (body as any).byteLength ?? (body as any).size ?? (body as any).length;
  return typeof size === 'number' && size > LARGE_BODY;
}

export class OutboundTimeoutError extends Error {
  constructor(url: string, ms: number) {
    super(`No response from ${url} within ${Math.round(ms / 1000)} s`);
    this.name = 'TimeoutError';
  }
}

/** `base` with the default timeout applied as described above. */
export function withDefaultTimeout(base: typeof fetch, ms = DEFAULT_TIMEOUT_MS): typeof fetch {
  const timed = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const ownSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (ownSignal || isLargeBody(init?.body)) return base(input, init);
    const controller = new AbortController();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const timer = setTimeout(() => controller.abort(new OutboundTimeoutError(url.split('?')[0], ms)), ms);
    try {
      return await base(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer); // headers arrived (or it failed): the body is not timed
    }
  }) as typeof fetch;
  return timed;
}

let installed = false;
/** Replaces the process's global fetch once. */
export function installOutboundTimeout(ms = DEFAULT_TIMEOUT_MS): void {
  if (installed) return;
  installed = true;
  globalThis.fetch = withDefaultTimeout(globalThis.fetch.bind(globalThis), ms);
}
