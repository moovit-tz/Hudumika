/**
 * Canonical Gulax domain contracts — Asset Passport, Industry Packs, Bookings,
 * Reminders, Financial/Stock states, and Cross-App Event Envelopes.
 */

export const TRUST_LEVELS = ['V0', 'V1', 'V2', 'V3', 'V4'] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const TRUST_LEVEL_LABELS: Record<TrustLevel, string> = {
  V0: 'Self-reported',
  V1: 'Document-supported',
  V2: 'Verified service provider',
  V3: 'Qualified independent professional',
  V4: 'Authoritative external source verified',
};

export const INDUSTRY_KEYS = [
  'cars',
  'motorcycles',
  'bajaj',
  'trucks_trailers',
  'marine',
  'aviation',
  'generators',
  'compressors',
  'ac',
  'mining_construction_ag',
  'ev_storage',
  'custom',
] as const;
export type IndustryKey = (typeof INDUSTRY_KEYS)[number];

export type AssetIdentifierKind =
  | 'vin'
  | 'chassis'
  | 'registration'
  | 'engine_number'
  | 'manufacturer_serial'
  | 'hull_id'
  | 'imo_number'
  | 'aircraft_tail'
  | 'equipment_serial';

export type PassportDataLayer =
  | 'public_technical'
  | 'eligible_transferable_history'
  | 'private_owner'
  | 'confidential_partner'
  | 'governed_aggregate';

export interface CanonicalAssetIdentifier {
  id: string;
  kind: AssetIdentifierKind;
  value: string;
  normalizedValue: string;
  jurisdiction: string | null;
  issuer: string | null;
  trustLevel: TrustLevel;
  isPrimary: boolean;
  retiredAt: string | null;
}

export interface CanonicalAssetPassport {
  id: string;
  permanentCode: string;
  industryKey: IndustryKey;
  assetClass: string;
  name: string;
  make: string | null;
  model: string | null;
  year: number | null;
  meterType: string;
  currentMeter: number;
  lifecycleStatus: 'active' | 'maintenance_hold' | 'quarantined' | 'retired' | 'disposed';
  highestTrustLevel: TrustLevel;
  hasActiveEncumbrance: boolean;
  identifiers: CanonicalAssetIdentifier[];
  version?: number;
  updatedAt: string;
}

export interface PassportEventRecord {
  id: string;
  assetId: string;
  eventType:
    | 'manufactured'
    | 'imported'
    | 'registered'
    | 'ownership_transferred'
    | 'financed'
    | 'insured'
    | 'inspected'
    | 'serviced'
    | 'repaired'
    | 'component_installed'
    | 'component_removed'
    | 'accident'
    | 'warranty'
    | 'recall'
    | 'hired'
    | 'leased'
    | 'valuation'
    | 'released'
    | 'resold'
    | 'retired'
    | 'disposed';
  trustLevel: TrustLevel;
  dataLayer: PassportDataLayer;
  occurredAt: string;
  recordedAt: string;
  sourceDomain: string;
  sourceRecordId: string | null;
  summary: string;
  evidenceHash: string | null;
  provenanceOrgName: string | null;
}

export interface ServiceBookingSummary {
  id: string;
  bookingNumber: string;
  assetId: string;
  assetName: string;
  permanentCode: string;
  customerId: string;
  customerName: string | null;
  status: string;
  industryKey: IndustryKey;
  scheduledAt: string | null;
  assignedProviderId: string | null;
  estimateTotal: number | null;
  version?: number;
  currency: string;
}

export interface ServiceReminderSummary {
  id: string;
  assetId: string;
  assetName: string;
  permanentCode: string;
  reminderKind: 'upcoming' | 'due' | 'overdue' | 'manual' | 'policy_renewal' | 'loan_instalment';
  triggerReason: string;
  triggerReading: number;
  triggerUnit: string;
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  deliveryState: string;
  sentAt: string | null;
  actionLinks?: Record<string, string>;
}

export interface OfflineDraftMutation {
  clientDraftId: string;
  requestKey: string;
  kind: 'meter_reading' | 'inspection_draft' | 'booking_progress' | 'evidence_note';
  targetId: string;
  ownerUserId?: string | null;
  ownerTenantId?: string | null;
  baseVersion: number | null;
  payload: Record<string, unknown>;
  createdAtUtc: string;
  attempts: number;
  status: 'queued' | 'syncing' | 'conflict' | 'failed' | 'synced';
  lastError: string | null;
}

export const GULAX_EVENT_TYPES = [
  'asset.registered',
  'asset.verified',
  'asset.ownership.transferred',
  'asset.relationship.revoked',
  'booking.confirmed',
  'booking.rescheduled',
  'booking.cancelled',
  'estimate.approved',
  'job.parts.reserved',
  'job.completed',
  'job.released',
  'component.installed',
  'component.removed',
  'parts.order.created',
  'parts.order.fulfilled',
  'parts.order.payment.confirmed',
  'parts.order.refunded',
  'claim.repair.authorized',
  'claim.settlement.recorded',
  'policy.bound',
  'policy.expiring',
  'policy.cancelled',
  'finance.offer.accepted',
  'finance.disbursement.confirmed',
  'finance.repayment.recorded',
  'finance.collateral.released',
  'rental.asset.dispatched',
  'rental.asset.returned',
] as const;

export type GulaxEventType = (typeof GULAX_EVENT_TYPES)[number];

export interface GulaxEventEnvelope<TPayload = Record<string, unknown>> {
  event_id: string;
  event_type: GulaxEventType;
  schema_version: '1.0';
  occurred_at_utc: string;
  producer: 'gereji-api' | 'hudumika-api';
  tenant_id: string;
  relationship_scope?: string[];
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: number;
  correlation_id: string;
  causation_id: string | null;
  actor_reference: string;
  idempotency_key: string;
  classification: PassportDataLayer;
  payload: TPayload;
}
