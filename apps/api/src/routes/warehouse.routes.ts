import { requireEntitlement } from '../middleware/entitlement.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client.js';
import type { Database } from '../db/client.js';
import type { Transaction } from 'kysely';
import { requireRole } from '../middleware/rbac.js';
import { callAI } from './ai.routes.js';
import { pick } from '../lib/pick.js';
import { cancel as cancelDockAppointment } from '../services/dock-schedule.service.js';

const FLEET_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'SENIOR', 'JUNIOR'] as const;

const locationCreateSchema = z.object({
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  zone: z.string().max(100).optional(),
  capacity_units: z.number().int().min(0).optional(),
  seal_compartment_id: z.string().uuid().nullable().optional(),
});
const locationPatchSchema = locationCreateSchema.partial().extend({ active: z.boolean().optional() });

interface OccupancyLocation {
  id: string; code: string; name: string;
  capacity_units: number | null; occupied_units: number; occupancy_pct: number | null;
}
interface OccupancyZone { zone: string; locations: OccupancyLocation[] }

/**
 * Real occupancy computed from parts_stock (the only stock-quantity data in
 * the schema tied to warehouse_locations, since migration 058's location_id
 * FK) grouped by warehouse_locations.zone (free-text). No fabricated numbers
 * — locations with no capacity_units set report occupancy_pct: null rather
 * than a divide-by-zero guess.
 */
async function computeOccupancy(trx: Transaction<Database>, tenantId: string): Promise<OccupancyZone[]> {
  const locations = await trx.selectFrom('warehouse_locations').selectAll()
    .where('tenant_id', '=', tenantId).where('active', '=', true).orderBy('code').execute();

  const stockRows = await trx.selectFrom('parts_stock')
    .select(({ fn }) => [fn.sum<number>('quantity').as('total_qty'), 'location_id'])
    .where('tenant_id', '=', tenantId).where('location_id', 'is not', null)
    .groupBy('location_id').execute();
  const qtyByLocation = new Map<string, number>(stockRows.map((r: any) => [r.location_id, Number(r.total_qty)]));

  const zonesMap = new Map<string, OccupancyLocation[]>();
  for (const loc of locations) {
    const zoneName = loc.zone || 'Unassigned';
    const occupied = qtyByLocation.get(loc.id) ?? 0;
    const capacity = loc.capacity_units;
    const occupancy_pct = capacity ? Math.round((occupied / capacity) * 1000) / 10 : null;
    const arr = zonesMap.get(zoneName) ?? [];
    arr.push({ id: loc.id, code: loc.code, name: loc.name, capacity_units: capacity, occupied_units: occupied, occupancy_pct });
    zonesMap.set(zoneName, arr);
  }
  return [...zonesMap.entries()].map(([zone, locs]) => ({ zone, locations: locs }));
}

