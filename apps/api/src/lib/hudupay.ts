/**
 * HuduPay: Hudumika's mobile-money collections service (hudupay-api). Hudumika is a service
 * client, exactly as Tuma is (tuma-web/src/server/adapters/hudupay.ts): `POST /v1/collections`
 * pushes a payment prompt to the payer's phone, idempotent on our reference, and
 * `GET /v1/collections/:id` reports (and reconciles) where it stands.
 *
 * Configure with HUDUPAY_URL and HUDUPAY_SERVICE_KEY (provision Hudumika as a client with
 * hudupay-api's scripts/provision-client.ts). HUDUPAY_CALLBACK_URL is optional: without it the
 * status is reconciled whenever the invoice's payments are read.
 *
 * Without HUDUPAY_URL outside production, collections are simulated (accepted at once, paid a few
 * seconds later) so the flow can be exercised end to end; in production it refuses instead.
 */

export type CollectionStatus = 'PENDING' | 'SUCCESS' | 'FAILED';
export type Collection = { id: string; reference: string; status: CollectionStatus; failureMessage: string | null };
export type HuduPayMode = 'live' | 'simulated' | 'off';

const SIM_PREFIX = 'sim_';
export const SIM_PAID_AFTER_MS = 6_000;

export class HuduPayError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function config(): { url: string; key: string } | null {
  const url = process.env.HUDUPAY_URL?.replace(/\/+$/, '');
  const key = process.env.HUDUPAY_SERVICE_KEY;
  return url && key ? { url, key } : null;
}

export function hudupayMode(): HuduPayMode {
  if (config()) return 'live';
  return process.env.NODE_ENV === 'production' ? 'off' : 'simulated';
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const c = config();
  if (!c) throw new HuduPayError(503, "HuduPay isn't connected yet.");
  let res: Response;
  try {
    res = await fetch(`${c.url}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-service-key': c.key, ...init?.headers },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HuduPayError(503, "HuduPay didn't answer. Try again in a moment.");
  }
  const body = (await res.json().catch(() => ({}))) as T;
  if (!res.ok) throw new HuduPayError(502, "HuduPay couldn't start that payment. Check the phone number and try again.");
  return body;
}

/** Ask the payer's phone for the money. `msisdn` is 255XXXXXXXXX. */
export async function collect(p: { reference: string; amount: number; currency: string; msisdn: string; narration: string }): Promise<Collection & { simulated: boolean }> {
  const mode = hudupayMode();
  if (mode === 'off') throw new HuduPayError(503, "HuduPay isn't connected yet. Take the payment another way for now.");
  if (mode === 'simulated') return { id: `${SIM_PREFIX}${p.reference}`, reference: p.reference, status: 'PENDING', failureMessage: null, simulated: true };
  const r = await call<Collection>('/v1/collections', {
    method: 'POST',
    body: JSON.stringify({ ...p, ...(process.env.HUDUPAY_CALLBACK_URL ? { callbackUrl: process.env.HUDUPAY_CALLBACK_URL } : {}) }),
  });
  return { id: r.id, reference: r.reference, status: r.status, failureMessage: r.failureMessage ?? null, simulated: false };
}

/** Where a collection stands; HuduPay checks with the provider while it is still pending. */
export async function collection(id: string, requestedAt: Date): Promise<Collection> {
  if (id.startsWith(SIM_PREFIX)) {
    const paid = Date.now() - requestedAt.getTime() >= SIM_PAID_AFTER_MS;
    return { id, reference: id.slice(SIM_PREFIX.length), status: paid ? 'SUCCESS' : 'PENDING', failureMessage: null };
  }
  const r = await call<Collection>(`/v1/collections/${encodeURIComponent(id)}`);
  return { id: r.id, reference: r.reference, status: r.status, failureMessage: r.failureMessage ?? null };
}

/** 0712 345 678 / +255 712 345 678 / 255712345678 → 255712345678, or null if it isn't a TZ mobile. */
export function toMsisdn(phone: string): string | null {
  const d = phone.replace(/[^\d]/g, '');
  const local = d.startsWith('255') ? d.slice(3) : d.startsWith('0') ? d.slice(1) : d;
  return /^[67]\d{8}$/.test(local) ? `255${local}` : null;
}
