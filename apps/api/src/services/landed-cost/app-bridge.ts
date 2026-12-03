/**
 * In-process calls to the real FinOps routes, made as the acting user.
 *
 * The final invoice goes through POST /v1/invoices itself (numbering, tax-code
 * checks, GL sync, PDF filing) rather than a second copy of that route. Same
 * method as the MCP gateway (mcp-gateway.service.ts buildContext): a
 * two-minute token for one in-process request, which passes the normal
 * authenticate() gates and the route's own role checks. It never leaves the
 * process.
 *
 * The agent tools have no Fastify request of their own, so the instance is
 * captured when the landed cost routes register.
 */
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../../db/client.js';

let app: FastifyInstance | null = null;
export function setLandedCostApp(instance: FastifyInstance) { app = instance; }

export class BridgeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function callAsUser<T = any>(tenantId: string, userId: string, method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<{ status: number; body: T; raw: Buffer }> {
  if (!app) throw new BridgeError(503, 'Landed cost routes are not registered.');
  const u = await withTenant(tenantId, trx => trx.selectFrom('users').select(['id', 'role', 'email', 'name'])
    .where('tenant_id', '=', tenantId).where('id', '=', userId).executeTakeFirst());
  if (!u) throw new BridgeError(403, 'That user is not in this workspace.');
  const token = app.jwt.sign({ sub: u.id, tenant_id: tenantId, role: u.role, email: u.email, name: u.name, typ: 'access', via: 'landed_cost' } as any, { expiresIn: 120 });
  const res = await app.inject({
    method, url: path,
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'hudumika-landed-cost', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
  let parsed: any = null;
  const ct = String(res.headers['content-type'] ?? '');
  if (ct.includes('json')) { try { parsed = res.json(); } catch { parsed = null; } }
  if (res.statusCode >= 400) {
    const msg = parsed?.error || parsed?.message || `Request failed (${res.statusCode}).`;
    throw new BridgeError(res.statusCode, typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return { status: res.statusCode, body: parsed as T, raw: res.rawPayload };
}
