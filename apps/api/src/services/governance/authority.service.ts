import type { Kysely, Transaction } from 'kysely';
import type { Database, GovApproverStep, GovProcessRequirement } from '../../db/client.js';
import { getLatestFxRate } from '../fx-rate.service.js';

type Db = Kysely<Database> | Transaction<Database>;

export interface ResolvedRule {
  id: string; rule_code: string; version: number; name: string; decision_type: string;
  scope_entity_id: string | null; department_id: string | null;
  min_amount: number | null; max_amount: number | null; currency: string;
  approvers: GovApproverStep[]; distinct_people: boolean; reserved: boolean; process: GovProcessRequirement;
}
export interface Resolution {
  /** The most specific matching rule: the one that governs this decision. */
  rule: ResolvedRule | null;
  /** Less specific reserved rules that still apply: a local rule may add to them, never relax them. */
  reserved: ResolvedRule[];
  /** Why there is no rule, when there isn't one. */
  reason?: 'no_rule' | 'currency_mismatch';
  /** Set when the amount was converted into the governing rule's currency to place it in a band. */
  fx?: FxConversion;
}
export interface FxConversion { from: string; to: string; rate: number; rate_date: string; amount: number; converted: number }

/**
 * A published rate from `from` to `to` on or before `at`. fx_rates keeps
 * USD-based pairs, so any other pair is crossed through USD. Rates are
 * memoised per lookup batch. No rate = null, never a guess.
 */
export function fxLookup() {
  const memo = new Map<string, Promise<{ rate: number; date: string } | null>>();
  const one = (from: string, to: string, at: string) => {
    const k = `${from}>${to}@${at}`;
    if (!memo.has(k)) memo.set(k, getLatestFxRate(from, to, at).catch(() => null));
    return memo.get(k)!;
  };
  return async (from: string, to: string, at: string): Promise<{ rate: number; date: string } | null> => {
    if (from === to) return { rate: 1, date: at };
    const direct = await one(from, to, at);
    if (direct) return direct;
    if (from === 'USD' || to === 'USD') return null;
    const [a, b] = await Promise.all([one(from, 'USD', at), one('USD', to, at)]);
    if (!a || !b) return null;
    return { rate: Math.round(a.rate * b.rate * 1e8) / 1e8, date: a.date < b.date ? a.date : b.date };
  };
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** Entity id → its ancestors, nearest first. Entities are few per tenant, so one read is enough. */
export async function entityAncestry(db: Db, tenantId: string): Promise<(entityId: string | null) => string[]> {
  const rows = await db.selectFrom('tenant_entities').select(['id', 'parent_entity_id']).where('tenant_id', '=', tenantId).execute();
  const parent = new Map(rows.map(r => [r.id, r.parent_entity_id]));
  return (entityId) => {
    const chain: string[] = [];
    let cur = entityId ? parent.get(entityId) ?? null : null;
    while (cur && !chain.includes(cur) && chain.length < 20) { chain.push(cur); cur = parent.get(cur) ?? null; }
    return chain;
  };
}

function toResolved(r: any): ResolvedRule {
  return {
    id: r.id, rule_code: r.rule_code, version: r.version, name: r.name, decision_type: r.decision_type,
    scope_entity_id: r.scope_entity_id, department_id: r.department_id,
    min_amount: num(r.min_amount), max_amount: num(r.max_amount), currency: r.currency,
    approvers: Array.isArray(r.approvers) ? r.approvers : [], distinct_people: r.distinct_people, reserved: r.reserved,
    process: r.process && typeof r.process === 'object' ? r.process : {},
  };
}

/**
 * Finds the rule that governs a decision. Specificity: entity + department >
 * entity > nearer ancestor > group-wide; ties go to the newest version.
 * Amount bands are in the rule's own currency. A decision in another currency
 * is converted at the latest published rate on or before the decision date,
 * and the conversion is returned so it can be shown; with no published rate it
 * is reported as 'currency_mismatch' rather than judged against a band it was
 * never converted into.
 */
export async function resolveRule(db: Db, tenantId: string, input: {
  decisionType: string; entityId: string | null; departmentId: string | null;
  amount: number | null; currency: string | null; at?: Date;
}): Promise<Resolution> {
  const at = day(input.at ?? new Date())!;
  const ancestorsOf = await entityAncestry(db, tenantId);
  const ancestors = ancestorsOf(input.entityId);
  const rows = await db.selectFrom('gov_authority_rules').selectAll()
    .where('tenant_id', '=', tenantId).where('status', '=', 'active').where('decision_type', '=', input.decisionType)
    .execute();

  let currencyBlocked = false;
  const fx = fxLookup();
  const conversions = new Map<string, FxConversion>();
  const scored: { rule: ResolvedRule; score: number }[] = [];
  for (const raw of rows) {
    const r = toResolved(raw);
    const from = day(raw.effective_from), to = day(raw.effective_to);
    if (from && at < from) continue;
    if (to && at > to) continue;
    let entityScore: number;
    if (!r.scope_entity_id) entityScore = 0;
    else if (r.scope_entity_id === input.entityId) entityScore = 100;
    else if (raw.include_children && ancestors.includes(r.scope_entity_id)) entityScore = 90 - ancestors.indexOf(r.scope_entity_id);
    else continue;
    if (r.department_id && r.department_id !== input.departmentId) continue;
    const banded = r.min_amount !== null || r.max_amount !== null;
    if (banded) {
      if (input.amount === null) continue;
      let amount = input.amount;
      if (input.currency && input.currency !== r.currency) {
        const rate = await fx(input.currency, r.currency, at);
        if (!rate) { currencyBlocked = true; continue; }
        amount = Math.round(input.amount * rate.rate * 100) / 100;
        conversions.set(r.id, { from: input.currency, to: r.currency, rate: rate.rate, rate_date: rate.date, amount: input.amount, converted: amount });
      }
      if (r.min_amount !== null && amount < r.min_amount) continue;
      if (r.max_amount !== null && amount > r.max_amount) continue;
    }
    scored.push({ rule: r, score: entityScore + (r.department_id ? 5 : 0) + r.version / 1000 });
  }
  scored.sort((a, b) => b.score - a.score);
  const rule = scored[0]?.rule ?? null;
  const reserved = scored.slice(1).map(s => s.rule).filter(r => r.reserved);
  if (!rule) return { rule: null, reserved: [], reason: currencyBlocked ? 'currency_mismatch' : 'no_rule' };
  return { rule, reserved, fx: conversions.get(rule.id) };
}

/**
 * The lowest amount at which a tender becomes mandatory for this kind of
 * decision in this scope — used to spot purchases split to stay under it.
 */
export async function tenderThreshold(db: Db, tenantId: string, input: { decisionType: string; entityId: string | null; departmentId: string | null; currency: string | null; at?: Date }): Promise<number | null> {
  const fx = fxLookup();
  const at = day(input.at ?? new Date())!;
  const ancestors = (await entityAncestry(db, tenantId))(input.entityId);
  const rows = await db.selectFrom('gov_authority_rules').selectAll()
    .where('tenant_id', '=', tenantId).where('status', '=', 'active').where('decision_type', '=', input.decisionType).execute();
  let lowest: number | null = null;
  for (const raw of rows) {
    const r = toResolved(raw);
    if (!r.process?.tender) continue;
    if (r.scope_entity_id && r.scope_entity_id !== input.entityId && !(raw.include_children && ancestors.includes(r.scope_entity_id))) continue;
    if (r.department_id && r.department_id !== input.departmentId) continue;
    let min = r.min_amount ?? 0;
    // The limit expressed in the order's currency, so orders in that currency can be added up against it.
    if (input.currency && r.currency !== input.currency && min > 0) {
      const rate = await fx(r.currency, input.currency, at);
      if (!rate) continue;
      min = Math.round(min * rate.rate * 100) / 100;
    }
    if (lowest === null || min < lowest) lowest = min;
  }
  return lowest;
}

export interface ApproverProfile { userId: string; role: string | null; permissions: { permission: string; scopeEntityId: string | null }[]; entityIds: string[] }

/** Everything needed to judge whether these people could approve: role, delegated permissions with their scope, and home entities. */
export async function approverProfiles(db: Db, tenantId: string, userIds: string[]): Promise<Map<string, ApproverProfile>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const out = new Map<string, ApproverProfile>();
  if (!ids.length) return out;
  const [users, grants, assignments] = await Promise.all([
    db.selectFrom('users').select(['id', 'role']).where('tenant_id', '=', tenantId).where('id', 'in', ids).execute(),
    db.selectFrom('ondi_org_role_members as m').innerJoin('ondi_org_roles as r', 'r.id', 'm.role_id')
      .select(['m.user_id', 'r.permissions', 'm.scope_entity_id'])
      .where('m.tenant_id', '=', tenantId).where('r.tenant_id', '=', tenantId).where('m.user_id', 'in', ids)
      .where(eb => eb.or([eb('m.expires_at', 'is', null), eb('m.expires_at', '>', new Date())]))
      .execute(),
    db.selectFrom('user_org_assignments').select(['user_id', 'entity_id'])
      .where('tenant_id', '=', tenantId).where('user_id', 'in', ids).where('entity_id', 'is not', null).execute(),
  ]);
  for (const u of users) out.set(u.id, { userId: u.id, role: u.role, permissions: [], entityIds: [] });
  for (const g of grants) {
    const p = out.get(g.user_id); if (!p) continue;
    const perms: string[] = Array.isArray(g.permissions) ? g.permissions as string[] : (() => { try { return JSON.parse(String(g.permissions ?? '[]')); } catch { return []; } })();
    for (const permission of perms) p.permissions.push({ permission, scopeEntityId: g.scope_entity_id });
  }
  for (const a of assignments) out.get(a.user_id)?.entityIds.push(a.entity_id!);
  return out;
}

