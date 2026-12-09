import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';

const uuid = z.string().uuid();

export async function remindersRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List reminders + local captured comms for the workspace
  server.get('/', async (request) => {
    const q = z.object({
      asset_id: uuid.optional(),
      customer_id: uuid.optional(),
      delivery_state: z.string().optional(),
    }).parse(request.query);
    const tenantId = request.gerejiUser.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const reminders = await sql<any>`
        SELECT r.*, a.name AS asset_name, a.permanent_code, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email
        FROM gereji_service_reminders r
        JOIN gereji_assets a ON a.id = r.asset_id AND a.tenant_id = r.tenant_id
        JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${tenantId}::uuid
          AND (${q.asset_id ?? null}::uuid IS NULL OR r.asset_id = ${q.asset_id ?? null}::uuid)
          AND (${q.customer_id ?? null}::uuid IS NULL OR r.customer_id = ${q.customer_id ?? null}::uuid)
          AND (${q.delivery_state ?? null}::text IS NULL OR r.delivery_state = ${q.delivery_state ?? null})
        ORDER BY r.created_at DESC
        LIMIT 200
      `.execute(trx);

      const captured = await sql<any>`
        SELECT * FROM gereji_local_comms_capture
        WHERE tenant_id = ${tenantId}::uuid
        ORDER BY captured_at DESC
        LIMIT 100
      `.execute(trx);

      return { reminders: reminders.rows, local_comms_capture: captured.rows };
    });
  });

  // Update customer communication preferences (consent, channel, timezone, suppression)
  server.put('/preferences/:customerId', async (request) => {
    const { customerId } = z.object({ customerId: uuid }).parse(request.params);
    const body = z.object({
      consent_in_app: z.boolean().default(true),
      consent_email: z.boolean().default(true),
      consent_sms: z.boolean().default(true),
      consent_whatsapp: z.boolean().default(false),
      preferred_channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).default('in_app'),
      timezone: z.string().default('Africa/Dar_es_Salaam'),
      quiet_hours_start: z.string().optional().nullable(),
      quiet_hours_end: z.string().optional().nullable(),
      suppressed_until: z.string().datetime({ offset: true }).optional().nullable(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        INSERT INTO gereji_customer_comm_prefs (
          tenant_id, customer_id, consent_in_app, consent_email, consent_sms, consent_whatsapp,
          preferred_channel, timezone, quiet_hours_start, quiet_hours_end, suppressed_until, updated_at
        ) VALUES (
          ${tenantId}::uuid, ${customerId}::uuid, ${body.consent_in_app}, ${body.consent_email},
          ${body.consent_sms}, ${body.consent_whatsapp}, ${body.preferred_channel}, ${body.timezone},
          ${body.quiet_hours_start ?? null}, ${body.quiet_hours_end ?? null},
          ${body.suppressed_until ?? null}::timestamptz, now()
        )
        ON CONFLICT (tenant_id, customer_id) DO UPDATE SET
          consent_in_app = EXCLUDED.consent_in_app,
          consent_email = EXCLUDED.consent_email,
          consent_sms = EXCLUDED.consent_sms,
          consent_whatsapp = EXCLUDED.consent_whatsapp,
          preferred_channel = EXCLUDED.preferred_channel,
          timezone = EXCLUDED.timezone,
          quiet_hours_start = EXCLUDED.quiet_hours_start,
          quiet_hours_end = EXCLUDED.quiet_hours_end,
          suppressed_until = EXCLUDED.suppressed_until,
          updated_at = now()
        RETURNING *
      `.execute(trx);
      return { preferences: res.rows[0] };
    });
  });

  // Evaluate all due_soon / due / overdue service items & send deduplicated reminders
  // Retries with the same schedule window hit UNIQUE(tenant_id, dedupe_key) and never send twice!
  server.post('/run-evaluation', async (request) => {
    const body = z.object({
      asset_id: uuid.optional(),
      window_tag: z.string().trim().max(40).optional(),
    }).parse(request.body ?? {});

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const windowTag = body.window_tag ?? new Date().toISOString().slice(0, 10);

    return withTenant(tenantId, async (trx) => {
      const dueRes = await sql<any>`
        SELECT si.*, a.name AS asset_name, a.permanent_code, a.owner_customer_id,
               a.current_meter, a.meter_type, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone
        FROM gereji_asset_service_items si
        JOIN gereji_assets a ON a.id = si.asset_id AND a.tenant_id = si.tenant_id
        JOIN customers c ON c.id = a.owner_customer_id AND c.tenant_id = si.tenant_id
        WHERE si.tenant_id = ${tenantId}::uuid
          AND si.status IN ('due_soon', 'due', 'overdue')
          AND (${body.asset_id ?? null}::uuid IS NULL OR si.asset_id = ${body.asset_id ?? null}::uuid)
      `.execute(trx);

      const sent: any[] = [];
      let deduplicated = 0;
      let suppressed = 0;

      for (const row of dueRes.rows) {
        const kind = row.status === 'due_soon' ? 'upcoming' : row.status;
        const dedupeKey = `auto:${row.id}:${kind}:${windowTag}`;

        const prefRes = await sql<any>`
          SELECT * FROM gereji_customer_comm_prefs
          WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${row.owner_customer_id}::uuid
        `.execute(trx);
        const pref = prefRes.rows[0];
        const isSuppressed = pref?.suppressed_until && new Date(pref.suppressed_until) > new Date();
        const channel = pref?.preferred_channel ?? 'in_app';
        const deliveryState = isSuppressed ? 'suppressed' : 'captured_local';

        const actionLinks = {
          book: `/dashboard/customer-portal?action=book&asset=${row.asset_id}&item=${row.id}`,
          submit_reading: `/dashboard/customer-portal?action=reading&asset=${row.asset_id}`,
          view_card: `/dashboard/customer-portal?asset=${row.asset_id}`,
        };

        const ins = await sql<any>`
          INSERT INTO gereji_service_reminders (
            tenant_id, dedupe_key, asset_id, component_id, service_item_id, customer_id,
            reminder_kind, trigger_reason, trigger_reading, trigger_unit, trigger_date,
            sent_by_user_id, sent_by_name, channel, delivery_state, payload
          ) VALUES (
            ${tenantId}::uuid, ${dedupeKey}, ${row.asset_id}::uuid, ${row.component_id ?? null}::uuid,
            ${row.id}::uuid, ${row.owner_customer_id}::uuid, ${kind},
            ${row.due_reason || `${row.title} is ${kind}`},
            ${Number(row.current_meter ?? 0)}, ${row.meter_type ?? 'km'},
            ${row.next_due_at ?? new Date().toISOString()}::timestamptz,
            ${actorId}::uuid, 'Gulax Service Scheduler', ${channel}, ${deliveryState},
            ${JSON.stringify({ asset_name: row.asset_name, task_title: row.title, action_links: actionLinks })}::jsonb
          )
          ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
          RETURNING *
        `.execute(trx);

        if (!ins.rows[0]) {
          deduplicated++;
          continue;
        }
        const rem = ins.rows[0];

        if (isSuppressed) {
          suppressed++;
          continue;
        }

        await sql`
          INSERT INTO gereji_local_comms_capture (
            tenant_id, reminder_id, channel, recipient, subject, body, action_links
          ) VALUES (
            ${tenantId}::uuid, ${rem.id}::uuid, ${channel},
            ${row.customer_email || row.customer_phone || row.customer_name},
            ${`Service ${kind.toUpperCase()}: ${row.asset_name} — ${row.title}`},
            ${`Hello ${row.customer_name}, ${row.asset_name} (${row.permanent_code}) needs attention for "${row.title}". Reason: ${row.due_reason || kind}. Current reading: ${row.current_meter} ${row.meter_type}.`},
            ${JSON.stringify(actionLinks)}::jsonb
          )
        `.execute(trx);

        sent.push(rem);
      }

      return { evaluated: dueRes.rows.length, sent_count: sent.length, deduplicated_count: deduplicated, suppressed_count: suppressed, reminders: sent };
    });
  });

  // Manual reminder triggered by an authorized fundi/staff member (also deduplicated via request_key)
  server.post('/manual', async (request, reply) => {
    const body = z.object({
      asset_id: uuid,
      customer_id: uuid,
      service_item_id: uuid.optional().nullable(),
      component_id: uuid.optional().nullable(),
      reason: z.string().trim().min(3).max(400),
      channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).default('in_app'),
      dedupe_key: z.string().trim().min(4).max(120),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const actorName = request.gerejiUser.name || 'Service Provider';

    return withTenant(tenantId, async (trx) => {
      const aRes = await sql<any>`SELECT name, permanent_code, current_meter, meter_type FROM gereji_assets WHERE tenant_id = ${tenantId}::uuid AND id = ${body.asset_id}::uuid`.execute(trx);
      if (!aRes.rows[0]) return reply.status(404).send({ error: 'Asset not found' });
      const cRes = await sql<any>`SELECT name, email, phone FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${body.customer_id}::uuid`.execute(trx);
      if (!cRes.rows[0]) return reply.status(404).send({ error: 'Customer not found' });

      const ins = await sql<any>`
        INSERT INTO gereji_service_reminders (
          tenant_id, dedupe_key, asset_id, component_id, service_item_id, customer_id,
          reminder_kind, trigger_reason, trigger_reading, trigger_unit, trigger_date,
          sent_by_user_id, sent_by_name, channel, delivery_state, payload
        ) VALUES (
          ${tenantId}::uuid, ${body.dedupe_key}, ${body.asset_id}::uuid, ${body.component_id ?? null}::uuid,
          ${body.service_item_id ?? null}::uuid, ${body.customer_id}::uuid, 'manual',
          ${body.reason}, ${Number(aRes.rows[0].current_meter ?? 0)}, ${aRes.rows[0].meter_type ?? 'km'},
          now(), ${actorId}::uuid, ${actorName}, ${body.channel}, 'captured_local',
          ${JSON.stringify({ asset_name: aRes.rows[0].name, sent_by: actorName })}::jsonb
        )
        ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
        RETURNING *
      `.execute(trx);

      if (!ins.rows[0]) {
        const existing = await sql<any>`
          SELECT * FROM gereji_service_reminders WHERE tenant_id = ${tenantId}::uuid AND dedupe_key = ${body.dedupe_key}
        `.execute(trx);
        return { reminder: existing.rows[0], deduplicated: true };
      }

      const rem = ins.rows[0];
      await sql`
        INSERT INTO gereji_local_comms_capture (
          tenant_id, reminder_id, channel, recipient, subject, body, action_links
        ) VALUES (
          ${tenantId}::uuid, ${rem.id}::uuid, ${body.channel},
          ${cRes.rows[0].email || cRes.rows[0].phone || cRes.rows[0].name},
          ${`Reminder from ${actorName}: ${aRes.rows[0].name}`},
          ${`${body.reason} (Sent by ${actorName}). Open your digital service card to book or submit a new reading.`},
          ${JSON.stringify({ book: `/dashboard/customer-portal?action=book&asset=${body.asset_id}&reminder=${rem.id}` })}::jsonb
        )
      `.execute(trx);

      return reply.status(201).send({ reminder: rem, deduplicated: false });
    });
  });
}
