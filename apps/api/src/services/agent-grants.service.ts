import { withTenant } from '../db/client.js';
import type { ToolLimits } from './agent-runtime.service.js';

/**
 * Per-agent tool grants (agent_tool_grants, migration 488) — lets a tenant
 * admin narrow what the Workspace Agent may do.
 *
 * Semantics:
 *   - Restriction is an explicit, stored mode (agent_identities.tool_access,
 *     migration 933), never inferred from whether grant rows happen to exist.
 *     'unrestricted' = every tool in the registry, still subject to the
 *     normal approval policy. 'restricted' = only tools with an unexpired
 *     grant; zero usable grants means NO tools, never a silent fall back to
 *     unrestricted. (Before 933, deleting the last grant row re-opened every
 *     tool — any cleanup of expired grants would have done it.)
 *   - The model is never trusted to only call what it was shown: a call to
 *     an ungranted tool is refused at execution time too.
 *   - Grants only ever narrow. They cannot bypass an approval gate; a granted
 *     tool with approvalPolicy 'always' still needs a human.
 *   - Two amount conditions per grant: maxAmountTzs (above it a human must
 *     approve) and refuseAboveTzs (above it the call is refused outright and
 *     never offered for approval).
 */

export type ToolAccessMode = 'unrestricted' | 'restricted';

async function readMode(tenantId: string, agentId: string): Promise<ToolAccessMode> {
  const row = await withTenant(tenantId, trx => trx.selectFrom('agent_identities').select('tool_access')
    .where('tenant_id', '=', tenantId).where('id', '=', agentId).executeTakeFirst());
  return row?.tool_access === 'restricted' ? 'restricted' : 'unrestricted';
}

/** Allowed tool ids from a mode and its grant rows. Exported for tests. */
export function allowedFromGrants(mode: ToolAccessMode, rows: { tool_id: string; expires_at: Date | string | null }[], now = Date.now()): Set<string> | null {
  if (mode !== 'restricted') return null;
  return new Set(rows.filter(r => !r.expires_at || new Date(r.expires_at).getTime() > now).map(r => r.tool_id));
}

/** null = unrestricted; otherwise the set of tool ids this agent may use right now (possibly empty). */
export async function getAllowedToolIds(tenantId: string, agentId: string | null): Promise<Set<string> | null> {
  if (!agentId) return null;
  const mode = await readMode(tenantId, agentId);
  if (mode !== 'restricted') return null;
  const rows = await withTenant(tenantId, trx => trx.selectFrom('agent_tool_grants')
    .select(['tool_id', 'expires_at'])
    .where('tenant_id', '=', tenantId).where('agent_id', '=', agentId).execute());
  return allowedFromGrants(mode, rows);
}

export async function getToolAccessMode(tenantId: string, agentId: string): Promise<ToolAccessMode> {
  return readMode(tenantId, agentId);
}

export interface ToolGrantView { toolId: string; expiresAt: string | null; maxAmountTzs: number | null; refuseAboveTzs: number | null }

function parseConditions(conditions: unknown): any {
  let c: any = conditions;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch { return {}; } }
  return c && typeof c === 'object' ? c : {};
}

/** A positive number or null; anything else (missing, zero, garbage) is ignored. */
function positive(v: unknown): number | null {
  const n = Number(v);
  return v !== undefined && v !== null && Number.isFinite(n) && n > 0 ? n : null;
}

/** Limits from the agent's unexpired grants, keyed by tool id. Empty = no caps. */
export async function getToolLimits(tenantId: string, agentId: string | null): Promise<ToolLimits> {
  if (!agentId) return {};
  const rows = await withTenant(tenantId, trx => trx.selectFrom('agent_tool_grants')
    .select(['tool_id', 'expires_at', 'conditions'])
    .where('tenant_id', '=', tenantId).where('agent_id', '=', agentId).execute());
  const now = Date.now();
  const limits: ToolLimits = {};
  for (const r of rows) {
    if (r.expires_at && new Date(r.expires_at).getTime() <= now) continue;
    const c = parseConditions(r.conditions);
    const max = positive(c.maxAmountTzs);
    const refuse = positive(c.refuseAboveTzs);
    if (max !== null || refuse !== null) {
      limits[r.tool_id] = { ...(max !== null ? { maxAmountTzs: max } : {}), ...(refuse !== null ? { refuseAboveTzs: refuse } : {}) };
    }
  }
  return limits;
}

export async function listToolGrants(tenantId: string, agentId: string): Promise<ToolGrantView[]> {
  const rows = await withTenant(tenantId, trx => trx.selectFrom('agent_tool_grants')
    .select(['tool_id', 'expires_at', 'conditions']).where('tenant_id', '=', tenantId).where('agent_id', '=', agentId)
    .orderBy('tool_id', 'asc').execute());
  return rows.map(r => {
    const c = parseConditions(r.conditions);
    return { toolId: r.tool_id, expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null, maxAmountTzs: positive(c.maxAmountTzs), refuseAboveTzs: positive(c.refuseAboveTzs) };
  });
}

/** Replaces the agent's whole allow-list and its access mode in one
 *  transaction. `toolIds: null` is the explicit choice "unrestricted";
 *  an array (even an empty one) makes the agent restricted to exactly those
 *  tools. `maxAmountTzs` / `refuseAboveTzs` map a granted tool id to its caps. */
export async function replaceToolGrants(
  tenantId: string, agentId: string, toolIds: string[] | null, grantedBy: string, expiresAt: Date | null,
  maxAmountTzs: Record<string, number> = {},
  refuseAboveTzs: Record<string, number> = {},
): Promise<void> {
  await withTenant(tenantId, async (trx) => {
    await trx.updateTable('agent_identities')
      .set({ tool_access: toolIds === null ? 'unrestricted' : 'restricted', updated_at: new Date() })
      .where('tenant_id', '=', tenantId).where('id', '=', agentId).execute();
    await trx.deleteFrom('agent_tool_grants').where('tenant_id', '=', tenantId).where('agent_id', '=', agentId).execute();
    if (toolIds && toolIds.length > 0) {
      await trx.insertInto('agent_tool_grants').values(
        [...new Set(toolIds)].map(toolId => ({
          tenant_id: tenantId, agent_id: agentId, tool_id: toolId, granted_by: grantedBy, expires_at: expiresAt,
          conditions: JSON.stringify({
            ...(maxAmountTzs[toolId] ? { maxAmountTzs: maxAmountTzs[toolId] } : {}),
            ...(refuseAboveTzs[toolId] ? { refuseAboveTzs: refuseAboveTzs[toolId] } : {}),
          }),
        })),
      ).execute();
    }
  });
}
