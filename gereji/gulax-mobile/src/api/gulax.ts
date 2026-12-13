import {
  createGulaxHttpClient,
  GulaxApiError,
  type CanonicalAssetPassport,
  type OfflineDraftMutation,
  type ServiceBookingSummary,
  type ServiceReminderSummary,
} from '@gulax/contracts';
import type { MobileEnvConfig } from '../config/env.js';
import type { OfflineQueueScope } from '../offline/sync-queue.js';
import { toMobilePassport, type MobilePassport } from './passport-map.js';

const VALID_METER_SOURCES = new Set([
  'manual',
  'service_visit',
  'customer_submission',
  'telematics',
  'correction',
  'meter_replacement',
]);

export function createMobileApiClients(
  config: MobileEnvConfig,
  getToken: () => Promise<string | null>,
  getScope?: () => OfflineQueueScope | null,
) {
  const domain = createGulaxHttpClient({ baseUrl: config.gulaxApiUrl, getToken });
  const hudumika = createGulaxHttpClient({ baseUrl: config.hudumikaApiUrl, getToken });

  return {
    domain,
    hudumika,

    listBookings: () => domain.get<{ bookings: ServiceBookingSummary[] }>('/v1/gulax/bookings'),

    transitionBooking: (id: string, action: string, payload: Record<string, unknown>, idempotencyKey: string) =>
      domain.post(
        `/v1/gulax/bookings/${encodeURIComponent(id)}/transition`,
        { action, request_key: idempotencyKey, ...payload },
        { idempotencyKey },
      ),

    /** The asset passport, mapped from Hudumika's snake_case row (see passport-map.ts). */
    getAssetPassport: async (assetId: string): Promise<{ asset: MobilePassport }> => {
      const r = await hudumika.get<{ asset: Record<string, unknown> }>(`/v1/gulax/assets/${encodeURIComponent(assetId)}`);
      return { asset: toMobilePassport(r.asset) };
    },

    getAssetSchedule: (assetId: string) =>
      domain.get<{ asset: Record<string, unknown>; schedule: Array<Record<string, unknown>> }>(
        `/v1/gulax/service-plans/assets/${encodeURIComponent(assetId)}/schedule`,
      ),

    recordMeterReading: (
      assetId: string,
      readingValue: number,
      unit: string,
      requestKey: string,
      options?: {
        componentId?: string | null;
        source?: 'manual' | 'service_visit' | 'customer_submission' | 'telematics' | 'correction' | 'meter_replacement';
        evidenceRef?: string | null;
        baseVersion?: number | null;
      },
    ) =>
      domain.post(
        `/v1/gulax/service-plans/assets/${encodeURIComponent(assetId)}/readings`,
        {
          reading_value: readingValue,
          unit,
          component_id: options?.componentId ?? null,
          source: options?.source ?? 'service_visit',
          evidence_ref: options?.evidenceRef ?? null,
          base_version: options?.baseVersion ?? null,
          request_key: requestKey,
        },
        { idempotencyKey: requestKey },
      ),

    listReminders: () =>
      domain.get<{ reminders: ServiceReminderSummary[]; local_comms_capture?: unknown[] }>('/v1/gulax/reminders'),

    dispatchOfflineMutation: async (
      item: OfflineDraftMutation,
      scope: OfflineQueueScope,
    ): Promise<{ ok: true } | { ok: false; status: number; error: string }> => {
      const activeScope = getScope?.() ?? scope;
      if (
        (item.ownerUserId && item.ownerUserId !== activeScope.userId) ||
        (item.ownerTenantId && item.ownerTenantId !== activeScope.tenantId)
      ) {
        return {
          ok: false,
          status: 403,
          error: 'Draft belongs to a different signed-in user or workspace',
        };
      }

      try {
        if (item.kind === 'meter_reading') {
          const readingValue = Number(item.payload.reading_value ?? item.payload.reading);
          const rawSource = String(item.payload.source ?? 'manual');
          const safeSource = VALID_METER_SOURCES.has(rawSource) ? rawSource : 'manual';
          await domain.post(
            `/v1/gulax/service-plans/assets/${encodeURIComponent(item.targetId)}/readings`,
            {
              reading_value: readingValue,
              unit: item.payload.unit ?? 'km',
              component_id: (item.payload.component_id as string | undefined) ?? null,
              source: safeSource,
              evidence_ref: (item.payload.evidence_ref as string | undefined) ?? null,
              base_version: item.baseVersion,
              request_key: item.requestKey,
            },
            { idempotencyKey: item.requestKey },
          );
          return { ok: true };
        }
        if (item.kind === 'booking_progress' || item.kind === 'inspection_draft' || item.kind === 'evidence_note') {
          const action =
            typeof item.payload.action === 'string' && item.payload.action
              ? item.payload.action
              : item.kind === 'inspection_draft'
                ? 'inspect'
                : item.kind === 'evidence_note'
                  ? 'record_evidence'
                  : 'start_work';
          await domain.post(
            `/v1/gulax/bookings/${encodeURIComponent(item.targetId)}/transition`,
            {
              ...item.payload,
              action,
              base_version: item.baseVersion,
              request_key: item.requestKey,
            },
            { idempotencyKey: item.requestKey },
          );
          return { ok: true };
        }
        return { ok: false, status: 400, error: 'Unsupported offline draft type' };
      } catch (err) {
        if (err instanceof GulaxApiError) {
          return { ok: false, status: err.status, error: err.message };
        }
        return { ok: false, status: 503, error: err instanceof Error ? err.message : 'Network unavailable' };
      }
    },
  };
}