export async function warehouseRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('tracking'));
  fastify.addHook('preHandler', requireEntitlement('tracking.warehouse'));
  // HUD-0024/0031: mutations already require FLEET_ROLES; GET routes
  // (locations, dock-appointments, occupancy, insights) had no check at all
  // beyond entitlement.
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') {
      return reply.status(403).send({ error: 'Not available for this account type.' });
    }
  });

  fastify.addHook('preHandler', async (req, reply) => {
    if (!['POST', 'PATCH'].includes(req.method)) return;
    await requireRole(...FLEET_ROLES)(req, reply);
    if (reply.sent) return;
    const body = req.body as Record<string, unknown>;
    if (!body) return;
    if (body.seal_compartment_id) { await requireEntitlement('seal')(req, reply); if (reply.sent) return; }
    return withTenant(req.user.tenant_id, async trx => {
      for (const [key, table] of [['vehicle_id', 'vehicles'], ['seal_compartment_id', 'seal_compartments']] as const) {
        if (!body[key]) continue;
        if (!z.string().uuid().safeParse(body[key]).success) return reply.status(400).send({ error: `Invalid ${key}` });
        if (!await trx.selectFrom(table).select('id').where('id', '=', body[key] as string).where('tenant_id', '=', req.user.tenant_id).executeTakeFirst()) return reply.status(404).send({ error: `${key} not found` });
      }
    });
  });

  // ── Locations ────────────────────────────────────────────────

  fastify.get('/warehouse/locations', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) =>
      trx.selectFrom('warehouse_locations').selectAll()
        .where('tenant_id', '=', user.tenant_id).orderBy('code').execute()
    );
  });

  fastify.post('/warehouse/locations', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = locationCreateSchema.parse(req.body);
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('warehouse_locations').values({
        tenant_id: user.tenant_id, code: body.code, name: body.name,
        zone: body.zone ?? null, capacity_units: body.capacity_units ?? null,
        seal_compartment_id: body.seal_compartment_id ?? null,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  // HUD-0097 (addendum): all four routes below crashed on a wrong/stale id
  // instead of 404ing (no prior existence check) — a multi-line-chain miss
  // from the original sweep, found by hand while tracing this file.
  fastify.patch('/warehouse/locations/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    const body = locationPatchSchema.parse(req.body);
    const patch = pick(body, ['code', 'name', 'zone', 'capacity_units', 'active', 'seal_compartment_id']);
    const updated = await withTenant(user.tenant_id, async (trx) =>
      trx.updateTable('warehouse_locations').set({ ...patch, updated_at: new Date() } as any)
        .where('id', '=', id).where('tenant_id', '=', user.tenant_id)
        .returningAll().executeTakeFirst()
    );
    if (!updated) return reply.status(404).send({ error: 'Location not found' });
    return updated;
  });

  fastify.delete('/warehouse/locations/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    await withTenant(user.tenant_id, async (trx) =>
      trx.deleteFrom('warehouse_locations').where('id', '=', id).where('tenant_id', '=', user.tenant_id).execute()
    );
    return { ok: true };
  });

  // ── Dock appointments ────────────────────────────────────────

  fastify.get('/warehouse/dock-appointments', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, async (trx) =>
      trx.selectFrom('warehouse_dock_appointments').selectAll()
        .where('tenant_id', '=', user.tenant_id).orderBy('scheduled_at').execute()
    );
  });

  fastify.post('/warehouse/dock-appointments', { preHandler: requireRole(...FLEET_ROLES) }, async (req) => {
    const user = req.user;
    const body = z.object({
      dock_number: z.string().trim().min(1).max(50),
      appointment_type: z.enum(['INBOUND', 'OUTBOUND']),
      vehicle_id: z.string().uuid().optional(),
      reference: z.string().max(200).optional(),
      scheduled_at: z.string().min(1),
      notes: z.string().max(2000).optional(),
    }).parse(req.body);
    return withTenant(user.tenant_id, async (trx) =>
      trx.insertInto('warehouse_dock_appointments').values({
        tenant_id: user.tenant_id, dock_number: body.dock_number,
        appointment_type: body.appointment_type, vehicle_id: body.vehicle_id ?? null,
        reference: body.reference ?? null, scheduled_at: new Date(body.scheduled_at),
        notes: body.notes ?? null, created_by: user.sub,
      } as any).returningAll().executeTakeFirstOrThrow()
    );
  });

  const transitions = [
    { action: 'check-in', next: 'CHECKED_IN', from: ['SCHEDULED'] },
    { action: 'complete', next: 'COMPLETED', from: ['CHECKED_IN'] },
    { action: 'cancel', next: 'CANCELLED', from: ['SCHEDULED', 'CHECKED_IN'] },
  ];
  for (const transition of transitions) {
    fastify.patch(`/warehouse/dock-appointments/:id/${transition.action}`, { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
      const { id } = req.params as { id: string };
      return withTenant(req.user.tenant_id, async trx => {
        const appointment = await trx.selectFrom('warehouse_dock_appointments').selectAll().where('id', '=', id).where('tenant_id', '=', req.user.tenant_id).forUpdate().executeTakeFirst();
        if (!appointment) return reply.status(404).send({ error: 'Dock appointment not found' });
        if (!transition.from.includes(appointment.status)) return reply.status(409).send({ error: `Cannot ${transition.action} an appointment in ${appointment.status} state.` });
        return trx.updateTable('warehouse_dock_appointments').set({ status: transition.next, updated_at: new Date() }).where('id', '=', id).where('tenant_id', '=', req.user.tenant_id).returningAll().executeTakeFirstOrThrow();
      });
    });
  }

  // Deleting a booking would erase its revision history; it is cancelled instead (migration 956).
  fastify.delete('/warehouse/dock-appointments/:id', { preHandler: requireRole(...FLEET_ROLES) }, async (req, reply) => {
    const user = req.user;
    const { id } = req.params as { id: string };
    return withTenant(user.tenant_id, async (trx) => {
      const a = await trx.selectFrom('warehouse_dock_appointments').select(['id', 'status', 'revision']).where('id', '=', id).where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      if (!a) return reply.status(404).send({ error: 'Dock appointment not found' });
      if (a.status === 'CANCELLED') return { ok: true };
      if (a.status !== 'SCHEDULED') return reply.status(409).send({ error: `A ${a.status.toLowerCase()} appointment cannot be removed.` });
      await cancelDockAppointment(trx as any, user.tenant_id, user.sub, id, { expectedRevision: a.revision, reason: 'Removed from the warehouse page' });
      return { ok: true };
    });
  });

  // ── Occupancy heatmap ────────────────────────────────────────

  fastify.get('/warehouse/occupancy', async (req) => {
    const user = req.user;
    return withTenant(user.tenant_id, (trx) => computeOccupancy(trx, user.tenant_id));
  });

  // ── AI rearrangement insight ─────────────────────────────────
  // Real computed signals (over-capacity / near-empty / uncapacitied
  // locations) narrated by the tenant's configured AI provider — same
  // pattern as GET /v1/ai/insights. On-demand only, since it costs an LLM
  // call; 400s if the tenant hasn't configured int-ai, same as /v1/ai/insights.

  fastify.get('/warehouse/insights', async (req, reply) => {
    const user = req.user;

    const { zones, aiCfg } = await withTenant(user.tenant_id, async (trx) => {
      const zones = await computeOccupancy(trx, user.tenant_id);
      const row = await trx.selectFrom('tenant_settings').select('settings').where('tenant_id', '=', user.tenant_id).executeTakeFirst();
      const settings = row ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
      return { zones, aiCfg: settings['int-ai'] ?? {} };
    });

    if (!aiCfg.on || !aiCfg.apiKey) {
      return reply.status(400).send({ error: 'AI is not configured. Enable it in Settings > Integrations > AI Integration.' });
    }

    const allLocations = zones.flatMap(z => z.locations.map(l => ({ zone: z.zone, ...l })));
    const signals = {
      over_capacity: allLocations.filter(l => (l.occupancy_pct ?? 0) > 85),
      near_empty: allLocations.filter(l => l.occupancy_pct != null && l.occupancy_pct < 20),
      missing_capacity: allLocations.filter(l => l.capacity_units == null).map(l => ({ zone: l.zone, code: l.code, name: l.name })),
    };

    if (signals.over_capacity.length === 0 && signals.near_empty.length === 0 && signals.missing_capacity.length === 0) {
      return { suggestion: 'No rearrangement needed — all warehouse locations with capacity set are within a healthy occupancy range.', signals };
    }

    try {
      const suggestion = await callAI(
        aiCfg.apiKey,
        aiCfg.model || 'claude-sonnet-4-6',
        aiCfg.provider || 'anthropic',
        [{
          role: 'user',
          content: `You are a warehouse operations analyst. Given this real, computed occupancy data (JSON below), write 1-2 short, specific rearrangement suggestions (plain text, "- " prefixes, no markdown headers). Reference real location codes/zones/percentages from the data — never invent numbers. If missing_capacity is non-empty, mention that those locations need a capacity set before they can be managed.\n\n${JSON.stringify(signals, null, 2)}`,
        }],
        300, 0.3
      );
      return { suggestion, signals };
    } catch (e: any) {
      return reply.status(500).send({ error: e.message });
    }
  });
}
