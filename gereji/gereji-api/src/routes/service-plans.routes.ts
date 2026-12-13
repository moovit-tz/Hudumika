import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { BUILT_IN_INDUSTRIES, type BuiltInIndustryKey } from '../lib/industry-templates.js';
import { evaluateServiceItem, type MeterUnit, type RuleMode, type ScheduleStatus } from '../lib/service-schedule-engine.js';

const uuid = z.string().uuid();
const METER_UNITS = ['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles'] as const;

export async function servicePlansRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List service templates (seeded defaults + custom workspace versions)
  server.get('/templates', async (request) => {
    const q = z.object({ industry_key: z.string().optional() }).parse(request.query);
    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT t.*,
          COALESCE((
            SELECT json_agg(tk ORDER BY tk.sort_order, tk.task_code)
            FROM gereji_service_template_tasks tk
            WHERE tk.template_id = t.id AND tk.tenant_id = t.tenant_id
          ), '[]'::json) AS tasks
        FROM gereji_service_templates t
        WHERE t.tenant_id = ${tenantId}::uuid
          AND (${q.industry_key ?? null}::text IS NULL OR t.industry_key = ${q.industry_key ?? null})
        ORDER BY t.industry_key, t.name, t.version DESC
      `.execute(trx);
      return { templates: res.rows, built_in_catalog: BUILT_IN_INDUSTRIES };
    });
  });

  // Create or version an editable service template
  server.post('/templates', async (request, reply) => {
    const body = z.object({
      industry_key: z.string().trim().min(2).max(48),
      name: z.string().trim().min(2).max(160),
      is_illustrative: z.boolean().default(false),
      equipment_make: z.string().trim().max(100).optional().nullable(),
      equipment_model: z.string().trim().max(100).optional().nullable(),
      qualification_required: z.string().trim().max(160).optional().nullable(),
      report_fields: z.array(z.string()).default([]),
      tasks: z.array(z.object({
        task_code: z.string().trim().min(2).max(60),
        title: z.string().trim().min(2).max(200),
        component_scope: z.string().trim().default('asset'),
        interval_days: z.number().int().positive().nullable().optional(),
        interval_meter: z.number().positive().nullable().optional(),
        meter_unit: z.enum(METER_UNITS).default('km'),
        rule_mode: z.enum(['calendar_only', 'meter_only', 'whichever_first']).default('whichever_first'),
        lead_days: z.number().int().nonnegative().default(14),
        lead_meter: z.number().nonnegative().default(500),
        requires_sign_off: z.boolean().default(false),
      })).min(1),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      const vRes = await sql<{ next_v: number }>`
        SELECT COALESCE(MAX(version), 0)::int + 1 AS next_v
        FROM gereji_service_templates
        WHERE tenant_id = ${tenantId}::uuid AND industry_key = ${body.industry_key} AND name = ${body.name}
      `.execute(trx);
      const version = vRes.rows[0]?.next_v ?? 1;

      const tRes = await sql<any>`
        INSERT INTO gereji_service_templates (
          tenant_id, industry_key, name, version, is_illustrative, equipment_make,
          equipment_model, qualification_required, report_fields, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.industry_key}, ${body.name}, ${version}, ${body.is_illustrative},
          ${body.equipment_make ?? null}, ${body.equipment_model ?? null},
          ${body.qualification_required ?? null}, ${JSON.stringify(body.report_fields)}::jsonb,
          ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      const tpl = tRes.rows[0];

      const tasks: any[] = [];
      for (let i = 0; i < body.tasks.length; i++) {
        const tk = body.tasks[i];
        const r = await sql<any>`
          INSERT INTO gereji_service_template_tasks (
            tenant_id, template_id, task_code, title, component_scope,
            interval_days, interval_meter, meter_unit, rule_mode,
            lead_days, lead_meter, requires_sign_off, sort_order
          ) VALUES (
            ${tenantId}::uuid, ${tpl.id}::uuid, ${tk.task_code}, ${tk.title}, ${tk.component_scope},
            ${tk.interval_days ?? null}, ${tk.interval_meter ?? null}, ${tk.meter_unit},
            ${tk.rule_mode}, ${tk.lead_days}, ${tk.lead_meter}, ${tk.requires_sign_off}, ${i}
          )
          RETURNING *
        `.execute(trx);
        tasks.push(r.rows[0]);
      }
      return { ...tpl, tasks };
    });
    return reply.status(201).send({ template: created });
  });

  // Apply built-in or saved template to an asset (and optionally to a specific fitted component)
  server.post('/assets/:assetId/apply-template', async (request, reply) => {
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const body = z.object({
      template_id: uuid.optional(),
      industry_key: z.string().optional(),
      component_id: uuid.optional().nullable(),
      baseline_date: z.string().datetime({ offset: true }).optional(),
      baseline_meter: z.number().nonnegative().optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`
        SELECT * FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid
      `.execute(trx);
      const asset = aRes.rows[0];
      if (!asset) return reply.status(404).send({ error: 'Asset not found' });

      let templateId = body.template_id ?? null;
      let templateVersion = 1;
      let taskRows: any[] = [];

      if (templateId) {
        const t = await sql<any>`SELECT * FROM gereji_service_templates WHERE tenant_id = ${tenantId}::uuid AND id = ${templateId}::uuid`.execute(trx);
        if (!t.rows[0]) return reply.status(404).send({ error: 'Template not found' });
        templateVersion = t.rows[0].version;
        const tks = await sql<any>`SELECT * FROM gereji_service_template_tasks WHERE tenant_id = ${tenantId}::uuid AND template_id = ${templateId}::uuid ORDER BY sort_order`.execute(trx);
        taskRows = tks.rows;
      } else {
        const key = (body.industry_key ?? asset.industry_key ?? 'cars') as BuiltInIndustryKey;
        const def = BUILT_IN_INDUSTRIES[key] ?? BUILT_IN_INDUSTRIES.custom;
        // Materialize version 1 illustrative template if not yet saved
        const existing = await sql<any>`
          SELECT id, version FROM gereji_service_templates
          WHERE tenant_id = ${tenantId}::uuid AND industry_key = ${def.industry_key} AND name = ${def.default_template_name}
          ORDER BY version DESC LIMIT 1
        `.execute(trx);
        if (existing.rows[0]) {
          templateId = existing.rows[0].id;
          templateVersion = existing.rows[0].version;
        } else {
          const ins = await sql<any>`
            INSERT INTO gereji_service_templates (
              tenant_id, industry_key, name, version, is_illustrative, qualification_required, report_fields, created_by
            ) VALUES (
              ${tenantId}::uuid, ${def.industry_key}, ${def.default_template_name}, 1, true,
              ${def.qualification_required}, ${JSON.stringify(def.report_fields)}::jsonb, ${actorId}::uuid
            )
            RETURNING id, version
          `.execute(trx);
          templateId = ins.rows[0].id;
          templateVersion = ins.rows[0].version;
          for (let i = 0; i < def.tasks.length; i++) {
            const tk = def.tasks[i];
            await sql`
              INSERT INTO gereji_service_template_tasks (
                tenant_id, template_id, task_code, title, component_scope,
                interval_days, interval_meter, meter_unit, rule_mode,
                lead_days, lead_meter, requires_sign_off, sort_order
              ) VALUES (
                ${tenantId}::uuid, ${templateId}::uuid, ${tk.task_code}, ${tk.title}, ${tk.component_scope},
                ${tk.interval_days}, ${tk.interval_meter}, ${tk.meter_unit}, ${tk.rule_mode},
                ${tk.lead_days}, ${tk.lead_meter}, ${tk.requires_sign_off}, ${i}
              ) ON CONFLICT DO NOTHING
            `.execute(trx);
          }
        }
        taskRows = def.tasks;
      }

      const baseDate = body.baseline_date ?? new Date().toISOString();
      const baseMeter = body.baseline_meter ?? Number(asset.current_meter ?? 0);
      const created: any[] = [];

      for (const tk of taskRows) {
        const evalRes = evaluateServiceItem(
          {
            task_code: tk.task_code,
            title: tk.title,
            rule_mode: tk.rule_mode as RuleMode,
            interval_days: tk.interval_days,
            interval_meter: tk.interval_meter ? Number(tk.interval_meter) : null,
            meter_unit: tk.meter_unit as MeterUnit,
            lead_days: tk.lead_days ?? 14,
            lead_meter: Number(tk.lead_meter ?? 500),
            last_completed_at: baseDate,
            last_completed_meter: baseMeter,
          },
          {
            current_meter: Number(asset.current_meter ?? 0),
            meter_unit: (asset.meter_type ?? 'km') as MeterUnit,
            last_meter_at: asset.last_meter_at ?? baseDate,
          },
        );
        const ins = await sql<any>`
          INSERT INTO gereji_asset_service_items (
            tenant_id, asset_id, component_id, template_id, template_version,
            task_code, title, interval_days, interval_meter, meter_unit, rule_mode,
            lead_days, lead_meter, last_completed_at, last_completed_meter, last_completed_source,
            next_due_at, next_due_meter, status, due_basis, due_reason, requires_sign_off
          ) VALUES (
            ${tenantId}::uuid, ${assetId}::uuid, ${body.component_id ?? null}::uuid,
            ${templateId}::uuid, ${templateVersion},
            ${tk.task_code}, ${tk.title}, ${tk.interval_days ?? null}, ${tk.interval_meter ?? null},
            ${tk.meter_unit}, ${tk.rule_mode}, ${tk.lead_days ?? 14}, ${tk.lead_meter ?? 500},
            ${baseDate}::timestamptz, ${baseMeter}, 'template_baseline',
            ${evalRes.next_due_at}::timestamptz, ${evalRes.next_due_meter},
            ${evalRes.status}, ${evalRes.due_basis}, ${evalRes.due_reason}, ${Boolean(tk.requires_sign_off)}
          )
          RETURNING *
        `.execute(trx);
        created.push(ins.rows[0]);
      }

      return reply.status(201).send({ items: created });
    });
  });

  // Get evaluated service schedule + components + meter staleness for an asset
  server.get('/assets/:assetId/schedule', async (request, reply) => {
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const tenantId = request.gerejiUser.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`
        SELECT * FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid
      `.execute(trx);
      const asset = aRes.rows[0];
      if (!asset) return reply.status(404).send({ error: 'Asset not found' });

      const compsRes = await sql<any>`
        SELECT * FROM gereji_asset_components
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
        ORDER BY removed_at NULLS FIRST, installed_at DESC
      `.execute(trx);

      const itemsRes = await sql<any>`
        SELECT * FROM gereji_asset_service_items
        WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
        ORDER BY updated_at DESC
      `.execute(trx);

      const compById = new Map<string, any>(compsRes.rows.map((c: any) => [c.id, c]));
      const evaluated = itemsRes.rows.map((it: any) => {
        const comp = it.component_id ? compById.get(it.component_id) : null;
        // Independent component meter: if component has its own meter, evaluate against component meter rather than vehicle odometer
        const meterVal = comp ? Number(comp.component_meter ?? 0) : Number(asset.current_meter ?? 0);
        const meterUnit = (comp ? comp.component_meter_unit : asset.meter_type) as MeterUnit;
        const evalRes = evaluateServiceItem(
          {
            id: it.id,
            task_code: it.task_code,
            title: it.title,
            rule_mode: it.rule_mode as RuleMode,
            interval_days: it.interval_days,
            interval_meter: it.interval_meter ? Number(it.interval_meter) : null,
            meter_unit: (it.meter_unit ?? meterUnit) as MeterUnit,
            lead_days: it.lead_days ?? 14,
            lead_meter: Number(it.lead_meter ?? 500),
            last_completed_at: it.last_completed_at,
            last_completed_meter: it.last_completed_meter !== null ? Number(it.last_completed_meter) : null,
            current_status: it.status as ScheduleStatus,
            deferred_reason: it.deferred_reason,
            declined_reason: it.declined_reason,
          },
          {
            current_meter: meterVal,
            meter_unit: meterUnit,
            last_meter_at: asset.last_meter_at,
          },
        );
        return { ...it, evaluated: evalRes };
      });

      return { asset, components: compsRes.rows, schedule: evaluated };
    });
  });

  // Record a meter reading (manual, service visit, customer submission, correction, or meter replacement)
  // Automatically recalculates schedule items & cancels obsolete reminders if schedule is now OK
  server.post('/assets/:assetId/readings', async (request, reply) => {
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const body = z.object({
      reading_value: z.number().nonnegative(),
      unit: z.enum(METER_UNITS).optional(),
      component_id: uuid.optional().nullable(),
      source: z.enum(['manual', 'service_visit', 'customer_submission', 'telematics', 'correction', 'meter_replacement']).default('manual'),
      recorded_at: z.string().datetime({ offset: true }).optional(),
      supersedes_reading_id: uuid.optional().nullable(),
      correction_reason: z.string().trim().max(300).optional().nullable(),
      evidence_ref: z.string().trim().max(500).optional().nullable(),
      evidence_url: z.string().trim().max(500).optional().nullable(),
      request_key: z.string().trim().min(6).max(128).optional().nullable(),
      base_version: z.number().int().positive().optional().nullable(),
    }).parse(request.body);

    const headerKey = typeof request.headers['idempotency-key'] === 'string'
      ? request.headers['idempotency-key'].trim()
      : null;
    const requestKey = body.request_key || headerKey || null;
    const evidenceRef = body.evidence_ref ?? body.evidence_url ?? null;

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`
        SELECT * FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid FOR UPDATE
      `.execute(trx);
      const asset = aRes.rows[0];
      if (!asset) return reply.status(404).send({ error: 'Asset not found' });

      const unit = (body.unit ?? asset.meter_type ?? 'km') as MeterUnit;
      const requestHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({
          assetId,
          reading_value: body.reading_value,
          unit,
          component_id: body.component_id ?? null,
          source: body.source,
        }))
        .digest('hex');

      if (requestKey) {
        const receipt = await sql<any>`
          SELECT request_hash, response_body
          FROM gereji_offline_sync_receipts
          WHERE tenant_id = ${tenantId}::uuid AND scope = 'meter_reading'
            AND entity_id = ${assetId}::uuid AND request_key = ${requestKey}
        `.execute(trx);
        if (receipt.rows[0]) {
          if (receipt.rows[0].request_hash !== requestHash) {
            return reply.status(409).send({ error: 'Idempotency key already used for a different meter reading' });
          }
          const bodyCached = typeof receipt.rows[0].response_body === 'string'
            ? JSON.parse(receipt.rows[0].response_body)
            : receipt.rows[0].response_body;
          return reply.status(200).send({ ...bodyCached, replayed: true });
        }
      }

      const currentVersion = Number(asset.sync_version ?? 1);
      if (body.base_version != null && body.base_version !== currentVersion) {
        return reply.status(409).send({
          error: `Asset meter was modified on the server (expected version ${body.base_version}, current version ${currentVersion})`,
          code: 'VERSION_CONFLICT',
          current_version: currentVersion,
          current_meter: Number(asset.current_meter ?? 0),
        });
      }

      if (body.component_id) {
        const compCheck = await sql<{ id: string }>`
          SELECT id FROM gereji_asset_components
          WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid AND id = ${body.component_id}::uuid
          FOR UPDATE
        `.execute(trx);
        if (!compCheck.rows[0]) {
          return reply.status(404).send({ error: 'Component not found on this asset' });
        }
      }

      const recordedAt = body.recorded_at ?? new Date().toISOString();

      const rIns = await sql<any>`
        INSERT INTO gereji_meter_readings (
          tenant_id, asset_id, component_id, reading_value, unit, source,
          recorded_at, supersedes_reading_id, correction_reason, evidence_ref, request_key, recorded_by
        ) VALUES (
          ${tenantId}::uuid, ${assetId}::uuid, ${body.component_id ?? null}::uuid,
          ${body.reading_value}, ${unit}, ${body.source}, ${recordedAt}::timestamptz,
          ${body.supersedes_reading_id ?? null}::uuid, ${body.correction_reason ?? null},
          ${evidenceRef}, ${requestKey}, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);

      let nextVersion = currentVersion + 1;
      if (body.component_id) {
        await sql`
          UPDATE gereji_asset_components
          SET component_meter = ${body.reading_value}, component_meter_unit = ${unit}
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.component_id}::uuid
        `.execute(trx);
        await sql`
          UPDATE gereji_assets
          SET sync_version = COALESCE(sync_version, 1) + 1
          WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid
        `.execute(trx);
      } else {
        const prevMeter = Number(asset.current_meter ?? 0);
        const delta = Math.max(0, body.reading_value - prevMeter);
        const carryAdd = body.source === 'meter_replacement' ? prevMeter : 0;
        const assetUpd = await sql<{ sync_version: number }>`
          UPDATE gereji_assets
          SET current_meter = ${body.reading_value},
              meter_carried = COALESCE(meter_carried, 0) + ${carryAdd},
              last_meter_at = ${recordedAt}::timestamptz,
              last_meter_source = ${body.source},
              sync_version = COALESCE(sync_version, 1) + 1
          WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid
          RETURNING sync_version
        `.execute(trx);
        nextVersion = Number(assetUpd.rows[0]?.sync_version ?? nextVersion);
        // Advance active fitted components by delta when normal usage accrues (not on correction/replacement)
        if (delta > 0 && body.source !== 'correction' && body.source !== 'meter_replacement') {
          await sql`
            UPDATE gereji_asset_components
            SET component_meter = COALESCE(component_meter, 0) + ${delta}
            WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
              AND removed_at IS NULL AND component_meter_unit = ${unit}
          `.execute(trx);
        }
      }

      // Recalculate all asset service items & cancel obsolete reminders for items now OK
      const items = await sql<any>`
        SELECT * FROM gereji_asset_service_items WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid
      `.execute(trx);
      const recalculated: any[] = [];
      for (const it of items.rows) {
        const compReading = it.component_id
          ? Number(
              (
                await sql<{ component_meter: number }>`
                  SELECT component_meter FROM gereji_asset_components
                  WHERE tenant_id = ${tenantId}::uuid AND id = ${it.component_id}::uuid
                `.execute(trx)
              ).rows[0]?.component_meter ?? body.reading_value,
            )
          : body.reading_value;
        const evalRes = evaluateServiceItem(
          {
            id: it.id,
            task_code: it.task_code,
            title: it.title,
            rule_mode: it.rule_mode as RuleMode,
            interval_days: it.interval_days,
            interval_meter: it.interval_meter ? Number(it.interval_meter) : null,
            meter_unit: (it.meter_unit ?? unit) as MeterUnit,
            lead_days: it.lead_days ?? 14,
            lead_meter: Number(it.lead_meter ?? 500),
            last_completed_at: it.last_completed_at,
            last_completed_meter: it.last_completed_meter !== null ? Number(it.last_completed_meter) : null,
            current_status: it.status as ScheduleStatus,
            deferred_reason: it.deferred_reason,
            declined_reason: it.declined_reason,
          },
          {
            current_meter: compReading,
            meter_unit: unit,
            last_meter_at: recordedAt,
          },
        );
        const upd = await sql<any>`
          UPDATE gereji_asset_service_items
          SET status = ${evalRes.status}, due_basis = ${evalRes.due_basis},
              due_reason = ${evalRes.due_reason}, next_due_at = ${evalRes.next_due_at}::timestamptz,
              next_due_meter = ${evalRes.next_due_meter}, updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${it.id}::uuid
          RETURNING *
        `.execute(trx);
        recalculated.push(upd.rows[0]);

        if (evalRes.status === 'ok') {
          await sql`
            UPDATE gereji_service_reminders
            SET delivery_state = 'cancelled',
                cancelled_reason = 'Superseded by corrected/updated meter reading',
                updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND service_item_id = ${it.id}::uuid
              AND delivery_state IN ('queued','sent','captured_local')
          `.execute(trx);
        }
      }

      const payloadOut = { reading: rIns.rows[0], recalculated, asset_version: nextVersion, replayed: false };
      if (requestKey) {
        await sql`
          INSERT INTO gereji_offline_sync_receipts (
            tenant_id, scope, entity_id, request_key, request_hash, response_status, response_body, created_by
          ) VALUES (
            ${tenantId}::uuid, 'meter_reading', ${assetId}::uuid, ${requestKey}, ${requestHash},
            201, ${JSON.stringify(payloadOut)}::jsonb, ${actorId}::uuid
          )
        `.execute(trx);
      }

      return reply.status(201).send(payloadOut);
    });
  });

  // Replace a fitted component (e.g. replacement engine starts its own interval at 0 without resetting vehicle odometer)
  server.post('/assets/:assetId/components/replace', async (request, reply) => {
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const body = z.object({
      old_component_id: uuid.optional().nullable(),
      component_type: z.string().trim().min(2).max(60),
      name: z.string().trim().min(2).max(160),
      serial_number: z.string().trim().min(2).max(100),
      position: z.string().trim().max(40).optional().nullable(),
      initial_component_meter: z.number().nonnegative().default(0),
      // Omitted → the asset's own unit (a new engine on an hours-metered asset is tracked in hours).
      meter_unit: z.enum(METER_UNITS).optional(),
      removal_reason: z.string().trim().max(300).optional().nullable(),
      create_service_interval: z.object({
        task_code: z.string().min(2),
        title: z.string().min(2),
        interval_days: z.number().int().positive().nullable().optional(),
        interval_meter: z.number().positive(),
        lead_days: z.number().int().nonnegative().default(14),
        lead_meter: z.number().nonnegative().default(500),
      }).optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`
        SELECT * FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid FOR UPDATE
      `.execute(trx);
      const asset = aRes.rows[0];
      if (!asset) return reply.status(404).send({ error: 'Asset not found' });
      const compUnit = (body.meter_unit ?? asset.meter_type) as MeterUnit;

      if (body.old_component_id) {
        await sql`
          UPDATE gereji_asset_components
          SET removed_at = now(), status = 'removed', removed_by = ${actorId}::uuid,
              removed_reason = ${body.removal_reason ?? 'Replaced'}
          WHERE tenant_id = ${tenantId}::uuid AND id = ${body.old_component_id}::uuid AND removed_at IS NULL
        `.execute(trx);
      }

      const compIns = await sql<any>`
        INSERT INTO gereji_asset_components (
          tenant_id, asset_id, component_name, serial_number, component_type, position_code, position,
          installed_at, installed_by, meter_at_install, component_meter, component_meter_unit, status
        ) VALUES (
          ${tenantId}::uuid, ${assetId}::uuid, ${body.name}, ${body.serial_number},
          ${body.component_type}, ${body.position ?? 'PRIMARY'}, ${body.position ?? null},
          now(), ${actorId}::uuid, ${Number(asset.current_meter ?? 0)},
          ${body.initial_component_meter}, ${compUnit}, 'installed'
        )
        RETURNING *
      `.execute(trx);
      const newComp = compIns.rows[0];

      let serviceItem: any = null;
      if (body.create_service_interval) {
        const si = body.create_service_interval;
        const evalRes = evaluateServiceItem(
          {
            task_code: si.task_code,
            title: si.title,
            rule_mode: si.interval_days ? 'whichever_first' : 'meter_only',
            interval_days: si.interval_days ?? null,
            interval_meter: si.interval_meter,
            meter_unit: compUnit,
            lead_days: si.lead_days,
            lead_meter: si.lead_meter,
            last_completed_at: new Date().toISOString(),
            last_completed_meter: body.initial_component_meter,
          },
          {
            current_meter: body.initial_component_meter,
            meter_unit: compUnit,
            last_meter_at: new Date().toISOString(),
          },
        );
        const siRes = await sql<any>`
          INSERT INTO gereji_asset_service_items (
            tenant_id, asset_id, component_id, task_code, title,
            interval_days, interval_meter, meter_unit, rule_mode,
            lead_days, lead_meter, last_completed_at, last_completed_meter,
            last_completed_source, next_due_at, next_due_meter, status, due_basis, due_reason
          ) VALUES (
            ${tenantId}::uuid, ${assetId}::uuid, ${newComp.id}::uuid, ${si.task_code}, ${si.title},
            ${si.interval_days ?? null}, ${si.interval_meter}, ${compUnit},
            ${si.interval_days ? 'whichever_first' : 'meter_only'}, ${si.lead_days}, ${si.lead_meter},
            now(), ${body.initial_component_meter}, 'component_install',
            ${evalRes.next_due_at}::timestamptz, ${evalRes.next_due_meter},
            ${evalRes.status}, ${evalRes.due_basis}, ${evalRes.due_reason}
          )
          RETURNING *
        `.execute(trx);
        serviceItem = siRes.rows[0];
      }

      // Note: Asset odometer (`gereji_assets.current_meter`) is strictly preserved!
      await sql`
        INSERT INTO gereji_asset_history (
          tenant_id, asset_id, event_type, effective_at, from_value, to_value, actor_id, notes
        ) VALUES (
          ${tenantId}::uuid, ${assetId}::uuid, 'component_installed', now(),
          ${body.old_component_id ?? null}, ${newComp.serial_number}, ${actorId}::uuid,
          ${`Installed ${body.name} (${body.serial_number}) at asset meter ${asset.current_meter} ${asset.meter_type}; component meter starts at ${body.initial_component_meter}`}
        )
      `.execute(trx);

      return reply.status(201).send({
        component: newComp,
        asset_meter_preserved: Number(asset.current_meter ?? 0),
        service_item: serviceItem,
      });
    });
  });

  // Rotate tires by position (records full position history & wear_mm without losing individual tire identity)
  server.post('/assets/:assetId/tires/rotate', async (request, reply) => {
    const { assetId } = z.object({ assetId: uuid }).parse(request.params);
    const body = z.object({
      moves: z.array(z.object({
        component_id: uuid,
        to_position: z.string().trim().min(1).max(20),
        wear_mm: z.number().nonnegative().max(40).optional(),
      })).min(2),
      notes: z.string().trim().max(300).optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`SELECT current_meter, meter_type FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${assetId}::uuid`.execute(trx);
      if (!aRes.rows[0]) return reply.status(404).send({ error: 'Asset not found' });
      const meter = Number(aRes.rows[0].current_meter ?? 0);

      const rotated: any[] = [];
      for (const mv of body.moves) {
        const cur = await sql<any>`
          SELECT * FROM gereji_asset_components
          WHERE tenant_id = ${tenantId}::uuid AND asset_id = ${assetId}::uuid AND id = ${mv.component_id}::uuid
        `.execute(trx);
        if (!cur.rows[0]) continue;
        const entry = {
          at: new Date().toISOString(),
          from: cur.rows[0].position,
          to: mv.to_position,
          meter,
          wear_mm: mv.wear_mm ?? cur.rows[0].wear_mm,
        };
        const upd = await sql<any>`
          UPDATE gereji_asset_components
          SET position = ${mv.to_position},
              position_code = ${mv.to_position},
              wear_mm = COALESCE(${mv.wear_mm ?? null}, wear_mm),
              rotation_history = COALESCE(rotation_history, '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb
          WHERE tenant_id = ${tenantId}::uuid AND id = ${mv.component_id}::uuid
          RETURNING *
        `.execute(trx);
        rotated.push(upd.rows[0]);
      }

      await sql`
        INSERT INTO gereji_asset_history (tenant_id, asset_id, event_type, effective_at, to_value, actor_id, notes)
        VALUES (${tenantId}::uuid, ${assetId}::uuid, 'inspection', now(), ${`${rotated.length} tires rotated`}, ${actorId}::uuid, ${body.notes ?? 'Tire rotation recorded'})
      `.execute(trx);

      return { rotated, asset_meter: meter };
    });
  });

  // Selective task completion / deferral / customer-decline (completing task A resets ONLY task A)
  server.post('/service-items/:itemId/record', async (request, reply) => {
    const { itemId } = z.object({ itemId: uuid }).parse(request.params);
    const body = z.object({
      action: z.enum(['complete', 'defer', 'decline']),
      completed_meter: z.number().nonnegative().optional().nullable(),
      reason: z.string().trim().max(300).optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const itRes = await sql<any>`
        SELECT * FROM gereji_asset_service_items WHERE tenant_id = ${tenantId}::uuid AND id = ${itemId}::uuid FOR UPDATE
      `.execute(trx);
      const it = itRes.rows[0];
      if (!it) return reply.status(404).send({ error: 'Service item not found' });

      if (body.action === 'defer') {
        const upd = await sql<any>`
          UPDATE gereji_asset_service_items
          SET status = 'deferred', deferred_reason = ${body.reason ?? 'Deferred for next visit'}, updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${itemId}::uuid
          RETURNING *
        `.execute(trx);
        return { item: upd.rows[0] };
      }

      if (body.action === 'decline') {
        const upd = await sql<any>`
          UPDATE gereji_asset_service_items
          SET status = 'declined', declined_reason = ${body.reason ?? 'Declined by customer'}, updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid AND id = ${itemId}::uuid
          RETURNING *
        `.execute(trx);
        return { item: upd.rows[0] };
      }

      // Complete: reset ONLY this task's interval and cancel its open reminders
      const aRes = await sql<any>`SELECT current_meter, meter_type FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${it.asset_id}::uuid`.execute(trx);
      const nowIso = new Date().toISOString();
      const usedMeter = body.completed_meter ?? Number(aRes.rows[0]?.current_meter ?? 0);

      const evalRes = evaluateServiceItem(
        {
          id: it.id,
          task_code: it.task_code,
          title: it.title,
          rule_mode: it.rule_mode as RuleMode,
          interval_days: it.interval_days,
          interval_meter: it.interval_meter ? Number(it.interval_meter) : null,
          meter_unit: (it.meter_unit ?? aRes.rows[0]?.meter_type ?? 'km') as MeterUnit,
          lead_days: it.lead_days ?? 14,
          lead_meter: Number(it.lead_meter ?? 500),
          last_completed_at: nowIso,
          last_completed_meter: usedMeter,
        },
        {
          current_meter: usedMeter,
          meter_unit: (it.meter_unit ?? aRes.rows[0]?.meter_type ?? 'km') as MeterUnit,
          last_meter_at: nowIso,
        },
      );

      const upd = await sql<any>`
        UPDATE gereji_asset_service_items
        SET last_completed_at = ${nowIso}::timestamptz,
            last_completed_meter = ${usedMeter},
            last_completed_source = 'service_completion',
            next_due_at = ${evalRes.next_due_at}::timestamptz,
            next_due_meter = ${evalRes.next_due_meter},
            status = ${evalRes.status},
            due_basis = ${evalRes.due_basis},
            due_reason = ${evalRes.due_reason},
            deferred_reason = NULL,
            declined_reason = NULL,
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${itemId}::uuid
        RETURNING *
      `.execute(trx);

      await sql`
        UPDATE gereji_service_reminders
        SET delivery_state = 'cancelled', cancelled_reason = 'Service task completed', updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND service_item_id = ${itemId}::uuid
          AND delivery_state IN ('queued','sent','captured_local')
      `.execute(trx);

      return { item: upd.rows[0] };
    });
  });
}