/**
 * Can this person satisfy this approval step for a decision in this entity?
 * - Named users always qualify.
 * - A role qualifies at entity level when the person is assigned to the
 *   decision's entity or one of its ancestors, or has no entity assignment at
 *   all (tenant-wide staff). For a group step, or a decision with no entity,
 *   someone confined to a subsidiary does not qualify.
 * - A delegated permission qualifies when it is unscoped, or scoped to the
 *   decision's entity or an ancestor; a group step needs an unscoped grant.
 */
export function qualifies(step: GovApproverStep, profile: ApproverProfile | undefined, entityId: string | null, ancestors: string[], rootEntityIds: Set<string>): boolean {
  if (!profile) return false;
  if (step.user_ids?.includes(profile.userId)) return true;
  const group = step.scope === 'group';
  const inScope = (scopeId: string) => scopeId === entityId || ancestors.includes(scopeId);
  if (step.roles?.length && profile.role && step.roles.includes(profile.role)) {
    if (!profile.entityIds.length) return true;
    if (group) return profile.entityIds.some(id => rootEntityIds.has(id));
    // A decision with no entity is a group-level decision: someone confined to a subsidiary can't approve it.
    if (entityId && profile.entityIds.some(inScope)) return true;
  }
  if (step.permission) {
    for (const g of profile.permissions) {
      if (g.permission !== step.permission) continue;
      if (!g.scopeEntityId) return true;
      if (group) continue;
      if (entityId && inScope(g.scopeEntityId)) return true;
    }
  }
  return false;
}
