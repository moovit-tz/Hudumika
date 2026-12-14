import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { checkAppUsageLimit, incrementAppUsage } from '../lib/usage.js';
import { SmsService } from '../services/sms.service.js';
import {
} from '../lib/gulax-lifecycle-engine.js';

class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

const uuid = z.string().uuid();

/**
 * Full Gulax Lifecycle Platform API (`/v1/gulax/platform/*`):
 * - Real model/parts catalogue & idempotent ingestion + provenance + media
 * - Interactive versioned clickable parts diagrams & hotspot editor (5 asset classes)
 * - Permanent asset passport, custody/plate/meter history & serialized component config
 * - Parking, yard spaces, car wash & unified visit billing with concurrency guards
 * - (batch recalls now live in gulax-recalls.routes.ts)
 * - Quick cost calculator with immutable quote snapshots
 * - Fuel deterioration, lifetime TCO & offline field sync deduplication
 */
export async function gulaxPlatformRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  server.setErrorHandler((err: any, _req, reply) => {
    const code = err?.statusCode ?? (err?.name === 'ZodError' ? 400 : 500);
    if (err?.code === '23505') {
      return reply.status(409).send({ error: 'Conflict: duplicate or already allocated resource.' });
    }
    return reply.status(code).send({ error: err?.message ?? 'Internal server error' });
  });

  // ── 1. Model & Parts Catalogue + Idempotent Ingestion ───────────────────

  server.get('/models', async (request) => {
    const q = z.object({ asset_class: z.string().optional(), q: z.string().optional() }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT * FROM gulax_model_catalog
        WHERE tenant_id = ${tenantId}::uuid
          AND (${q.asset_class ?? null}::text IS NULL OR asset_class = ${q.asset_class ?? null})
          AND (${q.q ?? null}::text IS NULL OR make ILIKE ${'%' + (q.q ?? '') + '%'} OR model ILIKE ${'%' + (q.q ?? '') + '%'})
        ORDER BY asset_class, make, model
        LIMIT 250
      `.execute(trx);
      return { models: res.rows };
    });
  });

  server.get('/parts', async (request) => {
    const q = z.object({
      asset_class: z.string().optional(),
      model_catalog_id: uuid.optional(),
      q: z.string().optional(),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT p.*,
          COALESCE((
            SELECT json_agg(m.*) FROM gulax_media_assets m
            WHERE m.tenant_id = ${tenantId}::uuid AND m.entity_type = 'part' AND m.entity_id = p.id
          ), '[]'::json) AS media,
          COALESCE((
            SELECT SUM(l.quantity_on_hand - l.quantity_reserved) FROM gulax_stock_lots l
            WHERE l.tenant_id = ${tenantId}::uuid AND l.part_id = p.id AND l.status = 'available'
          ), 0)::numeric AS available_stock,
          CASE
            WHEN ${q.model_catalog_id ?? null}::uuid IS NULL THEN NULL
            ELSE EXISTS (
              SELECT 1 FROM gulax_part_fitment f
              WHERE f.tenant_id = ${tenantId}::uuid AND f.part_id = p.id AND f.model_catalog_id = ${q.model_catalog_id ?? null}::uuid
            )
          END AS compatible_with_model
        FROM gulax_parts_catalog p
        WHERE p.tenant_id = ${tenantId}::uuid
          AND (${q.asset_class ?? null}::text IS NULL OR p.asset_class = ${q.asset_class ?? null})
          AND (${q.q ?? null}::text IS NULL OR p.sku ILIKE ${'%' + (q.q ?? '') + '%'} OR p.oem_pn ILIKE ${'%' + (q.q ?? '') + '%'} OR p.name ILIKE ${'%' + (q.q ?? '') + '%'})
        ORDER BY p.created_at DESC
        LIMIT 250
      `.execute(trx);
      return { parts: res.rows };
    });
  });

  server.post('/catalog/import', async (request) => {
    const body = z.object({
      source_name: z.string().min(1),
      license_terms: z.string().min(1),
      territory: z.string().default('East & Central Africa'),
      models: z.array(z.object({
        asset_class: z.string(),
        make: z.string(),
        model: z.string(),
        generation: z.string().optional(),
        market: z.string().default('East Africa'),
        prod_year_from: z.number().int().optional(),
        prod_year_to: z.number().int().optional(),
        engine_code: z.string().optional(),
        vin_rule: z.string().optional(),
      })).default([]),
      parts: z.array(z.object({
        sku: z.string(),
        oem_pn: z.string(),
        name: z.string(),
        asset_class: z.string().default('car'),
        category: z.string().default('General'),
        list_price: z.number().nonnegative().default(0),
        currency: z.string().length(3).default('TZS'),
        provenance_tier: z.string().default('supplier_declared'),
        provenance_issuer: z.string().optional(),
        model_make: z.string().optional(),
        model_name: z.string().optional(),
        image_url: z.string().optional(),
        image_rights: z.string().optional(),
      })).default([]),
    }).parse(request.body);

    const tenantId = request.user.tenant_id;
    const actorId = request.user.sub;

    return withTenant(tenantId, async (trx) => {
      const impRes = await sql<any>`
        INSERT INTO gulax_catalog_imports (tenant_id, source_name, license_terms, territory, rows_total, created_by)
        VALUES (${tenantId}::uuid, ${body.source_name}, ${body.license_terms}, ${body.territory}, ${body.models.length + body.parts.length}, ${actorId}::uuid)
        RETURNING *
      `.execute(trx);
      const batchId = impRes.rows[0].id;

      let inserted = 0;
      let skipped = 0;
      const modelIdByKey = new Map<string, string>();

      for (const m of body.models) {
        const existing = await sql<any>`
          SELECT id FROM gulax_model_catalog
          WHERE tenant_id = ${tenantId}::uuid
            AND asset_class = ${m.asset_class}
            AND lower(make) = lower(${m.make})
            AND lower(model) = lower(${m.model})
            AND coalesce(lower(generation), '') = coalesce(lower(${m.generation ?? ''}), '')
            AND lower(market) = lower(${m.market})
            AND coalesce(lower(engine_code), '') = coalesce(lower(${m.engine_code ?? ''}), '')
          LIMIT 1
        `.execute(trx);
        if (existing.rows.length > 0) {
          skipped++;
          modelIdByKey.set(`${m.make.toLowerCase()}::${m.model.toLowerCase()}`, existing.rows[0].id);
        } else {
          const ins = await sql<any>`
            INSERT INTO gulax_model_catalog (
              tenant_id, asset_class, make, model, generation, market, prod_year_from, prod_year_to,
              engine_code, vin_rule, source_name, source_license, source_territory
            ) VALUES (
              ${tenantId}::uuid, ${m.asset_class}, ${m.make}, ${m.model}, ${m.generation ?? null},
              ${m.market}, ${m.prod_year_from ?? null}, ${m.prod_year_to ?? null},
              ${m.engine_code ?? null}, ${m.vin_rule ?? null}, ${body.source_name}, ${body.license_terms}, ${body.territory}
            ) RETURNING id
          `.execute(trx);
          inserted++;
          modelIdByKey.set(`${m.make.toLowerCase()}::${m.model.toLowerCase()}`, ins.rows[0].id);
        }
      }

      for (const p of body.parts) {
        const existing = await sql<any>`
          SELECT id FROM gulax_parts_catalog WHERE tenant_id = ${tenantId}::uuid AND lower(sku) = lower(${p.sku}) LIMIT 1
        `.execute(trx);
        let partId: string;
        if (existing.rows.length > 0) {
          skipped++;
          partId = existing.rows[0].id;
        } else {
          const ins = await sql<any>`
            INSERT INTO gulax_parts_catalog (
              tenant_id, sku, oem_pn, name, asset_class, category, list_price, currency,
              provenance_tier, provenance_issuer, source_license, import_batch_id
            ) VALUES (
              ${tenantId}::uuid, ${p.sku}, ${p.oem_pn}, ${p.name}, ${p.asset_class}, ${p.category},
              ${p.list_price}, ${p.currency}, ${p.provenance_tier}, ${p.provenance_issuer ?? body.source_name},
              ${body.license_terms}, ${batchId}::uuid
            ) RETURNING id
          `.execute(trx);
          inserted++;
          partId = ins.rows[0].id;
          if (p.image_url) {
            await sql`
              INSERT INTO gulax_media_assets (tenant_id, entity_type, entity_id, url, view_type, depicts_exact_item, source, rights)
              VALUES (${tenantId}::uuid, 'part', ${partId}::uuid, ${p.image_url}, 'general', true, ${body.source_name}, ${p.image_rights ?? body.license_terms})
            `.execute(trx);
          }
        }
        if (p.model_make && p.model_name) {
          const mid = modelIdByKey.get(`${p.model_make.toLowerCase()}::${p.model_name.toLowerCase()}`);
          if (mid) {
            await sql`
              INSERT INTO gulax_part_fitment (tenant_id, part_id, model_catalog_id, evidence_note)
              VALUES (${tenantId}::uuid, ${partId}::uuid, ${mid}::uuid, ${'Imported from ' + body.source_name})
              ON CONFLICT DO NOTHING
            `.execute(trx);
          }
        }
      }

      await sql`
        UPDATE gulax_catalog_imports
        SET rows_inserted = ${inserted}, rows_skipped = ${skipped}
        WHERE tenant_id = ${tenantId}::uuid AND id = ${batchId}::uuid
      `.execute(trx);

      return { batch_id: batchId, rows_total: body.models.length + body.parts.length, rows_inserted: inserted, rows_skipped: skipped };
    });
  });

  server.get('/catalog/coverage', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const byClass = await sql<any>`
        SELECT asset_class, COUNT(*)::int AS models, COUNT(DISTINCT make)::int AS manufacturers
        FROM gulax_model_catalog WHERE tenant_id = ${tenantId}::uuid GROUP BY asset_class ORDER BY models DESC
      `.execute(trx);
      const partsByClass = await sql<any>`
        SELECT asset_class, COUNT(*)::int AS parts,
          COUNT(*) FILTER (WHERE provenance_tier = 'verified_genuine')::int AS verified_genuine
        FROM gulax_parts_catalog WHERE tenant_id = ${tenantId}::uuid GROUP BY asset_class ORDER BY parts DESC
      `.execute(trx);
      const imports = await sql<any>`
        SELECT * FROM gulax_catalog_imports WHERE tenant_id = ${tenantId}::uuid ORDER BY created_at DESC LIMIT 20
      `.execute(trx);
      return { models_by_class: byClass.rows, parts_by_class: partsByClass.rows, imports: imports.rows };
    });
  });

  // ── 2. Interactive Clickable Parts Diagrams & Hotspot Editor ────────────

  server.get('/diagrams', async (request) => {
    const q = z.object({ asset_class: z.string().optional() }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT d.*,
          COALESCE((
            SELECT json_agg(
              json_build_object(
                'id', h.id, 'region_key', h.region_key, 'label', h.label, 'assembly_name', h.assembly_name,
                'shape_type', h.shape_type, 'coords_rel', h.coords_rel, 'part_id', h.part_id,
                'fitment_confirmed', h.fitment_confirmed,
                'part_sku', p.sku, 'part_name', p.name, 'part_price', p.list_price, 'part_currency', p.currency
              ) ORDER BY h.region_key
            )
            FROM gulax_diagram_hotspots h
            LEFT JOIN gulax_parts_catalog p ON p.id = h.part_id AND p.tenant_id = ${tenantId}::uuid
            WHERE h.tenant_id = ${tenantId}::uuid AND h.diagram_id = d.id AND h.revision = d.revision
          ), '[]'::json) AS hotspots
        FROM gulax_diagrams d
        WHERE d.tenant_id = ${tenantId}::uuid
          AND (${q.asset_class ?? null}::text IS NULL OR d.asset_class = ${q.asset_class ?? null})
        ORDER BY d.asset_class, d.code, d.revision DESC
      `.execute(trx);
      return { diagrams: res.rows };
    });
  });

  server.post('/diagrams', async (request) => {
    const body = z.object({
      code: z.string().min(2),
      title: z.string().min(2),
      asset_class: z.enum(['car','boat','yacht','aircraft','generator','tractor','commercial','motorcycle']),
      view_type: z.string().default('exterior'),
      is_generic: z.boolean().default(false),
      artwork_svg: z.string().min(10),
      rights_label: z.string().default('Original Hudumika Technical Illustration'),
      hotspots: z.array(z.object({
        region_key: z.string(),
        label: z.string(),
        assembly_name: z.string(),
        shape_type: z.enum(['rect','polygon','circle']).default('circle'),
        coords_rel: z.record(z.string(), z.unknown()),
        part_id: uuid.optional().nullable(),
        fitment_confirmed: z.boolean().default(true),
      })).default([]),
    }).parse(request.body);

    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const prev = await sql<any>`
        SELECT COALESCE(MAX(revision), 0)::int AS rev FROM gulax_diagrams
        WHERE tenant_id = ${tenantId}::uuid AND lower(code) = lower(${body.code})
      `.execute(trx);
      const nextRev = (prev.rows[0]?.rev ?? 0) + 1;

      const ins = await sql<any>`
        INSERT INTO gulax_diagrams (tenant_id, code, title, asset_class, view_type, is_generic, artwork_svg, rights_label, revision, status)
        VALUES (${tenantId}::uuid, ${body.code}, ${body.title}, ${body.asset_class}, ${body.view_type}, ${body.is_generic}, ${body.artwork_svg}, ${body.rights_label}, ${nextRev}, 'published')
        RETURNING *
      `.execute(trx);
      const diagram = ins.rows[0];

      for (const h of body.hotspots) {
        await sql`
          INSERT INTO gulax_diagram_hotspots (
            tenant_id, diagram_id, revision, region_key, label, assembly_name, shape_type, coords_rel, part_id, fitment_confirmed
          ) VALUES (
            ${tenantId}::uuid, ${diagram.id}::uuid, ${nextRev}, ${h.region_key}, ${h.label}, ${h.assembly_name},
            ${h.shape_type}, ${JSON.stringify(h.coords_rel)}::jsonb, ${h.part_id ?? null}::uuid, ${h.fitment_confirmed && !body.is_generic}
          )
        `.execute(trx);
      }

      return { diagram };
    });
  });

  // Asset passports, fuel and TCO moved to gulax-assets.routes.ts (/v1/gulax/assets, migrations 952–953).

  // Yard, parking, wash and visits moved to gulax-yard.routes.ts (/v1/gulax/yard, migration 951).

  // Batch recalls moved to gulax-recalls.routes.ts (/v1/gulax/recalls, migration 964): holds enforced in
  // InventoryService, accounting from real stock movements rather than gulax_stock_lots.

  // The quick calculator now builds a draft estimate (/v1/gulax/estimates) so its prices are snapshotted once,
  // in the same place as every other quote; fuel analytics and offline sync live with the asset routes.

  // ── Governed Reminder Dispatch Bridge (In-App + SMS Plan Allowance) ───
  server.post('/reminders/dispatch', async (request) => {
    const body = z.object({
      channel: z.enum(['in_app', 'email', 'sms']),
      recipient_user_id: uuid.optional().nullable(),
      recipient_phone: z.string().trim().max(40).optional().nullable(),
      recipient_name: z.string().trim().max(200).optional().nullable(),
      subject: z.string().trim().min(2).max(200),
      message: z.string().trim().min(2).max(1600),
      link: z.string().trim().max(400).optional().nullable(),
      entity_id: uuid.optional().nullable(),
    }).parse(request.body);

    const tenantId = request.user.tenant_id;
    const actorId = request.user.sub;

    // 1. Always create an authoritative in-app notification row when requested or on fallback
    let notificationId: string | null = null;
    const createInApp = async () => {
      if (!body.recipient_user_id) return null;
      return withTenant(tenantId, async (trx) => {
        const ins = await trx.insertInto('notifications').values({
          tenant_id: tenantId,
          user_id: body.recipient_user_id!,
          app: 'gulax',
          type: 'reminder',
          title: body.subject.slice(0, 200),
          message: body.message.slice(0, 1000),
          link: body.link ?? '/dashboard/customer-portal',
          metadata: JSON.stringify({ entity_id: body.entity_id ?? null }),
          entity_type: 'gulax_service_reminder',
          entity_id: body.entity_id ?? null,
          channel: 'IN_APP',
        } as any).returning('id').executeTakeFirst();
        return ins?.id ?? null;
      });
    };

    if (body.channel === 'in_app') {
      notificationId = await createInApp();
      return {
        delivery_state: notificationId ? 'delivered' : 'failed',
        channel_used: 'in_app',
        allowance_status: 'within_allowance',
        provider_attempt_id: notificationId,
        notification_id: notificationId,
      };
    }

    if (body.channel === 'sms') {
      const tenant = await withTenant(tenantId, (trx) =>
        trx.selectFrom('tenants').select('plan').where('id', '=', tenantId).executeTakeFirst(),
      );
      const plan = tenant?.plan ?? 'starter';
      const gate = await checkAppUsageLimit(tenantId, plan, 'sms');
      if (gate.exceeded) {
        notificationId = await createInApp();
        return {
          delivery_state: 'not_sent_allowance_used',
          channel_used: notificationId ? 'in_app' : 'sms',
          allowance_status: 'allowance_exhausted',
          provider_attempt_id: null,
          notification_id: notificationId,
          reason: gate.message,
        };
      }
      if (!body.recipient_phone) {
        notificationId = await createInApp();
        return {
          delivery_state: 'failed',
          channel_used: notificationId ? 'in_app' : 'sms',
          allowance_status: 'within_allowance',
          provider_attempt_id: null,
          notification_id: notificationId,
          reason: 'Customer phone number missing',
        };
      }
      const smsRes = await SmsService.sendNow(tenantId, actorId, {
        to: body.recipient_phone,
        body: `Gulax: ${body.message}`,
        sourceApp: 'gulax',
        contactName: body.recipient_name ?? undefined,
      });
      if (smsRes.success) {
        await incrementAppUsage(tenantId, 'sms');
        notificationId = await createInApp();
        return {
          delivery_state: 'accepted',
          channel_used: 'sms',
          allowance_status: 'within_allowance',
          provider_attempt_id: smsRes.id,
          notification_id: notificationId,
        };
      }
      const optedOut = /opted out/i.test(smsRes.error ?? '');
      if (optedOut) {
        return {
          delivery_state: 'suppressed',
          channel_used: 'sms',
          allowance_status: 'not_applicable',
          provider_attempt_id: smsRes.id ?? null,
          notification_id: null,
          reason: smsRes.error ?? 'Recipient opted out of SMS',
        };
      }
      notificationId = await createInApp();
      const noProvider = /not configured|no (?:active )?sms gateway|not found or inactive/i.test(smsRes.error ?? '');
      return {
        delivery_state: noProvider ? 'not_sent_no_provider' : 'failed',
        channel_used: notificationId ? 'in_app' : 'sms',
        allowance_status: 'within_allowance',
        provider_attempt_id: smsRes.id,
        notification_id: notificationId,
        reason: smsRes.error ?? 'SMS dispatch failed',
      };
    }

    // Gulax has no email gateway: nothing is emailed. Say so rather than reporting "delivered";
    // the customer still gets the in-app notice when they have a portal login.
    notificationId = await createInApp();
    return {
      delivery_state: 'not_sent_no_provider',
      channel_used: notificationId ? 'in_app' : 'email',
      allowance_status: 'not_applicable',
      provider_attempt_id: notificationId,
      notification_id: notificationId,
      reason: notificationId
        ? 'Email is not connected for Gulax; shown in the customer portal instead'
        : 'Email is not connected for Gulax, and the customer has no portal login',
    };
  });
}
