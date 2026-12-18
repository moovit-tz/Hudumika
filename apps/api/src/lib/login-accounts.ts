import { dbPlatform } from '../db/client.js';

/**
 * One email can be a real account in several workspaces (users_email_tenant_unique is per tenant).
 * Sign-in finds them all; once the person has proved who they are (password, Google, Microsoft or
 * Apple) and more than one workspace is left, they choose. Nothing about other workspaces is shown
 * before that proof.
 */
export type WorkspaceChoice = { tenant_id: string; name: string };

export type LoginPick<T> =
  | { kind: 'none' }
  | { kind: 'one'; user: T }
  | { kind: 'choose'; candidates: T[] };

/** Every active account for this email, oldest first. Pre-tenant lookup, so dbPlatform. */
export async function accountsForEmail(email: string) {
  return dbPlatform.selectFrom('users').selectAll()
    .where('email', '=', email).where('active', '=', true)
    .orderBy('created_at', 'asc').execute();
}

/**
 * Picks the account to sign in. `tenantId` is the workspace the person chose; an id that is not
 * one of theirs matches nothing. Workspaces that are suspended drop out while an open one remains,
 * so a closed workspace never makes the person choose.
 */
export function pickLoginAccount<T extends { tenant_id: string }>(
  matched: T[], tenantId: string | undefined, openTenants: Set<string>,
): LoginPick<T> {
  const scoped = tenantId ? matched.filter(u => u.tenant_id === tenantId) : matched;
  if (scoped.length === 0) return { kind: 'none' };
  const open = scoped.filter(u => openTenants.has(u.tenant_id));
  const pool = open.length > 0 ? open : scoped;
  return pool.length === 1 ? { kind: 'one', user: pool[0] } : { kind: 'choose', candidates: pool };
}

/** Which of these workspaces are open (not suspended). */
export async function openTenantIds(tenantIds: string[]): Promise<Set<string>> {
  if (tenantIds.length === 0) return new Set();
  const rows = await dbPlatform.selectFrom('tenants').select(['id', 'active'])
    .where('id', 'in', [...new Set(tenantIds)]).execute();
  return new Set(rows.filter(r => r.active !== false).map(r => r.id));
}

/** Names for the "Which workspace?" list; logos are left out (they can be megabytes). */
export async function workspaceChoices(users: { tenant_id: string }[]): Promise<WorkspaceChoice[]> {
  const ids = [...new Set(users.map(u => u.tenant_id))];
  if (ids.length === 0) return [];
  const rows = await dbPlatform.selectFrom('tenants').select(['id', 'name']).where('id', 'in', ids).execute();
  const name = new Map(rows.map(r => [r.id, r.name]));
  return ids.map(id => ({ tenant_id: id, name: name.get(id) ?? 'Workspace' }));
}
