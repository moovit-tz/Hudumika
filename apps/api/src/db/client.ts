import type { PartStockMovement } from '@hudumika/types';
import pg from 'pg';
import { Kysely, PostgresDialect, sql, Generated, ColumnType, Transaction } from 'kysely';
import { env } from '../config/env.js';
import { currentRequestId } from '../lib/request-context.js';
import type { 
  TenantPlan, 
  UserRole, 
  CustomerCategory, 
  PreferredChannel, 
  ShipmentType, 
  ClearanceStage, 
  DocumentType, 
  DocumentStatus, 
  ExpenseCategory, 
  MessageChannel, 
  MessageDirection, 
  RiskFlagType, 
  RiskSeverity, 
  Container,
  DeclarationMode,
  TansadFormType,
  DeclarationStatus,
  SelectivityChannel,
  DeclarationNoticeType,
  TaxType,
  CPCCode,
  TicketStatus,
  TicketPriority,
  AssetType
} from '@hudumika/types';

export interface TenantsTable {
  account_type: import('@hudumika/types').CustomerAccountType | null;
  id: Generated<string>;
  slug: string;
  name: string;
  plan: TenantPlan;
  wa_phone_id: string | null;
  wa_token: string | null;
  smtp_config: string | null;
  logo_url: string | null;
  primary_color: string | null;
  subdomain: string | null;
  /**
   * ISO 3166-1 alpha-2, the country this tenant operates in. Decides its
   * holiday calendar. NULL means unknown, and unknown is treated as unknown —
   * guessing fills the calendar with another country's public holidays.
   */
  country: string | null;
  active: Generated<boolean>;
  /** Links this tenant back to a platform-level Organization (see
   *  OrganizationsTable) when the same real-world company also runs its own
   *  tenant independent of being anyone's customer. Additive/nullable — the
   *  flow to set it is separate follow-on work, not built alongside this column. */
  organization_id: string | null;
  /** AgencyHost M8 — which tenant's referral link this tenant signed up
   *  through, if any. Set once at signup, never reassigned. Migration 250. */
  referred_by_tenant_id: string | null;
  /** Ondi M5 (migration 362) — the tenant's own business-registration KYB,
   *  reviewed by the platform SuperAdmin (a tenant can't self-certify its
   *  own business identity). See ondi_org_kyb. */
  kyb_status: Generated<'not_started' | 'pending' | 'verified' | 'rejected'>;
  /** Migration 380 — set at signup when the founding admin's email domain
   *  matched a recognized free consumer provider (e.g. 'gmail.com'). NULL
   *  means a real work domain, or a tenant created before this column
   *  existed — never a confirmation either way for older rows. */
  founder_personal_email_domain: string | null;
  billing_cycle: Generated<'monthly' | 'annual'>;
  /** Migration 683 — day-of-month (1-28) every tenant_product_subscriptions
   *  row bills against, so adding a second product never creates a second
   *  renewal date. Backfilled from created_at; stable once set. */
  billing_anniversary_day: number | null;
  onboarding_journey: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LocationsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  type: string;
  city: string;
  country: string;
  created_at: Generated<Date>;
}

export interface UsersTable {
  id: Generated<string>;
  tenant_id: string;
  /** Migration 911: optional for a worker who never signs in (can_login =
   *  false). A CHECK keeps it required for anyone who can. */
  email: string | null;
  password_hash: string;
  /** Migration 911: false for a worker with a record but no sign-in. */
  can_login: Generated<boolean>;
  role: UserRole;
  name: string;
  phone: string | null;
  location_id: string | null;
  avatar_url: string | null;
  profile: Generated<Record<string, any>>;
  active: Generated<boolean>;
  last_login_at: Date | null;
  /** Migration 382 — backs the password-rotation reminder (Ondi ▸
   *  Policies). Backfilled to created_at, never left null for a real row. */
  password_changed_at: Date | null;
  /**
   * Payroll identity. These sit on the column rather than inside `profile`
   * because the payroll engine depends on them: residency alone switches the
   * calculation to a flat rate with no tax-free band, and a value the engine
   * reads should not live somewhere it can be overwritten by an unrelated
   * profile save. null everywhere means not yet captured, never zero.
   */
  activity_consent: Generated<boolean>;      // opt-in to intensity-only activity monitoring (migration 221)
  activity_consent_at: Date | null;
  tax_residency: 'RESIDENT' | 'NON_RESIDENT' | null;
  national_id: string | null;
  tax_id: string | null;
  social_security_no: string | null;
  health_insurance_no: string | null;
  basic_salary: string | null;
  pay_currency: string | null;
  /**
   * When employment began. The leave cycle is counted from this date rather
   * than the calendar year, so it decides what somebody is owed and when it
   * resets. Backfilled from created_at, which is a proxy and not the same
   * thing — anyone hired before this system existed has the wrong anchor until
   * their real date is entered.
   */
  hire_date: string | null;
  /**
   * How the net figure actually reaches the person. Mobile money is not a
   * fallback here — for a large share of staff it is the only account they
   * have, so it gets its own fields rather than being squeezed into the bank
   * ones. null pay_method means nobody has been asked yet, which is not the
   * same as having chosen CASH.
   */
  pay_method: 'BANK' | 'MOBILE_MONEY' | 'CASH' | null;
  bank_name: string | null;
  bank_branch: string | null;
  bank_account_no: string | null;
  bank_account_name: string | null;
  mobile_money_provider: string | null;
  mobile_money_number: string | null;
  /** NSSF or PSSSF — same rate, different return. */
  pension_fund: 'NSSF' | 'PSSSF' | null;
  /** Migration 398 — an employee's actual place in the org structure.
   *  hr_departments/hr_designations existed as standalone lists with nothing
   *  on `users` pointing at them until now. SET NULL on delete: losing the
   *  department must never delete or corrupt the employee row. */
  department_id: string | null;
  designation_id: string | null;
  /**
   * For CUSTOMER-role logins: the customers row they act for. Eleven call sites
   * used to assume this was the login's own id; it never was, so every
   * customer-scoped query matched nothing. NULL means unlinked, which must be
   * read as "sees nothing".
   */
  customer_id: string | null;
  // Ondi identity (M0, migration 358) — see that migration's own header for
  // why ondi_handle is a global unique index rather than per-tenant like email.
  ondi_handle: string | null;
  verification_level: Generated<'unverified' | 'phone_verified' | 'id_verified' | 'enhanced'>;
  kyc_status: Generated<'not_started' | 'pending' | 'approved' | 'rejected'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LeadsTable {
  id: Generated<string>;
  tenant_id: string;
  company: string;
  contact_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  source: Generated<string>;
  stage: Generated<string>;
  value: Generated<string>;
  priority: Generated<string>;
  assigned_to: string | null;
  // Migration 446 — real user reference alongside the legacy text label.
  assigned_to_id: string | null;
  expected_close: DateOnlyNull;
  notes: string | null;
  industry: string | null;
  location: string | null;
  website: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  contact_party_id: string | null;
  organization_party_id: string | null;
  territory_id: string | null;
}

/** Migration 447 — the CRM's Deal/Opportunity object, distinct from a Lead
 *  (top-of-funnel, unqualified) so a pipeline can be reported on, boarded
 *  and automated against as its own thing. */
export interface DealsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  customer_id: string | null;
  lead_id: string | null;
  stage: Generated<string>;
  value: Generated<string>;
  currency: Generated<string>;
  probability: Generated<number>;
  owner_id: string | null;
  source: string | null;
  expected_close: DateOnlyNull;
  closed_at: Date | null;
  lost_reason: string | null;
  notes: string | null;
  stage_changed_at: Generated<Date>;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  territory_id: string | null;
}

/** Migration 449 — one shared activity timeline across leads/deals/customers.
 *  subject_type/subject_id is a plain polymorphic pair (no FK — see the
 *  migration's own comment on why); every route writing here validates the
 *  subject itself before inserting. */
export interface CrmActivitiesTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: 'lead' | 'deal' | 'customer' | 'supplier'; // supplier: migration 1011 (Gulax)
  subject_id: string;
  type: 'call' | 'email' | 'meeting' | 'note' | 'stage_change' | 'created' | 'owner_change' | 'task_added' | 'task_done';
  body: string;
  meta: unknown;
  actor_id: string | null;
  actor_name: string | null;
  created_at: Generated<Date>;
}

/** Migration 450 — CRM-scoped tags, distinct from Contacts' own
 *  contact_labels (separate app, no shared ownership). */
export interface CrmLabelsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  color: Generated<string>;
  created_at: Generated<Date>;
}

export interface CrmLabelMappingsTable {
  label_id: string;
  subject_type: 'lead' | 'deal' | 'customer';
  subject_id: string;
  created_at: Generated<Date>;
}

/** Migration 452 — a saved filter with live-computed membership, pinned to
 *  one entity type (its filterable columns differ per table). Direct port
 *  of contact_smart_groups. */
export interface CrmSmartViewsTable {
  id: Generated<string>;
  tenant_id: string;
  entity_type: 'lead' | 'deal' | 'customer';
  name: string;
  match_type: Generated<'all' | 'any'>;
  rules: Generated<unknown>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 453 — admin-defined custom fields per CRM entity type. */
export interface CrmCustomFieldDefsTable {
  id: Generated<string>;
  tenant_id: string;
  entity_type: 'lead' | 'deal' | 'customer';
  field_key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select' | 'checkbox';
  options: Generated<unknown>;
  position: Generated<number>;
  created_at: Generated<Date>;
}

export interface CrmCustomFieldValuesTable {
  def_id: string;
  subject_id: string;
  value: string | null;
  updated_at: Generated<Date>;
}

/** Migration 454 — one row per rule an admin adds to the lead score. */
export interface CrmLeadScoringRulesTable {
  id: Generated<string>;
  tenant_id: string;
  label: string;
  field: string;
  op: string;
  value: string | null;
  points: Generated<number>;
  active: Generated<boolean>;
  position: Generated<number>;
  created_at: Generated<Date>;
}

/** Migration 459 — per-tenant configurable deal pipeline stages, replacing
 *  447_crm_deals.sql's fixed 5-value CHECK constraint on deals.stage. */
export interface CrmPipelineStagesTable {
  id: Generated<string>;
  tenant_id: string;
  key: string;
  label: string;
  color: Generated<string>;
  position: Generated<number>;
  is_won: Generated<boolean>;
  is_lost: Generated<boolean>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Every real customer/lead search — see 264_crm_search_history.sql. */
export interface CrmSearchHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  searched_by: string;
  query: string;
  result_count: Generated<number>;
  source: string | null;
  created_at: Generated<Date>;
}

/** Migration 553 — next-action tasks pinned to a deal or lead. */
export interface CrmTasksTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: 'deal' | 'lead' | 'supplier'; // supplier: migration 1011 (Gulax)
  subject_id: string;
  title: string;
  due_at: Date | null;
  done: Generated<boolean>;
  done_at: Date | null;
  assigned_to: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 554 — per-rep monthly sales quota targets. */
export interface CrmSalesQuotasTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  period: string;
  target_value: Generated<string>;
  target_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 555 — auto-assignment rules for CRM leads/deals. */
export interface CrmAssignmentRulesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  active: Generated<boolean>;
  priority: Generated<number>;
  subject_type: Generated<string>;
  match_type: Generated<string>;
  conditions: Generated<unknown>;
  assign_to: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 556 — territory regions for routing leads and deals. */
export interface CrmTerritoriesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  active: Generated<boolean>;
  criteria: Generated<unknown>;
  color: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CrmTerritoryMembersTable {
  id: Generated<string>;
  tenant_id: string;
  territory_id: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface CrmLeadStagesTable {
  id: Generated<string>;
  tenant_id: string;
  label: string;
  color: string | null;
  position: Generated<number>;
  is_won: Generated<boolean>;
  is_lost: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CrmTerminologyTable {
  id: Generated<string>;
  tenant_id: string;
  term_key: string;
  singular: string;
  plural: string;
  updated_at: Generated<Date>;
}

/** Real notes-app storage — see 265_notes_app.sql. */
export interface NoteLabelsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  created_by: string;
  created_at: Generated<Date>;
}

export interface NotesTable {
  id: Generated<string>;
  tenant_id: string;
  /** Nullable — 266_notes_migrate_existing.sql backfills legacy notes
   *  pulled from other apps' own single-field notes, which have no real
   *  per-note author to attribute (see that migration's own header). Every
   *  note created through the Notes app itself always sets a real one. */
  created_by: string | null;
  title: Generated<string>;
  content: Generated<string>;
  color: Generated<string>;
  is_trashed: Generated<boolean>;
  checklist: any; // JSONB: ChecklistItem[]
  images: string[]; // native text[] — pg driver auto-parses to a native array
  drawing: string | null;
  reminder_at: Date | null;
  /** Set once notes-reminder.job.ts has actually notified reminder_at —
   *  the guard that lets a short-interval job poll for due reminders
   *  without re-notifying the same one every pass (282_notes_enterprise.sql). */
  reminder_notified_at: Date | null;
  label_ids: string[]; // native uuid[]
  subject_type: string | null;
  subject_id: string | null;
  // Real cross-app meeting linking (369_meeting_link_everywhere.sql) — same
  // shape as calendar_events'/tasks' own meeting_url/meeting_settings.
  meeting_url: string | null;
  meeting_settings: Generated<any>; // JSONB
  bliss_meeting_id: string | null;
  /** 'team' (default, tenant-wide — the original and only behaviour before
   *  282_notes_enterprise.sql) | 'private' (creator only) | 'shared'
   *  (creator + note_shares). */
  visibility: Generated<string>;
  updated_by: string | null;
  trashed_at: Date | null;
  /** Exempts a note from notes-purge.job.ts's 30-day trash sweep — for
   *  compliance content that must not disappear on a timer. */
  legal_hold: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Per-(note,user) pin/archive — a personal view preference, not a shared
 *  property of the note (282_notes_enterprise.sql; see its header for why
 *  this replaced notes.is_pinned/is_archived). */
export interface NoteUserStateTable {
  note_id: string;
  tenant_id: string;
  user_id: string;
  is_pinned: Generated<boolean>;
  is_archived: Generated<boolean>;
  updated_at: Generated<Date>;
}

/** A note's real per-note ACL — only meaningful when notes.visibility = 'shared'
 *  (282_notes_enterprise.sql). */
export interface NoteSharesTable {
  id: Generated<string>;
  note_id: string;
  tenant_id: string;
  user_id: string;
  permission: Generated<string>; // 'view' | 'edit'
  created_at: Generated<Date>;
}

/** A snapshot written before every content change to a note — the audit
 *  trail this app never had (282_notes_enterprise.sql). */
export interface NoteRevisionsTable {
  id: Generated<string>;
  note_id: string;
  tenant_id: string;
  changed_by: string | null;
  title: Generated<string>;
  content: Generated<string>;
  checklist: any; // JSONB: ChecklistItem[]
  changed_at: Generated<Date>;
}

export interface CustomersTable {
  /** A real logo, when the company has one. Initials are derived, not stored. */
  logo_url: string | null;
  /**
   * Flags rather than one `kind`, because a company is routinely both: a peer
   * clearing agent who also ships their own consignments is a partner and a
   * customer, and a single type would force a duplicate record.
   */
  is_customer: Generated<boolean>;
  is_partner: Generated<boolean>;
  partner_role: string | null;
  id: Generated<string>;
  tenant_id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  phone_wa: string | null;
  phone_wechat: string | null;
  category: Generated<CustomerCategory>;
  preferred_channel: Generated<PreferredChannel>;
  tax_id: string | null;
  avatar_color: string | null;
  avatar_initials: string | null;
  assigned_officer_id: string | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // Soft-delete tombstone (migration 338) — set by DELETE /v1/customers/:id,
  // filtered out of GET / and GET /partners; a lookup by id is untouched.
  deleted_at: Date | null;
  // BRELA-derived company profile fields (migration 104) — nullable, only
  // populated for companies imported via ComplyOS's BRELA Search.
  source: Generated<string>;
  registry_number: string | null;
  entity_type: string | null;
  registration_status: string | null;
  registered_address: string | null;
  incorporation_date: DateOnlyNull;
  // Profile-tab fields (migration 134) — collected by the Customers edit
  // form since before these columns existed; account_status is the real
  // 3-way status the UI displays ('Active'/'Inactive'/'Suspended'), kept in
  // sync with the legacy `active` boolean rather than replacing it.
  account_status: Generated<string>;
  notes: string | null;
  address: string | null;
  website: string | null;
  city: string | null;
  country: string | null;
  vat_number: string | null;
  import_license: string | null;
  preferred_port: string | null;
  freight_terms: string | null;
  commodity_type: string | null;
  credit_days: number | null;
  client_type: string | null;
  // Currency + TANCIS registration (migration 135) — were rendered as
  // editable Profile-tab fields with no backing column (Currency had no
  // onValueChange at all; TANCIS input had no value/onChange).
  currency: Generated<string>;
  tancis_number: string | null;
  /** Links this tenant-private customer record to a platform-level
   *  Organization (migration 230), so the same real-world company served by
   *  more than one tenant can be tracked as one identity. Nullable/additive —
   *  staff-linked only, no self-service claiming (see organizations.routes.ts). */
  organization_id: string | null;
  /** AgencyHost M9 — when this customers row (in an agency's own tenant)
   *  represents one of that agency's real agency_managed_tenants clients,
   *  this is the exact tenant it stands in for. Migration 249. */
  linked_client_tenant_id: string | null;
  /** Daily shipment-report automation (migration 258) — tri-state: NULL =
   *  platform default (on), true/false = explicit customer-level choice.
   *  A shipment_cases row can further override this per shipment. */
  daily_report_enabled: boolean | null;
  party_id: string | null;
  /** Short uppercase alpha code unique per tenant (e.g. 'ALK', 'MSC') used as
   *  the customer segment in per-customer invoice numbering. Migration 613. */
  ref_code: string | null;
}

export interface CustomerInvoiceSequencesTable {
  tenant_id: string;
  customer_id: string;
  doc_type: Generated<string>;
  next_number: Generated<number>;
}

/** Platform-level identity for a real-world company, sitting above `tenants`
 *  as a peer — not scoped to any one tenant (no tenant_id column). Lets the
 *  same company, served by more than one clearing agent, be tracked as one
 *  entity instead of N disconnected `customers` rows. See migration 230. */
export interface OrganizationsTable {
  id:         Generated<string>;
  name:       string;
  email:      string | null;
  tax_id:     string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** A separate login mechanism for an Organization — its own table, own
 *  password, own JWT shape (role 'ORG', no tenant_id claim at all). A third
 *  identity type alongside staff `users` and per-tenant CUSTOMER logins. */
export interface OrganizationUsersTable {
  id:              Generated<string>;
  organization_id: string;
  email:           string;
  password_hash:   string;
  name:            string;
  active:          Generated<boolean>;
  created_at:      Generated<Date>;
  updated_at:      Generated<Date>;
}

/** A one-time code letting an Organization self-service-link to one
 *  customer record — only redeemable by whoever received it at that
 *  customer's own registered contact channel. See migration 231. */
export interface CustomerClaimCodesTable {
  id:              Generated<string>;
  tenant_id:       string;
  customer_id:     string;
  token:           string;
  issued_by:       string | null;
  expires_at:      Date;
  used_at:         Date | null;
  used_by_org_id:  string | null;
  created_at:      Generated<Date>;
}

export interface ShipmentCasesTable {
  id: Generated<string>;
  tenant_id: string;
  ref_number: string;
  customer_id: string;
  type: ShipmentType;
  goods_desc: string;
  hs_code: string | null;
  containers: string; // JSONB storage of Container[]
  bl_number: string | null;
  awb_number: string | null;
  vessel: string;
  origin_port: string;
  dest_port: string;
  // Extended shipment details (migration 008)
  port_of_loading: string | null;
  port_of_discharge: string | null;
  gross_weight_kg: number | null;
  cif_value_usd: number | null;
  container_numbers: string | null; // JSONB
  internal_notes: string | null;
  eta: Date | null;
  // Holds a ClearanceStage literal for legacy/default-workflow shipments, or
  // a workflow_steps.id (UUID) for shipments governed by a tenant-defined
  // workflow — always some string, never NULL. See workflow-resolver.service.ts.
  stage: Generated<string>;
  assigned_to: string | null;
  location_id: string | null;
  sla_deadline: Date | null;
  free_time_end: Date | null;
  // Manually-set business due date (migration 141) — distinct from
  // sla_deadline, which is auto-recalculated on every stage transition and
  // so isn't safe to expose as a user-editable commitment date.
  due_date: Date | null;
  // Tenant-configurable workflow (migration 105) — resolved once at creation,
  // NULL for shipments running on the legacy fixed-stage system.
  workflow_id: string | null;
  workflow_step_id: string | null;
  consignment_type: Generated<string>;
  // TANCIS / TANESW fields
  tancis_ref: string | null;
  tansad_number: string | null;
  selectivity_channel: string | null;
  declaration_id: string | null;
  tags: any; // JSONB: string[]
  nps_score: number | null;
  csat_score: number | null;
  feedback_text: string | null;
  first_reply_at: Date | null;
  first_reply_time_seconds: number | null;
  resolved_at: Date | null;
  resolution_time_seconds: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  co2_emissions_kg: number | null;
  carbon_credits_saved: number | null;
  co2_calc_details: string | null;
  vessel_mmsi: string | null;
  whatsapp_bot_active: Generated<boolean>;
  deleted_at: Date | null;
  deleted_by: string | null;
  /** Daily shipment-report automation (migration 258) — tri-state override
   *  of the parent customer's daily_report_enabled; NULL = inherit. */
  daily_report_enabled: boolean | null;
}

export interface StageHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  stage: string; // ClearanceStage literal or a workflow_steps.id — see ShipmentCasesTable.stage
  entered_at: Generated<Date>;
  exited_at: Date | null;
  duration_h: number | null;
  actor_id: string | null;
  note: string | null;
  blocker: string | null;
}

export interface WorkflowsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: Generated<string>;
  is_active: Generated<boolean>;
  is_default: Generated<boolean>;
  is_system: Generated<boolean>;      // platform-seeded default (migration 217)
  template_key: string | null;        // stable key of the source template, if system-seeded
  origin_template_key: string | null;      // template this workflow was seeded/adopted from (migration 218)
  origin_template_version: number | null;  // …and which version of it — the self-learning diff baseline
  triggers: string; // JSONB: WorkflowTrigger
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface WorkflowTemplatesTable {
  id: Generated<string>;
  template_key: string;
  version: Generated<number>;
  name: string;
  description: Generated<string>;
  freight_modes: string;      // JSONB: string[]
  consignment_types: string;  // JSONB: string[]
  steps: string;              // JSONB: DefaultStepDef[]
  status: Generated<string>;  // draft | published | archived
  is_system: Generated<boolean>;
  source: Generated<string>;  // platform | superadmin | learned
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkflowStepsTable {
  id: Generated<string>;
  tenant_id: string;
  workflow_id: string;
  name: string;
  description: Generated<string>;
  step_order: number;
  is_start: Generated<boolean>;
  is_terminal: Generated<boolean>;
  next_step_ids: string; // JSONB: string[]
  entry_conditions: string; // JSONB: FieldCondition[]
  auto_comms: string; // JSONB: AutoComm[]
  sla_hours: number | null;
  color: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkflowInstancesTable {
  id: Generated<string>;
  tenant_id: string;
  workflow_id: string;
  entity_type: string;
  entity_id: string;
  current_step_id: string;
  status: Generated<string>;
  started_at: Generated<Date>;
  resolved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkflowInstanceEventsTable {
  id: Generated<string>;
  tenant_id: string;
  instance_id: string;
  from_step_id: string | null;
  to_step_id: string;
  to_step_name: string;
  status: string;
  note: string | null;
  conditions: Generated<string>;
  actor_id: string | null;
  created_at: Generated<Date>;
}

export interface ActivityMonitorSettingsTable {
  tenant_id: string;
  enabled: Generated<boolean>;
  capture_keystrokes: Generated<boolean>;
  capture_heatmap: Generated<boolean>;
  interval_seconds: Generated<number>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface ActivitySamplesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  window_start: Date;
  window_end: Date;
  keystrokes: Generated<number>;
  mouse_distance_px: Generated<number>;
  clicks: Generated<number>;
  active_seconds: Generated<number>;
  zones: Generated<string>;   // JSONB heatmap buckets
  app: string | null;
  path: string | null;
  created_at: Generated<Date>;
}

export interface WorkflowLearningSignalsTable {
  id: Generated<string>;
  template_key: string;
  base_version: number;
  edit_type: string;
  step_signature: string;
  anchor_after: Generated<string>;
  detail: string;                 // JSONB
  support_tenants: Generated<number>;
  editing_tenants: Generated<number>;
  support_pct: Generated<number>;
  computed_at: Generated<Date>;
}

export interface WorkflowTemplateProposalsTable {
  id: Generated<string>;
  template_key: string;
  base_version: number;
  proposed_version: number;
  name: string;
  description: Generated<string>;
  freight_modes: Generated<string>;      // JSONB
  consignment_types: Generated<string>;  // JSONB
  steps: Generated<string>;              // JSONB
  rationale: Generated<string>;          // JSONB
  supporting_tenants: Generated<number>;
  editing_tenants: Generated<number>;
  confidence: Generated<number>;
  status: Generated<string>;
  created_at: Generated<Date>;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
}

export interface WorkflowCommQueueTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  workflow_step_id: string;
  auto_comm_id: string;
  fire_at: Date;
  status: Generated<string>; // PENDING | SENT | FAILED | CANCELLED
  error: string | null;
  created_at: Generated<Date>;
  sent_at: Date | null;
  /** The transition run that queued this, so its eventual outcome can be
   *  written back onto that run rather than left reading QUEUED. */
  run_id: string | null;
}

/**
 * One row per clearance transition attempt — what the automation actually did,
 * not just where the shipment ended up (that is stage_history's job).
 * See migration 168.
 */
export interface WorkflowStepRunsTable {
  id: Generated<string>;
  tenant_id: string;
  workflow_id: string | null;   // NULL on the legacy fixed-stage system
  shipment_id: string;
  /** TEXT: a workflow_steps UUID, or a ClearanceStage literal on legacy. */
  from_step_id: string | null;
  to_step_id: string;
  to_step_name: string;
  actor_id: string | null;
  status: string;               // SUCCESS | PARTIAL | BLOCKED | FAILED | SIMULATED
  conditions: Generated<string>;
  comms: Generated<string>;
  error_message: string | null;
  duration_ms: Generated<number>;
  simulated: Generated<boolean>;
  created_at: Generated<Date>;
}

// ── SEAL (bonded warehouse) — Increment 1: the ledger ──
export interface SealCompartmentsTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  warehouse_type: Generated<string>;
  licence_number: string | null;
  licence_expiry: DateOnlyNull;
  customs_office_code: string | null;
  jurisdiction: Generated<string>;
  default_storage_days: Generated<number>;
  active: Generated<boolean>;
  guarantee_id: string | null;
  storage_fee_per_day: Generated<string>;
  storage_fee_currency: Generated<string>;
  handling_fee_flat: Generated<string>;
  storage_fee_per_cbm_per_day: Generated<string>;
  billing_method: Generated<string>;
  free_days: Generated<number>;
  storage_rate_bands: unknown | null;
  lift_fee: Generated<string>;
  functions: Generated<string[]>;
  custody_scope: Generated<string>;
  keeper_owner_id: string | null;
  warehousing_period_days: Generated<number>;
  rewarehouse_period_days: Generated<number>;
  temporary_storage_days: Generated<number>;
  approved_capacity_teu: number | null;
  geofence_id: string | null;
  logo_url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** IANA zone; operational dates are this facility's local day (migration 954). */
  timezone: Generated<string>;
}

export interface SealZonesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  code: string;
  name: string;
  zone_type: Generated<string>;
  created_at: Generated<Date>;
}

export interface SealLocationsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  zone_id: string;
  code: string;
  location_type: Generated<string>;
  max_weight_kg: number | null;
  is_pickable: Generated<boolean>;
  capacity_units: Generated<number>;
  floor_level: Generated<number>;
  max_stack_tiers: Generated<number>;
  grid_row: number | null;
  grid_col: number | null;
  length_m: string | null;
  width_m: string | null;
  height_m: string | null;
  floor_area_sqm: Generated<string | null>;
  volume_cbm: Generated<string | null>;
  created_at: Generated<Date>;
  // Dock doors (location_type 'dock'), migration 956.
  dock_direction: 'inbound' | 'outbound' | 'both' | null;
  reefer_power: Generated<boolean>;
  dock_equipment: Generated<string[]>;
  blocked_reason: string | null;
  blocked_since: Date | null;
  sort_order: Generated<number>;
}

export interface SealLotRevisionsTable {
  id: Generated<string>;
  tenant_id: string;
  lot_id: string;
  actor_id: string | null;
  reason: string;
  changes: string;
  created_at: Generated<Date>;
}

export interface SealLotsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  owner_id: string;
  shipment_case_id: string | null;
  source_container_id: string | null;
  description: string;
  hs_code: string | null;
  country_of_origin: string | null;
  marks_and_numbers: string | null;
  customs_status: string;
  entry_reference: string | null;
  procedure_code: string | null;
  current_location_id: string | null;
  qty_on_hand: Generated<string>;
  qty_allocated: Generated<string>;
  uom: Generated<string>;
  customs_value: string | null;
  currency: string | null;
  duty_at_risk: Generated<string>;
  tax_at_risk: Generated<string>;
  batch: string | null;
  serial: string | null;
  expiry_date: DateOnlyNull;
  warehoused_on: DateOnlyNull;
  expires_on: DateOnlyNull;
  is_dangerous_goods: Generated<boolean>;
  un_number: string | null;
  imdg_class: string | null;
  requires_reefer: Generated<boolean>;
  reefer_setpoint_c: string | null;
  stack_tier: Generated<number>;
  storage_billed_through: DateOnlyNull;
  volume_cbm: string | null;
  gross_weight_kg: string | null;
  destination_label: string | null;
  product_id: string | null;
  rewarehouse_count: Generated<number>;
  rewarehouse_reference: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealFacilityLicencesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  authority: string;
  category: string;
  licence_number: string | null;
  issued_on: DateOnlyNull;
  expires_on: DateOnlyNull;
  conditions: string | null;
  document_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealMovementsTable {
  id: Generated<string>;
  tenant_id: string;
  occurred_at: Generated<Date>;
  recorded_at: Generated<Date>;
  actor_id: string | null;
  actor_type: Generated<string>;
  movement_type: string;
  lot_id: string;
  from_location_id: string | null;
  to_location_id: string | null;
  qty_delta: Generated<string>;
  from_customs_status: string | null;
  to_customs_status: string | null;
  entry_reference: string | null;
  duty_delta: string | null;
  tax_delta: string | null;
  reason_code: string | null;
  reference: string | null;
  prev_hash: string | null;
  hash: string;
}

export interface SealGuaranteesTable {
  id: Generated<string>;
  tenant_id: string;
  instrument_type: string;
  issuer: string | null;
  reference: string;
  face_value: string;
  currency: string;
  effective_from: DateOnly;
  expires_on: DateOnly;
  status: Generated<string>;
  created_at: Generated<Date>;
}

export interface SealBondOverridesTable {
  id: Generated<string>;
  tenant_id: string;
  guarantee_id: string;
  actor_id: string | null;
  reason: string;
  shortfall: string;
  currency: string;
  created_at: Generated<Date>;
}

export interface SealConsignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  owner_id: string;
  shipment_case_id: string | null;
  transport_doc_type: Generated<string>;
  transport_doc_number: string | null;
  status: Generated<string>;
  expected_arrival: DateOnlyNull;
  goods_description: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealContainersTable {
  devanned_at: Date | null;
  id: Generated<string>;
  tenant_id: string;
  consignment_id: string;
  container_number: string;
  container_size: Generated<string>;
  seal_number: string | null;
  gross_weight_kg: string | null;
  tare_weight_kg: string | null;
  net_weight_kg: string | null;
  vgm_weight_kg: string | null;
  gate_in_at: Date | null;
  gate_out_at: Date | null;
  eir_reference: string | null;
  yard_slot_id: string | null;
  yard_tier: number | null;
  position_confirmed_at: Date | null;
  storage_billed_through: Date | null;
  vehicle_id: string | null;
  load_status: Generated<string>;
  release_reference: string | null;
  gate_out_vehicle_reg: string | null;
  gate_out_driver_name: string | null;
  gate_out_seal_number: string | null;
  gate_out_by: string | null;
  created_at: Generated<Date>;
}

export interface SealAppointmentsTable {
  vehicle_plate: string | null;
  driver_name: string | null;
  notes: string | null;
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  consignment_id: string | null;
  appointment_type: string;
  scheduled_at: Date;
  status: Generated<string>;
  reference: string | null;
  time_window_start: Date | null;
  time_window_end: Date | null;
  lane_number: number | null;
  dispatcher_decision: Generated<string | null>;
  arrived_at: Date | null;
  gate_out_at: Date | null;
  expected_container_number: string | null;
  actual_container_id: string | null;
  is_unexpected: Generated<boolean>;
  created_at: Generated<Date>;
  // Physical gate-visit events (migration 956), separate from the dock plan.
  dock_appointment_id: string | null;
  trip_id: string | null;
  docked_at: Date | null;
  undocked_at: Date | null;
  dock_location_id: string | null;
  handling_started_at: Date | null;
  handling_completed_at: Date | null;
  arrived_by: string | null;
  docked_by: string | null;
  departed_by: string | null;
}

export interface SealDiscrepanciesTable {
  id: Generated<string>;
  tenant_id: string;
  container_id: string;
  discrepancy_type: string;
  severity: Generated<string>;
  description: string;
  status: Generated<string>;
  resolution_note: string | null;
  created_at: Generated<Date>;
}

export interface SealCustomsEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  lot_id: string;
  procedure_code: Generated<string>;
  jurisdiction: Generated<string>;
  declaration_date: DateOnly;
  hs_code: string;
  hs_code_ref_id: string | null;
  country_of_origin: string | null;
  invoice_value: string;
  freight: Generated<string>;
  insurance: Generated<string>;
  currency: string;
  fx_rate: string;
  valuation_method: Generated<string>;
  computation: string | null; // JSONB
  status: Generated<string>;
  submission_reference: string | null;
  payment_reference: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  doc_type: Generated<string>;
  filename: string;
  storage_key: string;
  size_bytes: number | null;
  status: Generated<string>;
  notes: string | null;
  uploaded_by: string | null;
  verified_by: string | null;
  verified_at: Date | null;
  created_at: Generated<Date>;
}

export interface SealExaminationsTable {
  id: Generated<string>;
  tenant_id: string;
  customs_entry_id: string;
  selectivity_channel: Generated<string>;
  examination_type: Generated<string>;
  status: Generated<string>;
  officer_name: string | null;
  officer_reference: string | null;
  scheduled_at: Date | null;
  completed_at: Date | null;
  outcome: string | null;
  findings: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealStockAccountPeriodsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  period_start: DateOnly;
  period_end: DateOnly;
  status: Generated<string>;
  opening_lot_count: Generated<number>;
  closing_lot_count: Generated<number>;
  total_duty_at_risk: Generated<string>;
  total_tax_at_risk: Generated<string>;
  generated_at: Date | null;
  submission_reference: string | null;
  submitted_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SealStockAccountLinesTable {
  id: Generated<string>;
  tenant_id: string;
  period_id: string;
  lot_id: string;
  opening_qty: Generated<string>;
  received_qty: Generated<string>;
  released_qty: Generated<string>;
  adjusted_qty: Generated<string>;
  closing_qty: Generated<string>;
  closing_customs_status: string | null;
  duty_at_risk: Generated<string>;
  tax_at_risk: Generated<string>;
  valuation_basis: Generated<string>;
}

export interface SealDgSegregationRulesTable {
  id: Generated<string>;
  class_a: string;
  class_b: string;
  compatible: Generated<boolean>;
  note: string | null;
}

export interface SealReeferReadingsTable {
  id: Generated<string>;
  tenant_id: string;
  lot_id: string;
  recorded_at: Generated<Date>;
  temperature_c: string;
  within_range: boolean;
  recorded_by: string | null;
  note: string | null;
}

export interface SealCycleCountsTable {
  id: Generated<string>;
  tenant_id: string;
  count_ref: string;
  compartment_id: string | null;
  status: Generated<string>;
  initiated_by: string | null;
  closed_by: string | null;
  initiated_at: Generated<Date>;
  closed_at: Date | null;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface SealCountLinesTable {
  id: Generated<string>;
  count_id: string;
  lot_id: string;
  system_qty: string;
  counted_qty: string | null;
  variance_qty: Generated<string | null>;
  counted_by: string | null;
  counted_at: Date | null;
  notes: string | null;
}

export interface SealStockTransfersTable {
  id: Generated<string>;
  tenant_id: string;
  transfer_ref: string;
  from_compartment_id: string | null;
  to_compartment_id: string | null;
  from_zone: string | null;
  to_zone: string | null;
  from_slot: string | null;
  to_slot: string | null;
  status: Generated<string>;
  requested_by: string | null;
  approved_by: string | null;
  executed_by: string | null;
  requested_at: Generated<Date>;
  approved_at: Date | null;
  executed_at: Date | null;
  expected_at: Date | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealTransferLinesTable {
  id: Generated<string>;
  transfer_id: string;
  lot_id: string;
  qty_requested: string;
  qty_actual: string | null;
  notes: string | null;
}

export interface SealYardSlotsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  code: string;
  capacity_teu: Generated<number>;
  active: Generated<boolean>;
  block: string | null;
  row_no: number | null;
  max_tier: Generated<number>;
}

export interface SealCustomerTariffsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  owner_id: string;
  name: string;
  billing_method: Generated<string>;
  free_days: Generated<number>;
  rate_bands: unknown;
  handling_fee_flat: Generated<string>;
  lift_fee: Generated<string>;
  currency: string;
  effective_from: Generated<Date>;
  effective_to: Date | null;
  version: Generated<number>;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  contract_ref: string | null;
  payment_terms_days: number | null;
  min_containers_per_month: number | null;
  notice_days_before_eta: number | null;
  notes: string | null;
}

export interface SealTariffChargesTable {
  id: Generated<string>;
  tenant_id: string;
  tariff_id: string;
  code: string;
  name: string;
  trigger: string;
  unit: Generated<string>;
  rate_20: string;
  rate_40: string | null;
  currency: string;
  sort_order: Generated<number>;
}

export interface SealConsignmentChargesTable {
  id: Generated<string>;
  tenant_id: string;
  consignment_id: string;
  container_id: string | null;
  charge_id: string;
  qty: Generated<string>;
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SealBilledEventsTable {
  id: Generated<string>;
  tenant_id: string;
  source_type: string;
  source_id: string;
  invoice_id: string;
  tariff_id: string | null;
  tariff_version: number | null;
  amount: string;
  currency: string;
  created_at: Generated<Date>;
  charge_code: Generated<string>;
  container_id: string | null;
}

export interface SealYardMovesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  container_id: string;
  move_type: string;
  from_slot_id: string | null;
  from_tier: number | null;
  to_slot_id: string | null;
  to_tier: number | null;
  equipment_id: string | null;
  status: Generated<string>;
  priority: Generated<string>;
  note: string | null;
  requested_by: string | null;
  assigned_to: string | null;
  accepted_at: Date | null;
  completed_by: string | null;
  completed_at: Date | null;
  aborted_at: Date | null;
  abort_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealContainerAssetsTable {
  id: Generated<string>;
  tenant_id: string;
  container_number: string;
  iso_type: Generated<string>;
  fleet_type: Generated<string>;
  owner_carrier: string | null;
  custody_status: Generated<string>;
  current_compartment_id: string | null;
  current_visit_id: string | null;
  tare_weight_kg: Generated<string>;
  max_gross_weight_kg: Generated<string>;
  payload_capacity_kg: Generated<string>;
  manufacture_year: number | null;
  csc_plate_cert_date: Date | null;
  csc_plate_expiry_date: Date | null;
  lease_contract_ref: string | null;
  on_hire_date: Date | null;
  off_hire_date: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealContainerTransfersTable {
  id: Generated<string>;
  tenant_id: string;
  container_asset_id: string;
  container_number: string;
  from_compartment_id: string;
  to_compartment_id: string;
  transfer_status: Generated<string>;
  carrier_name: string | null;
  vehicle_plate: string | null;
  driver_name: string | null;
  transfer_notes: string | null;
  dispatched_at: Date | null;
  dispatched_by: string | null;
  received_at: Date | null;
  received_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealGateOcrScansTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  camera_source: Generated<string>;
  image_url: string | null;
  candidate_number: string;
  confidence_score: string;
  check_digit_valid: Generated<boolean>;
  review_status: Generated<string>;
  corrected_number: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_notes: string | null;
  linked_container_id: string | null;
  created_at: Generated<Date>;
}

export interface SealContainerSurveysTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  container_id: string;
  container_number: string;
  survey_type: Generated<string>;
  inspector_name: string | null;
  survey_date: Generated<Date>;
  overall_condition: Generated<string>;
  csc_plate_valid: Generated<boolean>;
  survey_notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealContainerDamageItemsTable {
  id: Generated<string>;
  survey_id: string;
  tenant_id: string;
  face: string;
  component: string;
  damage_type: string;
  length_cm: string | null;
  width_cm: string | null;
  depth_mm: string | null;
  cedex_code: string | null;
  photo_url: string | null;
  repair_method: string | null;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface SealContainerRepairEstimatesTable {
  id: Generated<string>;
  survey_id: string;
  tenant_id: string;
  estimate_version: Generated<number>;
  currency: Generated<string>;
  labor_hours: Generated<string>;
  labor_rate_per_hour: Generated<string>;
  labor_cost: Generated<string>;
  material_cost: Generated<string>;
  total_estimate_amount: Generated<string>;
  estimate_status: Generated<string>;
  approval_status: Generated<string | null>;
  approved_by_name: string | null;
  approved_at: Date | null;
  approval_notes: string | null;
  work_order_status: Generated<string>;
  technician_name: string | null;
  completed_at: Date | null;
  completion_notes: string | null;
  billed_event_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealContainerServicesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  container_id: string;
  container_number: string;
  service_type: string;
  performed_by_user_id: string | null;
  performed_by_name: string | null;
  equipment_id: string | null;
  started_at: Date | null;
  completed_at: Generated<Date>;
  evidence_url: string | null;
  service_fee: Generated<string>;
  currency: Generated<string>;
  billed_event_id: string | null;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface SealReeferPlugsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  plug_code: string;
  block_name: string | null;
  voltage: Generated<string | null>;
  is_active: Generated<boolean>;
  current_container_id: string | null;
  plugged_in_at: Date | null;
  created_at: Generated<Date>;
}

export interface SealReeferTelemetryTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  container_id: string;
  container_number: string;
  plug_id: string | null;
  setpoint_c: string;
  supply_air_c: string;
  return_air_c: string;
  ambient_c: string | null;
  power_status: Generated<string>;
  defrost_status: Generated<string>;
  compressor_status: Generated<string>;
  alarm_codes: Generated<unknown>;
  recorded_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface SealReeferAlertsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  container_id: string;
  container_number: string;
  alert_type: string;
  severity: Generated<string>;
  message: string;
  alert_status: Generated<string>;
  acknowledged_by: string | null;
  acknowledged_at: Date | null;
  ack_notes: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  resolution_notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealRailTracksTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  track_code: string;
  name: string;
  length_meters: Generated<string>;
  max_wagons: Generated<number>;
  is_electrified: Generated<boolean>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SealRailTrainsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  track_id: string | null;
  train_number: string;
  carrier_operator: string | null;
  direction: Generated<string>;
  eta: Date | null;
  arrival_at: Date | null;
  etd: Date | null;
  departure_at: Date | null;
  train_status: Generated<string>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealRailWagonsTable {
  id: Generated<string>;
  tenant_id: string;
  train_id: string | null;
  wagon_number: string;
  sequence_in_consist: Generated<number>;
  wagon_type: Generated<string>;
  tare_weight_tons: Generated<string>;
  max_payload_tons: Generated<string>;
  capacity_teu: Generated<number>;
  created_at: Generated<Date>;
}

export interface SealRailLoadPlansTable {
  id: Generated<string>;
  tenant_id: string;
  train_id: string;
  wagon_id: string;
  position_on_wagon: Generated<string>;
  container_id: string | null;
  container_number: string;
  container_size: Generated<string>;
  plan_action: Generated<string>;
  plan_status: Generated<string>;
  invalidation_reason: string | null;
  executed_at: Date | null;
  executed_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealHandlingUnitsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  unit_code: string;
  unit_type: Generated<string>;
  parent_unit_id: string | null;
  lot_id: string | null;
  source_container_id: string | null;
  owner_id: string | null;
  quantity: Generated<string>;
  uom: Generated<string>;
  length_cm: string | null;
  width_cm: string | null;
  height_cm: string | null;
  gross_weight_kg: string | null;
  net_weight_kg: string | null;
  vin_number: string | null;
  make_model: string | null;
  color: string | null;
  parking_bay: string | null;
  customs_status: Generated<string>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealEdiMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  message_type: string;
  message_version: Generated<string>;
  direction: Generated<string>;
  interchange_control_ref: string;
  partner_code: string;
  container_number: string;
  event_type: string;
  transmission_status: Generated<string>;
  payload_edi: string;
  partner_ack_ref: string | null;
  partner_response_code: string | null;
  error_detail: string | null;
  is_test: Generated<boolean>;
  original_message_id: string | null;
  transmitted_at: Date | null;
  acknowledged_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealLedgerAnchorsTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  checkpoint_hash: string;
  snapshot: unknown; // JSONB [{lotId, movementId, hash}, ...]
  lot_count: number;
  ots_proof: Buffer;
  ots_proof_upgraded: Buffer | null;
  status: Generated<string>; // pending | confirmed | failed
  bitcoin_block_height: number | null;
  bitcoin_block_time: Date | null;
  trigger: string; // manual | scheduled
  requested_by: string | null;
  error_message: string | null;
  last_checked_at: Date | null;
  created_at: Generated<Date>;
}

export interface DeclarationLedgerAnchorsTable {
  id: Generated<string>;
  tenant_id: string;
  checkpoint_hash: string;
  snapshot: unknown; // JSONB [{declarationId, eventId, hash}, ...]
  declaration_count: number;
  ots_proof: Buffer;
  ots_proof_upgraded: Buffer | null;
  status: Generated<string>; // pending | confirmed | failed
  bitcoin_block_height: number | null;
  bitcoin_block_time: Date | null;
  trigger: string; // manual | scheduled
  requested_by: string | null;
  error_message: string | null;
  last_checked_at: Date | null;
  created_at: Generated<Date>;
}

export interface DeclarationEventsTable {
  id: Generated<string>;
  tenant_id: string;
  declaration_id: string;
  occurred_at: Generated<Date>;
  actor_id: string | null;
  event_type: string;
  payload: unknown; // JSONB
  prev_hash: string | null;
  hash: string;
}

export interface DomainEventsTable {
  /** The request that wrote this row (migration 939); NULL for jobs. */
  request_id: string | null;
  id: Generated<string>;
  tenant_id: string;
  event_type: string;
  source_app: string;
  entity_type: string;
  entity_id: string | null;
  payload: unknown; // JSONB
  /**
   * Who performed this. NULL means a background job, or that it was never
   * recorded — not that nobody did it. Never inferred from the payload: the
   * keys that look like an actor (`userId`, `assignedTo`) name the subject of
   * the event, so reading them as the author attributes an action to the person
   * it was done to.
   */
  actor_id: string | null;
  created_at: Generated<Date>;
}

export interface StudioDeliveryRecoveryTable {
  id: Generated<string>;
  tenant_id: string;
  delivery_id: string;
  actor_id: string;
  reason: string;
  previous_attempts: number;
  created_at: Generated<Date>;
}

export interface StudioEventOutboxTable {
  workflow_snapshots: Generated<unknown>;
  id: Generated<string>;
  tenant_id: string;
  event_id: string;
  status: Generated<string>;
  attempts: Generated<number>;
  available_at: Generated<Date>;
  lease_id: string | null;
  error_message: string | null;
  created_at: Generated<Date>;
}

/** See migration 411_metric_registry.sql's header — the cross-app metric
 *  catalog. Not tenant-scoped: this holds definitions, never a computed
 *  value, so there is nothing here for RLS to isolate. */
/** See migration 430_sign_jurisdiction_rules.sql. Platform-level reference
 *  data, same shape as MetricDefinitionsTable — no tenant_id, no RLS. */
export interface SignJurisdictionRulesTable {
  id: Generated<string>;
  jurisdiction_code: string;
  execution_type: 'NORMAL_SIGN' | 'WITNESSED_SIGNATURE' | 'AFFIDAVIT' | 'NOTARIAL_CERTIFICATION';
  status: 'SUPPORTED' | 'SUPPORTED_WITH_CONDITIONS' | 'REQUIRES_PROFESSIONAL_REVIEW' | 'PHYSICAL_EXECUTION_REQUIRED' | 'NOT_SUPPORTED';
  legal_basis: string | null;
  conditions: string | null;
  notes: string | null;
  source_url: string | null;
  reviewed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** See migration 433_semantic_entities.sql. Platform-level reference data,
 *  same shape as SignJurisdictionRulesTable/MetricDefinitionsTable — no
 *  tenant_id, no RLS. Real metadata read by hudubi-entity.service.ts, not
 *  a decorative table beside separately-hardcoded logic. */
export interface SemanticEntitiesTable {
  id: Generated<string>;
  entity_key: string;
  app: string;
  table_name: string;
  id_column: string;
  match_columns: unknown; // JSONB string[]
  description: string | null;
  created_at: Generated<Date>;
}

export interface MetricDefinitionsTable {
  id: Generated<string>;
  metric_key: string;
  name: string;
  description: string;
  app: string;
  module: string | null;
  domain: string;
  kind: 'declarative' | 'special';
  config: unknown; // JSONB
  unit: string;
  format: string;
  owner: string | null;
  visibility: 'standard' | 'restricted';
  status: 'active' | 'deprecated';
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** See migration 414_metric_alerts.sql. Tenant-scoped, RLS-forced —
 *  a threshold an ADMIN sets is real tenant configuration, unlike
 *  MetricDefinitionsTable's global, unscoped catalog rows. */
export interface MetricAlertRulesTable {
  id: Generated<string>;
  tenant_id: string;
  metric_key: string;
  name: string;
  comparator: 'below' | 'above';
  threshold: number;
  window_days: Generated<number>;
  severity: 'info' | 'warning' | 'critical';
  notify_roles: unknown; // JSONB string[]
  enabled: Generated<boolean>;
  last_state: Generated<'ok' | 'breach'>;
  last_evaluated_at: Date | null;
  last_fired_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MetricAlertEventsTable {
  id: Generated<string>;
  tenant_id: string;
  rule_id: string;
  metric_key: string;
  event_type: 'breach' | 'recovery';
  value: number;
  threshold: number;
  severity: string;
  notified_user_ids: unknown; // JSONB string[]
  created_at: Generated<Date>;
}

/** See migration 415_data_quality_findings.sql — cross-tenant, no RLS by
 *  design (a platform engineering surface, not tenant data). */
export interface DataQualityFindingsTable {
  id: Generated<string>;
  run_id: string;
  run_at: Generated<Date>;
  tenant_id: string | null;
  check_key: string;
  severity: 'info' | 'warning' | 'critical';
  table_name: string;
  finding_count: number;
  sample_ids: unknown; // JSONB string[]
  description: string;
  created_at: Generated<Date>;
}

export interface SealFulfillmentOrdersTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  customer_id: string;
  reference: string;
  status: Generated<string>; // draft | picking | picked | packed | dispatched | cancelled
  vehicle_id: string | null;
  carrier_note: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  packed_at: Date | null;
  dispatched_at: Date | null;
}

export interface SealFulfillmentLinesTable {
  reserved_qty: Generated<string>;
  id: Generated<string>;
  tenant_id: string;
  order_id: string;
  lot_id: string;
  requested_qty: string;
  picked_qty: Generated<string>;
  packed: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SealDispatchRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  lot_id: string;
  requested_by_org_id: string;
  qty_requested: string;
  note: string | null;
  status: Generated<string>; // PENDING | APPROVED | REJECTED
  decided_by: string | null;
  decided_at: Date | null;
  fulfillment_order_id: string | null;
  created_at: Generated<Date>;
}

export interface SealAutomationRulesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string | null;
  name: string;
  trigger_type: string; // lot_flagged | storage_expiring | examination_pending | low_stock
  threshold_value: string | null;
  action_type: string; // create_task | create_ticket
  action_assignee: string | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealAutomationRunsTable {
  id: Generated<string>;
  tenant_id: string;
  rule_id: string;
  subject_id: string;
  subject_type: string; // 'lot' | 'examination'
  status: Generated<string>; // open | resolved
  result_type: string | null;
  result_id: string | null;
  fired_at: Generated<Date>;
  resolved_at: Date | null;
}

export interface SealSensorDevicesTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  zone_id: string | null;
  location_id: string | null;
  device_id: string;
  device_type: string; // camera | occupancy_sensor | weight_sensor | door_sensor
  name: string;
  active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SealSensorReadingsTable {
  id: Generated<string>;
  tenant_id: string;
  device_id: string;
  reading_type: string; // occupancy_count | motion | weight_kg | door_state
  value: string;
  recorded_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface SealEquipmentTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string;
  equipment_type: string;
  asset_tag: string;
  name: string;
  status: Generated<string>; // operational | under_maintenance | out_of_service | retired
  condition: Generated<string>; // good | fair | poor
  last_service_date: DateOnlyNull;
  next_service_due_date: DateOnlyNull;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealEquipmentMaintenanceRecordsTable {
  id: Generated<string>;
  tenant_id: string;
  equipment_id: string;
  maintenance_type: string; // inspection | repair | service | calibration
  performed_at: DateOnlyGenerated;
  performed_by_user_id: string | null;
  description: string | null;
  cost: string | null;
  next_due_date: DateOnlyNull;
  created_at: Generated<Date>;
}

export interface SealTasksTable {
  id: Generated<string>;
  tenant_id: string;
  compartment_id: string | null;
  lot_id: string | null;
  title: string;
  status: Generated<string>; // open | in_progress | complete | blocked
  priority: Generated<string>; // low | medium | high | urgent
  assigned_to: string | null;
  due_date: DateOnlyNull;
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ChatChannelsTable {
  id: Generated<string>;
  tenant_id: string;
  type: 'channel' | 'dm' | 'group';
  name: string;
  description: string | null;
  created_by: string;
  created_at: Generated<Date>;
}

export interface ChatChannelMembersTable {
  channel_id: string;
  user_id: string;
  last_read_at: Generated<Date>;
  joined_at: Generated<Date>;
  is_favorite: Generated<boolean>;
}

export interface ChatMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  channel_id: string;
  author_id: string;
  content: string;
  created_at: Generated<Date>;
}

export interface ChatMessageReactionsTable {
  id: Generated<string>;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: Generated<Date>;
}

export interface ShipmentListenersTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  type: 'internal' | 'customer';
  user_id: string | null;
  name: string;
  role: string | null;
  channels: string; // JSONB: string[]
  created_at: Generated<Date>;
  created_by: string | null;
}

export interface CaseDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  type: DocumentType;
  filename: string;
  storage_key: string;
  status: Generated<DocumentStatus>;
  uploaded_by: string | null;
  verified_at: Date | null;
  due_date: Date | null;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface ExpensesTable {
  source_event_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  category: ExpenseCategory;
  label: string;
  amount_tzs: number;
  is_revenue: Generated<boolean>;
  is_passthrough: Generated<boolean>;
  recorded_by: string | null;
  created_at: Generated<Date>;
  /** The landed-cost card this actual belongs under, so an actual and the
   *  estimate it is compared against share one vocabulary. See CHARGE_HEADS. */
  charge_head: string | null;
  estimate_record_id: string | null;
}

export interface ChargeCodesTable {
  code: string;
  description: string;
  category: string | null;
  sort_order: Generated<number>;
}

export interface ShipmentJobChargesTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  charge_code: string;
  description: string;
  display_sequence: Generated<number>;
  invoice_type: Generated<string>;
  // Cost leg (AP)
  creditor_id: string | null;
  creditor_name: string | null;
  cost_currency: Generated<string>;
  cost_amount: Generated<number>;
  cost_exchange_rate: number | null;
  cost_local_amount: number | null;
  cost_posted: Generated<boolean>;
  cost_reference: string | null;
  cost_bill_id: string | null;
  // Sell leg (AR)
  debtor_id: string | null;
  debtor_name: string | null;
  sell_currency: Generated<string>;
  sell_amount: Generated<number>;
  sell_exchange_rate: number | null;
  sell_local_amount: number | null;
  sell_posted: Generated<boolean>;
  sell_reference: string | null;
  sell_invoice_id: string | null;
  override_comment: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FinanceExpensesTable {
  industry_key: Generated<import('@hudumika/types').FinanceIndustryKey | null>;
  industry_work_id: Generated<string | null>;
  report_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  name: string;
  amount: number;
  expense_date: DateOnlyGenerated;
  category: string;
  shipment_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  business_line_id: string | null;
  payment_mode: string | null;
  reference: string | null;
  note: string | null;
  is_revenue: Generated<boolean>;
  attachment_data: string | null;
  efd_verified: boolean | null;
  efd_verified_at: Date | null;
  efd_error: string | null;
  retirement_status: Generated<string>; // not_required | pending | retired | short | written_off
  retired_by: string | null;
  retired_at: Date | null;
  retirement_note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  // Expense claims approval (M11, migration 340) — opt-in, off unless
  // tenant_settings.finance_expenses_require_approval is set.
  status: Generated<string>; // 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
  submitted_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  rejection_reason: string | null;
}

export interface CaseMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  author_id: string;
  author_name: string;
  author_type: 'OFFICER' | 'CUSTOMER' | 'SYSTEM';
  channel: MessageChannel;
  direction: MessageDirection;
  content: string;
  created_at: Generated<Date>;
}

export interface RiskFlagsTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  type: RiskFlagType;
  severity: RiskSeverity;
  message: string;
  deadline: Date | null;
  resolved: Generated<boolean>;
  resolved_at: Date | null;
  created_at: Generated<Date>;
}

export interface NotificationsTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string | null;
  user_id: string | null;
  customer_id: string | null;
  trigger_type: string | null;
  channel: MessageChannel | null;
  recipient: string | null;
  content: string | null;
  status: Generated<string>;
  read: Generated<boolean>;
  read_at: Date | null;
  created_at: Generated<Date>;
  // In-app notification bell columns (migration 014)
  type: Generated<string>;
  title: string;
  message: string | null;
  link: string | null;
  metadata: any;
  // Workspace app context columns (migration 020)
  app: Generated<string>;         // which app generated this (default 'clearos')
  entity_type: string | null;     // 'shipment' | 'invoice' | 'employee' | 'ticket'
  entity_id: string | null;
  entity_label: string | null;    // e.g. 'CLR-2026-0001'
  // Migration 753: when a time-bound notice stops being worth announcing.
  expires_at: Date | null;
}

/** Migration 753: apps a person has muted in the bell and the header bar. */
export interface NotificationMutesTable {
  tenant_id: string;
  user_id: string;
  app: string;
  created_at: Generated<Date>;
}

export interface TenantCompaniesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  slug: string;
  plan: string;
  billing_address: string | null;
  phone: string | null;
  email: string | null;
  logo_url: string | null;
  primary_color: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AnalyticsKpisTable {
  id: Generated<string>;
  tenant_id: string;
  metric: string;
  value: number;
  period_start: DateOnly;
  period_end: DateOnly;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// Declaration Tables (TANESW Integration)
// ═══════════════════════════════════════════════════════════════

export interface DeclarationsTable {
  id: Generated<string>;
  shipment_id: string;
  tenant_id: string;
  tancis_ref: string;
  tansad_number: string | null;
  declaration_mode: string;
  tansad_form_type: string;
  clearing_office: string;
  reference_date: DateOnly;
  cl_plan: string | null;
  total_packages: number;
  package_type: string | null;
  gross_weight_kg: number;
  net_weight_kg: number;
  ucr_number: string | null;
  no_of_items: number;
  consignment_country: string;
  country_of_export: string;
  trading_country: string | null;
  country_of_destination: string;
  exporter_tin: string | null;
  exporter_name: string | null;
  exporter_address: string | null;
  importer_tin: string;
  importer_name: string;
  importer_address: string | null;
  declarant_tin: string;
  declarant_name: string;
  declarant_address: string | null;
  delivery_term: string | null;
  delivery_place: string | null;
  invoice_number: string | null;
  invoice_date: DateOnlyNull;
  total_invoice_value: number;
  invoice_currency: string;
  exchange_rate: number;
  payment_method: string | null;
  payment_bank: string | null;
  payment_bank_account: string | null;
  security_distinction_type: string | null;
  security_account_no: string | null;
  nature_of_transaction: string | null;
  freight_amount: number;
  freight_currency: string;
  insurance_amount: number;
  insurance_currency: string;
  other_charges: number;
  other_charges_currency: string;
  deductions: number;
  deductions_currency: string;
  total_customs_value: number;
  self_assessment: Generated<boolean>;
  transport_mode: string | null;
  identity_of_transport: string | null;
  nationality_of_transport: string | null;
  arrival_date: DateOnlyNull;
  crn: string | null;
  bl_number: string | null;
  vessel_name: string | null;
  portal_of_bl: string | null;
  shipment_place: string | null;
  discharge_place: string | null;
  discharge_date: DateOnlyNull;
  entry_office: string | null;
  location_of_goods: string | null;
  total_container_count: number | null;
  warehouse: string | null;
  previous_warehouse: string | null;
  period_days: number | null;
  cargo_receipt_ref: string | null;
  status: Generated<string>;
  selectivity_channel: string | null;
  declared_at: Date | null;
  assessed_at: Date | null;
  paid_at: Date | null;
  released_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeclarationItemsTable {
  id: Generated<string>;
  declaration_id: string;
  item_number: number;
  hs_code: string;
  commodity_description: string | null;
  marks_and_numbers_1: string | null;
  marks_and_numbers_2: string | null;
  country_of_origin: string;
  cpc_code: string;
  preference_ref: string | null;
  valuation_method: string | null;
  brand_name: string | null;
  purpose_of_submission: string | null;
  preceding_tansad_no: string | null;
  preceding_tansad_date: DateOnlyNull;
  preceding_item_no: number | null;
  letter_ref_no: string | null;
  vat_deferment_apply_no: string | null;
  quantity: number;
  unit_of_measure: string;
  base_of_duty: number | null;
  specific_code: string | null;
  gross_weight_kg: number;
  net_weight_kg: number;
  customs_value: number;
  statistical_value: number;
  is_vehicle: Generated<boolean>;
  drawback_specific_code: string | null;
  created_at: Generated<Date>;
}

export interface DeclarationItemModelsTable {
  id: Generated<string>;
  item_id: string;
  model_number: number;
  standard_commodity: string | null;
  model_specification: string | null;
  component: string | null;
  preceding_model_no: string | null;
  quantity: number;
  unit_of_measure: string | null;
  unit_price: number;
  invoice_price: number;
}

export interface DeclarationNoticesTable {
  id: Generated<string>;
  declaration_id: string;
  shipment_id: string;
  tenant_id: string;
  notice_type: string;
  notice_number: string;
  tancis_ref: string;
  importer_tin: string;
  notice_date: Date;
  declare_date: Date;
  total_tax_amount: number | null;
  selectivity_channel: string | null;
  bill_number: string | null;
  bill_date: DateOnlyNull;
  bill_tax_amount: number | null;
  paid_amount: number | null;
  payment_receipt: string | null;
  query_text: string | null;
  response_deadline: Date | null;
  acknowledged: Generated<boolean>;
  acknowledged_at: Date | null;
  acknowledged_by: string | null;
  created_at: Generated<Date>;
}

export interface TaxLinesTable {
  id: Generated<string>;
  notice_id: string;
  tax_type: string;
  hs_code: string | null;
  duty_rate_code: string | null;
  rate_percent: number;
  base_amount: number;
  tax_amount: number;
  mot: number | null;
}

export interface DeclarationAttachmentsTable {
  id: Generated<string>;
  declaration_id: string;
  document_no: number;
  document_type: string;
  document_description: string | null;
  filename: string | null;
  storage_key: string | null;
  item_number: number | null;
  issuing_organization: string | null;
  issue_date: DateOnlyNull;
  registration_date: DateOnlyNull;
  created_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// Demurrage Engine Tables
// ═══════════════════════════════════════════════════════════════

export interface DemurrageTariffsTable {
  id: Generated<string>;
  tenant_id: string;
  carrier_name: string;
  container_size: string;
  free_days: number;
  rate_tiers: string; // JSONB
  currency: string;
  effective_from: DateOnly;
  effective_to: DateOnlyNull;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ContainerTrackingTable {
  tariff_snapshot: Generated<Record<string, unknown> | null>;
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  container_number: string;
  container_size: string;
  seal_number: string | null;
  carrier_name: string | null;
  discharge_date: DateOnlyNull;
  gate_out_date: DateOnlyNull;
  return_date: DateOnlyNull;
  free_days: number;
  total_days: number;
  demurrage_days: number;
  demurrage_cost: number;
  demurrage_currency: string;
  status: string;
  /** Who carries the demurrage charge — see migration 175. CUSTOMER (the
   *  default) means it is recoverable and recharged on the shipment's
   *  invoice; COMPANY means we were late and absorb it as an expense. */
  liable_party: Generated<string>;
  liability_reason: string | null;
  /** Set once a recoverable charge has been billed, so it cannot be
   *  recharged twice. Absorbed charges never get one. */
  recharged_invoice_id: string | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// Quotations Tables
// ═══════════════════════════════════════════════════════════════

export interface CarriersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  mode: string;
  scac_or_iata: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  active: Generated<boolean>;
  logo_url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FreightRateCardsTable {
  id: Generated<string>;
  tenant_id: string;
  carrier_id: string;
  mode: string;
  origin_port: string;
  destination_port: string;
  cost_rate: number;
  sell_rate: number;
  currency: Generated<string>;
  valid_from: DateOnlyNull;
  valid_to: DateOnlyNull;
  notes: string | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CarrierRateContractsTable {
  id: Generated<string>;
  tenant_id: string;
  carrier_id: string;
  contract_reference: string | null;
  mode: string;
  origin_port: string;
  destination_port: string;
  buy_rate: number;
  currency: Generated<string>;
  transit_days: number | null;
  valid_from: DateOnlyNull;
  valid_to: DateOnlyNull;
  notes: string | null;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FreightBookingsTable {
  id: Generated<string>;
  tenant_id: string;
  booking_number: string;
  customer_id: string;
  carrier_id: string | null;
  rate_card_id: string | null;
  mode: string;
  origin_port: string;
  destination_port: string;
  cargo_desc: string | null;
  quantity: Generated<number>;
  requested_ship_date: DateOnlyNull;
  status: Generated<string>;
  quoted_cost: number | null;
  quoted_sell: number | null;
  currency: Generated<string>;
  vessel_name: string | null;
  voyage_number: string | null;
  carrier_booking_ref: string | null;
  bl_number: string | null;
  awb_number: string | null;
  eta: DateOnlyNull;
  converted_shipment_id: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface QuotationsTable {
  id: Generated<string>;
  tenant_id: string;
  quote_number: string;
  customer_id: string;
  title: string;
  shipment_type: string;
  goods_description: string | null;
  origin_port: string | null;
  origin_city: string | null;
  destination_port: string | null;
  destination_city: string | null;
  container_requirements: string | null; // JSONB
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  currency: string;
  valid_from: DateOnlyNull;
  valid_until: DateOnlyNull;
  status: Generated<string>;
  converted_shipment_id: string | null;
  prepared_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Migration 932 — the FinOps landed cost estimate this quotation was built from. */
  landed_cost_estimate_id: Generated<string | null>;
}

export interface QuotationLinesTable {
  id: Generated<string>;
  quotation_id: string;
  line_number: number;
  description: string;
  category: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  tax_code_id: string | null;
  tax_amount: number;
  line_total: number;
  is_optional: Generated<boolean>;
  vendor: string | null;
  notes: string | null;
  created_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// Road Consignments & Transit Tables
// ═══════════════════════════════════════════════════════════════

export interface RoadConsignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  consignment_number: string;
  shipment_id: string | null;
  customer_id: string;
  goods_description: string | null;
  weight_kg: number | null;
  volume_cbm: number | null;
  package_count: number | null;
  origin_location: string;
  destination_location: string;
  distance_km: number | null;
  estimated_transit_days: number | null;
  status: Generated<string>;
  dispatched_at: Date | null;
  delivered_at: Date | null;
  assigned_driver: string | null;
  driver_phone: string | null;
  vehicle_registration: string | null;
  trailer_registration: string | null;
  transport_cost: number | null;
  cost_currency: string;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ConsignmentTripsTable {
  id: Generated<string>;
  consignment_id: string;
  trip_number: number;
  from_location: string;
  to_location: string;
  distance_km: number | null;
  start_date: Date | null;
  end_date: Date | null;
  driver_name: string | null;
  vehicle: string | null;
  status: Generated<string>;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface BorderCrossingsTable {
  id: Generated<string>;
  /** Migration 396: real tenant_id column — previously scoped only via a
   *  subquery through consignment_id, which broke once that became optional. */
  tenant_id: string;
  consignment_id: string | null;
  trip_id: string | null;
  /** Migration 396: a real fleet trip (the `trips` table) this crossing
   *  belongs to, alongside/instead of the older consignment_id link. */
  fleet_trip_id: string | null;
  border_name: string;
  country_from: string;
  country_to: string;
  arrival_at: Date | null;
  cleared_at: Date | null;
  status: Generated<string>;
  delay_reason: string | null;
  customs_ref: string | null;
  documents_checked: Generated<boolean>;
  notes: string | null;
  created_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// Vendor Bills & Client Invoices (Ops-to-Finance)
// ═══════════════════════════════════════════════════════════════

export interface VendorBillsTable {
  id: Generated<string>;
  tenant_id: string;
  bill_number: string;
  shipment_id: string | null;
  vendor_name: string;
  total_amount: number;
  currency: string;
  status: Generated<string>;
  due_date: DateOnlyNull;
  paid_at: Date | null;
  expense_ids: string; // JSONB
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ShipmentTasksTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  title: string;
  status: string; // open | in_progress | complete | blocked
  priority: string; // low | medium | high | urgent
  assigned_to: string | null;
  due_date: DateOnlyNull;
  note: string | null;
  description: string | null;
  labels: any; // JSONB string[]
  cover_color: string | null;
  created_by: string | null;
  product_id: string | null;
  service_name: string | null;
  service_rate: number | null;
  service_currency: string | null;
  service_unit: string | null;
  closed_by: string | null;    // who signed the task off (migration 220)
  closed_at: Date | null;      // when — NULL means still open
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TaskChecklistsTable {
  id: Generated<string>;
  tenant_id: string;
  task_id: string;
  title: string;
  position: Generated<number>;
  created_at: Generated<Date>;
}

export interface TaskChecklistItemsTable {
  id: Generated<string>;
  checklist_id: string;
  task_id: string;
  title: string;
  completed: Generated<boolean>;
  completed_by: string | null;
  completed_at: Date | null;
  due_date: DateOnlyNull;
  assigned_to: string | null;
  position: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ShipmentTimeEntriesTable {
  user_id: string | null;
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  member: string;
  task_ref: string | null;
  hours: number;
  note: string | null;
  log_date: DateOnly;
  product_id: string | null;
  service_name: string | null;
  service_rate: number | null;
  service_currency: string | null;
  service_unit: string | null;
  created_at: Generated<Date>;
}

export interface TaskCommentsTable {
  id: Generated<string>;
  tenant_id: string;
  task_id: string;
  shipment_id: string;
  author_id: string;
  author_name: string;
  content: string;
  mentions: any; // JSONB — [{user_id, name}]
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ShipmentNotesTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  author_id: string;
  author_name: string;
  content: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ShipmentParticipantCustomersTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string;
  customer_id: string;
  added_by: string | null;
  wa_enabled: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface ClientInvoicesTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_number: string;
  shipment_id: string | null;
  customer_id: string;
  total_amount: number;
  tax_amount: number;
  currency: string;
  status: Generated<string>;
  due_date: DateOnlyNull;
  sent_at: Date | null;
  paid_at: Date | null;
  expense_ids: string; // JSONB
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ═══════════════════════════════════════════════════════════════
// HR Module Tables
// ═══════════════════════════════════════════════════════════════

export interface HrDepartmentsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  head_user_id: string | null;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** 930: the legal entity this department belongs to; NULL = a group-wide function. */
  entity_id: string | null;
}

export interface HrDesignationsTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  department_id: string | null;
  created_at: Generated<Date>;
}

export interface HrShiftsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: Generated<number>;
  color: Generated<string>;
  created_at: Generated<Date>;
  /** Minutes after the start before an arrival is late. */
  grace_minutes: Generated<number>;
  is_default: Generated<boolean>;
  active: Generated<boolean>;
}

export interface HrShiftAssignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  shift_id: string;
  date: string;
  created_at: Generated<Date>;
}

export interface HrAttendanceTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  date: string;
  status: Generated<string>;
  clock_in: string | null;
  clock_out: string | null;
  notes: string | null;
  recorded_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  shift_id: string | null;
  /** Derived, never typed. null means not yet computed — not zero worked. */
  worked_minutes: number | null;
  overtime_minutes: number | null;
  /** How the record came to exist: a machine, or somebody typing. */
  method: Generated<'MANUAL' | 'WEB' | 'MOBILE' | 'BIOMETRIC' | 'IMPORT'>;
}

export interface HrLeavesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  type: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string | null;
  status: Generated<string>;
  approved_by: string | null;
  approved_at: Date | null;
  /** Nullable: rows predating the ledger carry a free-text type only. */
  leave_type_id: string | null;
  /** How the approved days should be paid — sick leave is not one rate. */
  full_pay_days: string | null;
  reduced_pay_days: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrPayrollTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  period_month: number;
  period_year: number;
  basic_pay: number;
  allowances: Generated<number>;
  deductions: Generated<number>;
  status: Generated<string>;
  paid_at: Date | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrAnnouncementsTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  body: string;
  category: Generated<string>;
  audience: Generated<string>;
  author_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Leave entitlement. `cycle_months` is the field a "days per year" model does
 * not have: sick leave and maternity run on 36 months, not 12.
 */
export interface HrLeaveTypesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  days_entitled: string;
  cycle_months: Generated<number>;
  /** Days paid in full before the rate drops. null means all days are full pay. */
  full_pay_days: string | null;
  reduced_pay_pct: string | null;
  paid: Generated<boolean>;
  carry_forward_max: Generated<string>;
  requires_document: Generated<boolean>;
  applies_to: Generated<'ALL' | 'FEMALE' | 'MALE'>;
  min_service_months: Generated<number>;
  /** True where the entitlement comes from statute, not company policy. */
  statutory: Generated<boolean>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrLeaveBalancesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  leave_type_id: string;
  /** Anchored to the employment anniversary, not the calendar year. */
  cycle_start: string;
  cycle_end: string;
  entitled: Generated<string>;
  carried_forward: Generated<string>;
  /** Derived from approved requests, never typed. */
  taken: Generated<string>;
  /** Held against the balance so two pending requests cannot both be approved. */
  pending: Generated<string>;
  adjustment: Generated<string>;
  adjustment_note: string | null;
  recomputed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Overtime, as something somebody approves — hours worked are a fact, hours
 * paid at a premium are an authorisation.
 */
export interface HrOvertimeRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  date: string;
  hours: string;
  /** Derived from the calendar, not chosen — nobody picks the cheaper rate. */
  kind: Generated<'NORMAL' | 'REST_DAY' | 'PUBLIC_HOLIDAY'>;
  /** The rate that applied on the day worked. A later change must not rewrite it. */
  rate_multiplier: Generated<string>;
  /** Payroll policy version used to determine kind/rate at claim time. */
  policy_version: Generated<number>;
  reason: string | null;
  status: Generated<'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'>;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  decision_note: string | null;
  paid_in_run_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrHolidaysTable {
  id: Generated<string>;
  tenant_id: string;
  date: string;
  name: string;
  type: Generated<string>;
  /** ISO 3166-1 alpha-2. Which country's calendar this belongs to. */
  country: string | null;
  local_name: string | null;
  /** MANUAL rows are the tenant's own and are never touched by a sync. */
  source: Generated<'MANUAL' | 'SYNCED' | 'COMPUTED'>;
  category: Generated<'PUBLIC' | 'RELIGIOUS' | 'INTERNATIONAL' | 'COMPANY'>;
  /** The date follows a moon sighting and may shift by a day. */
  is_provisional: Generated<boolean>;
  /** True means "worth noting, still a working day" — not a day off. */
  is_working_day: Generated<boolean>;
  synced_at: Date | null;
  created_at: Generated<Date>;
}

export interface HrTeamsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  lead_user_id: string | null;
  created_at: Generated<Date>;
}

export interface HrTeamMembersTable {
  id: Generated<string>;
  team_id: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface HrInvitationsTable {
  id: Generated<string>;
  tenant_id: string;
  email: string;
  role: string;
  token: string;
  invited_by: string | null;
  status: Generated<string>;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface HrDeleteRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  requested_by: string | null;
  reason: string | null;
  status: Generated<string>;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Generated<Date>;
}

export interface HrLoginHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  ip: string | null;
  user_agent: string | null;
  status: Generated<string>;
  created_at: Generated<Date>;
}

export interface HrDevicesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  device_label: string;
  device_type: Generated<string>;
  user_agent: string | null;
  trusted: Generated<boolean>;
  last_used_at: Generated<Date>;
  created_at: Generated<Date>;
  revoked_at: Date | null;
  /** Real platform/architecture telemetry reported by the browser's own
   *  User-Agent Client Hints API (navigator.userAgentData) — see migration
   *  390. Null until the frontend reports it once for this session, or
   *  permanently for a browser that doesn't support Client Hints at all. */
  client_hints: Record<string, unknown> | null;
}

export interface HrActivityLogTable {
  metadata: Generated<Record<string, unknown> | null>;
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  action: string;
  module: Generated<string>;
  created_at: Generated<Date>;
}

export interface PasswordResetTokensTable {
  id: Generated<string>;
  user_id: string;
  token: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Generated<Date>;
}

export interface SalesInvoicesTable {
  source_event_id: Generated<string | null>;
  industry_work_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  invoice_number: string;
  shipment_ref: string | null;
  customer_id: string | null;
  // Real typed FK (M15, migration 326) — an invoice-to-project link is
  // always the same target, unlike tasks' polymorphic subject_type/
  // subject_id (which varies by type), so a plain FK is simpler and correct.
  project_id: string | null;
  business_line_id: string | null;
  client_name: string | null;
  client_address: string;
  bl_number: string | null;
  origin: string | null;
  destination: string | null;
  // Migration 183 dropped the 'SEA' default and made NULL a real, meaningful
  // value ("not applicable" for a non-freight invoice) — this type had been
  // left declaring the column as always a string, silently out of sync with
  // what the database has actually allowed since that migration.
  mode: Generated<string | null>;
  bill_date: DateOnlyNull;
  due_date: DateOnlyNull;
  sale_agent: string | null;
  payment_terms: string | null;
  /** ISO 4217 code the invoice is settled in — migration 179. Lines may carry
   *  a different currency (a USD freight line on a TZS invoice is normal);
   *  those convert at exchange_rate. Never infer this from line_group. */
  currency: Generated<string>;
  /** Units of the invoice currency per one unit of a foreign line currency. */
  exchange_rate: Generated<number>;
  status: Generated<string>;
  received: Generated<number>;
  version: Generated<number>;
  ref_code: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // TRA VFD fields
  tra_status: Generated<string> | null;      // 'pending' | 'submitted' | 'failed' | 'skipped'
  tra_rctnum: number | null;                 // RCTNUM / GC at time of submission
  tra_dc: number | null;                     // Daily counter at submission
  tra_znum: string | null;                   // ZNUM = YYYYMMDD
  tra_rctvnum: string | null;                // RECEIPTCODE + GC
  tra_submitted_at: Date | null;
  tra_ack_code: number | null;               // 0 = success
  tra_ack_msg: string | null;
  tra_qr_url: string | null;
  tra_total_incl: number | null;             // Tax-inclusive total submitted to TRA
  stamped_file_url: string | null;
  stamped_at: Date | null;
  /** Migration 932 — the FinOps landed cost estimate this invoice bills. */
  landed_cost_estimate_id: Generated<string | null>;
}

export interface SalesInvoiceLinesTable {
  description: Generated<string | null>;
  id: Generated<string>;
  invoice_id: string;
  name: string;
  unit: Generated<string>;
  rate: Generated<number>;
  qty: Generated<number>;
  tax_pct: Generated<number>;
  line_group: Generated<string>;
  currency: Generated<string>;
  sort_order: Generated<number>;
  /**
   * The tax *treatment*. `tax_pct` remains the rate that was actually charged;
   * this says which of the four 0% treatments it was, which is what a return
   * needs and a percentage cannot express. NULL = never recorded.
   */
  tax_code_id: string | null;
}

/**
 * Tenant-scoped tax treatments. `kind` carries the meaning, `rate` is a
 * consequence of it — see migration 180 for why a bare percentage was not
 * enough (TRA's TAXCODE 4 and 5 were unreachable by construction).
 */
export type TaxCodeKind =
  | 'STANDARD' | 'REDUCED' | 'ZERO_RATED' | 'EXEMPT' | 'REVERSE_CHARGE' | 'OUT_OF_SCOPE';

export type TaxCodeScope = 'SALES' | 'PURCHASE' | 'BOTH';

/**
 * Lens — the internal developer record. Platform-scoped on purpose: these
 * tables carry no tenant_id, because a bug in FinOps is a fact about the
 * software, not about one customer's workspace. See migration 191.
 */
export interface LensAreasTable {
  id: string;
  name: string;
  kind: Generated<'APP' | 'PLATFORM' | 'INFRA' | 'INTEGRATION'>;
  description: string | null;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
}

export interface LensCyclesTable {
  id: Generated<string>;
  name: string;
  start_date: DateOnlyNull;
  end_date: DateOnlyNull;
  status: Generated<'PLANNING' | 'ACTIVE' | 'CLOSED'>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Statutory payroll. Rates and bands are rows rather than code so that a tenant
 * can hold its own, and so the next jurisdiction is a seed rather than a branch.
 */
export interface PayrollTaxBandsTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  residency: Generated<'RESIDENT' | 'NON_RESIDENT'>;
  seq: number;
  lower_bound: string;
  /** null is the open-ended top band, never a stand-in large number. */
  upper_bound: string | null;
  rate_pct: string;
  /** Cumulative tax at the foot of the band, as published. */
  fixed_amount: Generated<string>;
  effective_from: Date;
  effective_to: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayrollContributionSchemesTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  code: string;
  name: string;
  employee_pct: Generated<string>;
  employer_pct: Generated<string>;
  calc_base: Generated<'BASIC' | 'GROSS' | 'TAXABLE'>;
  /** True for an approved retirement fund; false for health insurance. */
  reduces_tax_base: Generated<boolean>;
  /** Headcount floor before the scheme applies. 0 means always. */
  min_employees: Generated<number>;
  on_payslip: Generated<boolean>;
  active: Generated<boolean>;
  effective_from: Date;
  effective_to: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayrollComponentTypesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  direction: 'EARNING' | 'DEDUCTION';
  taxable: Generated<boolean>;
  statutory: Generated<boolean>;
  default_amount: string | null;
  frequency: Generated<'MONTHLY' | 'ANNUAL' | 'ONE_OFF'>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayrollEmployeeComponentsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  component_type_id: string;
  amount: string;
  effective_from: Date;
  effective_to: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayrollRunsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  period_year: number;
  period_month: number;
  period_start: Date;
  period_end: Date;
  jurisdiction: Generated<string>;
  status: Generated<'DRAFT' | 'CALCULATED' | 'PENDING_APPROVAL' | 'APPROVED' | 'PAID' | 'CANCELLED'>;
  /** Headcount when calculated — the levy thresholds depend on it. */
  employee_count: Generated<number>;
  total_gross: Generated<string>;
  total_net: Generated<string>;
  total_employee_deductions: Generated<string>;
  /** What employing these people costs beyond their pay — excludes income tax. */
  total_employer_cost: Generated<string>;
  /** Everything forwarded to the authorities, whoever it was withheld from. */
  total_remitted: Generated<string>;
  calculated_at: Date | null;
  calculated_by: Generated<string | null>;
  calculation_policy: Generated<unknown>;
  approved_by: string | null;
  approved_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayrollPayslipsTable {
  id: Generated<string>;
  tenant_id: string;
  run_id: string;
  user_id: string;
  residency: Generated<'RESIDENT' | 'NON_RESIDENT'>;
  basic_pay: Generated<string>;
  gross_pay: Generated<string>;
  /** The tax base after the retirement-fund deduction. */
  taxable_pay: Generated<string>;
  income_tax: Generated<string>;
  employee_contributions: Generated<string>;
  other_deductions: Generated<string>;
  total_deductions: Generated<string>;
  employer_contributions: Generated<string>;
  net_pay: Generated<string>;
  /** Every line behind the totals, so a payslip explains itself. */
  lines: Generated<unknown>;
  created_at: Generated<Date>;
}

export interface LensItemsTable {
  id: Generated<string>;
  ref: string;
  kind: 'BUG' | 'FEATURE' | 'DEBT' | 'DECISION' | 'QUESTION' | 'RISK' | 'EPIC';
  title: string;
  body: string | null;
  area_id: string | null;
  project_id: string | null;
  release_id: string | null;
  environment: Generated<string>;
  status: Generated<'OPEN' | 'IN_PROGRESS' | 'BLOCKED' | 'DONE' | 'WONTFIX'>;
  severity: Generated<'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW'>;
  priority: Generated<'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW'>;
  /** CONFIRMED means somebody ran it. SUSPECTED is a reading of the code. */
  confidence: Generated<'CONFIRMED' | 'SUSPECTED' | 'UNVERIFIED'>;
  /** The proof, not a restatement of the problem. */
  evidence: string | null;
  waiting_on: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
  reproduction_steps: string | null;
  root_cause: string | null;
  fix_summary: string | null;
  verification_evidence: string | null;
  verification_status: Generated<'UNVERIFIED' | 'VERIFIED' | 'FAILED'>;
  verified_by: string | null;
  verified_at: Date | null;
  reopen_count: Generated<number>;
  reopen_reason: string | null;
  merged_into_id: string | null;
  labels: Generated<unknown>;
  source_report_id: string | null;
  refs: Generated<unknown>;
  tags: Generated<unknown>;
  created_by: string | null;
  resolved_at: Date | null;
  resolution: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  parent_id: string | null;
  cycle_id: string | null;
}

export interface LensProjectsTable {
  id: Generated<string>;
  key: string;
  name: string;
  description: string | null;
  lead_id: string | null;
  default_area_id: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensRepositoriesTable {
  id: Generated<string>;
  provider: Generated<string>;
  external_id: string | null;
  full_name: string;
  default_branch: Generated<string>;
  webhook_id: string | null;
  clone_url: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensConnectionInstancesTable {
  id: Generated<string>;
  provider: string;
  name: string;
  site_or_org: string | null;
  auth_type: Generated<string>;
  encrypted_credential: string;
  encrypted_webhook_secret: string | null;
  key_version: Generated<string>;
  granted_scopes: Generated<unknown>;
  config: Generated<unknown>;
  status: Generated<string>;
  last_error: string | null;
  last_sync_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensProjectRepositoriesTable {
  project_id: string;
  repo_id: string;
  is_primary: Generated<boolean>;
}

export interface LensProjectConnectionsTable {
  project_id: string;
  connection_id: string;
  purpose: Generated<string>;
}

export interface LensReleasesTable {
  id: Generated<string>;
  project_id: string | null;
  version: string;
  title: string;
  description: string | null;
  status: Generated<string>;
  release_notes: string | null;
  git_tag: string | null;
  commit_sha: string | null;
  released_at: Date | null;
  released_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensReportsTable {
  id: Generated<string>;
  source_app: string;
  source_route: string | null;
  tenant_id: string | null;
  reporter_id: string;
  reporter_email: string | null;
  reporter_name: string | null;
  reporter_role: string | null;
  title: string;
  summary: string;
  steps_to_reproduce: string | null;
  expected_behavior: string | null;
  actual_behavior: string | null;
  severity: Generated<'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW'>;
  client_context: Generated<unknown>;
  attachments: Generated<unknown>;
  status: Generated<'NEW' | 'TRIAGED' | 'LINKED' | 'RESOLVED' | 'REJECTED'>;
  item_id: string | null;
  resolution_notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensSnapshotsTable {
  id: Generated<string>;
  item_id: string | null;
  repo_id: string | null;
  snapshot_type: Generated<string>;
  commit_sha: string | null;
  branch_label: string | null;
  storage_path: string;
  checksum_sha256: string;
  size_bytes: Generated<number>;
  manifest: Generated<unknown>;
  status: Generated<string>;
  reason: string | null;
  capture_tool_version: Generated<string>;
  created_by: string | null;
  error_message: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensWebhooksInboxTable {
  id: Generated<string>;
  connection_id: string | null;
  provider: string;
  event_type: string;
  delivery_id: string;
  signature: string | null;
  signature_verified: Generated<boolean>;
  payload: Generated<unknown>;
  status: Generated<string>;
  attempts: Generated<number>;
  error_message: string | null;
  processed_at: Date | null;
  created_at: Generated<Date>;
}

export interface LensOutboxEventsTable {
  id: Generated<string>;
  event_name: string;
  aggregate_type: Generated<string>;
  aggregate_id: string;
  payload: Generated<unknown>;
  correlation_id: string | null;
  causation_id: string | null;
  status: Generated<string>;
  attempts: Generated<number>;
  lease_id: string | null;
  available_at: Generated<Date>;
  error_message: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensCommentsTable {
  id: Generated<string>;
  item_id: string;
  author_id: string;
  author_name: string;
  author_email: string | null;
  body: string;
  is_internal: Generated<boolean>;
  attachments: Generated<unknown>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensItemRelationsTable {
  id: Generated<string>;
  item_id: string;
  target_item_id: string;
  relation_type: string;
  created_at: Generated<Date>;
}

export interface LensSavedFiltersTable {
  id: Generated<string>;
  user_id: string;
  name: string;
  query_params: Generated<unknown>;
  is_shared: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface LensIntegrationsTable {
  id: Generated<string>;
  provider: 'github' | 'slack' | 'jira' | 'linear' | 'circleci';
  status: Generated<'disconnected' | 'connected' | 'error'>;
  config: Generated<unknown>;
  /** Never returned by the API — endpoints report only whether one is present. */
  credential: string | null;
  webhook_secret: string | null;
  last_sync_at: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LensLinksTable {
  id: Generated<string>;
  item_id: string;
  /** 'hudumika_issue' — a same-backend link to a platform_support_tickets
   *  row (SuperAdmin's "Send to Lens"), not a third-party integration; the
   *  other five are. See migration 389. */
  provider: 'github' | 'slack' | 'jira' | 'linear' | 'circleci' | 'hudumika_issue';
  kind: string;
  external_id: string;
  url: string | null;
  title: string | null;
  /** Mirrored inward for display. Never closes a Lens item on its own. */
  external_status: string | null;
  synced_at: Date | null;
  created_at: Generated<Date>;
}

export interface LensColumnsTable {
  id: string;
  name: string;
  status: string;
  sort_order: Generated<number>;
  /** Shown, never enforced — a WIP limit is a prompt to a person. */
  wip_limit: number | null;
}

export interface LensEventsTable {
  id: Generated<string>;
  item_id: string;
  kind: string;
  detail: string | null;
  actor_id: string | null;
  actor_name: string | null;
  created_at: Generated<Date>;
}

/**
 * Whether a workspace may charge VAT in a jurisdiction. An absent row means
 * *unknown*, not *unregistered* — the two have different consequences.
 */
export interface TaxRegistrationsTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  regime: Generated<string>;
  status: 'registered' | 'not_registered' | 'pending' | 'deregistered';
  registration_number: string | null;
  basis: string | null;
  registered_from: DateOnlyNull;
  registered_to: DateOnlyNull;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Optional breakdown of a tax code into separately-named taxes. A code with no
 * component rows is a single tax at its own rate — which is every code in every
 * single-rate jurisdiction.
 */
export interface TaxCodeComponentsTable {
  id: Generated<string>;
  tax_code_id: string;
  sequence: Generated<number>;
  code: string;
  name: string;
  rate: number;
  /** NET, or NET_PLUS_PRIOR for a levy that compounds on the ones before it. */
  basis: Generated<'NET' | 'NET_PLUS_PRIOR'>;
  recoverable: Generated<boolean>;
  gl_account_code: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Reference data for onboarding a country. Never authoritative — see `as_of`. */
export interface TaxJurisdictionsTable {
  code: string;
  name: string;
  regime: Generated<string>;
  currency: string | null;
  standard_rate: number | null;
  threshold_amount: number | null;
  threshold_window_months: number | null;
  threshold_alt_amount: number | null;
  threshold_alt_window_months: number | null;
  registration_label: string | null;
  fiscalisation: string | null;
  /** True only for Tanzania — tra_* fields are EFDMS-specific. */
  uses_tra_codes: Generated<boolean>;
  as_of: DateOnly;
  source: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * A filing period, per tenant per jurisdiction.
 *
 * Closing one freezes every document dated inside it and stores the return as
 * filed. The snapshot is never recomputed — a figure that can change is not a
 * filed figure.
 */
export interface VatPeriodsTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  period_start: DateOnly;
  period_end: DateOnly;
  status: Generated<'open' | 'closed'>;
  return_snapshot: unknown | null;
  adjustment_entry_id: string | null;
  adjustment_amount: number | null;
  closed_at: Date | null;
  closed_by: string | null;
  reopened_at: Date | null;
  reopened_by: string | null;
  reopen_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TaxCodesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  kind: TaxCodeKind;
  rate: Generated<number>;
  jurisdiction: string;
  /**
   * On a SALES code: whether making this supply allows recovery of tax on its
   * costs. On a PURCHASE code: whether the tax charged is deductible.
   */
  input_tax_recoverable: Generated<boolean>;
  /** 'SALES' | 'PURCHASE' | 'BOTH' — a blocked-input code has no meaning on a sale. */
  applies_to: Generated<TaxCodeScope>;
  /** TRA EFDMS <TAXCODE> 1–5, or null where TRA has no equivalent. */
  tra_tax_code: number | null;
  /** EFDMS <VATRATE> letter for the VATTOTALS grouping (A–E), or null. */
  tra_vat_rate: string | null;
  /** Tenant-written note on which supplies belong under this treatment, and why. */
  guidance: string | null;
  is_default: Generated<boolean>;
  status: Generated<string>;
  effective_from: DateOnlyNull;
  effective_to: DateOnlyNull;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InvoicePaymentsTable {
  request_key: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  amount: number;
  method: string | null;
  payment_date: DateOnlyNull;
  note: string | null;
  reverses_payment_id: Generated<string | null>;
  reversed_at: Date | null;
  reversed_by: string | null;
  reversal_reason: string | null;
  reversal_journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface PosSaleLineReturnsTable {
  id: Generated<string>;
  tenant_id: string;
  sale_id: string;
  sale_line_id: string;
  qty: number;
  disposition: Generated<'restock' | 'damaged'>;
  refund_net: number;
  refund_tax: number;
  refund_total: number;
  reason: string;
  journal_entry_id: string | null;
  movement_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface GatewayCheckoutSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  gateway: string;
  tx_ref: string;
  amount: number;
  currency: string;
  status: Generated<'pending' | 'settled' | 'failed'>;
  provider_transaction_id: string | null;
  invoice_payment_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  settled_at: Date | null;
}

export interface InvoiceNotesTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  author_id: string;
  author_name: string;
  content: string;
  created_at: Generated<Date>;
}

export interface InvoiceTasksTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  description: string;
  assignee: string | null;
  due_date: DateOnlyNull;
  done: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface InvoiceRemindersTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  remind_date: DateOnly;
  message: string;
  done: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface InvoiceActivityLogTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  detail: string | null;
  created_at: Generated<Date>;
}

export interface BillActivityLogTable {
  id: Generated<string>;
  tenant_id: string;
  bill_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  detail: string | null;
  created_at: Generated<Date>;
}

export interface CreditNotesTable {
  id: Generated<string>;
  tenant_id: string;
  credit_note_number: string;
  original_invoice_id: string | null;
  customer_id: string | null;
  client_name: string | null;
  client_address: Generated<unknown>;
  currency: Generated<string>;
  exchange_rate: Generated<number>;
  credit_date: DateOnlyNull;
  reason: string | null;
  status: Generated<'DRAFT' | 'POSTED' | 'VOID'>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CreditNoteLinesTable {
  description: Generated<string | null>;
  id: Generated<string>;
  credit_note_id: string;
  name: string;
  unit: Generated<string>;
  rate: Generated<number>;
  qty: Generated<number>;
  tax_pct: Generated<number>;
  tax_code_id: string | null;
  line_group: Generated<string>;
  currency: Generated<string>;
  sort_order: Generated<number>;
}

export interface FixedAssetsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  category: Generated<string>;
  asset_account_code: Generated<string>;
  acquisition_date: string;
  cost: number;
  salvage_value: Generated<number>;
  useful_life_months: number;
  depreciation_method: Generated<'STRAIGHT_LINE'>;
  status: Generated<'ACTIVE' | 'DISPOSED'>;
  disposed_at: DateOnlyNull;
  disposal_proceeds: number | null;
  acquisition_journal_entry_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FixedAssetDepreciationEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  asset_id: string;
  period_date: string;
  amount: number;
  journal_entry_id: string | null;
  created_at: Generated<Date>;
}

export interface BudgetsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  fiscal_year: number;
  entity_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BudgetLinesTable {
  id: Generated<string>;
  budget_id: string;
  account_code: string;
  period_month: number;
  amount: Generated<number>;
}

export interface BankStatementsTable {
  id: Generated<string>;
  tenant_id: string;
  account_code: Generated<string>;
  bank_name: string | null;
  statement_date_from: string;
  statement_date_to: string;
  opening_balance: Generated<number>;
  closing_balance: Generated<number>;
  imported_by: string | null;
  created_at: Generated<Date>;
}

export interface BankStatementLinesTable {
  id: Generated<string>;
  bank_statement_id: string;
  txn_date: string;
  description: string | null;
  amount: number;
  matched_journal_line_id: string | null;
  matched_at: Date | null;
  matched_by: string | null;
}

export interface FxRatesTable {
  id: Generated<string>;
  rate_date: string;
  base_currency: string;
  quote_currency: string;
  rate: number;
  source: string | null;
  fetched_at: Generated<Date>;
}

export interface GlPeriodsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  period_type: Generated<'MONTH' | 'YEAR'>;
  period_start: string;
  period_end: string;
  status: Generated<'open' | 'closed'>;
  trial_balance_snapshot: Generated<unknown>;
  closing_entry_id: string | null;
  closed_at: Date | null;
  closed_by: string | null;
  reopened_at: Date | null;
  reopened_by: string | null;
  reopen_reason: string | null;
  created_at: Generated<Date>;
}

export interface ProductsTable {
  industry_key: Generated<import('@hudumika/types').FinanceIndustryKey | null>;
  industry_attributes: Generated<Record<string, string>>;
  id: string;
  tenant_id: string;
  code: string;
  name: string;
  type: Generated<string>;
  description: string | null;
  category: string | null;
  unit: Generated<string>;
  sale_price: Generated<number>;
  purchase_price: Generated<number>;
  compare_at_price: number | null;
  currency: Generated<string>;
  tax_rate: Generated<number>;
  tax_code_id: string | null;
  status: Generated<string>;
  // Retail/POS expansion (migration 547)
  image_urls: unknown | null;       // JSON array of URL strings
  brand: string | null;
  vendor_name: string | null;
  stock_quantity: number | null;
  low_stock_threshold: Generated<number>;
  track_inventory: Generated<boolean>;
  weight_kg: number | null;
  dimensions_cm: unknown | null;    // JSON {length,width,height}
  shipping_class: string | null;
  variants: unknown | null;         // JSON [{name,values}]
  meta_title: string | null;
  meta_description: string | null;
  url_handle: string | null;
  visibility: Generated<string>;
  channels: unknown | null;         // JSON string[]
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProductCategoriesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  slug: string | null;
  parent_id: string | null;
  image_url: string | null;
  description: string | null;
  is_featured: Generated<boolean>;
  status: Generated<string>;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProductReviewsTable {
  id: Generated<string>;
  tenant_id: string;
  product_id: string;
  customer_id: string | null;
  customer_name: string;
  rating: number;
  title: string | null;
  body: string | null;
  status: Generated<string>;
  reply: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PosShiftsTable {
  id: Generated<string>;
  tenant_id: string;
  opened_by: string;
  closed_by: string | null;
  status: Generated<'OPEN' | 'CLOSED'>;
  opening_float: Generated<number>;
  closing_cash: number | null;
  expected_cash: number | null;
  opened_at: Generated<Date>;
  closed_at: Date | null;
  notes: string | null;
  site_id: string | null;
}

export interface PosSalesTable {
  id: Generated<string>;
  tenant_id: string;
  shift_id: string;
  sale_number: string;
  customer_id: string | null;
  customer_name: string | null;
  status: Generated<'COMPLETED' | 'VOIDED' | 'REFUNDED' | 'POSTING_FAILED'>;
  currency: Generated<string>;
  subtotal: number;
  discount_total: Generated<number>;
  tax_total: Generated<number>;
  grand_total: number;
  amount_paid: number;
  change_due: Generated<number>;
  inventory_location_id: string | null;
  journal_entry_id: string | null;
  notes: string | null;
  sold_by: string;
  sold_at: Generated<Date>;
  created_at: Generated<Date>;
  refunded_at: Date | null;
  refunded_by: string | null;
  refund_reason: string | null;
  reversal_journal_entry_id: string | null;
  posting_error: string | null;
  posting_attempts: Generated<number>;
  last_posting_attempt_at: Date | null;
  idempotency_key: string | null;
  site_id: string | null;
  voided_at: Date | null;
  voided_by: string | null;
  void_reason: string | null;
}

export interface PosSaleLinesTable {
  id: Generated<string>;
  tenant_id: string;
  sale_id: string;
  product_id: string;
  product_code: string;
  product_name: string;
  qty: number;
  unit_price: number;
  unit_cost: Generated<number>;
  cost_total: Generated<number>;
  discount: Generated<number>;
  tax_rate: Generated<number>;
  tax_amount: Generated<number>;
  line_total: number;
  batch_no: string | null;
}

export interface PosPaymentsTable {
  id: Generated<string>;
  tenant_id: string;
  sale_id: string;
  method: 'CASH' | 'CARD' | 'MOBILE_MONEY' | 'BANK' | 'OTHER' | 'GIFT_CARD' | 'LOYALTY_POINTS';
  amount: number;
  reference: string | null;
  gift_card_id: string | null;
  loyalty_points_redeemed: string | null; // NUMERIC
  created_at: Generated<Date>;
}

export interface GiftCardsTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  customer_id: string | null;
  status: Generated<'active' | 'void'>;
  expires_at: Date | null;
  issued_by: string | null;
  created_at: Generated<Date>;
}

export interface GiftCardTransactionsTable {
  id: Generated<string>;
  tenant_id: string;
  gift_card_id: string;
  type: 'issue' | 'reload' | 'redeem' | 'refund' | 'void_writeoff';
  amount: string; // NUMERIC
  sale_id: string | null;
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface WarrantiesTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string;
  product_id: string | null;
  source_type: Generated<'pos_sale' | 'invoice' | 'manual'>;
  source_id: string | null;
  serial_number: string | null;
  warranty_start: string; // DATE
  warranty_end: string; // DATE
  terms: string | null;
  status: Generated<'active' | 'expired' | 'voided'>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface WarrantyClaimsTable {
  id: Generated<string>;
  tenant_id: string;
  warranty_id: string;
  claim_number: string;
  status: Generated<'submitted' | 'under_review' | 'approved' | 'rejected' | 'resolved'>;
  resolution_type: 'repair' | 'replace' | 'refund' | null;
  description: string;
  review_note: string | null;
  resolution_note: string | null;
  refund_amount: string | null; // NUMERIC
  refund_method: string | null;
  journal_entry_id: string | null;
  movement_id: string | null;
  created_by: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  resolved_at: Date | null;
  created_at: Generated<Date>;
}

export interface BookableResourcesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  resource_type: string | null;
  description: string | null;
  capacity: Generated<number>;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface ResourceBookingsTable {
  id: Generated<string>;
  tenant_id: string;
  resource_id: string;
  customer_id: string | null;
  booked_by: string | null;
  starts_at: Date;
  ends_at: Date;
  qty: Generated<number>;
  status: Generated<'confirmed' | 'cancelled'>;
  note: string | null;
  cancelled_by: string | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Generated<Date>;
}

export interface LoyaltyProgramsTable {
  tenant_id: string;
  enabled: Generated<boolean>;
  points_per_currency_unit: string; // NUMERIC
  redemption_value_per_point: string; // NUMERIC
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface LoyaltyTransactionsTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string;
  type: 'earn' | 'redeem' | 'adjust_add' | 'adjust_subtract' | 'void_writeoff' | 'reversal' | 'refund';
  points: string; // NUMERIC
  value: string; // NUMERIC
  sale_id: string | null;
  journal_entry_id: string | null;
  created_by: string | null;
  note: string | null;
  created_at: Generated<Date>;
}

export interface PosCashMovementsTable {
  id: Generated<string>;
  tenant_id: string;
  shift_id: string;
  direction: 'IN' | 'OUT';
  amount: number;
  reason: string;
  recorded_by: string;
  recorded_at: Generated<Date>;
}

export interface PosHeldCartsTable {
  id: Generated<string>;
  tenant_id: string;
  label: string;
  customer_id: string | null;
  inventory_location_id: string | null;
  currency: Generated<string>;
  items: unknown;
  held_by: string;
  held_at: Generated<Date>;
}

export interface PosPromotionsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  product_id: string | null;
  category: string | null;
  discount_type: 'percent' | 'amount';
  discount_value: number;
  site_id: string | null;
  starts_at: Generated<Date>;
  ends_at: Date | null;
  active: Generated<boolean>;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PosSiteProductPricesTable {
  id: Generated<string>;
  tenant_id: string;
  site_id: string;
  product_id: string;
  price: number;
  currency: string;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CustomerProductPricesTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string;
  product_id: string;
  price: Generated<number>;
  currency: Generated<string>;
  note: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SsoProvidersTable {
  id: Generated<string>;
  tenant_id: string;
  provider_type: string;
  name: string;
  config: Generated<string>;
  enabled: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SuppliersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: Generated<string>;
  tax_id: string | null;
  category: Generated<string>;
  currency: Generated<string>;
  payment_terms: Generated<string>;
  status: Generated<string>;
  bank_name: string | null;
  bank_account: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** migration 506 — canonical ORGANIZATION party (id = supplier id), set by trigger */
  party_id: string | null;
  /** Short uppercase alpha code unique per tenant (e.g. 'MSC', 'DHL') used as
   *  the supplier segment in per-supplier doc numbering. Migration 614. */
  ref_code: string | null;
}

export interface SupplierBillsTable {
  id: Generated<string>;
  tenant_id: string;
  bill_number: string;
  supplier_id: string | null;
  supplier_name: string | null;
  business_line_id: string | null;
  shipment_ref: string | null;
  po_number: string | null;
  // Real FK, additive alongside po_number (M8, migration 337) — a bill can
  // still carry a free-text PO reference with no matching record.
  po_id: string | null;
  bill_date: DateOnlyNull;
  due_date: DateOnlyNull;
  status: Generated<string>;
  currency: Generated<string>;
  /** Units of the reporting currency per one unit of `currency`. 1 = no conversion. */
  exchange_rate: Generated<number>;
  subtotal: Generated<number>;
  tax_amount: Generated<number>;
  total: Generated<number>;
  paid_amount: Generated<number>;
  credited_amount: Generated<number>;
  recurring_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // EFD/VFD Verification fields
  efd_receipt_number: string | null;         // Supplier's EFD/VFD receipt number
  efd_verified: Generated<boolean> | null;   // Whether verified against TRA portal
  efd_verified_at: Date | null;
  efd_verification_data: Record<string, any> | null; // Raw response from TRA
  // AP approval workflow (M9, migration 338) — opt-in, off unless
  // tenant_settings.ap_approval_required is set.
  approval_workflow_id: string | null;
  submitted_for_approval_at: Date | null;
  approved_by: string | null;
  approved_at: Date | null;
  rejected_by: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
}

export interface SupplierBillLinesTable {
  id: Generated<string>;
  bill_id: string;
  description: string;
  category: Generated<string>;
  qty: Generated<number>;
  unit_price: Generated<number>;
  tax_rate: Generated<number>;
  /** Decides whether the tax on this line is claimable. NULL = never recorded. */
  tax_code_id: string | null;
  // Withholding tax classification (M1, migration 331) — NULL means "not yet
  // classified," matching tax_code_id's own convention, not "not applicable."
  wht_rate_id: string | null;
  sort_order: Generated<number>;
}

export interface BillPaymentsTable {
  request_key: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  bill_id: string;
  amount: number;
  currency: Generated<string>;
  payment_date: DateOnlyNull;
  method: string | null;
  reference: string | null;
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface WhtRateReferenceTable {
  id: Generated<string>;
  jurisdiction: string;
  category: string;
  payee_type: string;
  rate_pct: string; // NUMERIC — pg returns as string
  as_of: DateOnly;
  source: string | null;
  created_at: Generated<Date>;
}

export interface WhtRatesTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  category: string;
  payee_type: string;
  rate_pct: string; // NUMERIC — pg returns as string
  trigger: Generated<string>; // 'PAYMENT' | 'ACCRUAL'
  effective_from: DateOnly;
  effective_to: DateOnlyNull;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WhtDeductionsTable {
  id: Generated<string>;
  tenant_id: string;
  bill_id: string;
  bill_payment_id: string;
  supplier_id: string | null;
  gross_amount: string; // NUMERIC
  wht_amount: string; // NUMERIC
  journal_entry_id: string | null;
  certificate_number: string | null;
  certificate_issued_at: Date | null;
  remittance_id: string | null;
  created_at: Generated<Date>;
}

export interface WhtRemittancesTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: Generated<string>;
  period_start: DateOnly;
  period_end: DateOnly;
  total_amount: string; // NUMERIC
  paid_at: Date | null;
  reference: string | null;
  status: Generated<string>; // 'PENDING' | 'PAID'
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface CitRateReferenceTable {
  id: Generated<string>;
  jurisdiction: string;
  category: string;
  rate_pct: string; // NUMERIC
  duration_years: number | null;
  as_of: DateOnly;
  source: string | null;
  created_at: Generated<Date>;
}

export interface CitRatesTable {
  id: Generated<string>;
  tenant_id: string;
  jurisdiction: string;
  category: string;
  rate_pct: string; // NUMERIC
  effective_from: DateOnly;
  effective_to: DateOnlyNull;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CitAdjustmentsTable {
  id: Generated<string>;
  tenant_id: string;
  period_start: DateOnly;
  period_end: DateOnly;
  category: string; // 'DISALLOWED_EXPENSE' | 'FINE_PENALTY' | 'EXEMPT_INCOME' | 'OTHER'
  description: string;
  amount: string; // NUMERIC, signed
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface CitReturnsTable {
  id: Generated<string>;
  tenant_id: string;
  period_start: DateOnly;
  period_end: DateOnly;
  accounting_profit: string; // NUMERIC
  book_depreciation: string; // NUMERIC
  tax_depreciation: string; // NUMERIC
  adjustments_total: string; // NUMERIC
  taxable_income: string; // NUMERIC
  rate_category: string;
  rate_pct: string; // NUMERIC
  rate_source: Generated<string>; // 'TENANT' | 'REFERENCE_DEFAULT'
  is_amt: Generated<boolean>;
  turnover: string | null; // NUMERIC
  tax_liability: string; // NUMERIC
  status: Generated<string>; // 'DRAFT' | 'ACCRUED'
  journal_entry_id: string | null;
  computed_by: string | null;
  computed_at: Generated<Date>;
  accrued_at: Date | null;
}

export interface CitInstallmentsTable {
  id: Generated<string>;
  tenant_id: string;
  cit_return_id: string | null;
  period_start: DateOnly;
  period_end: DateOnly;
  due_date: DateOnlyNull;
  amount: string; // NUMERIC
  status: Generated<string>; // 'PENDING' | 'PAID'
  paid_at: Date | null;
  reference: string | null;
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface DeferredTaxComputationsTable {
  id: Generated<string>;
  tenant_id: string;
  as_of_date: DateOnly;
  rate_pct: string; // NUMERIC
  gross_temporary_difference: string; // NUMERIC
  target_dta_balance: Generated<string>; // NUMERIC
  target_dtl_balance: Generated<string>; // NUMERIC
  prior_dta_balance: Generated<string>; // NUMERIC
  prior_dtl_balance: Generated<string>; // NUMERIC
  journal_entry_id: string | null;
  computed_by: string | null;
  computed_at: Generated<Date>;
}

export interface CustomerCreditsTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string | null;
  amount: string; // NUMERIC
  source_invoice_id: string | null;
  reason: string | null;
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  source_type: Generated<'overpayment' | 'deposit'>;
  received_via: string | null;
}

export interface CustomerCreditApplicationsTable {
  id: Generated<string>;
  tenant_id: string;
  credit_id: string;
  invoice_id: string;
  amount: string; // NUMERIC
  journal_entry_id: string | null;
  applied_by: string | null;
  applied_at: Generated<Date>;
}

export interface CustomerCreditRefundsTable {
  id: Generated<string>;
  tenant_id: string;
  credit_id: string;
  amount: string; // NUMERIC
  method: string;
  note: string | null;
  journal_entry_id: string | null;
  refunded_by: string | null;
  refunded_at: Generated<Date>;
}

export interface ApApprovalWorkflowsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  min_amount: Generated<string>; // NUMERIC
  approver_user_id: string;
  approver_backup_user_id: string | null;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FxRevaluationsTable {
  id: Generated<string>;
  tenant_id: string;
  period_date: DateOnly;
  subject_type: string; // 'AR_INVOICE' | 'AP_BILL'
  subject_id: string;
  currency: string;
  open_balance_fc: string; // NUMERIC
  comparison_rate: string; // NUMERIC
  current_rate: string; // NUMERIC
  gain_loss: string; // NUMERIC
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface DividendsTable {
  id: Generated<string>;
  tenant_id: string;
  declared_date: DateOnly;
  amount: string; // NUMERIC
  description: string | null;
  status: Generated<string>; // 'DECLARED' | 'PAID'
  journal_entry_id: string | null;
  paid_at: DateOnlyNull;
  paid_journal_entry_id: string | null;
  reference: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface RecurringInvoicesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string | null;
  customer_id: string | null;
  // Retainer billing (M16, migration 327) — a recurring invoice scoped to
  // a project, e.g. a monthly retainer. Null for every recurring invoice
  // that isn't project-tied, which is most of them.
  project_id: string | null;
  client_name: string | null;
  frequency: Generated<string>;
  currency: Generated<string>;
  amount: Generated<number>;
  tax_rate: Generated<number>;
  tax_code_id: string | null;
  description: string | null;
  payment_terms: string | null;
  next_due: DateOnlyNull;
  end_date: DateOnlyNull;
  state: Generated<string>;
  invoices_generated: Generated<number>;
  total_billed: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RecurringBillsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  business_line_id: string | null;
  frequency: Generated<string>;
  currency: Generated<string>;
  amount: Generated<number>;
  tax_rate: Generated<number>;
  tax_code_id: string | null;
  category: Generated<string>;
  description: string | null;
  payment_terms: string | null;
  next_due: DateOnlyNull;
  end_date: DateOnlyNull;
  state: Generated<string>;
  bills_generated: Generated<number>;
  total_spend: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantSettingsTable {
  id: Generated<string>;
  tenant_id: string;
  settings: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ReportDefinitionsTable {
  id: Generated<string>;
  name: string;
  app_id: string;
  metric_key: string;
  filters: Generated<Record<string, any>>;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ReportRunsTable {
  id: Generated<string>;
  report_definition_id: string | null;
  app_id: string;
  metric_key: string;
  filters: Generated<Record<string, any>>;
  status: Generated<string>;
  row_count: number | null;
  duration_ms: number | null;
  run_by: string;
  started_at: Generated<Date>;
  error: string | null;
}

export interface QueryBuilderRunsTable {
  id: Generated<string>;
  mode: string;
  table_name: string | null;
  columns: Generated<any[]> | null;
  filters: Generated<Record<string, any>> | null;
  raw_sql: string | null;
  status: Generated<string>;
  row_count: number | null;
  duration_ms: number | null;
  run_by: string;
  started_at: Generated<Date>;
  error: string | null;
}

export interface PackagesTable {
  id: Generated<string>;
  code: string;
  name: string;
  monthly_price: number;
  annual_price: number;
  max_users: number;
  price_per_seat: number | null;      // USD/user/month — NULL only for the custom-pricing (enterprise) tier
  extra_seat_price: number | null;     // USD/user/month for seats past extra_seat_threshold — NULL = no discount tier (flat price_per_seat for every seat)
  extra_seat_threshold: number | null; // seat count the discounted extra_seat_price kicks in after — NULL = no discount tier
  monthly_item_limit: number | null;  // billable items/month across the whole platform — NULL = unlimited
  trade_wizard_monthly_searches: number | null;  // Trade Compliance Wizard runs/month — NULL = unlimited
  storage_limit_bytes: string | null; // BIGINT, comes back from pg as a string — NULL = unlimited (Cloud storage quota)
  features: string[];           // JSONB — auto-parsed to a native array by the pg driver
  color: string | null;
  popular: Generated<boolean>;
  is_active: Generated<boolean>;
  sort_order: Generated<number>;
  // Migration 489 — platform-billed AI usage allowance per calendar month
  // (apps/api/src/lib/ai-credits.ts computes the live balance from this
  // minus agent_credit_ledger's debits; 0 = no platform-AI allowance for
  // this tier) and whether this tier may override with its own key at all.
  monthly_ai_credits: Generated<number>;
  byok_ai_allowed: Generated<boolean>;
  // Migration 635 — commercial plan Phase 1
  currency: Generated<string>;
  included_seats: number | null;
  max_locations: number | null;
  price_flat_monthly: number | null;
  price_flat_annual: number | null;
  // Migration 637 — Phase 3 ESB metering default
  esb_metered_default: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Purchasable independent of which base package a tenant is on
 *  (376_package_addons.sql) — Onsite's real home now, instead of being a
 *  fourth competing base package. */
export interface PackageAddonsTable {
  id: Generated<string>;
  code: string;
  name: string;
  description: Generated<string>;
  feature_key: string;
  monthly_price: number;
  annual_price: number;
  color: string | null;
  is_active: Generated<boolean>;
  sort_order: Generated<number>;
  /** migration 504 — extra Cloud quota granted per unit; null = not a storage add-on */
  storage_bytes: number | null;
  /** migration 1042 — price in a plan's own currency; monthly_price/annual_price are US dollars */
  local_prices: Generated<Record<string, { monthly: number; annual: number }>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** A tenant's own add-on purchases/grants — checked in
 *  middleware/entitlement.ts alongside package_features. */
export interface TenantAddonsTable {
  id: Generated<string>;
  tenant_id: string;
  addon_code: string;
  status: Generated<string>; // 'active' | 'cancelled'
  quantity: Generated<number>; // migration 504
  complimentary: Generated<boolean>; // migration 1042: granted free, never invoiced
  started_at: Generated<Date>;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantPlanChangesTable {
  id: Generated<string>;
  tenant_id: string;
  from_plan: string;
  to_plan: string;
  from_cycle: string | null;
  to_cycle: string | null;
  effective_at: Generated<Date>;
  reason: string | null;
  initiated_by: string | null;
  proration_amount: number | null;
  proration_currency: string | null;
  created_at: Generated<Date>;
}

// External Services Balance (ESB) — Phase 2 commercial plan
export interface EsbWalletsTable {
  id: Generated<string>;
  tenant_id: string;
  currency: Generated<string>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
}

export type EsbPostingType = 'top_up' | 'reserve' | 'capture' | 'release' | 'refund';

export type EsbCheckoutStatus = 'pending' | 'completed' | 'expired' | 'failed';

export interface EsbCheckoutRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  wallet_id: string;
  tx_ref: string;
  amount: number;
  currency: Generated<string>;
  status: Generated<EsbCheckoutStatus>;
  initiated_by: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export interface EsbPostingsTable {
  id: Generated<string>;
  tenant_id: string;
  wallet_id: string;
  posting_type: EsbPostingType;
  amount: number;
  currency: Generated<string>;
  reservation_id: string | null;
  service_kind: string | null;
  service_ref: string | null;
  supplier_amount: number | null;
  supplier_currency: string | null;
  gateway_provider: string | null;
  gateway_tx_ref: string | null;
  gateway_tx_id: string | null;
  refund_operation_id: string | null;
  description: string | null;
  initiated_by: string | null;
  created_at: Generated<Date>;
}

export type EsbOperationStatus = 'quote' | 'reserved' | 'dispatched' | 'captured' | 'released' | 'failed' | 'reconciling';

export interface EsbOperationsTable {
  id: Generated<string>;
  tenant_id: string;
  wallet_id: string;
  service_kind: string;
  status: Generated<EsbOperationStatus>;
  quoted_amount: number;
  actual_amount: number | null;
  supplier_amount: number | null;
  supplier_currency: string | null;
  provider_detail: Generated<Record<string, unknown>>;
  reserve_posting_id: string | null;
  capture_posting_id: string | null;
  release_posting_id: string | null;
  initiated_by: string | null;
  source_app: string | null;
  source_ref: string | null;
  created_at: Generated<Date>;
  settled_at: Date | null;
}

// Phase 3: Provider ownership and metering
export interface TenantServiceConfigTable {
  id: Generated<string>;
  tenant_id: string;
  service_kind: string;
  credential_owner: 'tenant' | 'platform' | 'hybrid';
  esb_metered: Generated<boolean>;
  rate_override: number | null;
  is_enabled: Generated<boolean>;
  notes: string | null;
  updated_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface ProviderRatesTable {
  id: Generated<string>;
  service_kind: string;
  provider: string;
  unit_label: string;
  rate_tzs: number;
  supplier_rate: number | null;
  supplier_currency: string | null;
  is_active: Generated<boolean>;
  is_published: Generated<boolean>;
  effective_from: Generated<Date>;
  effective_until: Date | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface OnboardingJourneysTable {
  id: Generated<string>;
  industry_key: string;
  label: string;
  description: string | null;
  featured_apps: Generated<string[]>;
  seed_workflows: Generated<any[]>;
  checkpoint_keys: Generated<string[]>;
  import_templates: Generated<any[]>;
  sort_order: Generated<number>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantActivationCheckpointsTable {
  id: Generated<string>;
  tenant_id: string;
  checkpoint_key: string;
  completed_at: Generated<Date>;
  completed_by: string | null;
  context: Record<string, any> | null;
  created_at: Generated<Date>;
}

export interface ImplementationEngagementsTable {
  id: Generated<string>;
  tenant_id: string;
  engagement_type: Generated<string>;
  status: Generated<string>;
  scope_summary: string | null;
  scope_details: Generated<Record<string, any>>;
  deal_id: string | null;
  project_id: string | null;
  quoted_hours: number | null;
  quoted_amount: number | null;
  actual_hours: Generated<number>;
  currency: Generated<string>;
  consent_at: Date | null;
  consent_by: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  delivered_by: string | null;
  invoice_id: string | null;
  notes: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SupportTimeEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  category: Generated<string>;
  duration_minutes: number;
  summary: string;
  agent_user_id: string | null;
  agent_name: string | null;
  loaded_cost_per_hour: number | null;
  ticket_ref: string | null;
  engagement_id: string | null;
  recorded_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface SupportCostConfigTable {
  id: Generated<string>;
  category: string;
  loaded_cost_per_hour: number;
  currency: Generated<string>;
  description: string | null;
  updated_at: Generated<Date>;
}

export interface TenantFeatureFlagsTable {
  id: Generated<string>;
  tenant_id: string;
  flag_key: string;
  enabled: Generated<boolean>;
  config: Generated<Record<string, any>>;
  set_by: string | null;
  reason: string | null;
  expires_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantUsageCountersTable {
  tenant_id: string;
  period: string;   // 'YYYY-MM'
  count: Generated<number>;
  updated_at: Generated<Date>;
}

export interface PackageAppQuotasTable {
  package_code: string;
  app_id: string;
  monthly_limit: number;
  updated_at: Generated<Date>;
}

export interface TenantFinanceCapabilitiesTable {
  tenant_id: string;
  capability_key: string;
  enabled: Generated<boolean>;
  enabled_by: string | null;
  enabled_at: Date | null;
  updated_at: Generated<Date>;
}

export interface TenantFinanceProfilesTable {
  tenant_id: string;
  industries: Generated<unknown>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface FinanceBusinessLinesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  description: string | null;
  active: Generated<boolean>;
  entity_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantAppUsageCountersTable {
  tenant_id: string;
  app_id: string;
  period: string;   // 'YYYY-MM'
  count: Generated<number>;
  updated_at: Generated<Date>;
}

export interface TaskListsTable {
  id: string;
  tenant_id: string;
  user_id: string;
  name: string;
  color: string;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
}

export interface TasksTable {
  id: string;
  tenant_id: string;
  user_id: string;
  list_id: string;
  title: string;
  notes: string | null;
  // Plain 'YYYY-MM-DD' in, Date out — never passed through JS Date parsing on
  // the way in, so there's no local-vs-UTC day-shift risk (see date-picker.tsx's
  // parseDateOnly/toDateOnlyString for the same concern on the frontend).
  due: DateOnlyNull;
  // Optional companion to `due` — plain 'HH:MM:SS' in and out, same
  // never-touches-JS-Date reasoning as `due` itself.
  due_time: string | null;
  // Real start date (migration 321) — needed for a Gantt bar to have a real
  // span instead of a single due-date point.
  start_date: DateOnlyNull;
  // Recurring tasks (M18, migration 328) — set together: a rule means this
  // task is the recurrence anchor, next_due is when the daily job next
  // clones it. Null on every plain, non-recurring task (almost all of them)
  // and on every clone the job itself creates.
  recurrence_rule: Record<string, unknown> | null; // JSONB — {freq:'daily'|'weekly'|'monthly', interval:number}
  recurrence_next_due: DateOnlyNull;
  starred: Generated<boolean>;
  someday: Generated<boolean>;
  status: Generated<string>;
  tags: string[]; // JSONB — auto-parsed to a native array by the pg driver
  completed: Generated<boolean>;
  completed_at: ColumnType<Date | null, string | null, string | null>;
  deleted_at: ColumnType<Date | null, string | null, string | null>;
  sort_order: Generated<number>;
  // A colleague tagged via EntityPicker (migration 283) — not resolved from
  // any org-chart, which this platform doesn't reliably have (see
  // migration 276_petti_workflows.sql). Null = unassigned; the owner
  // (user_id) always retains full control regardless of who it's assigned to.
  assignee_id: string | null;
  // Real reminder — mirrors notes' reminder_at/reminder_notified_at pair
  // (265_notes_app.sql/282_notes_enterprise.sql) exactly; see
  // jobs/task-reminder.job.ts for the fire-once-then-guard logic.
  reminder_at: ColumnType<Date | null, string | null, string | null>;
  reminder_notified_at: ColumnType<Date | null, string | null, string | null>;
  // 'low' | 'medium' | 'high' | 'urgent' (migration 307) — was displayed in
  // the UI (badges/filters/Kanban columns) long before it had a real column;
  // see TaskTimeEntriesTable below for the timer's identical history.
  priority: Generated<string>;
  // Projects/Milestones (migration 308, tasks.advanced-gated) — null on
  // every plain personal task, exactly as before this migration.
  project_id: string | null;
  milestone_id: string | null;
  is_private: Generated<boolean>;
  // Billable/hourly rate (migration 310, tasks.advanced).
  is_billable: Generated<boolean>;
  hourly_rate: string | null; // NUMERIC — pg returns as string
  // "Related To" polymorphic link (migration 311, tasks.advanced) — same
  // subject_type/subject_id convention as notes.subject_type etc.
  subject_type: string | null;
  subject_id: string | null;
  // Real cross-app meeting linking (369_meeting_link_everywhere.sql) — same
  // shape as calendar_events' own meeting_url/meeting_settings. Null unless
  // this task actually has a video call attached.
  meeting_url: string | null;
  meeting_settings: Generated<any>; // JSONB
  bliss_meeting_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Real activity feed (migration 310, tasks.advanced) — distinct from
 *  todo_comments; the old "Comments & Activity" tab only ever rendered
 *  comments despite the label. */
export interface TaskActivityLogTable {
  id: string;
  tenant_id: string;
  task_id: string;
  actor_id: string;
  action: string;
  detail: Record<string, unknown>; // JSONB
  created_at: Generated<Date>;
}

/** A shared, tenant-wide project (migration 308) — unlike task_lists (a
 *  personal, single-owner grouping), this is a real multi-person container
 *  with its own roster (ProjectMembersTable) and milestones. Part of the
 *  standalone Projects app's 'projects' (HuduPlus+) entitlement. */
export interface ProjectsTable {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  color: Generated<string>;
  status: Generated<string>; // 'not_started' | 'in_progress' | 'on_hold' | 'cancelled' | 'finished' (migration 314)
  owner_id: string;
  start_date: DateOnlyNull;
  target_date: DateOnlyNull;
  // Enterprise fields (migration 314).
  ref: string | null; // e.g. 'PRJ-0001', via getNextDocNumber
  customer_id: string | null;
  billing_type: Generated<string>; // 'fixed' | 'hourly'
  total_rate: string | null; // NUMERIC — pg returns as string
  currency: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // Fixed-rate double-billing guard (M15, migration 326) — a flat-rate
  // project has no per-row source to stamp like the hourly path's
  // task_time_entries.invoice_id, so this timestamp is the guard instead.
  invoiced_at: ColumnType<Date | null, string | null, string | null>;
  // Project OS Core & Governance (migration 448)
  portfolio_id: string | null;
  program_id: string | null;
  industry: Generated<string>;
  project_type: string | null;
  health_status: Generated<string>;
  progress_pct: Generated<number>;
  contract_value: Generated<number>;
  baseline_budget: Generated<number>;
  current_budget: Generated<number>;
  actual_cost: Generated<number>;
  earned_value: Generated<number>;
  planned_value: Generated<number>;
  custom_fields: Generated<Record<string, any>>;
  location_address: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface ProjectMembersTable {
  id: string;
  tenant_id: string;
  project_id: string;
  user_id: string;
  role: Generated<string>; // 'owner' | 'member' | 'viewer'
  added_at: Generated<Date>;
}

/** Multi-person roster on top of the single `tasks.assignee_id` (migration
 *  309, tasks.advanced) — the plural Assignees/Followers pickers. */
export interface TaskCollaboratorsTable {
  id: string;
  tenant_id: string;
  task_id: string;
  user_id: string;
  kind: string; // 'assignee' | 'follower'
  added_at: Generated<Date>;
}

export interface TaskDependenciesTable {
  id: string;
  tenant_id: string;
  task_id: string;
  depends_on_task_id: string;
  created_at: Generated<Date>;
}

export interface ProjectDiscussionsTable {
  id: string;
  tenant_id: string;
  project_id: string;
  author_id: string;
  content: string;
  mentions: Array<{ user_id: string; name: string }>; // JSONB
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectPinsTable {
  id: string;
  tenant_id: string;
  project_id: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface ProjectBookmarksTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface StoreInstalledAppsTable {
  id: string;
  tenant_id: string;
  app_id: string;
  installed_by: string | null;
  installed_at: Generated<Date>;
  version_id: string | null;
  status: Generated<'installed' | 'configured' | 'active' | 'disabled' | 'uninstalled'>;
  config: Generated<any>;
  activated_at: Date | null;
  disabled_at: Date | null;
  uninstalled_at: Date | null;
}

export interface MarketplaceAppVersionsTable {
  id: Generated<string>;
  app_id: string;
  version: string;
  manifest: Generated<any>;
  status: Generated<'draft' | 'pending_review' | 'approved' | 'rejected' | 'deprecated'>;
  submitted_by: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  rejection_reason: string | null;
  created_at: Generated<Date>;
}

export interface StoreAppLifecycleEventsTable {
  id: Generated<string>;
  tenant_id: string;
  app_id: string;
  version_id: string | null;
  from_status: string | null;
  to_status: string;
  actor_id: string | null;
  reason: string | null;
  created_at: Generated<Date>;
}

export interface ProjectTemplatesTable {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  color: string | null;
  billing_type: string | null;
  snapshot: Record<string, unknown>; // JSONB — { milestones: [...], tasks: [...] }
  created_by: string;
  created_at: Generated<Date>;
}

export interface ProjectActivityLogTable {
  id: string;
  tenant_id: string;
  project_id: string;
  actor_id: string;
  action: string;
  detail: Record<string, unknown>; // JSONB
  created_at: Generated<Date>;
}

export interface MilestonesTable {
  id: string;
  tenant_id: string;
  project_id: string;
  name: string;
  description: string | null;
  due_date: DateOnlyNull;
  status: Generated<string>; // 'upcoming' | 'in_progress' | 'completed'
  sort_order: Generated<number>;
  created_at: Generated<Date>;
}

/** Real Contracts (migration 316) — a hardcoded-sample version existed once
 *  (073_contracts.sql), was dropped for having no real backend at all
 *  (075_drop_contracts.sql), and was rebuilt here for real, this time with
 *  a real PDF and (once wired) real e-signature via sign_envelopes. */
export interface ContractsTable {
  id: string;
  tenant_id: string;
  ref: string | null;
  customer_id: string;
  project_id: string | null;
  subject: string;
  value: string | null; // NUMERIC — pg returns as string
  currency: Generated<string>;
  type: string | null;
  start_date: DateOnlyNull;
  end_date: DateOnlyNull;
  description: string | null;
  content: string | null; // the actual contract body/terms text (migration 317)
  status: Generated<string>; // 'draft' | 'active' | 'void'
  sign_envelope_id: string | null;
  owner_id: string;
  deleted_at: ColumnType<Date | null, string | null, string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ContractRenewalsTable {
  id: string;
  tenant_id: string;
  contract_id: string;
  actor_id: string;
  previous_end_date: DateOnlyNull;
  new_end_date: DateOnlyNull;
  note: string | null;
  created_at: Generated<Date>;
}

export interface ContractCommentsTable {
  id: string;
  tenant_id: string;
  contract_id: string;
  author_id: string;
  content: string;
  created_at: Generated<Date>;
}

/** Real start/stop time entries (migration 307) — TaskTimerWidget in
 *  TasksApp.tsx already rendered a stopwatch off client-only state that
 *  reset on every reload; this is what actually persists it. At most one
 *  open (ended_at null) row per task, enforced by a partial unique index. */
export interface TaskTimeEntriesTable {
  id: string;
  tenant_id: string;
  task_id: string;
  user_id: string;
  started_at: ColumnType<Date, string, string>;
  ended_at: ColumnType<Date | null, string | null, string | null>;
  duration_minutes: number | null;
  created_at: Generated<Date>;
  // Real-billing double-billing guard (M15, migration 326) — stamped when
  // this entry is invoiced, mirroring vehicle_expenses.invoice_id.
  invoice_id: string | null;
}

export interface TaskSubtasksTable {
  id: string;
  /** Backfilled from the parent task in 285_tasks_calendar_rls.sql — every
   *  other RLS'd table in this platform has its own tenant_id column. */
  tenant_id: string;
  task_id: string;
  title: string;
  completed: Generated<boolean>;
  sort_order: Generated<number>;
}

export interface TodoCommentsTable {
  id: Generated<string>;
  tenant_id: string;
  task_id: string;
  author_id: string;
  content: string;
  mentions: Array<{ user_id: string; name: string }>; // JSONB
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TaskListSharesTable {
  id: string;
  tenant_id: string;
  list_id: string;
  user_id: string;
  role: string; // 'viewer' | 'editor'
  shared_by: string;
  created_at: Generated<Date>;
}

export interface CalendarEventsTable {
  id: string;
  tenant_id: string;
  user_id: string;
  title: string;
  // Full UTC ISO string in (frontend converts local wall-clock -> UTC before
  // sending), Date out — see calendarStore.ts's localToUTCISO/utcISOToLocal.
  start_at: ColumnType<Date, string, string>;
  end_at: ColumnType<Date, string, string>;
  description: string | null;
  location: string | null;
  category: Generated<string>;
  /** [{userId, email, name, status: 'pending'|'accepted'|'declined'}] —
   *  reshaped from a plain string[] of emails in 286_calendar_v2.sql. */
  guests: any; // JSONB
  all_day: Generated<boolean>;
  /** Overrides the category color when set (286_calendar_v2.sql). */
  color: string | null;
  /** {freq, interval, byWeekday?, until?, count?} or null — see
   *  services/calendar-recurrence.service.ts for the expansion logic. */
  recurrence: any; // JSONB
  reminder_offsets: number[]; // native int[]
  /** IANA zone name, e.g. 'Africa/Dar_es_Salaam' — set only when the event
   *  was created/edited with an explicit timezone rather than the browser's
   *  own (287_calendar_v3.sql). */
  timezone: string | null;
  /** Set when this event is a booking made through one of this user's own
   *  booking_pages (287_calendar_v3.sql). */
  booking_page_id: string | null;
  /** 'google' | 'outlook' | null — set when this event is a read-only
   *  mirror pulled in by calendar-external-sync.job.ts (287_calendar_v3.sql).
   *  external_id is that provider's own event id, used to upsert rather
   *  than duplicate on every sync pass. */
  external_source: string | null;
  external_id: string | null;
  /** A real, joinable Jitsi Meet room URL (https://meet.jit.si/<id>), or
   *  null when no video call was added (343_calendar_video_meeting.sql). */
  meeting_url: string | null;
  /** {startWithVideoMuted?, startWithAudioMuted?} — applied as Jitsi's own
   *  documented URL hash config at join time, never stored in meeting_url
   *  itself so the shareable room link stays stable regardless of who last
   *  changed these (343_calendar_video_meeting.sql). */
  meeting_settings: any; // JSONB
  /** Set when meeting_url is a real Bliss meeting (not the Jitsi fallback) —
   *  the machine-readable FK half (369_meeting_link_everywhere.sql), null
   *  for a Jitsi link since there's no bliss_meetings row to point at. */
  bliss_meeting_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** A public scheduling link (287_calendar_v3.sql) — booking creates a real
 *  calendar_events row (booking_page_id set, the booker as a guest with
 *  userId null) rather than a separate bookings table. */
export interface BookingPagesTable {
  id: string;
  tenant_id: string;
  user_id: string;
  slug: string;
  title: string;
  description: string | null;
  duration_minutes: Generated<number>;
  buffer_minutes: Generated<number>;
  working_days: number[]; // native int[], 0=Sun..6=Sat
  working_start_time: Generated<string>;
  working_end_time: Generated<string>;
  timezone: Generated<string>;
  booking_window_days: Generated<number>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One user's connection to an external calendar provider
 *  (287_calendar_v3.sql) — the OAuth app registration itself
 *  (client_id/client_secret) lives on tenant_settings.settings.calendarSync,
 *  same split as mail-oauth's own email client_id/secret. */
export interface CalendarSyncConnectionsTable {
  id: string;
  tenant_id: string;
  user_id: string;
  provider: string; // 'google' | 'outlook'
  access_token: string | null;  // encrypted (onsite-secrets.service.ts's encryptSecret)
  refresh_token: string | null; // encrypted
  token_expires_at: ColumnType<Date, string, string> | null;
  status: Generated<string>; // 'disconnected' | 'authorized' | 'error'
  last_synced_at: ColumnType<Date, string, string> | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── SMS app (288_sms_app.sql) ──────────────────────────────────────────
export interface SmsGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SmsGroupMembersTable {
  id: Generated<string>;
  tenant_id: string;
  group_id: string;
  phone: string;
  name: string | null;
  contact_id: string | null;
  contact_source: string | null; // 'contact' | 'lead' | 'customer' | 'user' | null
  created_at: Generated<Date>;
}

export interface SmsTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  body: string;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SmsCampaignsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  body: string;
  template_id: string | null;
  group_id: string | null;
  status: Generated<string>; // 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled'
  scheduled_at: ColumnType<Date, string, string> | null;
  sent_at: ColumnType<Date, string, string> | null;
  total_recipients: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SmsMessagesTable {
  /** The request that wrote this row (migration 939); NULL for jobs. */
  request_id: string | null;
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  to_number: string;
  body: string;
  status: Generated<string>; // 'queued' | 'processing' | 'sent' | 'delivered' | 'failed' | 'undelivered'
  provider: string | null;
  provider_message_id: string | null;
  gateway_id: ColumnType<string | null, string | null | undefined, string | null>;
  error: string | null;
  segments: Generated<number>;
  source_app: string;
  campaign_id: string | null;
  template_id: string | null;
  contact_name: string | null;
  attempts: Generated<number>;
  processing_at: ColumnType<Date | null, string | null | undefined, string | null>;
  sent_at: ColumnType<Date, string, string> | null;
  delivered_at: ColumnType<Date, string, string> | null;
  created_at: Generated<Date>;
}

// ── SMS gateways, sender IDs, opt-outs, inbound (289_sms_gateways_and_compliance.sql) ──
export interface SmsGatewaysTable {
  id: Generated<string>;
  tenant_id: string;
  provider: string; // 'africas_talking' | 'twilio' | 'nexmo' | 'bongolive'
  label: string;
  credentials: string; // encrypted JSON blob (encryptJson/decryptJson)
  sender_id: string | null;
  priority: Generated<number>;
  active: Generated<boolean>;
  last_used_at: ColumnType<Date, string, string> | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SmsSenderIdsTable {
  id: Generated<string>;
  tenant_id: string;
  gateway_id: string;
  sender_id: string;
  label: string | null;
  is_default: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SmsOptOutsTable {
  id: Generated<string>;
  tenant_id: string;
  phone: string;
  phone_normalized: string | null;
  reason: Generated<string>; // 'stop_keyword' | 'manual'
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SmsInboundMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  gateway_id: string | null;
  from_number: string;
  body: string;
  matched_keyword: string | null;
  provider_message_id: string | null;
  created_at: Generated<Date>;
}

/** A single-occurrence exception to a recurring event — skip it, or
 *  override its time/title/description/location (286_calendar_v2.sql). */
export interface CalendarEventOverridesTable {
  id: string;
  tenant_id: string;
  event_id: string;
  occurrence_date: DateOnly;
  is_cancelled: Generated<boolean>;
  title: string | null;
  start_at: ColumnType<Date, string, string> | null;
  end_at: ColumnType<Date, string, string> | null;
  description: string | null;
  location: string | null;
  created_at: Generated<Date>;
}

/** Guards the reminder job against re-notifying the same occurrence twice
 *  (286_calendar_v2.sql) — see notes-reminder.job.ts for the equivalent on
 *  a non-recurring record. */
export interface CalendarEventReminderSendsTable {
  event_id: string;
  occurrence_start: ColumnType<Date, string, string>;
  offset_minutes: number;
  tenant_id: string;
  sent_at: Generated<Date>;
}

export interface UserAppSettingsTable {
  user_id: string;
  tenant_id: string;
  calendar_default_view: Generated<string>;
  week_starts_monday: Generated<boolean>;
  tasks_default_view: Generated<string>;
  updated_at: Generated<Date>;
}

export interface ApiKeysTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes: string[];           // JSONB — auto-parsed to a native array by the pg driver
  acting_role: string;
  created_by: string | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  /** When the key stops working; NULL means never (migration 212). */
  expires_at: Date | null;
  /** Safe methods only (GET/HEAD/OPTIONS) when true (migration 212). */
  read_only: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface PlatformBrandingAssetsTable {
  app_id: string;
  mime: string;
  data: Buffer;
  version: string;
  updated_at: Generated<Date>;
}

/** Migration 938: workspace logos as bytes (lib/tenant-logos.ts). */
export interface TenantLogoAssetsTable {
  tenant_id: string;
  slot: string;
  mime: string;
  data: Buffer;
  version: string;
  updated_at: Generated<Date>;
}

export interface DeadLetterActionsTable {
  id: Generated<string>;
  queue: 'email' | 'studio' | 'zentra' | 'lens' | 'durable_job' | 'accounting';
  item_id: string;
  tenant_id: string | null;
  action: 'replay' | 'discard';
  reason: string | null;
  last_error: string | null;
  actor_user_id: string | null;
  created_at: Generated<Date>;
}

export interface HttpIdempotencyKeysTable {
  id: Generated<string>;
  tenant_id: string;
  actor: string;
  idem_key: string;
  request_hash: string;
  state: Generated<'in_flight' | 'done'>;
  response_status: number | null;
  content_type: string | null;
  response_body: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export interface ApiUsageEventsTable {
  id: Generated<string>;
  tenant_id: string;
  api_key_id: string | null;
  method: string;
  path: string;
  status_code: number;
  duration_ms: number;
  created_at: Generated<Date>;
}

export interface PackageFeaturesTable {
  package_code: string;
  feature_key: string;
  created_at: Generated<Date>;
}

export interface AppStatusTable {
  app_id: string;
  status: Generated<string>;
  message: string | null;
  is_beta: Generated<boolean>;
  commercially_available: Generated<boolean>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

/** Migration 682 — platform-global catalog of independently-subscribable
 *  commercial products. Generalizes app_status's status/is_beta into the
 *  fuller readiness lifecycle a product moves through before it's sellable.
 *  No tenant_id — same shape as packages/app_status, read via dbPlatform. */
export interface CommercialProductsTable {
  id: Generated<string>;
  product_key: string;
  name: string;
  description: string | null;
  standalone_purchasable: Generated<boolean>;
  readiness_state: Generated<'internal' | 'pilot' | 'sellable' | 'limited_availability' | 'general_availability' | 'suspended' | 'retired'>;
  default_billing_method: Generated<'flat_tier' | 'usage_metered' | 'hybrid'>;
  /** Migration 690 — the package carrying this product's standard sellable
   *  price, so a client can discover what to pass as package_code to
   *  POST /v1/billing/products/:key/subscribe without hardcoding naming
   *  conventions. Null for usage-metered products with no flat tier. */
  default_package_code: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 683 — one row per tenant per subscribed commercial product.
 *  Generalizes tenants.plan (a single string) into N independent,
 *  separately-billed, separately-cancellable subscriptions. The
 *  hudumika_business row is kept write-through in sync with tenants.plan —
 *  every existing reader of that column keeps working unmodified. */
export interface TenantProductSubscriptionsTable {
  id: Generated<string>;
  tenant_id: string;
  commercial_product_id: string;
  package_code: string | null;
  status: Generated<'active' | 'trial' | 'grace' | 'suspended' | 'cancelled' | 'scheduled_cancellation' | 'expired'>;
  started_at: Generated<Date>;
  cancel_at: Date | null;
  cancelled_at: Date | null;
  price_snapshot: string | null; // JSONB — auto-parsed to native by the pg driver when selected
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PlatformTransactionsTable {
  id: Generated<string>;
  tenant_id: string;
  package_code: string;
  billing_cycle: string;
  amount: number;
  currency: Generated<string>;
  method: string;
  status: Generated<string>;
  tx_ref: string;
  payer_name: string | null;
  card_last4: string | null;
  mobile_number: string | null;
  created_at: Generated<Date>;
}

/** Platform-level audit trail. Deliberately cross-tenant; SUPER_ADMIN only. */
export interface PlatformActivityLogTable {
  id: Generated<string>;
  actor_user_id: string | null;
  // Snapshots, not joins: an audit trail that resolves names by join stops
  // being able to say who did something once that user is deleted.
  actor_name: string;
  action: string;
  category: 'company' | 'user' | 'billing' | 'system';
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  /** The company an action was *about* — null for platform-wide actions. */
  tenant_id: string | null;
  metadata: Generated<unknown>;
  created_at: Generated<Date>;
}

export interface PlatformDomainsTable {
  id: Generated<string>;
  tenant_id: string;
  domain: string;
  verification_token: string;
  status: Generated<'pending' | 'active' | 'failed'>;
  // Set only by a probe that actually succeeded, never on create.
  dns_verified_at: Date | null;
  ssl_verified_at: Date | null;
  ssl_expires_at: Date | null;
  last_checked_at: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TrackingSnapshotsTable {
  source: Generated<string>;
  provider: Generated<string | null>;
  fetched_at: Generated<Date | null>;
  share_expires_at: Generated<Date | null>;
  share_revoked: Generated<boolean>;
  id: Generated<string>;
  tenant_id: string;
  shipment_id: string | null;
  tracking_type: string;        // 'AWB' | 'BL'
  tracking_number: string;
  carrier: string | null;
  origin_name: string | null;
  origin_code: string | null;
  dest_name: string | null;
  dest_code: string | null;
  current_location: string | null;
  status: string | null;
  status_code: string | null;
  eta: Date | null;
  eta_initial: Date | null;     // captured once on create, preserved across retracks
  progress_pct: Generated<number>;
  events: string;               // JSONB stored as string
  share_token: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SupportTicketsTable {
  id: Generated<string>;
  tenant_id: string;
  /** Support network (761): where the ticket is handled and why. */
  site_id: Generated<string | null>;
  zone_id: Generated<string | null>;
  product_id: Generated<string | null>;
  customer_lat: Generated<number | null>;
  customer_lng: Generated<number | null>;
  routed_reason: Generated<string | null>;
  /** Answers to the product's ticket form (763), keyed by field key. */
  custom_fields: Generated<Record<string, string | number | boolean>>;
  ref_number: string;
  customer_id: string;
  subject: string;
  description: string | null;
  channel: MessageChannel;
  status: TicketStatus;
  priority: TicketPriority;
  category: string;
  assigned_to: string | null;
  group_id: string | null;
  tags: any | null;
  nps_score: number | null;
  csat_score: number | null;
  feedback_text: string | null;
  first_reply_at: Date | null;
  first_reply_time_seconds: number | null;
  resolved_at: Date | null;
  resolution_time_seconds: number | null;
  sla_deadline: Date | null;
  sla_escalated_at: Date | null;
  /** Which app this ticket originated from, e.g. 'onsite' — null for every
   *  other channel. See migration 248_support_tickets_source_app.sql. */
  source_app: string | null;
  // Real project link (M13, migration 324) — nullable, a ticket doesn't
  // have to be about any particular project.
  project_id: string | null;
  /** Requester's IP/User-Agent at ticket-creation time, captured only where
   *  a real HTTP request exists (customer/staff-created, the Onsite org
   *  portal) — null for automation-raised tickets, which have no browser.
   *  See migration 407_support_tickets_origin_capture.sql. */
  origin_ip: string | null;
  origin_user_agent: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SupportRulesTable {
  id: Generated<string>;
  tenant_id: string;
  // whatsapp_keyword: real keyword-triggered auto-replies on inbound
  // WhatsApp messages (webhooks.routes.ts), config: { keyword, matchType,
  // replyText }. Column has no CHECK constraint (migration 050), so this
  // needed no migration — same reuse the rules engine was already built for.
  type: 'auto_assign' | 'sla_escalation' | 'status_automation' | 'notification_trigger' | 'whatsapp_keyword';
  name: string;
  enabled: Generated<boolean>;
  config: any;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// Migration 412 made this subject-agnostic (was CASE-only) — an escalation
// is either a shipment/customs CASE (case_id/case_ref/goods_desc) or a Team
// CHAT message (channel_id/channel_name/message_id/message_snippet),
// discriminated by subject_type. See that migration's own header comment
// for why this extends the existing table rather than adding a parallel one.
export interface CaseEscalationsTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: Generated<'CASE' | 'CHAT'>;
  case_id: string | null;
  case_ref: string | null;
  goods_desc: string | null;
  channel_id: string | null;
  channel_name: string | null;
  message_id: string | null;
  message_snippet: string | null;
  reason: string;
  note: string | null;
  escalated_by: string;
  escalated_by_name: string;
  escalated_at: Generated<Date>;
  status: 'PENDING' | 'IN_PROGRESS' | 'RESOLVED';
  resolved_at: Date | null;
  resolved_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SupportGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  color: string;
  created_at: Generated<Date>;
  /** Queue fields (761): a group is a queue for a centre and/or product. */
  site_id: string | null;
  product_id: string | null;
  skills: Generated<string[]>;
  languages: Generated<string[]>;
  overflow: Generated<'none' | 'zone' | 'network'>;
}

export interface SupportFormField {
  key: string; label: string; type: 'text' | 'number' | 'date' | 'select' | 'textarea';
  options?: string[]; required?: boolean;
}

/** Support network (761): a place hierarchy — country > region > zone > area. */
export interface GeoZonesTable {
  id: Generated<string>; tenant_id: string; parent_id: string | null;
  name: string; code: string | null; kind: Generated<'country' | 'region' | 'zone' | 'area'>;
  center_lat: number | null; center_lng: number | null; radius_km: number | null;
  boundary: unknown | null; timezone: string | null;
  status: Generated<'active' | 'inactive'>; created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface SupportProductsTable {
  id: Generated<string>; tenant_id: string; name: string; code: string | null;
  color: string | null; description: string | null;
  source_apps: Generated<string[]>; sla_hours: Generated<Record<string, number>>;
  /** Ticket form for this product (763): [{ key, label, type, options?, required? }]. */
  form_fields: Generated<SupportFormField[]>;
  status: Generated<'active' | 'inactive'>; created_at: Generated<Date>; updated_at: Generated<Date>;
}

/** Support network (764): a phone or WhatsApp number for a centre, with its phone menu. */
export interface SupportLineMenuOption {
  digit: string; label: string; action: 'route' | 'voicemail';
  product_id?: string | null; site_id?: string | null;
}
export interface SupportLinesTable {
  id: Generated<string>; tenant_id: string; kind: 'voice' | 'whatsapp'; name: string; phone_number: string;
  carrier: Generated<'vodacom' | 'yas' | 'airtel' | 'halotel' | 'ttcl' | 'zantel' | 'other'>;
  provider: Generated<'africastalking' | 'sip' | 'meta'>; external_id: string | null;
  site_id: string | null; product_id: string | null; greeting: string | null; greeting_audio_url: string | null;
  menu: Generated<SupportLineMenuOption[]>; after_hours: Generated<'voicemail' | 'overflow'>;
  ring_agents: Generated<boolean>; webhook_token: Generated<string>;
  status: Generated<'active' | 'inactive'>; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface SupportCallsTable {
  id: Generated<string>; tenant_id: string; line_id: string | null; provider_session: string;
  caller_number: string | null;
  status: Generated<'menu' | 'ringing' | 'voicemail' | 'completed' | 'missed' | 'after_hours'>;
  digits: string | null; site_id: string | null; product_id: string | null; ticket_id: string | null;
  agent_id: string | null; recording_url: string | null; duration_seconds: number | null;
  started_at: Generated<Date>; ended_at: Date | null;
}

export interface SupportGroupMembersTable {
  tenant_id: string; group_id: string; user_id: string; created_at: Generated<Date>;
}

export interface SupportAgentMembershipsTable {
  id: Generated<string>; tenant_id: string; user_id: string;
  site_id: string | null; zone_id: string | null;
  role: Generated<'agent' | 'lead' | 'centre_manager' | 'zone_manager'>;
  skills: Generated<string[]>; languages: Generated<string[]>; max_open: Generated<number>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface SupportViewsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  filters: any;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SupportMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  ticket_id: string;
  channel: MessageChannel;
  direction: MessageDirection;
  author_id: string;
  author_name: string;
  /** No CHECK constraint on this VARCHAR(50) column — 'ORG' added for the
   *  org-portal reply route (org.routes.ts), same free-form column CUSTOMER
   *  already used. */
  author_type: 'OFFICER' | 'CUSTOMER' | 'SYSTEM' | 'ORG';
  content: string;
  external_ref: string | null;
  /** Meta delivery/read/failed receipt for an OUTBOUND WhatsApp send,
   *  correlated back to this row via external_ref (migration 404). Null for
   *  every other channel/direction — there is nothing Meta reports on them. */
  delivery_status: 'sent' | 'delivered' | 'read' | 'failed' | null;
  created_at: Generated<Date>;
}

/** Links an already-uploaded cloud_files row to the message it was attached
 *  to — see migration 410's own header comment for why this stays a join
 *  table rather than a column, and why it's note-only for now. */
export interface SupportMessageAttachmentsTable {
  id: Generated<string>;
  tenant_id: string;
  message_id: string;
  file_id: string;
  created_at: Generated<Date>;
}

/** Saved reply templates — see migration 409. */
export interface SupportMacrosTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  content: string;
  created_by: string;
  created_by_name: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CustomerAssetsTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string;
  asset_type: AssetType;
  asset_ref: string;
  status: string;
  metadata: any | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface KbCategoriesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  created_at: Generated<Date>;
}

export interface KnowledgeBaseTable {
  id: Generated<string>;
  tenant_id: string;
  category_id: string | null;
  title: string;
  content: string;
  status: string | null; // e.g. 'Published', 'Draft'
  views: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LiveChatSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  customer_id: string | null;
  visitor_name: string | null;
  status: string; // 'waiting', 'active', 'closed'
  assigned_to: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LiveChatMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  session_id: string;
  sender_type: string; // 'visitor' or 'agent'
  sender_id: string | null;
  content: string;
  created_at: Generated<Date>;
}

// ── Inventory Control (standalone app) ────────────────────────────────
export interface InventoryWarehousesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  address: string | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InventoryLocationsTable {
  id: Generated<string>;
  tenant_id: string;
  warehouse_id: string;
  code: string;
  name: string;
  location_type: Generated<string>; // bin | shelf | floor | staging | transit | quarantine (migration 965)
  is_pickable: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface InventoryItemsTable {
  id: Generated<string>;
  tenant_id: string;
  sku: string;
  name: string;
  product_id: string | null;
  base_uom: Generated<string>;
  item_type: Generated<string>; // raw_material | finished_good | retail | consumable
  is_batch_tracked: Generated<boolean>;
  reorder_point: string | null;
  reorder_qty: string | null;
  active: Generated<boolean>;
  /** Running weighted-average cost, per item (not per location/batch) —
   *  recomputed on every 'receipt' movement, read (unchanged) by 'issue'
   *  movements to post COGS. */
  avg_cost: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InventoryItemUomsTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string;
  uom_code: string;
  conversion_factor: string;
}

export interface InventoryMovementsTable {
  id: Generated<string>;
  tenant_id: string;
  occurred_at: Generated<Date>;
  actor_id: string | null;
  actor_type: Generated<string>;
  movement_type: string; // receipt | issue | transfer | adjust | count_correction
  item_id: string;
  from_location_id: string | null;
  to_location_id: string | null;
  qty_delta: string; // always in base_uom
  entered_qty: string;
  entered_uom: string;
  batch_no: Generated<string>;
  expiry_date: DateOnlyNull;
  reason_code: string | null;
  reference: string | null;
  /** Only meaningful on a 'receipt' — the price paid for this batch. */
  unit_cost: number | null;
  /** Only meaningful on an 'issue' — qty * the item's avg_cost at the
   *  moment this movement posted (COGS), not recomputed later. */
  total_cost: number | null;
  created_at: Generated<Date>;
}

export interface InventoryStockLevelsTable {
  tenant_id: string;
  item_id: string;
  location_id: string;
  batch_no: Generated<string>;
  expiry_date: DateOnlyNull;
  qty_on_hand: Generated<string>;
  updated_at: Generated<Date>;
}

export interface InventoryCountSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  warehouse_id: string;
  status: Generated<string>; // open | posted | cancelled
  started_at: Generated<Date>;
  posted_at: Date | null;
  created_by: string | null;
  notes: string | null;
}

export interface InventoryCountLinesTable {
  id: Generated<string>;
  tenant_id: string;
  session_id: string;
  item_id: string;
  location_id: string;
  batch_no: Generated<string>;
  expected_qty: string;
  counted_qty: string | null;
  counted_at: Date | null;
  counted_by: string | null;
}

export interface InventoryTasksTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string | null;
  warehouse_id: string | null;
  title: string;
  status: Generated<string>; // open | in_progress | complete | blocked
  priority: Generated<string>; // low | medium | high | urgent
  assigned_to: string | null;
  due_date: DateOnlyNull;
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}


// ── eSign App Tables ─────────────────────────────────────────────────────────

export interface SignEnvelopesTable {
  generated_document_id: Generated<string | null>;
  document_jurisdiction: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  created_by: string;
  title: string;
  message: string | null;
  file_id: string | null;
  file_name: string | null;
  document_data: string | null;
  status: Generated<string>; // sign_envelope_status enum
  order_mode: Generated<string>; // sign_order_mode enum
  template_id: string | null;
  require_otp: Generated<boolean>;
  expires_at: Date | null;
  sent_at: Date | null;
  completed_at: Date | null;
  voided_at: Date | null;
  void_reason: string | null;
  verification_code: Generated<string | null>;
  stamp_applied: Generated<boolean>;
  stamped_at: Date | null;
  stamped_file_url: string | null;
  ots_proof: Buffer | null;
  ots_proof_upgraded: Buffer | null;
  anchor_hash: string | null;
  anchor_status: string | null;
  anchor_block_height: number | null;
  anchor_block_time: Date | null;
  anchor_checked_at: Date | null;
  // Versioning (migration 342) — set when this envelope was created via
  // POST /envelopes/:id/amend on a completed one that needed correcting.
  previous_version_id: string | null;
  version_number: Generated<number>;
  // See migration 416_sign_execution_model.sql.
  execution_type: Generated<'NORMAL_SIGN' | 'WITNESSED_SIGNATURE' | 'AFFIDAVIT' | 'NOTARIAL_CERTIFICATION'>;
  // Migration 422 — the completed, stamped PDF written back into Cloud
  // Drive as a real cloud_files row, when this envelope's source document
  // came from Drive in the first place. Null for a raw upload with
  // nothing to link back to.
  drive_file_id: string | null;
  // Digital Execution Seal (migration 424) — an Ed25519-signed, QR-embeddable
  // payload distinct from the PDF-file-level PKCS#7 signature and the
  // Bitcoin/OTS anchor: the one piece of cryptographic proof that survives
  // printing. verification_id is this row's own id — see the migration's
  // header comment for why no separate column exists for it.
  seal_id: string | null;
  seal_type: 'STANDARD_SIGN_SEAL' | 'ADVANCED_EXECUTION_SEAL' | 'WITNESS_SEAL' | 'NOTARY_SEAL' | 'AFFIDAVIT_SEAL' | 'CERTIFICATE_SEAL' | null;
  seal_key_label: string | null;
  seal_signature: string | null;
  seal_payload: string | null;
  seal_issued_at: Date | null;
  seal_policy_version: string | null;
  // Migration 425 — lazily-populated cache of the canonical stamped PDF's
  // extracted text, so a scanned-copy comparison re-OCRs the *uploaded*
  // side every time but not the canonical side, which never changes once
  // completed. Null until the first hash-mismatch verification actually
  // needs it.
  canonical_text_extract: string | null;
  canonical_text_extracted_at: Date | null;
  // Migration 426 — which customer this envelope is for, shown on their CRM
  // record. Named client_id (not customer_id) so Phase S7's matter model can
  // reuse this same column rather than adding a second, competing FK.
  client_id: string | null;
  // Migration 428 — free-text case/engagement reference (Phase S7). Not a
  // structured entity — see that migration's own header for why.
  matter_reference: string | null;
  // Migration 431 — the real DRAFT sales_invoices row this envelope was
  // billed through (Phase S9). Null until a preparer actually bills it.
  invoice_id: string | null;
  // Migration 432 — same shape as calendar_events'/tasks'/notes' own
  // meeting_url/bliss_meeting_id (Phase S4). meeting_url is the source of
  // truth (covers the Jitsi fallback); bliss_meeting_id is set only for a
  // real Bliss meeting.
  meeting_url: string | null;
  bliss_meeting_id: string | null;
  // Migration 463 — real Postgres full-text search over title/message/
  // file_name/matter_reference, replacing GET /envelopes' old in-memory
  // substring filter.
  search_vector: Generated<unknown>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignRecipientsTable {
  id: Generated<string>;
  envelope_id: string;
  tenant_id: string;
  name: string;
  email: string;
  phone: string | null;
  user_id: string | null;
  authenticated_signer_id: string | null;
  role_label: string | null;
  sign_order: Generated<number>;
  status: Generated<string>; // sign_recipient_status enum
  token: Generated<string>;
  signature_data: string | null;
  signed_at: Date | null;
  declined_at: Date | null;
  decline_reason: string | null;
  viewed_at: Date | null;
  signed_ip: string | null;
  signed_user_agent: string | null;
  otp_code_hash: string | null;
  otp_expires_at: Date | null;
  otp_verified_at: Date | null;
  otp_attempts: Generated<number>;
  // Certified True Copy (migration 342) — real facts about a licensed
  // advocate/notary/commissioner recipient, not the tenant's own stamp.
  is_certifier: Generated<boolean>;
  /** migration 508 — the known person this recipient is, when unambiguous (name/email above stay the legal snapshot) */
  party_id: string | null;
  certifier_title: string | null;
  certifier_roll_number: string | null;
  certifier_firm: string | null;
  // See migration 416_sign_execution_model.sql — formalizes role_label
  // into a value the sign flow actually branches on.
  execution_role: Generated<'SIGNER' | 'WITNESS' | 'AFFIANT' | 'CERTIFIER'>;
  // Migration 417 — which sign_certifiers directory entry (if any) this
  // recipient's certifier_title/roll_number/firm were filled from, so
  // eligibility can be re-checked against the CURRENT credential at the
  // moment they actually certify, not just at assignment time.
  certifier_id: string | null;
  // Migration 541 — re-routing a declined signer slot
  rerouted_at: Date | null;
  previous_email: string | null;
  previous_name: string | null;
  created_at: Generated<Date>;
}

/** See migration 417_sign_certifiers.sql. */
export interface SignCertifiersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  title: string;
  roll_number: string | null;
  firm: string | null;
  jurisdiction: string | null;
  email: string | null;
  phone: string | null;
  user_id: string | null;
  issue_date: string | null; // DATE
  expiry_date: string | null; // DATE
  verification_status: Generated<'unverified' | 'verified' | 'revoked'>;
  notes: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignFieldsTable {
  id: Generated<string>;
  envelope_id: string;
  tenant_id: string;
  recipient_id: string;
  field_type: string; // sign_field_type enum
  page: Generated<number>;
  x: number;
  y: number;
  width: number;
  height: number;
  required: Generated<boolean>;
  placeholder: string | null;
  value: string | null;
  created_at: Generated<Date>;
}

export interface UserTourProgressTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  completed_tour_ids: Generated<string[]>;
  completed_step_ids: Generated<string[]>;
  dismissed_tour_ids: Generated<string[]>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignEventsTable {
  id: Generated<string>;
  envelope_id: string;
  tenant_id: string;
  recipient_id: string | null;
  event_type: string; // sign_event_type enum
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  user_agent: string | null;
  note: string | null;
  created_at: Generated<Date>;
}

export interface SignTemplatesTable {
  document_data: Generated<string | null>;
  document_definition: Generated<unknown | null>;
  id: Generated<string>;
  tenant_id: string;
  created_by: string;
  name: string;
  description: string | null;
  fields: unknown; // JSONB SignTemplateFieldDef[]
  recipients: unknown; // JSONB SignTemplateRecipientDef[]
  file_id: string | null;
  file_name: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignGeneratedDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  created_by: string;
  template_id: string | null;
  template_name: string;
  definition: unknown;
  title: string;
  jurisdiction: string;
  answers: unknown;
  body: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignVerificationsTable {
  id: Generated<string>;
  envelope_id: string | null;
  tenant_id: string | null;
  verification_code: string;
  looked_up_at: Generated<Date>;
  ip_address: string | null;
  user_agent: string | null;
  result: string;
  // Digital Execution Seal (migration 424) — which channel this attempt
  // came through, and the forensic-lite comparison outcome for an
  // 'upload' attempt. A fresh row per attempt, never updated in place.
  method: Generated<'code' | 'qr' | 'ocr' | 'upload'>;
  signature_valid: boolean | null;
  uploaded_hash: string | null;
  hash_match: boolean | null;
  content_verdict: string | null;
  findings: unknown | null; // JSONB
  // Digital Execution Seal, Phase 4 (migration 434) — real local pdf-lib
  // structural/metadata comparison, distinct shape from `findings` above
  // (which holds OCR text diffs), so its own column.
  structural_findings: unknown | null; // JSONB
  // Digital Execution Seal, Phase 5 (migration 435) — trimmed
  // pixel-diff summary (no embedded images — see the insert site in
  // sign-seal-verify.service.ts for where those actually live).
  visual_findings: unknown | null; // JSONB
}

/** Digital Execution Seal (migration 424) — the platform's Ed25519 keypair(s)
 *  for QR-payload signing. Distinct from pdf-signing-identity.service.ts's
 *  RSA/X.509 PDF-file certificate and from the OpenTimestamps Bitcoin
 *  anchor — see the migration's own header comment for why all three exist
 *  side by side. Never selected into any response the frontend sees. */
export interface SignSigningKeysTable {
  key_id: Generated<string>;
  key_label: string;
  algorithm: Generated<string>;
  public_key_pem: string;
  encrypted_private_key: string;
  status: Generated<'active' | 'previous' | 'revoked'>;
  created_at: Generated<Date>;
  rotated_at: Date | null;
  revoked_at: Date | null;
}

/** Digital Execution Seal, Phase 2 (migration 427) — the background
 *  verification queue behind POST /v1/sign/verify/compare. See that
 *  migration's own header for why this is separate from sign_verifications
 *  (that table is the permanent per-attempt audit log; this one is the
 *  transient work queue sign-forensic-verify.job.ts drains). */
export interface SignForensicJobsTable {
  id: Generated<string>;
  tenant_id: string | null;
  envelope_id: string | null;
  verification_code: string;
  storage_key: string;
  media_type: string;
  status: Generated<'queued' | 'processing' | 'completed' | 'failed'>;
  result: unknown | null; // JSONB — same shape /verify/compare used to return synchronously
  error: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
}

/** Digital Execution Seal, Phase 3 (migration 429) — a forensic case, NOT
 *  opened for every verification attempt (sign_verifications already logs
 *  every one of those). Opened automatically by sign-forensic-verify.job.ts
 *  when a comparison comes back non-clean, or manually by an authorized
 *  staff member. See that migration's own header for the full three-table
 *  layering (jobs -> cases -> evidence/audit). */
export interface SignForensicCasesTable {
  id: Generated<string>;
  tenant_id: string;
  envelope_id: string;
  forensic_job_id: string | null;
  verification_code: string;
  content_verdict: string | null;
  status: Generated<'open' | 'reviewing' | 'resolved' | 'dismissed'>;
  opened_by: string | null;
  opened_by_name: string | null;
  opened_at: Generated<Date>;
  resolved_by: string | null;
  resolved_at: Date | null;
  resolution_note: string | null;
  manifest_hash: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Evidence manifest (§43/§44) — append-only; nothing in this codebase
 *  ever updates a row here, only inserts. */
export interface SignForensicEvidenceTable {
  id: Generated<string>;
  tenant_id: string;
  case_id: string;
  filename: string;
  media_type: string;
  size_bytes: number;
  sha256: string;
  storage_key: string;
  source: 'canonical' | 'uploaded' | 'manifest' | 'report' | 'visual_diff';
  created_at: Generated<Date>;
}

/** Chain of custody (§45) — append-only. */
export interface SignForensicAuditTable {
  id: Generated<string>;
  tenant_id: string;
  case_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: 'opened' | 'uploaded' | 'analysis_initiated' | 'viewed' | 'exported' | 'status_changed' | 're_analyzed' | 'report_generated';
  detail: unknown | null; // JSONB
  ip_address: string | null;
  created_at: Generated<Date>;
}

/** Digital Execution Seal, Phase 6 (migration 436) — versioned re-analysis
 *  history. The case's own content_verdict (above) never changes once set;
 *  each re-run of the comparison appends a new row here instead. */
export interface SignForensicAnalysisRunsTable {
  id: Generated<string>;
  tenant_id: string;
  case_id: string;
  run_number: number;
  content_verdict: string | null;
  result: unknown; // JSONB — the full CompareOutcome for this pass
  triggered_by: string | null;
  triggered_by_name: string | null;
  created_at: Generated<Date>;
}

export interface SignStampsTable {
  id: Generated<string>;
  tenant_id: string;
  owner_type: string; // 'tenant' | 'user'
  owner_user_id: string | null;
  image_data: string;
  label: string | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SignStampRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  requested_by: string;
  approver_id: string;
  target_type: string | null;
  target_ref: string | null;
  note: string | null;
  status: Generated<string>; // 'pending' | 'approved' | 'declined'
  decision_note: string | null;
  created_at: Generated<Date>;
  decided_at: Date | null;
}

/** Draft document edit history (345_sign_document_versions.sql) — distinct
 *  from SignEnvelopesTable's own previous_version_id/version_number chain,
 *  which links whole separate envelopes created by amending an already-
 *  COMPLETED document. This is a lighter snapshot list for a still-draft
 *  envelope's working document, taken on each real content change. */
export interface SignDocumentVersionsTable {
  id: string;
  tenant_id: string;
  envelope_id: string;
  version_number: number;
  document_data: string;
  file_name: string | null;
  change_summary: string;
  change_details: any; // JSONB — shape varies per tool, see sign-versions.routes.ts
  created_by: string | null;
  created_by_name: string;
  created_at: Generated<Date>;
}

export interface PlatformSigningIdentitiesTable {
  id: Generated<string>;
  label: string;
  encrypted_p12: string;
  subject: string;
  issuer: string;
  is_self_signed: boolean;
  not_before: Date;
  not_after: Date;
  verified_at: Date | null;
  enabled: Generated<boolean>;
  uploaded_by: string;
  created_at: Generated<Date>;
}

export interface FinanceIndustryWorkTable {
  id: Generated<string>; tenant_id: string; industry: import('@hudumika/types').FinanceIndustryKey;
  reference: string; name: string; customer_id: string;
  status: Generated<import('@hudumika/types').IndustryWorkStatus>;
  currency: string; budget: number; due_date: string | null;
  specifications: ColumnType<Record<string, string>, string, string>;
  invoice_id: string | null; created_by: string;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface FinanceIndustryWorkLinesTable {
  cost_journal_id: Generated<string | null>;
  id: Generated<string>; tenant_id: string; work_id: string;
  kind: import('@hudumika/types').IndustryLineKind;
  description: string; quantity: number; unit: string; rate: number; cost_rate: number;
  billable: boolean; approved: Generated<boolean>; work_date: string;
  invoice_id: string | null; created_by: string; approved_by: string | null;
  approved_at: Date | null; created_at: Generated<Date>;
}
/** The columns the typed queries read; the register's own routes use SQL for the rest. */
export interface GulaxAssetsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_record_id: string | null;
  name: string;
  permanent_code: string;
  meter_type: string;
  station_name: string | null;
  specialist_meta: Record<string, unknown> | null;
}

export interface Database {
  finance_production_recipes: {
    id: Generated<string>; tenant_id: string; name: string; version: number;
    recipe: ColumnType<import('@hudumika/types').IndustryProductionRecipeInput, string, string>;
    stages: Generated<unknown>;
    created_by: string; created_at: Generated<Date>;
  };
  finance_stock_allocations: {
    id: Generated<string>; tenant_id: string; work_id: string | null; item_id: string; location_id: string;
    batch: string; quantity: number; dispatched_quantity: Generated<number>; released: Generated<boolean>;
    quality_hold: Generated<boolean>;
    created_by: string; created_at: Generated<Date>;
    /** Migration 1016: a store order reserving stock until its payment is verified (work_id is then null). */
    store_order_id: ColumnType<string | null, string | null | undefined, string | null>;
  };
  finance_production_orders: {
    id: Generated<string>; tenant_id: string; work_id: string; output_item_id: string;
    source_location_id: string; target_location_id: string; planned_quantity: number; actual_quantity: number | null;
    output_batch: string; material_cost: Generated<number>; conversion_cost: number;
    status: Generated<'draft' | 'released' | 'completed'>; created_by: string;
    created_at: Generated<Date>; released_at: Date | null; completed_at: Date | null;
  };
  finance_production_materials: {
    id: Generated<string>; tenant_id: string; production_id: string; item_id: string;
    quantity: number; unit: string; batch: string;
  };
  finance_production_stages: {
    id: Generated<string>; tenant_id: string; production_id: string; stage_name: string;
    stage_order: Generated<number>; status: Generated<'pending' | 'in_progress' | 'completed' | 'skipped'>;
    operator_id: string | null; started_at: Date | null; completed_at: Date | null;
    input_quantity: number | null; output_quantity: number | null; notes: string | null;
    created_at: Generated<Date>;
  };
  finance_quality_inspections: {
    id: Generated<string>; tenant_id: string; inspection_type: 'incoming' | 'in_process' | 'final';
    production_id: string | null; item_id: string; location_id: string; batch_no: Generated<string>;
    quantity_inspected: number; quantity_passed: Generated<number>; quantity_failed: Generated<number>;
    status: Generated<'pending' | 'passed' | 'failed' | 'on_hold' | 'released'>;
    disposition: string | null; inspector_id: string | null; inspected_at: Date | null;
    released_by: string | null; released_at: Date | null; hold_reason: string | null; release_notes: string | null;
    created_by: string; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_production_waste: {
    id: Generated<string>; tenant_id: string; production_id: string; stage_id: string | null;
    item_id: string; waste_type: 'normal_loss' | 'abnormal_loss' | 'rework' | 'scrap';
    quantity: number; unit: string; reason: string; is_recoverable: Generated<boolean>;
    disposition: string | null; cost_amount: Generated<number>; recorded_by: string; recorded_at: Generated<Date>;
  };
  finance_production_traceability: {
    id: Generated<string>; tenant_id: string; production_id: string;
    input_item_id: string; input_batch_no: Generated<string>; input_quantity: number;
    output_item_id: string; output_batch_no: Generated<string>; created_at: Generated<Date>;
  };
  finance_property_units: {
    id: Generated<string>; tenant_id: string; name: string;
    unit_type: 'residential' | 'commercial' | 'industrial' | 'land' | 'parking' | 'storage';
    address: string | null; area_sqm: Generated<number | null>; bedrooms: number | null;
    status: Generated<'vacant' | 'occupied' | 'maintenance' | 'reserved'>;
    notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_leases: {
    id: Generated<string>; tenant_id: string; work_id: string; unit_id: string;
    tenant_name: string; lease_start: string; lease_end: string | null;
    rent_amount: number; rent_currency: Generated<string>; billing_cycle: Generated<'weekly' | 'monthly' | 'quarterly' | 'annually'>;
    deposit_amount: Generated<number>; escalation_pct: Generated<number>; escalation_freq: 'annually' | 'biannually' | null;
    status: Generated<'draft' | 'active' | 'expired' | 'terminated'>;
    terminated_at: Date | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_lease_charges: {
    id: Generated<string>; tenant_id: string; lease_id: string;
    charge_type: 'rent' | 'utility' | 'service_charge' | 'parking' | 'deposit' | 'penalty' | 'other';
    description: string; amount: number; period_start: string; period_end: string; due_date: string;
    invoice_id: string | null; status: Generated<'pending' | 'invoiced' | 'paid' | 'waived'>;
    created_at: Generated<Date>;
  };
  finance_boq_items: {
    id: Generated<string>; tenant_id: string; work_id: string;
    item_no: string; description: string; unit: Generated<string>;
    quantity: number; rate: number; amount: Generated<number>;
    certified_qty: Generated<number>; retention_pct: Generated<number>;
    sort_order: Generated<number>; created_at: Generated<Date>;
  };
  finance_progress_certificates: {
    id: Generated<string>; tenant_id: string; work_id: string;
    certificate_no: number; period_start: string; period_end: string;
    gross_amount: Generated<number>; retention: Generated<number>;
    previous_certs: Generated<number>; net_amount: Generated<number>;
    status: Generated<'draft' | 'submitted' | 'approved' | 'invoiced' | 'paid' | 'void'>;
    approved_by: string | null; approved_at: Date | null; invoice_id: string | null;
    notes: string | null; created_at: Generated<Date>;
    voided_at: Date | null; void_reason: string | null; voided_by: string | null;
  };
  finance_progress_measurements: {
    id: Generated<string>; tenant_id: string; certificate_id: string; boq_item_id: string;
    qty_this_period: number; qty_cumulative: number; amount: Generated<number>;
    created_at: Generated<Date>;
  };
  gulax_assets: GulaxAssetsTable;
  finance_vehicle_records: {
    id: Generated<string>; tenant_id: string; customer_id: string | null;
    registration: string; make: string | null; model: string | null;
    year: number | null; vin: string | null; mileage: number | null;
    color: string | null; notes: string | null;
    /** Migration 941. */
    fuel_type: string | null; engine_size: string | null;
    /** Migration 1052: the workspace industry this unit belongs to. */
    industry_key: Generated<string>;
    /** Migration 1055: extended vehicle catalog & import specifications. */
    model_code: string | null; body_type: string | null; transmission: string | null;
    steering: string | null; drive_type: string | null; manufacture_month: number | null;
    origin_country: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_job_cards: {
    id: Generated<string>; tenant_id: string; work_id: string; vehicle_id: string;
    mileage_in: number | null; reported_fault: string; diagnosis: string | null;
    bay_number: string | null; technician_id: string | null;
    estimated_hours: number | null; actual_hours: number | null;
    status: Generated<'received' | 'diagnosing' | 'awaiting_parts' | 'in_progress' | 'quality_check' | 'ready' | 'delivered' | 'cancelled'>;
    received_at: Generated<Date>; completed_at: Date | null; delivered_at: Date | null;
    /** Migration 941: what the Gulax check-in records. The JSON columns keep the UI's own structures. */
    priority: Generated<'low' | 'normal' | 'high' | 'urgent'>; mileage_out: number | null; fuel_level: number | null;
    checkin_items: unknown | null; scratch_map: unknown | null; inspection: unknown | null;
    insurance_company: string | null; insurance_policy_no: string | null; insurance_cover: string | null;
    insurance_expiry: string | null; cancelled_at: Date | null;
    /** Migration 1012: when the vehicle should come back. */
    next_service_date: string | null; next_service_km: number | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_insurance_policies: {
    id: Generated<string>; tenant_id: string; work_id: string;
    policy_number: string; policy_type: 'life' | 'health' | 'motor' | 'property' | 'liability' | 'marine' | 'travel' | 'other';
    holder_name: string; holder_contact: string | null;
    coverage_start: string; coverage_end: string;
    sum_insured: number; premium_amount: number;
    premium_frequency: Generated<'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'single'>;
    currency: Generated<string>; deductible: Generated<number>;
    status: Generated<'draft' | 'active' | 'lapsed' | 'cancelled' | 'expired' | 'claimed'>;
    underwriter_notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
    /** Migration 943: the motor policy as a workshop records it. */
    vehicle_id: string | null; customer_id: string | null; insurer_name: string | null;
    cover_type: 'comprehensive' | 'tpft' | 'tpo' | 'act_only' | null; addons: Generated<unknown>;
  };
  finance_insurance_claims: {
    id: Generated<string>; tenant_id: string; policy_id: string;
    claim_number: string; incident_date: string; reported_date: Generated<string>;
    description: string; claim_amount: number;
    approved_amount: number | null; reserve_amount: Generated<number>;
    deductible_applied: Generated<number>; net_payable_amount: number | null;
    status: Generated<'reported' | 'investigating' | 'approved' | 'denied' | 'settled' | 'closed'>;
    adjuster_id: string | null; settlement_date: string | null; denial_reason: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    /** Migration 943. */
    vehicle_id: string | null; job_card_id: string | null; incident_type: string | null;
    adjuster_name: string | null; inspected_at: Date | null; notes: string | null;
  };
  finance_loans: {
    id: Generated<string>; tenant_id: string; work_id: string;
    loan_number: string; product_name: string; borrower_name: string;
    principal: number; interest_rate: number;
    interest_method: Generated<'flat' | 'reducing_balance' | 'compound'>;
    term_months: number; currency: Generated<string>;
    disbursed_amount: number | null; disbursed_at: Date | null; maturity_date: string | null;
    status: Generated<'pending' | 'approved' | 'disbursed' | 'active' | 'arrears' | 'restructured' | 'closed' | 'written_off'>;
    approved_by: string | null; approved_at: Date | null;
    collateral_desc: string | null; guarantor_name: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    /** Migration 961 — disbursement posted to the ledger. */
    disbursement_journal_id: string | null; disbursed_from_account: string | null; disbursement_reference: string | null;
    disbursement_fx_rate: number | string | null; disbursed_by: string | null;
    /** Migration 991 — weekly instalments and a balloon, shared with marketplace offers. */
    frequency: Generated<'monthly' | 'weekly'>; balloon_amount: Generated<number | string>;
  };
  finance_loan_schedule: {
    id: Generated<string>; tenant_id: string; loan_id: string;
    instalment_no: number; due_date: string;
    principal_due: Generated<number>; interest_due: Generated<number>; total_due: Generated<number>;
    principal_paid: Generated<number>; interest_paid: Generated<number>;
    status: Generated<'pending' | 'partial' | 'paid' | 'overdue' | 'waived'>;
    paid_at: Date | null; created_at: Generated<Date>;
    /** Migration 992 — interest not charged because the loan was paid off early. */
    interest_waived: Generated<number | string>;
  };
  finance_loan_repayments: {
    id: Generated<string>; tenant_id: string; loan_id: string;
    amount: number; principal_part: Generated<number>; interest_part: Generated<number>;
    penalty_part: Generated<number>; payment_date: Generated<string>; payment_method: string | null;
    reference: string | null; received_by: string | null; created_at: Generated<Date>;
    reversed_at: Date | null; reversed_by: string | null; reversal_reason: string | null;
    /** Migration 961. */
    journal_id: string | null; received_into_account: string | null; fx_rate: number | string | null;
    /** Migration 992. */
    kind: Generated<'instalment' | 'payoff'>;
  };
  finance_loan_credits: {
    id: Generated<string>; tenant_id: string; loan_id: string; source_repayment_id: string;
    amount: number; status: Generated<'held' | 'refunded' | 'cancelled'>;
    refunded_by: string | null; refunded_at: Date | null; refund_reference: string | null;
    created_at: Generated<Date>;
    /** Migration 961. */
    refund_journal_id: string | null; refunded_from_account: string | null;
  };
  energy_meters: {
    id: Generated<string>; tenant_id: string; work_id: string; meter_number: string; service_point: string | null;
    meter_type: 'electricity' | 'water' | 'gas'; status: Generated<'active' | 'inactive' | 'removed'>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  energy_tariffs: {
    id: Generated<string>; tenant_id: string; meter_type: 'electricity' | 'water' | 'gas' | 'ev';
    name: string; rate_per_unit: number; effective_from: string; effective_to: string | null; created_at: Generated<Date>;
  };
  energy_readings: {
    id: Generated<string>; tenant_id: string; meter_id: string; reading_date: string;
    reading_value: number; consumption: number; is_correction: Generated<boolean>;
    corrects_reading_id: string | null; status: Generated<'active' | 'corrected'>; billed: Generated<boolean>;
    recorded_by: string | null; created_at: Generated<Date>;
  };
  energy_charges: {
    id: Generated<string>; tenant_id: string; reading_id: string; tariff_id: string; amount: number;
    status: Generated<'pending' | 'invoiced' | 'voided'>;
    voided_at: Date | null; voided_by: string | null; void_reason: string | null; created_at: Generated<Date>;
  };
  fuel_tanks: {
    id: Generated<string>; tenant_id: string; work_id: string; tank_number: string;
    fuel_type: 'petrol' | 'diesel' | 'kerosene'; capacity_litres: number; current_volume_litres: Generated<number>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  fuel_nozzles: {
    id: Generated<string>; tenant_id: string; tank_id: string; nozzle_number: string; created_at: Generated<Date>;
  };
  fuel_deliveries: {
    id: Generated<string>; tenant_id: string; tank_id: string; delivered_litres: number;
    supplier_reference: string | null; delivered_at: Generated<Date>; recorded_by: string | null; created_at: Generated<Date>;
  };
  fuel_shifts: {
    id: Generated<string>; tenant_id: string; work_id: string; nozzle_id: string; opened_by: string | null;
    opening_totalizer: number; closing_totalizer: number | null; litres_dispensed: number | null;
    tank_variance_litres: number | null; status: Generated<'open' | 'closed'>;
    opened_at: Generated<Date>; closed_at: Date | null;
  };
  ev_connectors: {
    id: Generated<string>; tenant_id: string; work_id: string; connector_number: string;
    status: Generated<'available' | 'charging' | 'faulted'>; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  ev_sessions: {
    id: Generated<string>; tenant_id: string; connector_id: string; started_at: Generated<Date>; ended_at: Date | null;
    energy_kwh: number | null; tariff_id: string | null; amount: number | null;
    status: Generated<'active' | 'completed' | 'settled'>; started_by: string | null; created_at: Generated<Date>;
  };
  telecom_subscribers: {
    id: Generated<string>; tenant_id: string; work_id: string; msisdn: string; subscriber_name: string;
    status: Generated<'active' | 'suspended' | 'cancelled'>;
    suspended_at: Date | null; suspended_reason: string | null; cancelled_at: Date | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  telecom_plans: {
    id: Generated<string>; tenant_id: string; name: string; monthly_fee: Generated<number>;
    allowance_voice_minutes: Generated<number>; allowance_data_mb: Generated<number>; allowance_sms: Generated<number>;
    overage_rate_voice: Generated<number>; overage_rate_data: Generated<number>; overage_rate_sms: Generated<number>;
    effective_from: string; effective_to: string | null; created_at: Generated<Date>;
  };
  telecom_subscriptions: {
    id: Generated<string>; tenant_id: string; subscriber_id: string; plan_id: string;
    started_at: Generated<Date>; ended_at: Date | null; status: Generated<'active' | 'changed' | 'cancelled'>;
  };
  telecom_usage_events: {
    id: Generated<string>; tenant_id: string; subscriber_id: string; event_type: 'voice' | 'data' | 'sms';
    quantity: number; occurred_at: Date; external_event_id: string; rated_amount: Generated<number>;
    status: Generated<'rated' | 'disputed' | 'voided' | 'corrected'>;
    dispute_reason: string | null; corrects_event_id: string | null; created_at: Generated<Date>;
  };
  telecom_charges: {
    id: Generated<string>; tenant_id: string; subscriber_id: string; period_start: string; period_end: string;
    monthly_fee_amount: Generated<number>; usage_amount: Generated<number>; amount: Generated<number>;
    status: Generated<'pending' | 'invoiced' | 'voided'>; created_at: Generated<Date>;
  };
  fintech_kyc_checks: {
    id: Generated<string>; tenant_id: string; customer_id: string;
    level: Generated<'basic' | 'enhanced'>; status: Generated<'pending' | 'verified' | 'rejected'>;
    document_refs: Generated<any>; checked_by: string | null; checked_at: Date | null;
    rejection_reason: string | null; created_at: Generated<Date>;
  };
  fintech_wallets: {
    id: Generated<string>; tenant_id: string; customer_id: string; currency: Generated<string>;
    status: Generated<'active' | 'frozen' | 'closed'>; frozen_reason: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  fintech_wallet_transactions: {
    id: Generated<string>; tenant_id: string; wallet_id: string;
    type: 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out' | 'fee' | 'reversal';
    amount: number; fee_amount: Generated<number>; currency: Generated<string>;
    status: Generated<'pending' | 'posted' | 'failed' | 'reversed'>;
    provider: Generated<'selcom' | 'azampay' | 'internal'>; provider_reference: string | null;
    related_transaction_id: string | null; gl_entry_id: string | null;
    failed_reason: string | null; created_at: Generated<Date>;
    posted_at: Date | null; failed_at: Date | null; reversed_at: Date | null;
  };
  fintech_wallet_holds: {
    id: Generated<string>; tenant_id: string; wallet_id: string; amount: number; reason: string;
    status: Generated<'held' | 'released' | 'captured'>; captured_transaction_id: string | null;
    created_at: Generated<Date>; released_at: Date | null;
  };
  fintech_provider_settlements: {
    id: Generated<string>; tenant_id: string; provider: 'selcom' | 'azampay'; batch_reference: string;
    period_start: string; period_end: string; expected_amount: number; settled_amount: number;
    status: Generated<'pending' | 'matched' | 'mismatched' | 'investigating' | 'resolved'>;
    notes: string | null; resolved_by: string | null; resolved_at: Date | null; created_at: Generated<Date>;
  };
  fintech_exception_cases: {
    id: Generated<string>; tenant_id: string;
    case_type: 'uncertain_transaction' | 'failed_transaction' | 'settlement_mismatch' | 'kyc_flag';
    wallet_transaction_id: string | null; settlement_id: string | null;
    status: Generated<'open' | 'investigating' | 'resolved' | 'escalated'>;
    assigned_to: string | null; evidence: Generated<any>; resolution_notes: string | null;
    resolved_by: string | null; opened_at: Generated<Date>; resolved_at: Date | null;
  };
  finance_room_inventory: {
    id: Generated<string>; tenant_id: string; room_number: string;
    room_type: 'single' | 'double' | 'twin' | 'suite' | 'deluxe' | 'family' | 'dormitory' | 'conference';
    floor: string | null; capacity: Generated<number>; rate_per_night: number;
    currency: Generated<string>; amenities: string[] | null;
    status: Generated<'available' | 'occupied' | 'maintenance' | 'blocked' | 'cleaning'>;
    notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_reservations: {
    id: Generated<string>; tenant_id: string; work_id: string; room_id: string;
    guest_name: string; guest_contact: string | null; guest_count: Generated<number>;
    check_in: string; check_out: string; nights: Generated<number>;
    rate_per_night: number; deposit_amount: Generated<number>;
    status: Generated<'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show'>;
    checked_in_at: Date | null; checked_out_at: Date | null; folio_notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_folio_charges: {
    id: Generated<string>; tenant_id: string; reservation_id: string;
    charge_type: 'room' | 'minibar' | 'restaurant' | 'laundry' | 'spa' | 'parking' | 'telephone' | 'other';
    description: string; amount: number; charge_date: string;
    invoice_id: string | null; created_at: Generated<Date>;
  };
  finance_students: {
    id: Generated<string>; tenant_id: string; student_number: string;
    first_name: string; last_name: string; date_of_birth: string | null;
    gender: 'male' | 'female' | 'other' | null;
    guardian_name: string | null; guardian_phone: string | null; guardian_email: string | null;
    customer_id: string | null; enrollment_date: string | null;
    status: Generated<'applicant' | 'active' | 'graduated' | 'suspended' | 'withdrawn' | 'alumni'>;
    notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  finance_fee_structures: {
    id: Generated<string>; tenant_id: string; name: string;
    programme: string; academic_year: string; term: string;
    tuition: Generated<number>; boarding: Generated<number>;
    transport: Generated<number>; other_fees: Generated<number>;
    total: Generated<number>; currency: Generated<string>;
    due_date: string | null; active: Generated<boolean>;
    created_at: Generated<Date>;
  };
  finance_student_enrollments: {
    id: Generated<string>; tenant_id: string; work_id: string;
    student_id: string; fee_structure_id: string;
    scholarship_pct: Generated<number>; amount_due: number;
    amount_paid: Generated<number>; balance: Generated<number>;
    status: Generated<'enrolled' | 'completed' | 'withdrawn' | 'deferred'>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  health_patients: {
    id: Generated<string>; tenant_id: string; mrn: string;
    first_name: string; last_name: string; date_of_birth: string | null;
    gender: 'male' | 'female' | 'other' | null;
    phone: string | null; email: string | null; address: string | null; national_id: string | null;
    customer_id: string | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  health_appointments: {
    id: Generated<string>; tenant_id: string; work_id: string;
    patient_id: string; provider_id: string; scheduled_at: Date;
    duration_minutes: Generated<number>;
    status: Generated<'scheduled' | 'checked_in' | 'completed' | 'cancelled' | 'no_show'>;
    reason: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  health_encounters: {
    id: Generated<string>; tenant_id: string; work_id: string;
    patient_id: string; appointment_id: string | null; provider_id: string;
    encounter_date: Generated<Date>; chief_complaint: string | null; notes: string | null;
    status: Generated<'open' | 'signed' | 'amended'>;
    signed_by: string | null; signed_at: Date | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  health_encounter_amendments: {
    id: Generated<string>; tenant_id: string; encounter_id: string;
    amended_by: string | null; amended_at: Generated<Date>;
    previous_notes: string | null; previous_chief_complaint: string | null; reason: string;
  };
  health_orders: {
    id: Generated<string>; tenant_id: string; encounter_id: string;
    order_type: 'lab' | 'imaging' | 'referral' | 'procedure' | 'other';
    description: string; ordered_by: string | null; ordered_at: Generated<Date>;
    status: Generated<'ordered' | 'in_progress' | 'completed' | 'cancelled'>;
  };
  health_results: {
    id: Generated<string>; tenant_id: string; order_id: string;
    result_text: string; status: Generated<'preliminary' | 'final' | 'amended'>;
    recorded_by: string | null; recorded_at: Generated<Date>;
  };
  health_prescriptions: {
    id: Generated<string>; tenant_id: string; encounter_id: string; patient_id: string;
    medication_name: string; dosage: string; frequency: string; duration: string | null;
    status: Generated<'active' | 'dispensed' | 'cancelled'>;
    prescribed_by: string | null; prescribed_at: Generated<Date>;
  };
  health_prescription_amendments: {
    id: Generated<string>; tenant_id: string; prescription_id: string;
    amended_by: string | null; amended_at: Generated<Date>;
    previous_dosage: string | null; previous_frequency: string | null; reason: string;
  };
  pharmacy_medications: {
    id: Generated<string>; tenant_id: string; item_id: string; name: string; strength: string;
    form: 'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'drops' | 'inhaler' | 'other';
    pack_size: string | null; controlled: Generated<boolean>; active: Generated<boolean>; created_at: Generated<Date>;
  };
  pharmacy_prescriptions: {
    id: Generated<string>; tenant_id: string; work_id: string; medication_id: string;
    patient_name: string; patient_contact: string | null; prescriber_name: string; prescriber_license: string | null;
    dosage: string; quantity_prescribed: number;
    status: Generated<'pending' | 'approved' | 'dispensed' | 'rejected' | 'returned'>;
    approved_by: string | null; approved_at: Date | null; rejection_reason: string | null;
    created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  pharmacy_dispensations: {
    id: Generated<string>; tenant_id: string; prescription_id: string; item_id: string; batch_no: string;
    quantity: number; substituted_item_id: string | null; substitution_reason: string | null;
    dispensed_by: string | null; dispensed_at: Generated<Date>; movement_id: string | null;
    returned_at: Date | null; returned_by: string | null; return_movement_id: string | null;
  };
  pharmacy_batch_holds: {
    id: Generated<string>; tenant_id: string; item_id: string; batch_no: string;
    status: Generated<'active' | 'released'>; reason: string;
    held_by: string | null; held_at: Generated<Date>; released_by: string | null; released_at: Date | null;
  };
  finance_industry_work: FinanceIndustryWorkTable;
  finance_tax_preparations: {
    id: Generated<string>; tenant_id: string; period_id: string; prepared_by: string;
    checks: Record<string, boolean>; evidence_note: string; return_snapshot: unknown; source_hash: string;
    status: Generated<'prepared' | 'approved' | 'rejected'>; reviewed_by: string | null; review_note: string | null;
    reviewed_at: Date | null; created_at: Generated<Date>;
  };
  finance_expense_reports: {
    id: Generated<string>; tenant_id: string; name: string; owner_id: string;
    status: Generated<'draft' | 'submitted' | 'approved' | 'rejected' | 'reimbursed'>;
    review_note: string | null; reviewed_by: string | null; reviewed_at: Date | null;
    reimbursement_journal_id: string | null; payment_reference: string | null; created_at: Generated<Date>;
  };
  finance_expense_report_items: {
    customer_id: Generated<string | null>; supplier_id: Generated<string | null>;
    id: Generated<string>; tenant_id: string; report_id: string; name: string; category: string;
    amount: number; expense_date: string; receipt_data: string; receipt_hash: string;
    expense_id: string | null; created_at: Generated<Date>;
  };
  finance_close_reviews: {
    id: Generated<string>; tenant_id: string; period_id: string; reviewer_id: string;
    checklist: Record<string, boolean>; diagnostics: Record<string, unknown>; note: string; created_at: Generated<Date>;
  };
  finance_work_cost_allocations: {
    id: Generated<string>; tenant_id: string; work_id: string; source_journal_line_id: string;
    amount: number; reason: string; allocation_journal_id: string; created_by: string;
    created_at: Generated<Date>; reversed_at: Date | null;
  };
  finance_industry_work_lines: FinanceIndustryWorkLinesTable;
  tenant_finance_capabilities: TenantFinanceCapabilitiesTable;
  tenant_finance_profiles: TenantFinanceProfilesTable;
  finance_business_lines: FinanceBusinessLinesTable;
  pos_shifts: PosShiftsTable;
  pos_sales: PosSalesTable;
  pos_sale_lines: PosSaleLinesTable;
  pos_payments: PosPaymentsTable;
  pos_cash_movements: PosCashMovementsTable;
  pos_held_carts: PosHeldCartsTable;
  pos_promotions: PosPromotionsTable;
  pos_site_product_prices: PosSiteProductPricesTable;
  inventory_warehouses: InventoryWarehousesTable;
  inventory_locations: InventoryLocationsTable;
  inventory_items: InventoryItemsTable;
  inventory_item_uoms: InventoryItemUomsTable;
  inventory_movements: InventoryMovementsTable;
  inventory_stock_levels: InventoryStockLevelsTable;
  inventory_count_sessions: InventoryCountSessionsTable;
  inventory_count_lines: InventoryCountLinesTable;
  inventory_tasks: InventoryTasksTable;
  support_tickets: SupportTicketsTable;
  support_messages: SupportMessagesTable;
  support_message_attachments: SupportMessageAttachmentsTable;
  support_macros: SupportMacrosTable;
  support_groups: SupportGroupsTable;
  geo_zones: GeoZonesTable;
  support_products: SupportProductsTable;
  support_group_members: SupportGroupMembersTable;
  support_agent_memberships: SupportAgentMembershipsTable;
  support_lines: SupportLinesTable;
  support_calls: SupportCallsTable;
  support_views: SupportViewsTable;
  support_rules: SupportRulesTable;
  case_escalations: CaseEscalationsTable;
  customer_assets: CustomerAssetsTable;
  kb_categories: KbCategoriesTable;
  knowledge_base: KnowledgeBaseTable;
  live_chat_sessions: LiveChatSessionsTable;
  live_chat_messages: LiveChatMessagesTable;
  tenant_companies: TenantCompaniesTable;
  analytics_kpis: AnalyticsKpisTable;
  tenants: TenantsTable;
  locations: LocationsTable;
  users: UsersTable;
  customers: CustomersTable;
  organizations: OrganizationsTable;
  organization_users: OrganizationUsersTable;
  customer_claim_codes: CustomerClaimCodesTable;
  leads: LeadsTable;
  deals: DealsTable;
  crm_activities: CrmActivitiesTable;
  crm_labels: CrmLabelsTable;
  crm_label_mappings: CrmLabelMappingsTable;
  crm_smart_views: CrmSmartViewsTable;
  crm_custom_field_defs: CrmCustomFieldDefsTable;
  crm_custom_field_values: CrmCustomFieldValuesTable;
  crm_lead_scoring_rules: CrmLeadScoringRulesTable;
  crm_pipeline_stages: CrmPipelineStagesTable;
  crm_search_history: CrmSearchHistoryTable;
  crm_tasks: CrmTasksTable;
  crm_sales_quotas: CrmSalesQuotasTable;
  crm_assignment_rules: CrmAssignmentRulesTable;
  crm_territories: CrmTerritoriesTable;
  crm_territory_members: CrmTerritoryMembersTable;
  crm_lead_stages: CrmLeadStagesTable;
  crm_terminology: CrmTerminologyTable;
  notes: NotesTable;
  note_labels: NoteLabelsTable;
  note_user_state: NoteUserStateTable;
  note_shares: NoteSharesTable;
  note_revisions: NoteRevisionsTable;
  shipment_cases: ShipmentCasesTable;
  stage_history: StageHistoryTable;
  workflows: WorkflowsTable;
  workflow_steps: WorkflowStepsTable;
  workflow_templates: WorkflowTemplatesTable;
  workflow_learning_signals: WorkflowLearningSignalsTable;
  workflow_template_proposals: WorkflowTemplateProposalsTable;
  activity_monitor_settings: ActivityMonitorSettingsTable;
  activity_samples: ActivitySamplesTable;
  workflow_instances: WorkflowInstancesTable;
  workflow_instance_events: WorkflowInstanceEventsTable;
  workflow_comm_queue: WorkflowCommQueueTable;
  workflow_step_runs: WorkflowStepRunsTable;
  seal_compartments: SealCompartmentsTable;
  seal_customer_tariffs: SealCustomerTariffsTable;
  seal_billed_events: SealBilledEventsTable;
  seal_tariff_charges: SealTariffChargesTable;
  seal_consignment_charges: SealConsignmentChargesTable;
  seal_zones: SealZonesTable;
  seal_locations: SealLocationsTable;
  seal_lots: SealLotsTable;
  seal_facility_licences: SealFacilityLicencesTable;
  seal_lot_revisions: SealLotRevisionsTable;
  seal_movements: SealMovementsTable;
  seal_guarantees: SealGuaranteesTable;
  seal_bond_overrides: SealBondOverridesTable;
  seal_consignments: SealConsignmentsTable;
  seal_containers: SealContainersTable;
  seal_appointments: SealAppointmentsTable;
  seal_discrepancies: SealDiscrepanciesTable;
  seal_customs_entries: SealCustomsEntriesTable;
  seal_documents: SealDocumentsTable;
  seal_examinations: SealExaminationsTable;
  seal_stock_account_periods: SealStockAccountPeriodsTable;
  seal_stock_account_lines: SealStockAccountLinesTable;
  seal_dg_segregation_rules: SealDgSegregationRulesTable;
  seal_reefer_readings: SealReeferReadingsTable;
  seal_cycle_counts: SealCycleCountsTable;
  seal_count_lines: SealCountLinesTable;
  seal_stock_transfers: SealStockTransfersTable;
  seal_transfer_lines: SealTransferLinesTable;
  seal_yard_slots: SealYardSlotsTable;
  seal_yard_moves: SealYardMovesTable;
  seal_container_assets: SealContainerAssetsTable;
  seal_container_transfers: SealContainerTransfersTable;
  seal_gate_ocr_scans: SealGateOcrScansTable;
  seal_container_surveys: SealContainerSurveysTable;
  seal_container_damage_items: SealContainerDamageItemsTable;
  seal_container_repair_estimates: SealContainerRepairEstimatesTable;
  seal_container_services: SealContainerServicesTable;
  seal_reefer_plugs: SealReeferPlugsTable;
  seal_reefer_telemetry: SealReeferTelemetryTable;
  seal_reefer_alerts: SealReeferAlertsTable;
  seal_rail_tracks: SealRailTracksTable;
  seal_rail_trains: SealRailTrainsTable;
  seal_rail_wagons: SealRailWagonsTable;
  seal_rail_load_plans: SealRailLoadPlansTable;
  seal_handling_units: SealHandlingUnitsTable;
  seal_edi_messages: SealEdiMessagesTable;
  seal_ledger_anchors: SealLedgerAnchorsTable;
  domain_events: DomainEventsTable;
  studio_event_outbox: StudioEventOutboxTable;
  studio_delivery_recoveries: StudioDeliveryRecoveryTable;
  sign_jurisdiction_rules: SignJurisdictionRulesTable;
  semantic_entities: SemanticEntitiesTable;
  metric_definitions: MetricDefinitionsTable;
  metric_alert_rules: MetricAlertRulesTable;
  metric_alert_events: MetricAlertEventsTable;
  data_quality_findings: DataQualityFindingsTable;
  seal_tasks: SealTasksTable;
  seal_equipment: SealEquipmentTable;
  seal_equipment_maintenance_records: SealEquipmentMaintenanceRecordsTable;
  seal_sensor_devices: SealSensorDevicesTable;
  seal_sensor_readings: SealSensorReadingsTable;
  seal_automation_rules: SealAutomationRulesTable;
  seal_automation_runs: SealAutomationRunsTable;
  seal_fulfillment_orders: SealFulfillmentOrdersTable;
  seal_fulfillment_lines: SealFulfillmentLinesTable;
  seal_dispatch_requests: SealDispatchRequestsTable;
  shipment_listeners: ShipmentListenersTable;
  chat_channels: ChatChannelsTable;
  chat_channel_members: ChatChannelMembersTable;
  chat_messages: ChatMessagesTable;
  chat_message_reactions: ChatMessageReactionsTable;
  case_documents: CaseDocumentsTable;
  expenses: ExpensesTable;
  charge_codes: ChargeCodesTable;
  shipment_job_charges: ShipmentJobChargesTable;
  finance_expenses: FinanceExpensesTable;
  case_messages: CaseMessagesTable;
  risk_flags: RiskFlagsTable;
  notifications: NotificationsTable;
  notification_mutes: NotificationMutesTable;
  // Declaration tables (TANESW)
  declarations: DeclarationsTable;
  clearos_case_declarations: {
    tenant_id: string;
    shipment_id: string;
    declaration_id: string;
    declared_at: Date;
    recorded_at: Generated<Date | null>;
  };
  declaration_items: DeclarationItemsTable;
  declaration_item_models: DeclarationItemModelsTable;
  declaration_notices: DeclarationNoticesTable;
  tax_lines: TaxLinesTable;
  declaration_attachments: DeclarationAttachmentsTable;
  declaration_events: DeclarationEventsTable;
  declaration_ledger_anchors: DeclarationLedgerAnchorsTable;
  // Demurrage Engine
  demurrage_tariffs: DemurrageTariffsTable;
  container_tracking: ContainerTrackingTable;
  // Quotations
  quotations: QuotationsTable;
  quotation_lines: QuotationLinesTable;
  carriers: CarriersTable;
  freight_rate_cards: FreightRateCardsTable;
  carrier_rate_contracts: CarrierRateContractsTable;
  freight_bookings: FreightBookingsTable;
  // Road Consignments
  road_consignments: RoadConsignmentsTable;
  consignment_trips: ConsignmentTripsTable;
  border_crossings: BorderCrossingsTable;
  // Finance Pipeline
  vendor_bills: VendorBillsTable;
  client_invoices: ClientInvoicesTable;
  // Shipment Ops
  shipment_tasks: ShipmentTasksTable;
  shipment_time_entries: ShipmentTimeEntriesTable;
  task_comments: TaskCommentsTable;
  task_checklists: TaskChecklistsTable;
  task_checklist_items: TaskChecklistItemsTable;
  shipment_notes: ShipmentNotesTable;
  shipment_participant_customers: ShipmentParticipantCustomersTable;
  // HR Module
  hr_departments: HrDepartmentsTable;
  hr_designations: HrDesignationsTable;
  hr_shifts: HrShiftsTable;
  hr_shift_assignments: HrShiftAssignmentsTable;
  hr_attendance: HrAttendanceTable;
  hr_leaves: HrLeavesTable;
  hr_clock_sessions: HrClockSessionsTable;
  hr_clock_breaks: HrClockBreaksTable;
  attendance_devices: AttendanceDevicesTable;
  attendance_device_enrollments: AttendanceDeviceEnrollmentsTable;
  attendance_device_events: AttendanceDeviceEventsTable;
  attendance_device_sync_logs: AttendanceDeviceSyncLogsTable;
  user_presence: UserPresenceTable;
  hr_timesheet_approvals: HrTimesheetApprovalsTable;
  hr_job_openings: HrJobOpeningsTable;
  hr_candidates: HrCandidatesTable;
  hr_interviews: HrInterviewsTable;
  hr_applications: HrApplicationsTable;
  hr_requisitions: HrRequisitionsTable;
  hr_offers: HrOffersTable;
  hr_headcount_plans: HrHeadcountPlansTable;
  hr_training_courses: HrTrainingCoursesTable;
  hr_training_enrollments: HrTrainingEnrollmentsTable;
  bliss_calls: BlissCallsTable;
  bliss_meetings: BlissMeetingsTable;
  bliss_meeting_participants: BlissMeetingParticipantsTable;
  bliss_meeting_polls: BlissMeetingPollsTable;
  bliss_meeting_poll_votes: BlissMeetingPollVotesTable;
  bliss_meeting_questions: BlissMeetingQuestionsTable;
  bliss_meeting_question_upvotes: BlissMeetingQuestionUpvotesTable;
  bliss_meeting_transcript_lines: BlissMeetingTranscriptLinesTable;
  bliss_meeting_waiting_room: BlissMeetingWaitingRoomTable;
  bliss_meeting_breakout_rooms: BlissMeetingBreakoutRoomsTable;
  bliss_meeting_breakout_assignments: BlissMeetingBreakoutAssignmentsTable;
  bliss_meeting_summaries: BlissMeetingSummariesTable;
  hr_payroll: HrPayrollTable;
  hr_announcements: HrAnnouncementsTable;
  hr_holidays: HrHolidaysTable;
  hr_teams: HrTeamsTable;
  hr_team_members: HrTeamMembersTable;
  hr_invitations: HrInvitationsTable;
  hr_delete_requests: HrDeleteRequestsTable;
  hr_login_history: HrLoginHistoryTable;
  hr_devices: HrDevicesTable;
  hr_assignments: HrAssignmentsTable;
  hr_time_corrections: HrTimeCorrectionsTable;
  hr_activity_log: HrActivityLogTable;
  password_reset_tokens: PasswordResetTokensTable;
  // HR Time Tracking
  hr_tasks: HrTasksTable;
  hr_time_entries: HrTimeEntriesTable;
  // Org Chart
  org_chart_nodes: OrgChartNodesTable;
  // Role permissions matrix
  org_permissions: OrgPermissionsTable;
  // Sales Invoices
  sales_invoices: SalesInvoicesTable;
  sales_invoice_lines: SalesInvoiceLinesTable;
  invoice_payments: InvoicePaymentsTable;
  gateway_checkout_sessions: GatewayCheckoutSessionsTable;
  pos_sale_line_returns: PosSaleLineReturnsTable;
  invoice_notes: InvoiceNotesTable;
  invoice_tasks: InvoiceTasksTable;
  invoice_reminders: InvoiceRemindersTable;
  invoice_activity_log: InvoiceActivityLogTable;
  credit_notes: CreditNotesTable;
  credit_note_lines: CreditNoteLinesTable;
  fixed_assets: FixedAssetsTable;
  fixed_asset_depreciation_entries: FixedAssetDepreciationEntriesTable;
  budgets: BudgetsTable;
  budget_lines: BudgetLinesTable;
  bank_statements: BankStatementsTable;
  bank_statement_lines: BankStatementLinesTable;
  fx_rates: FxRatesTable;
  gl_periods: GlPeriodsTable;
  bill_activity_log: BillActivityLogTable;
  tax_codes: TaxCodesTable;
  // Statutory payroll. Tenant-scoped like everything else here — every query
  // still needs its own explicit tenant_id filter.
  hr_overtime_requests: HrOvertimeRequestsTable;
  hr_leave_types: HrLeaveTypesTable;
  hr_leave_balances: HrLeaveBalancesTable;
  payroll_tax_bands: PayrollTaxBandsTable;
  payroll_contribution_schemes: PayrollContributionSchemesTable;
  payroll_component_types: PayrollComponentTypesTable;
  payroll_employee_components: PayrollEmployeeComponentsTable;
  payroll_runs: PayrollRunsTable;
  payroll_payslips: PayrollPayslipsTable;
  // Lens — platform-scoped, no tenant_id by design.
  lens_areas: LensAreasTable;
  lens_cycles: LensCyclesTable;
  lens_items: LensItemsTable;
  lens_events: LensEventsTable;
  lens_integrations: LensIntegrationsTable;
  lens_links: LensLinksTable;
  lens_columns: LensColumnsTable;
  lens_projects: LensProjectsTable;
  lens_repositories: LensRepositoriesTable;
  lens_connection_instances: LensConnectionInstancesTable;
  lens_project_repositories: LensProjectRepositoriesTable;
  lens_project_connections: LensProjectConnectionsTable;
  lens_releases: LensReleasesTable;
  lens_reports: LensReportsTable;
  lens_snapshots: LensSnapshotsTable;
  lens_webhooks_inbox: LensWebhooksInboxTable;
  lens_outbox_events: LensOutboxEventsTable;
  lens_comments: LensCommentsTable;
  lens_item_relations: LensItemRelationsTable;
  lens_saved_filters: LensSavedFiltersTable;
  vat_periods: VatPeriodsTable;
  tax_registrations: TaxRegistrationsTable;
  tax_code_components: TaxCodeComponentsTable;
  tax_jurisdictions: TaxJurisdictionsTable;
  // Suppliers / Vendors
  products: ProductsTable;
  product_categories: ProductCategoriesTable;
  product_reviews: ProductReviewsTable;
  customer_product_prices: CustomerProductPricesTable;
  suppliers: SuppliersTable;
  // Ondi (Identity & Access)
  sso_providers: SsoProvidersTable;
  // Supplier Bills
  supplier_bills: SupplierBillsTable;
  supplier_bill_lines: SupplierBillLinesTable;
  bill_payments: BillPaymentsTable;
  wht_rate_reference: WhtRateReferenceTable;
  wht_rates: WhtRatesTable;
  wht_deductions: WhtDeductionsTable;
  wht_remittances: WhtRemittancesTable;
  cit_rate_reference: CitRateReferenceTable;
  cit_rates: CitRatesTable;
  cit_adjustments: CitAdjustmentsTable;
  cit_returns: CitReturnsTable;
  cit_installments: CitInstallmentsTable;
  deferred_tax_computations: DeferredTaxComputationsTable;
  dividends: DividendsTable;
  fx_revaluations: FxRevaluationsTable;
  ap_approval_workflows: ApApprovalWorkflowsTable;
  customer_credits: CustomerCreditsTable;
  customer_credit_applications: CustomerCreditApplicationsTable;
  customer_credit_refunds: CustomerCreditRefundsTable;
  gift_cards: GiftCardsTable;
  gift_card_transactions: GiftCardTransactionsTable;
  loyalty_programs: LoyaltyProgramsTable;
  loyalty_transactions: LoyaltyTransactionsTable;
  warranties: WarrantiesTable;
  warranty_claims: WarrantyClaimsTable;
  bookable_resources: BookableResourcesTable;
  resource_bookings: ResourceBookingsTable;
  recurring_bills: RecurringBillsTable;
  recurring_invoices: RecurringInvoicesTable;
  // Tenant Settings
  tenant_settings: TenantSettingsTable;
  report_definitions: ReportDefinitionsTable;
  report_runs: ReportRunsTable;
  query_builder_runs: QueryBuilderRunsTable;
  // Signup / Onboarding
  packages: PackagesTable;
  package_addons: PackageAddonsTable;
  tenant_addons: TenantAddonsTable;
  tenant_plan_changes: TenantPlanChangesTable;
  subscription_currency_changes: {
    tenant_id: string;
    from_plan: string;
    to_plan: string;
    billing_cycle: 'monthly' | 'annual';
    currency: string;
    effective_at: Date;
    requested_by: string | null;
    status: 'scheduled' | 'applied' | 'blocked';
    blocked_reason: string | null;
  };
  esb_wallets: EsbWalletsTable;
  esb_checkout_requests: EsbCheckoutRequestsTable;
  esb_postings: EsbPostingsTable;
  esb_operations: EsbOperationsTable;
  tenant_service_config: TenantServiceConfigTable;
  provider_rates: ProviderRatesTable;
  onboarding_journeys: OnboardingJourneysTable;
  tenant_activation_checkpoints: TenantActivationCheckpointsTable;
  user_tour_progress: UserTourProgressTable;
  implementation_engagements: ImplementationEngagementsTable;
  support_time_entries: SupportTimeEntriesTable;
  support_cost_config: SupportCostConfigTable;
  tenant_feature_flags: TenantFeatureFlagsTable;
  tenant_usage_counters: TenantUsageCountersTable;
  package_app_quotas: PackageAppQuotasTable;
  tenant_app_usage_counters: TenantAppUsageCountersTable;
  platform_transactions: PlatformTransactionsTable;
  platform_activity_log: PlatformActivityLogTable;
  platform_domains: PlatformDomainsTable;
  task_lists: TaskListsTable;
  tasks: TasksTable;
  task_subtasks: TaskSubtasksTable;
  task_time_entries: TaskTimeEntriesTable;
  task_dependencies: TaskDependenciesTable;
  projects: ProjectsTable;
  project_members: ProjectMembersTable;
  milestones: MilestonesTable;
  contracts: ContractsTable;
  contract_renewals: ContractRenewalsTable;
  project_activity_log: ProjectActivityLogTable;
  project_templates: ProjectTemplatesTable;
  project_pins: ProjectPinsTable;
  project_bookmarks: ProjectBookmarksTable;
  store_installed_apps: StoreInstalledAppsTable;
  marketplace_app_versions: MarketplaceAppVersionsTable;
  store_app_lifecycle_events: StoreAppLifecycleEventsTable;
  project_discussions: ProjectDiscussionsTable;
  contract_comments: ContractCommentsTable;
  task_collaborators: TaskCollaboratorsTable;
  task_activity_log: TaskActivityLogTable;
  todo_comments: TodoCommentsTable;
  task_list_shares: TaskListSharesTable;
  calendar_events: CalendarEventsTable;
  calendar_event_overrides: CalendarEventOverridesTable;
  calendar_event_reminder_sends: CalendarEventReminderSendsTable;
  booking_pages: BookingPagesTable;
  calendar_sync_connections: CalendarSyncConnectionsTable;
  sms_groups: SmsGroupsTable;
  sms_group_members: SmsGroupMembersTable;
  sms_templates: SmsTemplatesTable;
  sms_campaigns: SmsCampaignsTable;
  sms_messages: SmsMessagesTable;
  sms_gateways: SmsGatewaysTable;
  sms_sender_ids: SmsSenderIdsTable;
  sms_opt_outs: SmsOptOutsTable;
  sms_inbound_messages: SmsInboundMessagesTable;
  user_app_settings: UserAppSettingsTable;
  // AWB / BL Tracking
  freight_booking_sequences: { tenant_id: string; year: number; last_number: number };
  tracking_snapshots: TrackingSnapshotsTable;
  cargotracker_activations: {
    tenant_id: string;
    tracking_type: string;
    tracking_number: string;
    snapshot_id: string;
    activated_at: Generated<Date | null>;
  };
  // General Ledger
  chart_of_accounts: ChartOfAccountsTable;
  journal_entries: JournalEntriesTable;
  accounting_entities: AccountingEntitiesTable;
  intercompany_transactions: IntercompanyTransactionsTable;
  journal_lines: JournalLinesTable;
  // Purchase Orders
  purchase_orders: PurchaseOrdersTable;
  purchase_order_lines: PurchaseOrderLinesTable;
  purchase_order_receipts: PurchaseOrderReceiptsTable;
  purchase_order_receipt_lines: PurchaseOrderReceiptLinesTable;
  purchase_order_returns: PurchaseOrderReturnsTable;
  supplier_return_credit_evidence: SupplierReturnCreditEvidenceTable;
  // Accounting Integrations
  accounting_integrations: AccountingIntegrationsTable;
  accounting_marketplace_requests: AccountingMarketplaceRequestsTable;
  email_messages: EmailMessagesTable;
  email_templates: EmailTemplatesTable;
  email_outbox: EmailOutboxTable;
  user_email_accounts: UserEmailAccountsTable;
  email_remote_messages: EmailRemoteMessagesTable;
  email_live_checks: EmailLiveChecksTable;
  tenant_mail_provider_connections: TenantMailProviderConnectionsTable;
  email_signatures: EmailSignaturesTable;
  email_send_identities: EmailSendIdentitiesTable;
  email_filters: EmailFiltersTable;
  email_labels: EmailLabelsTable;
  email_quick_templates: EmailQuickTemplatesTable;
  email_template_groups: EmailTemplateGroupsTable;
  email_system_template_layouts: EmailSystemTemplateLayoutsTable;
  shipment_report_shares: ShipmentReportSharesTable;
  transit_route_rates: TransitRouteRatesTable;
  petti_wallets: PettiWalletsTable;
  petti_workflows: PettiWorkflowsTable;
  petti_deposits: PettiDepositsTable;
  petti_withdrawal_requests: PettiWithdrawalRequestsTable;
  petti_transfers: PettiTransfersTable;
  petti_flags: PettiFlagsTable;
  petti_counters: PettiCountersTable;
  accounting_sync_logs: AccountingSyncLogsTable;
  finance_accounting_outbox: FinanceAccountingOutboxTable;
  accounting_integration_entity_map: AccountingIntegrationEntityMapTable;
  user_totp: UserTotpTable;
  ondi_credentials: OndiCredentialsTable;
  ondi_auth_events: OndiAuthEventsTable;
  ondi_kyc_submissions: OndiKycSubmissionsTable;
  ondi_org_kyb: OndiOrgKybTable;
  ondi_org_roles: OndiOrgRolesTable;
  ondi_org_role_members: OndiOrgRoleMembersTable;
  ondi_org_groups: OndiOrgGroupsTable;
  ondi_org_group_members: OndiOrgGroupMembersTable;
  ondi_org_group_roles: OndiOrgGroupRolesTable;
  ondi_org_access_requests: OndiOrgAccessRequestsTable;
  ondi_org_access_request_approvals: OndiOrgAccessRequestApprovalsTable;
  tenant_join_requests: TenantJoinRequestsTable;
  user_app_access: UserAppAccessTable;
  hr_cases: HrCasesTable;
  hr_case_notes: HrCaseNotesTable;
  hr_checklist_templates: HrChecklistTemplatesTable;
  hr_checklist_template_items: HrChecklistTemplateItemsTable;
  hr_checklists: HrChecklistsTable;
  hr_checklist_items: HrChecklistItemsTable;
  hr_benefit_plans: HrBenefitPlansTable;
  hr_benefit_enrollments: HrBenefitEnrollmentsTable;
  ondi_access_review_campaigns: OndiAccessReviewCampaignsTable;
  ondi_access_review_items: OndiAccessReviewItemsTable;
  ondi_automation_log: OndiAutomationLogTable;
  ondi_visitors: OndiVisitorsTable;
  tenant_marketplace_installs: TenantMarketplaceInstallsTable;
  marketplace_apps: MarketplaceAppsTable;
  ondi_oidc_signing_keys: OndiOidcSigningKeysTable;
  ondi_oauth_clients: OndiOauthClientsTable;
  ondi_oauth_consents: OndiOauthConsentsTable;
  mcp_workspace_policy: McpWorkspacePolicyTable;
  mcp_tool_settings: McpToolSettingsTable;
  mcp_connections: McpConnectionsTable;
  mcp_call_log: McpCallLogTable;
  mcp_write_requests: McpWriteRequestsTable;
  mcp_oauth_codes: McpOauthCodesTable;
  mcp_refresh_tokens: McpRefreshTokensTable;
  mcp_sessions: McpSessionsTable;
  ondi_saml_sp_clients: OndiSamlSpClientsTable;
  ondi_saml_idp_signing_keys: OndiSamlIdpSigningKeysTable;
  ondi_saml_idp_sessions: OndiSamlIdpSessionsTable;
  ondi_wallet_items: OndiWalletItemsTable;
  ondi_wallet_shares: OndiWalletSharesTable;
  ondi_recovery_contacts: OndiRecoveryContactsTable;
  ondi_recovery_requests: OndiRecoveryRequestsTable;
  ondi_trust_score_snapshots: OndiTrustScoreSnapshotsTable;
  workflow_studio_apps: WorkflowStudioAppsTable;
  workflow_studio_runs: WorkflowStudioRunsTable;
  announcements: AnnouncementsTable;
  announcement_dismissals: AnnouncementDismissalsTable;
  ai_conversations: AiConversationsTable;
  ai_messages: AiMessagesTable;
  ai_memory: AiMemoryTable;
  workflow_automations: WorkflowAutomationsTable;
  agent_identities: AgentIdentitiesTable;
  agent_tool_grants: AgentToolGrantsTable;
  agent_runs: AgentRunsTable;
  agent_run_steps: AgentRunStepsTable;
  agent_approvals: AgentApprovalsTable;
  agent_approval_decisions: AgentApprovalDecisionsTable;
  agent_artifacts: AgentArtifactsTable;
  agent_evidence: AgentEvidenceTable;
  agent_credit_ledger: AgentCreditLedgerTable;
  payment_methods: PaymentMethodsTable;
  subscription_invoices: SubscriptionInvoicesTable;
  billing_webhook_events: BillingWebhookEventsTable;
  pending_signups: PendingSignupsTable;
  onboarding_drafts: OnboardingDraftsTable;
  cloud_retention_policies: CloudRetentionPoliciesTable;
  invoice_sequences: InvoiceSequencesTable;
  customer_invoice_sequences: CustomerInvoiceSequencesTable;
  platform_support_tickets: PlatformSupportTicketsTable;
  staff_roles: StaffRolesTable;
  staff_members: StaffMembersTable;
  staff_role_grants: StaffRoleGrantsTable;
  staff_permission_overrides: StaffPermissionOverridesTable;
  staff_scope_grants: StaffScopeGrantsTable;
  staff_teams: StaffTeamsTable;
  staff_team_members: StaffTeamMembersTable;
  staff_team_products: StaffTeamProductsTable;
  staff_team_customers: StaffTeamCustomersTable;
  staff_customer_accounts: StaffCustomerAccountsTable;
  staff_customer_contacts: StaffCustomerContactsTable;
  staff_assignment_history: StaffAssignmentHistoryTable;
  platform_case_events: PlatformCaseEventsTable;
  staff_sla_policies: StaffSlaPoliciesTable;
  staff_business_hours: StaffBusinessHoursTable;
  staff_routing_rules: StaffRoutingRulesTable;
  platform_incidents: PlatformIncidentsTable;
  platform_incident_customers: PlatformIncidentCustomersTable;
  staff_access_sessions: StaffAccessSessionsTable;
  staff_access_session_events: StaffAccessSessionEventsTable;
  staff_audit_log: StaffAuditLogTable;
  platform_support_attachments: PlatformSupportAttachmentsTable;
  platform_support_messages: PlatformSupportMessagesTable;
  // Onsite Infrastructure Platform
  onsite_projects: OnsiteProjectsTable;
  onsite_domains: OnsiteDomainsTable;
  onsite_dns_zones: OnsiteDnsZonesTable;
  onsite_dns_records: OnsiteDnsRecordsTable;
  onsite_ssl_certificates: OnsiteSslCertificatesTable;
  onsite_websites: OnsiteWebsitesTable;
  onsite_applications: OnsiteApplicationsTable;
  onsite_environments: OnsiteEnvironmentsTable;
  onsite_secrets: OnsiteSecretsTable;
  onsite_deployments: OnsiteDeploymentsTable;
  onsite_servers: OnsiteServersTable;
  onsite_provider_connections: OnsiteProviderConnectionsTable;
  onsite_health_checks: OnsiteHealthChecksTable;
  onsite_health_check_results: OnsiteHealthCheckResultsTable;
  onsite_backups: OnsiteBackupsTable;
  agency_managed_tenants: AgencyManagedTenantsTable;
  onsite_agency_profiles: OnsiteAgencyProfilesTable;
  onsite_email_domains: OnsiteEmailDomainsTable;
  onsite_email_mailboxes: OnsiteEmailMailboxesTable;
  referral_commissions: ReferralCommissionsTable;
  // NexusHR Core
  hr_legal_entities: HrLegalEntitiesTable;
  hr_locations: HrLocationsTable;
  hr_cost_centers: HrCostCentersTable;
  hr_job_catalog: HrJobCatalogTable;
  hr_compensations: HrCompensationsTable;
  hr_compensation_components: HrCompensationComponentsTable;
  // NexusHR Workflows
  // NexusHR Documents & Assets
  hr_documents: HrDocumentsTable;
  hr_contracts: HrContractsTable;
  hr_emergency_contacts: HrEmergencyContactsTable;
  hr_document_templates: HrDocumentTemplatesTable;
  hr_document_requirements: HrDocumentRequirementsTable;
  hr_signature_requests: HrSignatureRequestsTable;
  hr_signature_events: HrSignatureEventsTable;
  hr_assets: HrAssetsTable;
  // NexusHR Performance & Wellness
  hr_goals: HrGoalsTable;
  hr_goal_checkins: HrGoalCheckinsTable;
  hr_review_cycles: HrReviewCyclesTable;
  hr_review_templates: HrReviewTemplatesTable;
  hr_review_instances: HrReviewInstancesTable;
  hr_feedback_notes: HrFeedbackNotesTable;
  hr_survey_templates: HrSurveyTemplatesTable;
  hr_survey_instances: HrSurveyInstancesTable;
  hr_survey_responses: HrSurveyResponsesTable;
  hr_wellness_programs: HrWellnessProgramsTable;
  // Contacts App
  contacts: ContactsTable;
  parties: PartiesTable;
  party_people: PartyPeopleTable;
  party_organizations: PartyOrganizationsTable;
  party_channels: PartyChannelsTable;
  party_affiliations: PartyAffiliationsTable;
  party_relationships: PartyRelationshipsTable;
  party_external_refs: PartyExternalRefsTable;
  party_shares: PartySharesTable;
  contact_emails: ContactEmailsTable;
  contact_phones: ContactPhonesTable;
  contact_labels: ContactLabelsTable;
  contact_label_mappings: ContactLabelMappingsTable;
  contact_activity_log: ContactActivityLogTable;
  contact_sync_connections: ContactSyncConnectionsTable;
  contact_smart_groups: ContactSmartGroupsTable;
  // ComplyOS
  comply_certificates:   ComplyCertificatesTable;
  comply_applications:   ComplyApplicationsTable;
  comply_obligations:    ComplyObligationsTable;
  comply_renewals:       ComplyRenewalsTable;
  comply_agency_syncs:   ComplyAgencySyncsTable;
  comply_agency_directory: ComplyAgencyDirectoryTable;
  comply_reminders:        ComplyRemindersTable;
  comply_profiles:              ComplyProfilesTable;
  comply_obligation_rules:      ComplyObligationRulesTable;
  comply_legal_firms:        ComplyLegalFirmsTable;
  comply_legal_engagements: ComplyLegalEngagementsTable;
  comply_legal_milestones:  ComplyLegalMilestonesTable;
  comply_legal_messages:    ComplyLegalMessagesTable;
  comply_brela_search_history: ComplyBrelaSearchHistoryTable;
  comply_license_catalog: ComplyLicenseCatalogTable;
  // Phase F — canonical permit engine (migration 644)
  comply_requirement_definitions: ComplyRequirementDefinitionsTable;
  comply_fee_definitions: ComplyFeeDefinitionsTable;
  comply_lifecycle_cycles: ComplyLifecycleCyclesTable;
  comply_lifecycle_evidence: ComplyLifecycleEvidenceTable;
  comply_jurisdiction_packs: ComplyJurisdictionPacksTable;
  // Phase G — permit capture + cross-app checks (migration 645)
  comply_permit_candidates: ComplyPermitCandidatesTable;
  comply_permit_checks: ComplyPermitChecksTable;
  comply_app_coverage: ComplyAppCoverageTable;
  // Phase H — industry workflows (migration 646)
  industry_workflow_definitions: IndustryWorkflowDefinitionsTable;
  industry_app_matrix: IndustryAppMatrixTable;
  tenant_workflow_instances: TenantWorkflowInstancesTable;
  workflow_transactions: WorkflowTransactionsTable;
  launch_cases: LaunchCasesTable;
  launch_case_sites: LaunchCaseSitesTable;
  launch_case_products: LaunchCaseProductsTable;
  launch_plan_items: LaunchPlanItemsTable;
  launch_plan_snapshots: LaunchPlanSnapshotsTable;
  provider_client_portfolios: ProviderClientPortfoliosTable;
  delegation_mandates: DelegationMandatesTable;
  mandate_staff_assignments: MandateStaffAssignmentsTable;
  delegation_audit_log: DelegationAuditLogTable;
  provider_engagements: ProviderEngagementsTable;
  marketplace_provider_listings: MarketplaceProviderListingsTable;
  marketplace_enquiries: MarketplaceEnquiriesTable;
  marketplace_quotations: MarketplaceQuotationsTable;
  marketplace_assignments: MarketplaceAssignmentsTable;
  marketplace_milestones: MarketplaceMilestonesTable;
  marketplace_disputes: MarketplaceDisputesTable;
  platform_metric_snapshots: PlatformMetricSnapshotsTable;
  tenant_metric_snapshots: TenantMetricSnapshotsTable;
  tenant_resource_limits: TenantResourceLimitsTable;
  durable_jobs: DurableJobsTable;
  bulk_operations: BulkOperationsTable;
  // CMS (platform pages + OneSite tenant pages)
  cms_sites: CmsSitesTable;
  cms_site_settings: CmsSiteSettingsTable;
  cms_pages: CmsPagesTable;
  cms_posts: CmsPostsTable;
  cms_comments: CmsCommentsTable;
  cms_media: CmsMediaTable;
  cms_content_models: CmsContentModelsTable;
  cms_content_fields: CmsContentFieldsTable;
  cms_content_entries: CmsContentEntriesTable;
  cms_components: CmsComponentsTable;
  cms_revisions: CmsRevisionsTable;
  cms_nav_items: CmsNavItemsTable;
  cms_webhooks: CmsWebhooksTable;
  cms_role_capabilities: CmsRoleCapabilitiesTable;
  cms_saved_filters: CmsSavedFiltersTable;
  cms_forms: CmsFormsTable;
  cms_form_submissions: CmsFormSubmissionsTable;
  cms_pageview_daily: CmsPageviewDailyTable;
  cms_experiments: CmsExperimentsTable;
  cms_workflow_states: CmsWorkflowStatesTable;
  cms_workflow_transitions: CmsWorkflowTransitionsTable;
  cms_approvals: CmsApprovalsTable;
  cms_releases: CmsReleasesTable;
  privacy_policy_versions: PrivacyPolicyVersionsTable;
  privacy_policy_acknowledgements: PrivacyPolicyAcknowledgementsTable;
  cms_release_items: CmsReleaseItemsTable;
  cms_content_comments: CmsContentCommentsTable;
  cms_translation_groups: CmsTranslationGroupsTable;
  // TRA VFD Integration
  tra_vfd_config: TraVfdConfigTable;
  // Customs Intelligence Suite
  hs_codes: HsCodesTable;
  carrier_directory: CarrierDirectoryTable;
  trade_institutions: TradeInstitutionsTable;
  trade_procedures: TradeProceduresTable;
  trade_procedure_steps: TradeProcedureStepsTable;
  trade_procedure_prechecks: TradeProcedurePrechecksTable;
  trade_wizard_usage_counters: TradeWizardUsageCountersTable;
  trade_wizard_runs: TradeWizardRunsTable;
  trade_wizard_searches: TradeWizardSearchesTable;
  wma_hs_codes: WmaHsCodesTable;
  compliance_check_log: ComplianceCheckLogTable;
  icd_directory: IcdDirectoryTable;
  clearing_agents_registry: ClearingAgentsRegistryTable;
  eac_excise_schedules: EacExciseSchedulesTable;
  port_tariff_items: PortTariffItemsTable;
  clearos_rate_card_items: ClearosRateCardItemsTable;
  landed_cost_shares: LandedCostSharesTable;
  reference_countries: ReferenceCountriesTable;
  landed_cost_share_leads: LandedCostShareLeadsTable;
  customs_penalties: CustomsPenaltiesTable;
  sanctions_entries: SanctionsEntriesTable;
  sanctions_aliases: SanctionsAliasesTable;
  sanctions_sync_runs: SanctionsSyncRunsTable;
  sanctions_screenings: SanctionsScreeningsTable;
  dangerous_goods_reference: DangerousGoodsReferenceTable;
  dg_declarations: DgDeclarationsTable;
  origin_rules: OriginRulesTable;
  certificates_of_origin: CertificatesOfOriginTable;
  delivery_documents: DeliveryDocumentsTable;
  delivery_document_lines: DeliveryDocumentLinesTable;
  depot_equipment: DepotEquipmentTable;
  equipment_interchange_receipts: EquipmentInterchangeReceiptsTable;
  landed_cost_records: LandedCostRecordsTable;
  lc_rate_cards: LcRateCardsTable;
  lc_rate_card_items: LcRateCardItemsTable;
  lc_estimates: LcEstimatesTable;
  lc_estimate_items: LcEstimateItemsTable;
  lc_estimate_lines: LcEstimateLinesTable;
  lc_document_checks: LcDocumentChecksTable;
  lc_proformas: LcProformasTable;
  hudubi_widget_definitions: HuduBIWidgetDefinitionsTable;
  hs_classification_events: HsClassificationEventsTable;
  trade_wizard_outcomes: TradeWizardOutcomesTable;
  compliance_outcomes: ComplianceOutcomesTable;
  vessel_positions: VesselPositionsTable;
  geofences: GeofencesTable;
  geofence_events: GeofenceEventsTable;
  // Tracking (Vehicle GPS)
  vehicles: VehiclesTable;
  vehicle_assignments: VehicleAssignmentsTable;
  vehicle_positions: VehiclePositionsTable;
  vehicle_issue_events: VehicleIssueEventsTable;
  vehicle_sensor_snapshots: VehicleSensorSnapshotsTable;
  vehicle_geofence_events: VehicleGeofenceEventsTable;
  drivers: DriversTable;
  vehicle_vendors: VehicleVendorsTable;
  trips: TripsTable;
  trip_stops: TripStopsTable;
  seal_pick_waves: SealPickWavesTable;
  seal_pick_wave_lines: SealPickWaveLinesTable;
  seal_reslot_decisions: SealReslotDecisionsTable;
  ops_exception_actions: OpsExceptionActionsTable;
  trip_stop_attempts: TripStopAttemptsTable;
  trip_itinerary_revisions: TripItineraryRevisionsTable;
  driver_itinerary_links: DriverItineraryLinksTable;
  dispatch_settings: DispatchSettingsTable;
  hudufreight_departures: {
    tenant_id: string;
    trip_id: string;
    departed_at: Date;
    recorded_at: Generated<Date | null>;
  };
  maintenance_records: MaintenanceRecordsTable;
  parts_stock: PartsStockTable;
  parts_stock_movements: PartsStockMovementsTable;
  fuel_logs: FuelLogsTable;
  vehicle_documents: VehicleDocumentsTable;
  transporters: TransportersTable;
  trailers: TrailersTable;
  trailer_documents: TrailerDocumentsTable;
  fleet_reminders: FleetRemindersTable;
  driver_messages: DriverMessagesTable;
  fleet_alerts: FleetAlertsTable;
  warehouse_locations: WarehouseLocationsTable;
  warehouse_dock_appointments: WarehouseDockAppointmentsTable;
  warehouse_dock_appointment_revisions: WarehouseDockAppointmentRevisionsTable;
  seal_dock_closures: SealDockClosuresTable;
  trip_eta_updates: TripEtaUpdatesTable;
  cargo_manifests: CargoManifestsTable;
  cargo_items: CargoItemsTable;
  cargo_damage_claims: CargoDamageClaimsTable;
  vehicle_issues: VehicleIssuesTable;
  vehicle_expenses: VehicleExpensesTable;
  vehicle_meter_readings: VehicleMeterReadingsTable;
  // Cloud / Drive File Manager
  cloud_files: CloudFilesTable;
  resource_file_links: ResourceFileLinksTable;
  cloud_file_shares: CloudFileSharesTable;
  cloud_file_comments: CloudFileCommentsTable;
  cloud_file_versions: CloudFileVersionsTable;
  cloud_upload_sessions: CloudUploadSessionsTable;
  cloud_file_invites: CloudFileInvitesTable;
  // Communication Event Registry
  comm_events: CommEventsTable;
  tenant_event_configs: TenantEventConfigsTable;
  comm_delivery_log: CommDeliveryLogTable;
  comm_delivery_attempts: CommDeliveryAttemptsTable;
  comm_notification_preferences: CommNotificationPreferencesTable;
  email_template_revisions: EmailTemplateRevisionsTable;
  // Marketplace Email Templates
  marketplace_email_templates: MarketplaceEmailTemplatesTable;
  tenant_marketplace_imports: TenantMarketplaceImportsTable;
  cloud_file_access_log: CloudFileAccessLogTable;
  cloud_storage_connections: CloudStorageConnectionsTable;
  cloud_external_files: CloudExternalFilesTable;
  cloud_drives: CloudDrivesTable;
  cloud_drive_members: CloudDriveMembersTable;
  // Entitlements (package-gated features + per-app maintenance status)
  package_features: PackageFeaturesTable;
  app_status: AppStatusTable;
  commercial_products: CommercialProductsTable;
  commercial_pricing_drafts: {
    bundle_key: string;
    revision: number;
    configuration: string;
    updated_by: string;
    updated_at: Generated<Date>;
    tested_revision: Generated<number | null>;
  };
  freight_usage_invoice_drafts: {
    id: Generated<string>;
    tenant_id: string;
    period_start: ColumnType<string | Date, string, never>;
    period_end: ColumnType<string | Date, string, never>;
    snapshot: ColumnType<unknown, string, never>;
    created_by: string;
    created_at: Generated<Date>;
  };
  freight_usage_pilot: {
    tenant_id: string;
    invited_by: string;
    invited_at: Generated<Date>;
    accepted_by: Generated<string | null>;
    accepted_at: Generated<Date | null>;
    starts_at: Generated<Date | null>;
    bundle_key: Generated<string>;
    rate_revision: Generated<number | null>;
  };
  freight_pilot_invoice_drafts: {
    id: Generated<string>;
    tenant_id: string;
    period_start: ColumnType<string | Date, string, never>;
    period_end: ColumnType<string | Date, string, never>;
    snapshot: ColumnType<unknown, string, never>;
    created_by: string;
    created_at: Generated<Date>;
    status: Generated<'draft' | 'invoiced' | 'paid'>;
    gateway_tx_ref: string | null;
    gateway_tx_id: string | null;
    invoiced_at: Date | null;
    paid_at: Date | null;
  };
  commercial_pricing_versions: {
    bundle_key: string;
    revision: number;
    effective_on: string;
    configuration: string;
    published_by: string;
    published_at: Generated<Date>;
  };
  tenant_product_subscriptions: TenantProductSubscriptionsTable;
  // Public/partner API layer
  api_keys: ApiKeysTable;
  api_usage_events: ApiUsageEventsTable;
  http_idempotency_keys: HttpIdempotencyKeysTable;
  dead_letter_actions: DeadLetterActionsTable;
  platform_branding_assets: PlatformBrandingAssetsTable;
  tenant_logo_assets: TenantLogoAssetsTable;
  // eSign — signature envelopes, recipients, fields, audit trail, templates
  sign_envelopes: SignEnvelopesTable;
  sign_recipients: SignRecipientsTable;
  sign_certifiers: SignCertifiersTable;
  sign_fields: SignFieldsTable;
  sign_events: SignEventsTable;
  sign_templates: SignTemplatesTable;
  sign_generated_documents: SignGeneratedDocumentsTable;
  sign_verifications: SignVerificationsTable;
  sign_signing_keys: SignSigningKeysTable;
  sign_forensic_jobs: SignForensicJobsTable;
  sign_forensic_cases: SignForensicCasesTable;
  sign_forensic_evidence: SignForensicEvidenceTable;
  sign_forensic_audit: SignForensicAuditTable;
  sign_forensic_analysis_runs: SignForensicAnalysisRunsTable;
  sign_stamps: SignStampsTable;
  sign_stamp_requests: SignStampRequestsTable;
  sign_document_versions: SignDocumentVersionsTable;
  platform_signing_identities: PlatformSigningIdentitiesTable;
  // Metric Registry, Alerts, Data Quality & KPI Targets — the real
  // MetricDefinitionsTable/MetricAlertRulesTable/MetricAlertEventsTable/
  // DataQualityFindingsTable interfaces (matching migrations 411/414/415
  // exactly) live earlier in this file, next to domain_events; this block
  // used to carry a second, stale set of the same four (different, wrong
  // column names — 'condition'/'metric_value'/'threshold_value' — that
  // were never actually migrated) plus a duplicate hr_leaves, both removed
  // here rather than left to silently fight the real ones.
  metric_kpi_targets: MetricKpiTargetsTable;
  // ─── Hudumika Developer Platform (Migration 443) ───────────────
  developer_accounts: DeveloperAccountsTable;
  developer_organizations: DeveloperOrganizationsTable;
  developer_org_members: DeveloperOrgMembersTable;
  developer_billing_accounts: DeveloperBillingAccountsTable;
  dev_projects: DevProjectsTable;
  dev_project_members: DevProjectMembersTable;
  dev_environments: DevEnvironmentsTable;
  dev_credentials: DevCredentialsTable;
  api_providers: ApiProvidersTable;
  api_products: ApiProductsTable;
  api_versions: ApiVersionsTable;
  api_operations: ApiOperationsTable;
  api_operation_providers: ApiOperationProvidersTable;
  api_pricing_plans: ApiPricingPlansTable;
  api_subscriptions: ApiSubscriptionsTable;
  api_entitlements: ApiEntitlementsTable;
  dev_gateway_requests: DevGatewayRequestsTable;
  dev_usage_events: DevUsageEventsTable;
  dev_issued_seals: DevIssuedSealsTable;
  dev_billing_events: DevBillingEventsTable;
  dev_billing_checkout_requests: DevBillingCheckoutRequestsTable;
  dev_provider_settlements: DevProviderSettlementsTable;
  // ─── Hudumika Project OS Core & Governance (Migration 448) ────
  project_portfolios: ProjectPortfoliosTable;
  project_programs: ProjectProgramsTable;
  project_phases: ProjectPhasesTable;
  project_work_packages: ProjectWorkPackagesTable;
  project_deliverables: ProjectDeliverablesTable;
  project_cost_codes: ProjectCostCodesTable;
  project_budgets: ProjectBudgetsTable;
  project_budget_lines: ProjectBudgetLinesTable;
  project_evm_snapshots: ProjectEvmSnapshotsTable;
  project_risks: ProjectRisksTable;
  project_issues: ProjectIssuesTable;
  project_change_requests: ProjectChangeRequestsTable;
  project_approvals: ProjectApprovalsTable;
  project_approval_steps: ProjectApprovalStepsTable;
  project_purchase_requests: ProjectPurchaseRequestsTable;
  project_rfqs: ProjectRfqsTable;
  project_rfq_suppliers: ProjectRfqSuppliersTable;
  project_purchase_orders: ProjectPurchaseOrdersTable;
  project_goods_receipts: ProjectGoodsReceiptsTable;
  project_resources: ProjectResourcesTable;
  project_resource_allocations: ProjectResourceAllocationsTable;
  project_equipment_events: ProjectEquipmentEventsTable;
  project_equipment_readings: ProjectEquipmentReadingsTable;
  project_equipment_inspections: ProjectEquipmentInspectionsTable;
  project_equipment_certificates: ProjectEquipmentCertificatesTable;
  project_equipment_maintenance: ProjectEquipmentMaintenanceTable;
  project_industry_data: ProjectIndustryDataTable;
  // ── PII Protection System (Migrations 520–527) ────────────────────────────
  pii_data_domains: PiiDataDomainsTable;
  pii_field_registry: PiiFieldRegistryTable;
  pii_access_log: PiiAccessLogTable;
  data_subject_requests: DataSubjectRequestsTable;
  dsr_processing_log: DsrProcessingLogTable;
  processing_activities: ProcessingActivitiesTable;
  consent_records: ConsentRecordsTable;
  data_retention_policies: DataRetentionPoliciesTable;
  app_privacy_manifests: AppPrivacyManifestsTable;
  oauth_resource_scopes: OauthResourceScopesTable;
  // Container Intelligence (Migration 551)
  tracked_containers: TrackedContainersTable;
  container_survey_reports: ContainerSurveyReportsTable;
  container_repairs: ContainerRepairsTable;
  container_stage_history: ContainerStageHistoryTable;
  // ─── Travel Workspace (Migration 612) ───────────────────────
  travel_trips: TravelTripsTable;
  travel_itinerary_items: TravelItineraryItemsTable;
  travel_bookings: TravelBookingsTable;
  travel_expenses: TravelExpensesTable;
  // ─── Shared Org Model (Migration 641) ────────────────────────
  tenant_entities: TenantEntitiesTable;
  tenant_sites: TenantSitesTable;
  entity_industries: EntityIndustriesTable;
  site_activities: SiteActivitiesTable;
  tenant_industries: TenantIndustriesTable;
  // ─── Industry Registry (Migration 642) ───────────────────────
  industry_registry: IndustryRegistryTable;
  industry_app_capabilities: IndustryAppCapabilitiesTable;
  platform_operator_audit: PlatformOperatorAuditTable;
  user_org_assignments: UserOrgAssignmentsTable;
  // ─── Renewal Finance (Migration 651) ──────────────────────────
  comply_renewal_cost_lines: ComplyRenewalCostLinesTable;
  comply_renewal_budgets: ComplyRenewalBudgetsTable;
  comply_renewal_allocations: ComplyRenewalAllocationsTable;
  comply_renewal_forecasts: ComplyRenewalForecastsTable;
  comply_renewal_audit: ComplyRenewalAuditTable;
  // ─── Tuma — Parcel Logistics (Migration 656) ──────────────────
  tuma_parcel_types: {
    id: Generated<string>; tenant_id: string; name: string; description: string | null;
    min_weight: number | null; max_weight: number | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_booking_offices: {
    id: Generated<string>; tenant_id: string; name: string; code: string | null;
    address: string | null; phone: string | null; district_id: string | null;
    is_active: Generated<boolean>; lat: number | null; lng: number | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_vehicle_brands: {
    id: Generated<string>; tenant_id: string; name: string; created_at: Generated<Date>;
  };
  tuma_vehicle_models: {
    id: Generated<string>; tenant_id: string; brand_id: string; name: string; created_at: Generated<Date>;
  };
  tuma_fleet_types: {
    id: Generated<string>; tenant_id: string; name: string; description: string | null; created_at: Generated<Date>;
  };
  tuma_vehicles: {
    id: Generated<string>; tenant_id: string; registration_number: string;
    seats: number | null; year: number | null; color: string | null;
    status: Generated<'active' | 'maintenance' | 'retired'>;
    fleet_type_id: string | null; brand_id: string | null; model_id: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_agents: {
    id: Generated<string>; tenant_id: string; user_id: string;
    agent_role: Generated<'super_agent' | 'agent' | 'trip_agent'>;
    is_active: Generated<boolean>; max_devices: Generated<number>; device_id: string | null;
    office_id: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_parcels: {
    id: Generated<string>; tenant_id: string; parcel_number: string;
    name: string | null; description: string | null;
    weight: number | null; value: number | null; price: number | null; units: Generated<number>;
    sender_name: string | null; sender_phone: string | null;
    recipient_name: string | null; recipient_phone: string | null;
    status: Generated<'RECEIVED' | 'DISPATCHED' | 'OFFLOADED' | 'DELIVERED' | 'PICKED_UP' | 'CANCELED'>;
    origin_office_id: string | null; dest_office_id: string | null;
    vehicle_id: string | null; parcel_type_id: string | null;
    dispatcher_id: string | null; offloader_id: string | null;
    deliverer_id: string | null; canceler_id: string | null;
    travel_date: Date | null; delivered_date: Date | null;
    picked_up_date: Date | null; canceled_at: Date | null;
    cancellation_reason: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    // Nullable cross-system link to a ClearOS shipment_cases row — plain
    // UUID, no DB FK (shipment_cases is partitioned, see migration 737).
    shipment_case_id: string | null;
  };
  tuma_parcel_tracking: {
    id: Generated<string>; tenant_id: string; parcel_id: string;
    status: string; location: string | null; description: string | null;
    actor_id: string | null; tracked_at: Generated<Date>;
  };
  tuma_parcel_counters: {
    id: Generated<string>; tenant_id: string; counter_date: string; count: Generated<number>;
  };
  tuma_parcel_handovers: {
    id: Generated<string>; tenant_id: string; parcel_id: string;
    from_user_id: string; to_user_id: string;
    status: Generated<'PENDING' | 'ACCEPTED' | 'REJECTED'>;
    note: string | null; created_at: Generated<Date>; resolved_at: Date | null;
  };
  tuma_float_accounts: {
    id: Generated<string>; tenant_id: string; user_id: string;
    total_float: Generated<number>; used_float: Generated<number>; available_float: Generated<number>;
    is_pool: Generated<boolean>; pool_id: string | null;
    last_replenished: Date | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_float_settings: {
    id: Generated<string>; tenant_id: string;
    min_float: Generated<number>; max_float: Generated<number>;
    auto_replenish: Generated<boolean>;
    replenish_threshold: number | null; replenish_amount: number | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_float_transactions: {
    id: Generated<string>; tenant_id: string; float_account_id: string;
    amount: number; type: 'REPLENISHMENT' | 'DEDUCTION' | 'COMMISSION' | 'ADJUSTMENT' | 'POOL_ASSIGNMENT';
    description: string | null; balance_after: number | null;
    payment_provider: string | null; payment_reference: string | null;
    payment_status: ('PAID' | 'PENDING' | 'FAILED') | null;
    performed_by: string | null; created_at: Generated<Date>;
  };
  tuma_beneficiaries: {
    id: Generated<string>; tenant_id: string; name: string;
    account_type: string | null; account_number: string | null; bank_name: string | null;
    rate: number | null; frequency: Generated<'DAILY' | 'WEEKLY' | 'MONTHLY'>;
    total_collected: Generated<number>; total_deducted: Generated<number>; total_remaining: Generated<number>;
    missed_deductions: Generated<number>;
    status: Generated<'ACTIVE' | 'COMPLETED' | 'OVERDUE' | 'PAUSED' | 'CANCELLED'>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tuma_user_beneficiaries: {
    user_id: string; beneficiary_id: string; tenant_id: string;
  };
  tuma_beneficiary_transactions: {
    id: Generated<string>; tenant_id: string; beneficiary_id: string;
    amount: number; type: 'CREDIT' | 'DEBIT';
    status: Generated<'PENDING' | 'COMPLETED' | 'FAILED'>;
    reference: string | null; created_at: Generated<Date>;
  };
  tuma_shifts: {
    id: Generated<string>; tenant_id: string; name: string;
    start_time: string; end_time: string; is_active: Generated<boolean>;
    created_at: Generated<Date>;
  };
  tuma_user_shifts: {
    id: Generated<string>; tenant_id: string; user_id: string; shift_id: string;
    assigned_by: string | null; assigned_at: Generated<Date>;
  };
  // ─── LexCore — Legal Practice Management (Migration 657) ──────
  legal_clients: {
    id: Generated<string>; tenant_id: string; name: string; client_number: string | null;
    client_type: Generated<'individual' | 'company' | 'government' | 'ngo'>;
    email: string | null; phone: string | null; address: string | null;
    tax_id: string | null; notes: string | null; is_active: Generated<boolean>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    // Nullable — a legal client and a platform customer are created
    // through separate flows; a matter can't be billed until this is set
    // (migration 739).
    customer_id: string | null;
  };
  legal_matters: {
    id: Generated<string>; tenant_id: string; matter_number: string; title: string;
    description: string | null; client_id: string | null;
    matter_type: Generated<'litigation' | 'corporate' | 'real_estate' | 'employment' | 'ip' | 'tax' | 'criminal' | 'family' | 'immigration' | 'general'>;
    status: Generated<'open' | 'active' | 'on_hold' | 'closed' | 'archived'>;
    practice_area: string | null;
    responsible_attorney_id: string | null; originating_attorney_id: string | null;
    court_name: string | null; court_case_number: string | null;
    opposing_party: string | null; opposing_counsel: string | null;
    date_opened: Generated<string>; date_closed: string | null;
    statute_of_limitations: string | null;
    billing_method: Generated<'hourly' | 'fixed' | 'contingency' | 'pro_bono' | 'retainer'>;
    billing_rate: number | null; estimated_value: number | null;
    notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_time_entries: {
    id: Generated<string>; tenant_id: string; matter_id: string; user_id: string;
    entry_date: string; hours: number; rate: number | null; amount: number | null;
    description: string; is_billable: Generated<boolean>; is_billed: Generated<boolean>;
    invoice_id: string | null; activity_code: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    is_approved: Generated<boolean>; approved_by: string | null; approved_at: Date | null;
  };
  legal_trust_accounts: {
    id: Generated<string>; tenant_id: string; account_name: string;
    account_number: string | null; bank_name: string | null;
    client_id: string | null; matter_id: string | null;
    balance: Generated<number>; currency: Generated<string>;
    status: Generated<'active' | 'frozen' | 'closed'>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_trust_transactions: {
    id: Generated<string>; tenant_id: string; trust_account_id: string;
    type: 'deposit' | 'disbursement' | 'transfer' | 'interest' | 'fee';
    amount: number; balance_after: number; description: string;
    reference: string | null; payee: string | null; check_number: string | null;
    performed_by: string; created_at: Generated<Date>;
  };
  legal_conflict_checks: {
    id: Generated<string>; tenant_id: string; matter_id: string | null;
    party_name: string; party_role: 'client' | 'opposing' | 'related' | 'witness';
    checked_by: string; checked_at: Generated<Date>;
    result: Generated<'clear' | 'potential' | 'conflict' | 'waived'>;
    conflicting_matter_id: string | null; notes: string | null;
    waiver_reason: string | null; waived_by: string | null; waived_at: Date | null;
  };
  // ─── Ngao — Privacy & Data Protection (Migration 657) ─────────
  privacy_assessments: {
    id: Generated<string>; tenant_id: string; title: string;
    activity_id: string | null;
    assessment_type: Generated<'dpia' | 'pia' | 'tia' | 'lia'>;
    status: Generated<'draft' | 'in_progress' | 'review' | 'approved' | 'rejected'>;
    risk_level: ('low' | 'medium' | 'high' | 'critical') | null;
    risk_score: number | null; description: string | null; scope: string | null;
    necessity_assessment: string | null; proportionality_assessment: string | null;
    risks: Generated<unknown>; mitigations: Generated<unknown>;
    assessor_id: string | null; reviewer_id: string | null;
    approved_by: string | null; approved_at: Date | null;
    next_review_date: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  privacy_incidents: {
    id: Generated<string>; tenant_id: string; title: string;
    incident_number: string | null;
    severity: Generated<'low' | 'medium' | 'high' | 'critical'>;
    status: Generated<'detected' | 'investigating' | 'contained' | 'notified' | 'remediated' | 'closed'>;
    category: ('unauthorized_access' | 'data_loss' | 'data_breach' | 'system_compromise' | 'human_error' | 'third_party' | 'other') | null;
    description: string | null; data_subjects_affected: number | null;
    data_categories_affected: string[] | null;
    detected_at: Generated<Date>; contained_at: Date | null;
    authority_notified_at: Date | null; subjects_notified_at: Date | null;
    root_cause: string | null; remediation_actions: string | null;
    reported_by: string | null; lead_investigator_id: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  // ─── LexCore Extended (Migration 660) ───────────────────────────
  legal_fee_earner_profiles: {
    id: Generated<string>; tenant_id: string; user_id: string;
    grade: 'PARTNER' | 'SENIOR_ASSOCIATE' | 'ASSOCIATE' | 'PARALEGAL' | 'SUPPORT';
    charge_rate: Generated<number>; cost_rate: Generated<number>;
    currency: Generated<string>; pc_number: string | null; pc_expires_at: string | null;
    tls_number: string | null; is_active: Generated<boolean>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_court_cases: {
    id: Generated<string>; tenant_id: string; matter_id: string;
    case_number: string | null; court_name: string;
    court_hierarchy: 'COURT_OF_APPEAL' | 'HIGH_COURT' | 'RESIDENT_MAGISTRATE' | 'DISTRICT' | 'PRIMARY' | 'TRIBUNAL';
    division_type: ('COMMERCIAL' | 'LAND' | 'LABOUR' | 'CORRUPTION' | 'FAMILY') | null;
    filed_at: string | null;
    status: Generated<'ACTIVE' | 'JUDGMENT' | 'CONCLUDED' | 'STRUCK_OUT' | 'WITHDRAWN'>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_court_events: {
    id: Generated<string>; tenant_id: string; court_case_id: string; matter_id: string;
    event_type: 'MENTION' | 'HEARING' | 'PTC' | 'JUDGMENT' | 'RULING' | 'EXECUTION' | 'FILING';
    scheduled_at: Date; outcome: string | null; notes: string | null;
    next_event_type: string | null; next_event_date: Date | null;
    recorded_by: string | null; reminders_sent: Generated<number>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_deadlines: {
    id: Generated<string>; tenant_id: string; matter_id: string;
    court_case_id: string | null;
    deadline_type: 'LIMITATION' | 'APPEAL_WINDOW' | 'STATUTORY' | 'COURT_ORDER' | 'REMINDER' | 'CUSTOM';
    description: string; due_date: string; raw_due_date: string;
    completed_at: Date | null; is_automatic: Generated<boolean>;
    computed_from: string | null; is_critical: Generated<boolean>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_disbursements: {
    id: Generated<string>; tenant_id: string; matter_id: string; user_id: string;
    entry_date: string;
    category: 'COURT_FEE' | 'STAMP_DUTY' | 'BRELA' | 'TRAVEL' | 'EXPERT' | 'COUNSEL_FEE' | 'OTHER';
    description: string; amount: number; currency: Generated<string>;
    vat_treatment: Generated<'STANDARD' | 'EXEMPT' | 'ZERO_RATED'>;
    is_recoverable: Generated<boolean>; receipt_key: string | null;
    status: Generated<'PENDING' | 'APPROVED' | 'INVOICED' | 'WRITTEN_OFF'>;
    invoice_id: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_invoices: {
    id: Generated<string>; tenant_id: string; matter_id: string; client_id: string;
    invoice_number: string; invoice_date: string; due_date: string;
    subtotal: Generated<number>; vat_amount: Generated<number>;
    wht_amount: Generated<number>; total: Generated<number>;
    currency: Generated<string>;
    status: Generated<'DRAFT' | 'ISSUED' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'WRITTEN_OFF'>;
    pdf_key: string | null; issued_at: Date | null; paid_at: Date | null;
    notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_invoice_lines: {
    id: Generated<string>; tenant_id: string; invoice_id: string;
    description: string; amount: number;
    vat_rate: Generated<number>; wht_rate: Generated<number>;
    line_type: 'TIME' | 'DISBURSEMENT' | 'FIXED_FEE';
    reference_id: string | null;
  };
  legal_matter_documents: {
    id: Generated<string>; tenant_id: string; matter_id: string;
    title: string; file_key: string; mime_type: string; size_bytes: Generated<number>;
    doc_type: 'PLEADING' | 'AFFIDAVIT' | 'JUDGMENT' | 'CORRESPONDENCE' | 'CONTRACT' | 'PRECEDENT' | 'OTHER';
    version: Generated<number>; ocr_text: string | null;
    language: Generated<string>; is_privileged: Generated<boolean>;
    wall_id: string | null; uploaded_by: string;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_kyc_records: {
    id: Generated<string>; tenant_id: string; client_id: string;
    matter_id: string | null; nida: string | null; passport: string | null;
    brela: string | null; tin: string | null; ubos_json: unknown | null;
    source_of_funds: string | null;
    pep_flag: Generated<boolean>; sanctions_flag: Generated<boolean>;
    adverse_media: Generated<boolean>;
    risk_score: Generated<'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH'>;
    status: Generated<'PENDING' | 'COMPLETE' | 'EDD_REQUIRED' | 'APPROVED' | 'REJECTED'>;
    reviewed_by: string | null; reviewed_at: Date | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_practise_certificates: {
    id: Generated<string>; tenant_id: string; user_id: string;
    cert_number: string; tls_number: string | null;
    issued_at: string; expires_at: string;
    status: Generated<'ACTIVE' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED'>;
    document_key: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  legal_partner_capitals: {
    id: Generated<string>; tenant_id: string; user_id: string; tax_year: number;
    opening: Generated<number>; capital_introduced: Generated<number>;
    profit_share: Generated<number>; drawings: Generated<number>;
    tax_reserve: Generated<number>; closing: Generated<number>;
    currency: Generated<string>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  // ─── Ngao Extended (Migration 660) ────────────────────────────
  privacy_compliance_alerts: {
    id: Generated<string>; tenant_id: string;
    alert_type: 'PDPC_RENEWAL' | 'DPO_REVIEW' | 'CONSENT_EXPIRY' | 'DPIA_REVIEW' | 'BREACH_DEADLINE' | 'CUSTOM';
    title: string; due_date: string;
    status: Generated<'PENDING' | 'COMPLETED' | 'SNOOZED'>;
    linked_document_id: string | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  privacy_vendors: {
    id: Generated<string>; tenant_id: string; name: string;
    contact_name: string | null; contact_email: string | null; website: string | null;
    services: Generated<unknown>; data_shared: Generated<unknown>;
    has_dpa: Generated<boolean>;
    risk_level: Generated<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>;
    status: Generated<'ACTIVE' | 'UNDER_REVIEW' | 'TERMINATED'>;
    reviewed_at: Date | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  privacy_rights_requests: {
    id: Generated<string>; tenant_id: string;
    request_type: 'ACCESS' | 'CORRECTION' | 'ERASURE' | 'OBJECTION' | 'PORTABILITY';
    subject_name: string; subject_email: string; subject_phone: string | null;
    description: string;
    status: Generated<'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED' | 'EXPIRED'>;
    deadline_at: Date; responded_at: Date | null; response_notes: string | null;
    audit_log: Generated<unknown>;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  tanzania_holidays: {
    id: Generated<string>; date: string; name: string;
  };
  // ─── Gulax — Automotive Workshop (Migration 658) ─────────────
  /** Migration 944: a store order's fulfilment; its money is the linked sales invoice. */
  /** Migrations 943 + 949 — Gulax catalogue import batches and their change log. */
  gulax_catalog_imports: {
    id: Generated<string>; tenant_id: string; kind: Generated<'models' | 'parts' | 'fitment' | 'images'>;
    source_name: string; license_terms: string; license_url: string | null; source_url: string | null; territory: string;
    effective_date: string | null; status: Generated<'preview' | 'completed' | 'rolled_back' | 'failed'>;
    mapping: Generated<unknown>; staged_rows: unknown | null; row_errors: Generated<unknown>;
    rows_total: Generated<number>; rows_inserted: Generated<number>; rows_updated: Generated<number>; rows_skipped: Generated<number>;
    rows_rejected: Generated<number>; rows_unchanged: Generated<number>; coverage_summary: Generated<unknown>;
    created_by: string | null; created_at: Generated<Date>; applied_at: Date | null; rolled_back_at: Date | null; rolled_back_by: string | null;
  };
  gulax_catalog_import_changes: {
    id: Generated<string>; tenant_id: string; batch_id: string; entity: 'model' | 'part' | 'fitment' | 'media';
    entity_id: string; action: 'insert' | 'update'; before: unknown | null; created_at: Generated<Date>;
  };
  /** Migration 946 — a part issued from stock to a job card (movement + billable line + traceability). */
  gulax_job_part_issues: {
    id: Generated<string>; tenant_id: string; job_card_id: string; work_id: string; product_id: string | null;
    inventory_item_id: string; location_id: string; quantity: string | number; uom: string; batch_no: string | null;
    unit_price: string | number; unit_cost: string | number | null; issue_movement_id: string | number;
    work_line_id: string | null; return_movement_id: string | number | null; returned_at: Date | null;
    request_key: string | null; notes: string | null; created_by: string | null; created_at: Generated<Date>;
  };
  /** Migration 945 — Gulax workspace settings (no secrets; validated by the API). */
  gulax_workspace_settings: {
    tenant_id: string;
    modules: Generated<unknown>;
    prefs: Generated<unknown>;
    branding: Generated<unknown>;
    updated_by: string | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  gulax_store_orders: {
    id: Generated<string>; tenant_id: string; order_number: string; invoice_id: string;
    customer_id: string | null; customer_name: string; customer_email: string | null; customer_phone: string | null;
    status: Generated<'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled'>;
    payment_method: string | null; shipping_address: unknown | null; notes: string | null;
    submitted_payment_ref: string | null;
    payment_verification_status: Generated<'not_required' | 'unverified' | 'verified' | 'rejected' | 'reversed'>;
    payment_destination_id: string | null;
    payment_verified_by: string | null;
    payment_verified_at: Date | null;
    payment_rejected_reason: string | null;
    payment_verification_request_key: string | null;
    payment_reversed_at: Date | null;
    payment_reversed_by: string | null;
    payment_reversal_reason: string | null;
    source: Generated<string>; request_key: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>; cancelled_at: Date | null;
  };
  /** Migration 960 — supplier portal: private links and the supplier's price list for this garage. */
  gulax_supplier_portal_links: {
    id: Generated<string>; tenant_id: string; supplier_id: string; token_hash: string;
    expires_at: Date; revoked_at: Date | null; revoked_by: string | null; last_used_at: Date | null;
    created_by: string | null; created_at: Generated<Date>;
  };
  gulax_supplier_listings: {
    id: Generated<string>; tenant_id: string; supplier_id: string; name: string;
    part_number: string | null; brand: string | null; category: string | null; description: string | null;
    condition: Generated<'new' | 'oem' | 'aftermarket' | 'used' | 'refurbished'>;
    unit_price: number | string; currency: string; available_qty: number | null; lead_time_days: number | null;
    is_active: Generated<boolean>; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_supplier_listing_history: {
    id: Generated<string>; tenant_id: string; listing_id: string;
    action: 'created' | 'updated' | 'deactivated' | 'reactivated'; changes: Generated<unknown>;
    via: 'supplier_link' | 'staff'; via_link_id: string | null; actor_user_id: string | null; created_at: Generated<Date>;
  };
  /** Migration 964 — platform batch holds (issue is refused while active). */
  inventory_batch_holds: {
    id: Generated<string>; tenant_id: string; item_id: string; batch_no: string; reason: string;
    source: Generated<'recall' | 'quality' | 'manual'>; source_id: string | null; status: Generated<'active' | 'released'>;
    held_by: string | null; held_at: Generated<Date>; released_by: string | null; released_at: Date | null; release_note: string | null;
  };
  /** Migration 964 — recalls, provenance evidence, transfers with an in-transit leg. */
  gulax_recalls: {
    id: Generated<string>; tenant_id: string; recall_number: string; item_id: string; batch_nos: string[];
    issuer: string; issuer_reference: string | null; reason: string; severity: Generated<'safety' | 'quality' | 'regulatory' | 'precautionary'>;
    remedy: string | null; status: Generated<'open' | 'closed'>; opened_by: string | null; opened_at: Generated<Date>;
    closed_by: string | null; closed_at: Date | null; close_note: string | null;
  };
  gulax_recall_actions: {
    id: Generated<string>; tenant_id: string; recall_id: string;
    kind: 'opened' | 'quarantined' | 'outreach' | 'unit_returned' | 'unit_replaced' | 'public_notice' | 'note' | 'closed';
    target_type: 'location' | 'customer' | 'vehicle' | 'store_order' | 'pos_sale' | 'job_card' | 'transfer' | 'anonymous' | null;
    target_id: string | null; qty: number | string | null; detail: Generated<unknown>; actor_id: string | null; created_at: Generated<Date>;
  };
  gulax_provenance_evidence: {
    id: Generated<string>; tenant_id: string; item_id: string; batch_no: Generated<string>;
    kind: 'supplier_declaration' | 'manufacturer_certificate' | 'manufacturer_portal_check' | 'lab_test' | 'physical_inspection' | 'identifier_scan'
      | 'remanufacture_certificate' | 'alternative_approval' | 'suspect_report';
    issuer: string | null; verifier_id: string | null; verifier_name: string | null; method: string; checked_on: string;
    result: 'pass' | 'fail' | 'inconclusive'; document_ref: string | null; notes: string | null; created_at: Generated<Date>;
  };
  gulax_stock_transfers: {
    id: Generated<string>; tenant_id: string; transfer_number: string; item_id: string; batch_no: Generated<string>; qty: number | string;
    from_location_id: string; to_location_id: string; transit_location_id: string; status: Generated<'in_transit' | 'received' | 'returned'>;
    dispatch_movement_id: string | number | null; receive_movement_id: string | number | null;
    dispatched_by: string | null; dispatched_at: Generated<Date>; received_by: string | null; received_at: Date | null; request_key: string | null;
    /** Migration 1001 */ return_reason: string | null; return_movement_id: string | number | null;
  };
  /** Migration 962 — hire of assets by elapsed hour, meter hour or day. */
  gulax_hire_rates: {
    id: Generated<string>; tenant_id: string; asset_id: string; basis: 'elapsed_hour' | 'meter_hour' | 'day';
    rate: number | string; currency: string; minimum_units: Generated<number | string>; rounding: Generated<'up' | 'half_up' | 'exact'>;
    grace_minutes: Generated<number>; late_rate: number | string; deposit_amount: Generated<number | string>;
    is_active: Generated<boolean>; created_by: string | null; created_at: Generated<Date>;
  };
  gulax_hire_contracts: {
    id: Generated<string>; tenant_id: string; contract_number: string; asset_id: string; customer_id: string; rate_id: string | null;
    basis: 'elapsed_hour' | 'meter_hour' | 'day'; rate: number | string; currency: string; minimum_units: number | string;
    rounding: 'up' | 'half_up' | 'exact'; grace_minutes: number; late_rate: number | string; deposit_required: Generated<number | string>;
    agreed_start: Date; agreed_end: Date; booked: unknown;
    status: Generated<'reserved' | 'out' | 'returned' | 'settled' | 'cancelled'>;
    out_at: Date | null; out_meter: number | string | null; out_by: string | null;
    returned_at: Date | null; return_meter: number | string | null; returned_by: string | null; return_condition: string | null;
    deposit_held: Generated<number | string>; deposit_applied: Generated<number | string>; deposit_refunded: Generated<number | string>;
    invoice_id: string | null; charge_total: number | string | null; settled_at: Date | null; settled_by: string | null;
    request_key: string | null; notes: string | null; created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_hire_events: {
    id: Generated<string>; tenant_id: string; contract_id: string;
    kind: 'reserved' | 'extended' | 'amended' | 'deposit_received' | 'out' | 'returned' | 'damage_assessed' | 'invoiced' | 'deposit_applied' | 'deposit_refunded' | 'cancelled';
    detail: Generated<unknown>; amount: number | string | null; journal_id: string | null; request_key: string | null;
    actor_id: string | null; created_at: Generated<Date>;
  };
  gulax_hire_damage: {
    id: Generated<string>; tenant_id: string; contract_id: string; description: string; amount: number | string;
    decision: 'charge' | 'waive'; reason: string | null; assessed_by: string | null; created_at: Generated<Date>;
  };
  gulax_service_catalog: {
    id: Generated<string>; tenant_id: string; industry_key: string; service_code: string; category: string; name: string;
    description: string | null; line_type: Generated<'labour' | 'sublet' | 'other'>; unit_label: Generated<string>;
    currency: Generated<string>; default_price: Generated<number | string>; cost_price: Generated<number | string>;
    estimated_hours: number | string | null; is_taxable: Generated<boolean>; is_active: Generated<boolean>;
    is_default_preset: Generated<boolean>; sort_order: Generated<number>; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_store_order_items: {
    id: Generated<string>; tenant_id: string; order_id: string; product_id: string | null; service_catalog_id: string | null; inventory_item_id: string | null;
    name: string; quantity: number | string; unit_price: number | string; invoice_line_id: string | null;
    issue_movement_id: string | number | null; return_movement_id: string | number | null; created_at: Generated<Date>;
    /** Migration 1016: the reservation holding this line until payment is verified. */
    reservation_id: ColumnType<string | null, string | null | undefined, string | null>;
  };
  gulax_estimates: {
    id: Generated<string>; tenant_id: string; estimate_number: string;
    vehicle_id: string; customer_id: string | null;
    status: Generated<'draft' | 'sent' | 'approved' | 'partially_approved' | 'rejected' | 'expired' | 'converted' | 'superseded'>;
    labour_total: Generated<number>; parts_total: Generated<number>;
    tax_total: Generated<number>; grand_total: Generated<number>;
    currency: Generated<string>; valid_until: string | null;
    notes: string | null; job_card_id: string | null;
    created_by: string | null; approved_by: string | null; approved_at: Date | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    /** Migration 947 — revisions, supplementary estimates, approval evidence. */
    revision: Generated<number>; supersedes_id: string | null; kind: Generated<'estimate' | 'supplementary'>;
    parent_job_card_id: string | null; tax_code_id: string | null; tax_pct: string | number | null;
    approved_amount: string | number | null; approved_by_name: string | null;
    approval_channel: 'in_person' | 'phone' | 'email' | 'whatsapp' | 'portal' | 'fleet_requisition' | null;
    approval_note: string | null; sent_at: Date | null; request_key: string | null;
  };
  gulax_estimate_lines: {
    id: Generated<string>; tenant_id: string; estimate_id: string;
    line_type: 'labour' | 'part' | 'sublet' | 'misc';
    description: string; quantity: Generated<number>;
    unit_price: Generated<number>; total: Generated<number>;
    part_number: string | null; sort_order: Generated<number>;
    /** Migration 947 — per-line decision and the price as quoted. */
    product_id: string | null; decision: Generated<'pending' | 'approved' | 'declined'>;
    catalogue_price: string | number | null; price_source: string | null; price_effective_at: Date | null;
    cost_rate: string | number | null; work_line_id: string | null;
  };
  gulax_warranty_claims: {
    id: Generated<string>; tenant_id: string; claim_number: string;
    vehicle_id: string; job_card_id: string | null;
    claim_type: Generated<'parts' | 'labour' | 'both'>;
    status: Generated<'submitted' | 'under_review' | 'approved' | 'partially_approved' | 'rejected' | 'settled'>;
    description: string; claimed_amount: number; approved_amount: number | null;
    currency: Generated<string>; supplier_name: string | null; supplier_ref: string | null;
    warranty_start: string | null; warranty_end: string | null;
    submitted_by: string | null; reviewed_by: string | null; reviewed_at: Date | null;
    settled_at: Date | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
    /** Migration 963 — what was actually recovered, and where it was posted. */
    recovered_amount: number | string | null; recovered_on: string | null; recovered_into: string | null;
    recovery_reference: string | null; recovery_journal_id: string | null; recovery_asset_cost_id: string | null;
  };
  // ─── Gulax — ANGA PartsOS foundation (Migration 744) ─────────
  gulax_anga_audit_events: {
    id: Generated<string>; tenant_id: string; actor_id: string | null;
    entity_type: string; entity_id: string; action: string;
    before: unknown | null; after: unknown | null; reason: string | null;
    created_at: Generated<Date>;
  };
  gulax_anga_parts: {
    id: Generated<string>; tenant_id: string; pn: string; pn_normalized: string;
    description: string | null; manufacturer: string | null; cage_code: string | null; ata_chapter: string | null;
    uom: Generated<string>; serialised: Generated<boolean>; rotable: Generated<boolean>;
    shelf_life_controlled: Generated<boolean>; hazmat_class: string | null;
    export_controlled: Generated<boolean>; prohibited: Generated<boolean>; hs_code: string | null;
    duty_suspension_eligible: Generated<boolean>; certificate_required: Generated<boolean>;
    lead_time_days: number | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_part_alternates: {
    id: Generated<string>; tenant_id: string; part_id: string; alternate_part_id: string;
    relation: Generated<string>; created_at: Generated<Date>;
  };
  gulax_anga_customers: {
    id: Generated<string>; tenant_id: string; party_id: string | null;
    name: string; email: string | null; phone: string | null; address: string | null;
    currency: Generated<string>; credit_limit_minor: number | null; payment_terms_days: number | null;
    tax_id: string | null; escalation_contact_name: string | null; escalation_contact_phone: string | null;
    escalation_contact_email: string | null; notes: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_aircraft: {
    id: Generated<string>; tenant_id: string; customer_id: string;
    registration: string; aircraft_type: string | null; msn: string | null; base: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_suppliers: {
    id: Generated<string>; tenant_id: string; party_id: string | null;
    name: string; contact_email: string | null; contact_phone: string | null;
    approval_status: Generated<'pending' | 'approved' | 'suspended' | 'rejected' | 'expired'>;
    approval_scope: string | null; approval_expiry: Date | null; notes: string | null;
    created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_supplier_certifications: {
    id: Generated<string>; tenant_id: string; supplier_id: string;
    type: string; reference: string | null; expiry: Date | null; created_at: Generated<Date>;
  };
  gulax_anga_locations: {
    id: Generated<string>; tenant_id: string; warehouse: Generated<string>;
    zone: string | null; rack: string | null; shelf: string | null; bin: string | null;
    customs_zone: Generated<'DUTY_PAID' | 'BONDED' | 'FREE_ZONE'>;
    is_active: Generated<boolean>; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  // ─── Gulax — ANGA RFQ + quote engine (Migration 745) ─────────
  gulax_anga_rfqs: {
    id: Generated<string>; tenant_id: string; number: string; customer_id: string | null;
    source: Generated<'phone' | 'email' | 'portal' | 'walk_in' | 'other' | 'whatsapp' | 'marketplace'>;
    status: Generated<'new' | 'sourcing' | 'quoted' | 'won' | 'lost' | 'expired' | 'closed' | 'cancelled'>;
    aircraft_reg: string | null; required_by: Date | null; aog_flag: Generated<boolean>;
    notes: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_rfq_items: {
    id: Generated<string>; tenant_id: string; rfq_id: string; part_id: string | null;
    pn_free_text: string | null; quantity: Generated<number>; condition_acceptable: string | null;
    created_at: Generated<Date>;
  };
  gulax_anga_quotes: {
    id: Generated<string>; tenant_id: string; number: string; rfq_id: string | null; customer_id: string | null;
    version: Generated<number>; previous_version_id: string | null;
    status: Generated<'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'superseded' | 'converted'>;
    currency: Generated<string>; fx_rate: number | null; fx_buffer_percent: Generated<number>;
    valid_until: Date | null; subtotal_minor: Generated<number>; margin_total_minor: Generated<number>;
    total_minor: Generated<number>; notes: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_quote_items: {
    id: Generated<string>; tenant_id: string; quote_id: string; part_id: string | null;
    pn_free_text: string | null; description: string | null; quantity: Generated<number>;
    part_cost_minor: Generated<number>; freight_minor: Generated<number>; duty_vat_minor: Generated<number>;
    clearance_fee_minor: Generated<number>; handling_minor: Generated<number>; margin_percent: Generated<number>;
    line_cost_minor: Generated<number>; margin_minor: Generated<number>; sell_price_minor: Generated<number>;
    created_at: Generated<Date>;
  };
  // ─── Gulax — ANGA AOG case + SLA engine (Migration 746) ───────
  gulax_anga_aog_cases: {
    id: Generated<string>; tenant_id: string; rfq_id: string | null; customer_id: string | null;
    aircraft_reg: string | null; aircraft_type: string | null; operator: string | null; station: string | null;
    pn_required: string | null; criticality: Generated<'low' | 'medium' | 'high' | 'critical'>;
    assigned_officer_id: string | null;
    current_milestone: Generated<'REQUEST_RECEIVED' | 'PART_LOCATED' | 'QUOTE_ISSUED' | 'CUSTOMER_APPROVED' | 'PO_PLACED' | 'COLLECTED' | 'IN_FLIGHT' | 'LANDED' | 'CUSTOMS_CLEARED' | 'DELIVERED'>;
    opened_at: Generated<Date>; target_resolution_at: Date | null; notes: string | null; created_by: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_aog_milestone_events: {
    id: Generated<string>; tenant_id: string; case_id: string; milestone: string;
    reached_at: Generated<Date>; created_at: Generated<Date>;
  };
  gulax_anga_aog_pause_events: {
    id: Generated<string>; tenant_id: string; case_id: string;
    reason: 'AWAITING_CUSTOMER' | 'PUBLIC_HOLIDAY' | 'CARRIER_DELAY' | 'CUSTOMS_QUERY';
    paused_at: Generated<Date>; resumed_at: Date | null; created_at: Generated<Date>;
  };
  // ─── Gulax — ANGA inventory, certificates, rental (Migration 747) ───
  gulax_anga_goods_receipts: {
    id: Generated<string>; tenant_id: string; supplier_id: string | null; po_reference: string | null;
    received_at: Generated<Date>; received_by: string | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_stock_units: {
    id: Generated<string>; tenant_id: string; part_id: string; serial: string | null; lot_number: string | null;
    quantity: Generated<number>; shelf_life_expiry: Date | null; location_id: string | null;
    condition: Generated<'NE' | 'NS' | 'OH' | 'SV' | 'IN' | 'RP' | 'AR' | 'US' | 'SCRAP'>;
    ownership: Generated<'OWNED' | 'CONSIGNMENT' | 'CUSTOMER_OWNED' | 'LOANED_IN' | 'POOL'>;
    customs_status: Generated<'DUTY_PAID' | 'BONDED' | 'FREE_ZONE' | 'TEMPORARY_IMPORT' | 'IN_TRANSIT' | 'EXPORTED' | 'DUTY_SUSPENDED_AIRWORTHINESS'>;
    availability: Generated<'AVAILABLE' | 'RESERVED' | 'ALLOCATED' | 'ON_LOAN' | 'IN_REPAIR' | 'QUARANTINE' | 'SOLD' | 'SCRAPPED'>;
    tsn_hours: number | null; csn_cycles: number | null; tso_hours: number | null; cso_cycles: number | null;
    last_shop_visit_at: Date | null; warranty_expires_at: Date | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_goods_receipt_lines: {
    id: Generated<string>; tenant_id: string; receipt_id: string; stock_unit_id: string;
    inspection_outcome: Generated<'pending' | 'accepted' | 'quarantined' | 'rejected'>;
    inspected_by: string | null; inspected_at: Date | null; inspection_notes: string | null;
    putaway_location_id: string | null; putaway_at: Date | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_certificates: {
    id: Generated<string>; tenant_id: string; stock_unit_id: string;
    type: 'FAA_8130_3' | 'EASA_FORM_1' | 'UK_CAA_FORM_1' | 'TCCA_FORM_ONE' | 'CASA_FORM_1' | 'ANAC_F100' | 'COFC' | 'ATA_106' | 'TEARDOWN_REPORT' | 'NON_INCIDENT_STATEMENT';
    issuing_authority: string | null; issuing_org_approval_ref: string | null; form_number: string | null;
    issue_date: Date | null; tag_date: Date | null; expiry_date: Date | null; document_url: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_trace_chain_links: {
    id: Generated<string>; tenant_id: string; stock_unit_id: string; sequence: Generated<number>;
    from_party: string | null; to_party: string | null; hop_type: string | null;
    occurred_at: Date | null; document_url: string | null; notes: string | null; created_at: Generated<Date>;
  };
  gulax_anga_rate_cards: {
    id: Generated<string>; tenant_id: string; name: string; part_id: string | null; part_class: string | null;
    currency: Generated<string>; daily_rate_minor: Generated<number>; weekly_rate_minor: number | null; monthly_rate_minor: number | null;
    min_rental_days: Generated<number>; min_charge_minor: Generated<number>;
    tier_7_discount_percent: Generated<number>; tier_30_discount_percent: Generated<number>; tier_90_discount_percent: Generated<number>;
    is_active: Generated<boolean>; created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  gulax_anga_rate_card_charges: {
    id: Generated<string>; tenant_id: string; rate_card_id: string; component_type: string;
    amount_minor: Generated<number>; is_per_day: Generated<boolean>; created_at: Generated<Date>;
  };
  gulax_anga_hire_reservations: {
    id: Generated<string>; tenant_id: string; stock_unit_id: string; customer_id: string | null;
    status: Generated<'held' | 'confirmed' | 'out' | 'returned' | 'cancelled'>;
    start_date: Date; end_date: Date; hold_expires_at: Date | null; notes: string | null;
    created_at: Generated<Date>; updated_at: Generated<Date>;
  };
  zentra_audit_events: ZentraAuditEventsTable;
  zentra_event_outbox: ZentraEventOutboxTable;
  zentra_risk_rules: ZentraRiskRulesTable;
  zentra_risk_signals: ZentraRiskSignalsTable;
  zentra_investigation_cases: ZentraInvestigationCasesTable;
  zentra_policies: ZentraPoliciesTable;
  zentra_settings: ZentraSettingsTable;
  zentra_platform_audit: ZentraPlatformAuditTable;
  zentra_case_events: ZentraCaseEventsTable;
  gov_authority_rules: GovAuthorityRulesTable;
  gov_decisions: GovDecisionsTable;
  gov_decision_approvals: GovDecisionApprovalsTable;
  gov_deviations: GovDeviationsTable;
  gov_policy_changes: GovPolicyChangesTable;
  pulse_segments: PulseSegmentsTable;
  pulse_consents: PulseConsentsTable;
  pulse_campaigns: PulseCampaignsTable;
  pulse_sends: PulseSendsTable;
  pulse_links: PulseLinksTable;
  pulse_events: PulseEventsTable;
  pulse_journeys: PulseJourneysTable;
  pulse_journey_enrollments: PulseJourneyEnrollmentsTable;
  pulse_journey_step_runs: PulseJourneyStepRunsTable;
  pulse_form_settings: PulseFormSettingsTable;
  pulse_touchpoints: PulseTouchpointsTable;
  pulse_conversions: PulseConversionsTable;
  pulse_social_accounts: PulseSocialAccountsTable;
  pulse_social_posts: PulseSocialPostsTable;
  pulse_social_post_targets: PulseSocialPostTargetsTable;
  pulse_ad_accounts: PulseAdAccountsTable;
  pulse_ad_campaigns: PulseAdCampaignsTable;
  pulse_ad_metrics_daily: PulseAdMetricsDailyTable;
  pulse_ad_audiences: PulseAdAudiencesTable;
  pulse_target_accounts: PulseTargetAccountsTable;
}

// ─── Shared Org Model Tables (Migration 641) ─────────────────────────────────

export interface TenantEntitiesTable {
  id: Generated<string>; tenant_id: string; legal_name: string; short_name: string | null;
  registration_no: string | null; tax_id: string | null; country_code: Generated<string>;
  currency: Generated<string>; entity_type: Generated<'parent' | 'subsidiary' | 'branch' | 'division' | 'joint_venture' | 'other'>;
  parent_entity_id: string | null; status: Generated<'active' | 'dormant' | 'dissolved' | 'pending_registration'>;
  registered_address: string | null; primary_industry: string | null;
  metadata: Generated<Record<string, unknown>>; created_by: string | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
  /** 930: free-text region used to group entities (e.g. "East Africa"). */
  region: string | null;
}

export interface TenantSitesTable {
  id: Generated<string>; tenant_id: string; entity_id: string | null; name: string;
  code: string | null; site_type: Generated<'office' | 'factory' | 'warehouse' | 'retail' | 'clinic' | 'mine' | 'farm' | 'port' | 'contact_centre' | 'hub' | 'other'>;
  address: string | null; city: string | null; region: string | null;
  country_code: Generated<string>; timezone: Generated<string>;
  latitude: number | null; longitude: number | null;
  status: Generated<'active' | 'inactive' | 'under_construction' | 'closed'>;
  metadata: Generated<Record<string, unknown>>; created_by: string | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
  /** Support network (761): the zone this centre sits in, whether Bliss routes work here, and its hours. */
  zone_id: string | null; support_enabled: Generated<boolean>; opening_hours: Record<string, [string, string]> | null;
}

export interface EntityIndustriesTable {
  id: Generated<string>; tenant_id: string; entity_id: string; industry_key: string;
  is_primary: Generated<boolean>; effective_from: Generated<string>;
  effective_to: string | null; status: Generated<'active' | 'inactive' | 'pending'>;
  created_at: Generated<Date>;
}

export interface SiteActivitiesTable {
  id: Generated<string>; tenant_id: string; site_id: string; industry_key: string;
  activity_name: string; status: Generated<'active' | 'inactive' | 'pending_approval'>;
  license_ref: string | null; created_at: Generated<Date>;
}

export interface TenantIndustriesTable {
  id: Generated<string>; tenant_id: string; industry_key: string;
  is_primary: Generated<boolean>; activated_at: Generated<Date>;
  activated_by: string | null; deactivated_at: Date | null;
}

// ─── Industry Registry Tables (Migration 642) ────────────────────────────────

export interface IndustryRegistryTable {
  id: Generated<string>; key: string; parent_key: string | null; name: string;
  description: string | null; aliases: Generated<string[]>;
  isic_code: string | null; naics_code: string | null;
  status: Generated<'proposed' | 'pilot' | 'accepted' | 'unavailable' | 'retired'>;
  app_capabilities: Generated<Record<string, unknown>>;
  recommended_finance_caps: Generated<string[]>; jurisdiction_coverage: Generated<string[]>;
  config_version: Generated<number>; sort_order: Generated<number>;
  default_package_code: string | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface IndustryAppCapabilitiesTable {
  id: Generated<string>; industry_key: string; app_id: string;
  capability_key: string; capability_name: string;
  status: Generated<'proposed' | 'pilot' | 'accepted' | 'unavailable' | 'retired'>;
  description: string | null; config_schema: unknown;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface PlatformOperatorAuditTable {
  id: Generated<string>;
  operator_id: string;
  affected_tenant_id: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  reason: string;
  metadata: Generated<Record<string, unknown>>;
  ip_address: string | null;
  created_at: Generated<Date>;
}

export interface UserOrgAssignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  entity_id: string | null;
  site_id: string | null;
  is_primary: Generated<boolean>;
  assigned_by: string | null;
  created_at: Generated<Date>;
}

export interface DeveloperAccountsTable {
  id: Generated<string>;
  type: 'INDIVIDUAL' | 'ORGANIZATION';
  name: string;
  slug: string;
  owner_user_id: string;
  status: Generated<'active' | 'suspended' | 'pending_verification'>;
  metadata: Generated<Record<string, unknown>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeveloperOrganizationsTable {
  id: Generated<string>;
  developer_account_id: string;
  legal_name: string;
  registration_number: string | null;
  tin: string | null;
  country: Generated<string>;
  industry: string | null;
  website: string | null;
  verification_status: Generated<'unverified' | 'pending' | 'verified' | 'rejected'>;
  verified_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeveloperOrgMembersTable {
  id: Generated<string>;
  developer_account_id: string;
  user_id: string;
  role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'BILLING_ADMIN' | 'SECURITY_ADMIN' | 'VIEWER';
  invited_by: string | null;
  status: Generated<'active' | 'invited' | 'suspended'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeveloperBillingAccountsTable {
  id: Generated<string>;
  developer_account_id: string;
  name: Generated<string>;
  billing_type: Generated<'PREPAID' | 'POSTPAID' | 'INVOICE' | 'INTERNAL'>;
  currency: Generated<string>;
  balance_credits: Generated<number>;
  credit_limit: Generated<number>;
  tax_id: string | null;
  billing_email: string | null;
  billing_address: Generated<Record<string, unknown>>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DevProjectsTable {
  id: Generated<string>;
  developer_account_id: string;
  name: string;
  slug: string;
  description: string | null;
  is_internal_hudumika: Generated<boolean>;
  status: Generated<'active' | 'archived' | 'suspended'>;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DevProjectMembersTable {
  id: Generated<string>;
  project_id: string;
  user_id: string;
  role: Generated<'ADMIN' | 'DEVELOPER' | 'VIEWER'>;
  created_at: Generated<Date>;
}

export interface DevEnvironmentsTable {
  id: Generated<string>;
  project_id: string;
  environment: 'DEVELOPMENT' | 'SANDBOX' | 'PRODUCTION';
  is_enabled: Generated<boolean>;
  settings: Generated<Record<string, unknown>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DevCredentialsTable {
  id: Generated<string>;
  project_id: string;
  environment: 'DEVELOPMENT' | 'SANDBOX' | 'PRODUCTION';
  type: 'API_KEY' | 'OAUTH_CLIENT' | 'SERVICE_ACCOUNT';
  name: string;
  key_prefix: string;
  key_hash: string;
  client_id: string | null;
  client_secret_hash: string | null;
  allowed_ips: Generated<string[]>;
  allowed_origins: Generated<string[]>;
  scopes: Generated<string[]>;
  rate_limit_override: number | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  revoked_reason: string | null;
  last_used_at: Date | null;
  created_by: string;
  created_at: Generated<Date>;
}

export interface ApiProvidersTable {
  id: Generated<string>;
  code: string;
  name: string;
  adapter_type: 'HudumikaInternal' | 'ExternalREST' | 'GovernmentAPI' | 'PartnerAPI';
  base_url: string | null;
  auth_type: Generated<string>;
  auth_config_encrypted: string | null;
  health_status: Generated<'HEALTHY' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE'>;
  last_health_check: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiProductsTable {
  id: Generated<string>;
  code: string;
  name: string;
  short_description: string;
  long_description: string | null;
  category: Generated<string>;
  execution_mode: 'NATIVE' | 'EXTERNAL' | 'HYBRID';
  supported_environments: Generated<string[]>;
  status: Generated<'DRAFT' | 'SANDBOX_ONLY' | 'BETA' | 'PUBLIC' | 'DEPRECATED' | 'RETIRED'>;
  is_partner_product: Generated<boolean>;
  partner_name: string | null;
  icon_name: Generated<string>;
  documentation_md: string | null;
  openapi_spec: Record<string, unknown> | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiVersionsTable {
  id: Generated<string>;
  api_product_id: string;
  version_str: string;
  status: Generated<'DRAFT' | 'ACTIVE' | 'DEPRECATED' | 'RETIRED'>;
  changelog: string | null;
  openapi_spec: Record<string, unknown> | null;
  is_default: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiOperationsTable {
  id: Generated<string>;
  api_product_id: string;
  api_version_id: string;
  operation_id: string;
  http_method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path_pattern: string;
  name: string;
  description: string | null;
  execution_mode: 'NATIVE' | 'EXTERNAL';
  billing_unit: Generated<string>;
  default_rate_limit: Generated<number>;
  default_quota_limit: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiOperationProvidersTable {
  id: Generated<string>;
  operation_id: string;
  provider_id: string;
  target_path: string | null;
  timeout_ms: Generated<number>;
  retry_count: Generated<number>;
  provider_unit_cost: Generated<number>;
  provider_currency: Generated<string>;
  is_primary: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiPricingPlansTable {
  id: Generated<string>;
  api_product_id: string;
  code: string;
  name: string;
  plan_type: 'FREE' | 'PAY_AS_YOU_GO' | 'TIERED' | 'GROWTH' | 'ENTERPRISE' | 'INTERNAL';
  currency: Generated<string>;
  monthly_base_fee: Generated<number>;
  included_units: Generated<number>;
  overage_unit_price: Generated<number>;
  rate_limit_per_min: Generated<number>;
  quota_limit_per_mo: number | null;
  is_public: Generated<boolean>;
  status: Generated<'ACTIVE' | 'ARCHIVED'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiSubscriptionsTable {
  id: Generated<string>;
  developer_account_id: string;
  billing_account_id: string;
  api_product_id: string;
  pricing_plan_id: string;
  status: Generated<'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED'>;
  current_period_start: Generated<Date>;
  current_period_end: Date;
  custom_pricing_override: Record<string, unknown> | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ApiEntitlementsTable {
  id: Generated<string>;
  project_id: string;
  environment: 'DEVELOPMENT' | 'SANDBOX' | 'PRODUCTION';
  api_product_id: string;
  subscription_id: string | null;
  status: Generated<'ACTIVE' | 'SUSPENDED' | 'EXPIRED'>;
  rate_limit_per_min: Generated<number>;
  monthly_quota: number | null;
  allowed_operations: Generated<string[]>;
  expires_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DevGatewayRequestsTable {
  id: Generated<string>;
  request_id: string;
  project_id: string | null;
  environment: string | null;
  credential_id: string | null;
  api_product_id: string | null;
  operation_id: string | null;
  http_method: string;
  path: string;
  status_code: number;
  duration_ms: number;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}

export interface DevUsageEventsTable {
  id: Generated<string>;
  event_id: string;
  request_id: string;
  developer_account_id: string;
  project_id: string;
  environment: string;
  api_product_id: string;
  api_version_id: string;
  operation_id: string;
  credential_id: string | null;
  provider_id: string | null;
  billing_unit: string;
  quantity: Generated<number>;
  is_billable: Generated<boolean>;
  provider_unit_cost: Generated<number>;
  developer_unit_price: Generated<number>;
  currency: Generated<string>;
  status_code: number;
  is_success: Generated<boolean>;
  metadata: Generated<Record<string, unknown>>;
  created_at: Generated<Date>;
}

// Migration 487 — real persistence backing the Developer Platform's
// 'seal.issue'/'seal.verify' gateway operations (HUD-0117).
export interface DevIssuedSealsTable {
  id: Generated<string>;
  seal_id: string;
  developer_account_id: string;
  project_id: string;
  digest_sha256: string;
  issued_at: Generated<Date>;
}

export interface DevBillingEventsTable {
  id: Generated<string>;
  usage_event_id: string | null;
  developer_account_id: string;
  billing_account_id: string;
  event_type: 'CHARGE' | 'INCLUDED_ALLOWANCE' | 'CREDIT_DEDUCTION' | 'OVERAGE' | 'REFUND' | 'ADJUSTMENT' | 'TOP_UP';
  units_billed: Generated<number>;
  amount: Generated<number>;
  currency: Generated<string>;
  description: string;
  invoice_id: string | null;
  created_at: Generated<Date>;
}

export interface DevBillingCheckoutRequestsTable {
  id: Generated<string>;
  developer_account_id: string;
  billing_account_id: string;
  tx_ref: string;
  amount: number;
  currency: Generated<string>;
  status: Generated<string>;
  initiated_by: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export interface DevProviderSettlementsTable {
  id: Generated<string>;
  usage_event_id: string;
  provider_id: string;
  developer_account_id: string;
  units: Generated<number>;
  provider_cost: number;
  developer_price: number;
  gross_platform_revenue: number;
  currency: Generated<string>;
  is_settled: Generated<boolean>;
  settled_at: Date | null;
  created_at: Generated<Date>;
}

// ─── Hudumika Project OS Core & Governance Table Interfaces ──

export interface ProjectPortfoliosTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  code: string;
  description: string | null;
  manager_id: string | null;
  target_budget: Generated<number>;
  currency: Generated<string>;
  start_date: string | null;
  end_date: string | null;
  status: Generated<string>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectProgramsTable {
  id: Generated<string>;
  tenant_id: string;
  portfolio_id: string | null;
  name: string;
  code: string;
  description: string | null;
  manager_id: string | null;
  budget: Generated<number>;
  currency: Generated<string>;
  status: Generated<string>;
  start_date: string | null;
  end_date: string | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectPhasesTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  name: string;
  code: string;
  sort_order: Generated<number>;
  phase_number: Generated<number>;
  progress_pct: Generated<number>;
  description: string | null;
  metadata: Generated<Record<string, any>>;
  start_date: string | null;
  end_date: string | null;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectWorkPackagesTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  phase_id: string | null;
  wbs_code: string;
  name: string;
  description: string | null;
  manager_id: string | null;
  start_date: string | null;
  end_date: string | null;
  budget: Generated<number>;
  progress_pct: Generated<number>;
  status: Generated<string>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectDeliverablesTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  phase_id: string | null;
  work_package_id: string | null;
  name: string;
  code: string;
  deliverable_type: Generated<string>;
  status: Generated<string>;
  owner_id: string;
  reviewer_id: string | null;
  due_date: string | null;
  delivered_date: string | null;
  acceptance_criteria: string | null;
  review_notes: string | null;
  document_id: string | null;
  version: Generated<string>;
  is_client_visible: Generated<boolean>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectCostCodesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  category: Generated<string>;
  description: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface ProjectBudgetsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  name: string;
  version: Generated<number>;
  baseline_budget: Generated<number>;
  revised_budget: Generated<number>;
  contingency_reserve: Generated<number>;
  management_reserve: Generated<number>;
  currency: Generated<string>;
  status: Generated<string>;
  approved_by: string | null;
  approved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectBudgetLinesTable {
  id: Generated<string>;
  tenant_id: string;
  budget_id: string;
  project_id: string;
  work_package_id: string | null;
  cost_code_id: string | null;
  description: string;
  unit_of_measure: string | null;
  planned_qty: Generated<number>;
  planned_unit_rate: Generated<number>;
  planned_amount: Generated<number>;
  actual_qty: Generated<number>;
  actual_amount: Generated<number>;
  committed_amount: Generated<number>;
  forecast_at_completion: Generated<number>;
  variance: Generated<number>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectEvmSnapshotsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  snapshot_date: DateOnly;
  pv: Generated<number>;
  ev: Generated<number>;
  ac: Generated<number>;
  bac: Generated<number>;
  cpi: Generated<number>;
  spi: Generated<number>;
  cv: Generated<number>;
  sv: Generated<number>;
  eac: Generated<number>;
  etc: Generated<number>;
  vac: Generated<number>;
  tcpi: Generated<number>;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface ProjectRisksTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  risk_code: string;
  title: string;
  description: string | null;
  category: string;
  probability: number;
  impact: number;
  score: Generated<number>;
  severity: Generated<string>;
  financial_exposure: Generated<number>;
  schedule_exposure_days: Generated<number>;
  owner_id: string | null;
  mitigation_strategy: string | null;
  contingency_plan: string | null;
  trigger_condition: string | null;
  status: Generated<string>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectIssuesTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  task_id: string | null;
  risk_id: string | null;
  issue_code: string;
  title: string;
  description: string | null;
  severity: Generated<string>;
  status: Generated<string>;
  impact: string | null;
  root_cause: string | null;
  corrective_action: string | null;
  owner_id: string;
  due_date: string | null;
  resolution_notes: string | null;
  resolved_at: Date | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectChangeRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  change_code: string;
  title: string;
  original_scope: string;
  requested_change: string;
  justification: string;
  requester_id: string;
  cost_impact: Generated<number>;
  schedule_impact_days: Generated<number>;
  resource_impact: string | null;
  risk_impact: string | null;
  status: Generated<string>;
  approved_by: string | null;
  approved_at: Date | null;
  decision_notes: string | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectApprovalsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string | null;
  entity_type: string;
  entity_id: string;
  title: string;
  description: string | null;
  workflow_type: Generated<string>;
  current_step: Generated<number>;
  total_steps: Generated<number>;
  status: Generated<string>;
  requester_id: string;
  due_date: string | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectApprovalStepsTable {
  id: Generated<string>;
  tenant_id: string;
  approval_id: string;
  step_number: Generated<number>;
  approver_role: string | null;
  approver_user_id: string | null;
  status: Generated<string>;
  decision: string | null;
  comments: string | null;
  signature_envelope_id: string | null;
  decided_at: Date | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
}

export interface ProjectPurchaseRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  work_package_id: string | null;
  cost_code_id: string | null;
  req_number: string;
  title: string;
  total_estimated_cost: Generated<number>;
  currency: Generated<string>;
  status: Generated<string>;
  requested_by: string;
  approved_by: string | null;
  items: Generated<any[]>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectRfqsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  purchase_request_id: string | null;
  rfq_number: string;
  title: string;
  submission_deadline: string;
  status: Generated<string>;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectRfqSuppliersTable {
  id: Generated<string>;
  tenant_id: string;
  rfq_id: string;
  supplier_id: string;
  quoted_amount: number | null;
  currency: Generated<string>;
  quote_document_id: string | null;
  is_awarded: Generated<boolean>;
  notes: string | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
}

export interface ProjectPurchaseOrdersTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  rfq_id: string | null;
  po_number: string;
  supplier_id: string;
  total_amount: Generated<number>;
  currency: Generated<string>;
  issued_at: Generated<Date>;
  delivery_due_date: string | null;
  status: Generated<string>;
  metadata: Generated<Record<string, any>>;
  items: Generated<any[]>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ProjectGoodsReceiptsTable {
  id: Generated<string>;
  tenant_id: string;
  purchase_order_id: string;
  project_id: string;
  grn_number: string;
  received_at: Generated<Date>;
  inspector_id: string;
  inspection_status: Generated<string>;
  received_items: Generated<any[]>;
  notes: string | null;
  metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>;
}

export interface ProjectResourcesTable {
  id: Generated<string>; tenant_id: string; resource_type: string; name: string; code: string;
  category: string | null; model_or_specs: string | null; serial_number: string | null;
  cost_rate: Generated<number>; billing_rate: Generated<number>; rate_unit: Generated<string>;
  currency: Generated<string>; owner_vendor_id: string | null; status: Generated<string>;
  availability_calendar: Generated<Record<string, any>>; metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
  // 913 equipment register
  ownership: Generated<string>; rental_reference: string | null; rental_start: string | null; rental_end: string | null;
  home_site: string | null; current_location: string | null; custodian_id: string | null; condition: Generated<string>;
  manufacturer: string | null; year_built: number | null; registration_number: string | null;
  capacity_value: number | null; capacity_unit: string | null; meter_unit: string | null; meter_reading: number | null;
  meter_read_at: Date | null; inspection_interval_days: number | null; next_inspection_due: string | null;
  service_interval_days: number | null; service_interval_meter: number | null; next_service_due: string | null;
  next_service_meter: number | null; fixed_asset_id: string | null; vehicle_id: string | null;
  disposed_at: Date | null; disposal_reason: string | null; notes: string | null;
}

export interface ProjectResourceAllocationsTable {
  id: Generated<string>; tenant_id: string; project_id: string; task_id: string | null; resource_id: string;
  start_date: string; end_date: string; allocation_pct: Generated<number>; allocated_cost: Generated<number>;
  status: Generated<string>; metadata: Generated<Record<string, any>>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
  // 913 lifecycle
  request_key: string | null; requested_by: string | null; reserved_by: string | null; reserved_at: Date | null;
  issued_by: string | null; issued_at: Date | null; handed_to: string | null; issue_condition: string | null;
  issue_meter: number | null; returned_by: string | null; returned_at: Date | null; return_condition: string | null;
  return_meter: number | null; cancelled_by: string | null; cancel_reason: string | null;
}

export interface ProjectEquipmentEventsTable {
  id: Generated<string>; tenant_id: string; resource_id: string; allocation_id: string | null; project_id: string | null;
  event_type: string; from_location: string | null; to_location: string | null; details: Generated<Record<string, any>>;
  actor_id: string | null; impersonated_by: string | null; created_at: Generated<Date>;
}
export interface ProjectEquipmentReadingsTable {
  id: Generated<string>; tenant_id: string; resource_id: string; allocation_id: string | null; reading: number;
  unit: string; source: Generated<string>; read_at: Generated<Date>; recorded_by: string | null; created_at: Generated<Date>;
}
export interface ProjectEquipmentInspectionsTable {
  id: Generated<string>; tenant_id: string; resource_id: string; allocation_id: string | null; inspection_type: string;
  result: string; defects: string | null; next_due: string | null; inspected_by: string | null; inspected_at: Generated<Date>;
}
export interface ProjectEquipmentCertificatesTable {
  id: Generated<string>; tenant_id: string; resource_id: string; certificate_type: string; reference: string | null;
  issuer: string | null; issued_on: string | null; expires_on: string | null; blocks_assignment: Generated<boolean>;
  file_id: string | null; created_by: string | null; created_at: Generated<Date>;
}
export interface ProjectEquipmentMaintenanceTable {
  id: Generated<string>; tenant_id: string; resource_id: string; kind: string; status: Generated<string>; description: string;
  scheduled_for: string | null; started_at: Date | null; completed_at: Date | null; downtime_hours: number | null;
  meter_at_service: number | null; cost: number | null; currency: string | null; vendor_id: string | null;
  created_by: string | null; completed_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface ProjectIndustryDataTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string;
  industry: string;
  entity_type: string;
  entity_code: string;
  title: string;
  data: Generated<Record<string, any>>;
  status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MetricKpiTargetsTable {
  id: Generated<string>;
  tenant_id: string;
  metric_key: string;
  target_value: number;
  target_direction: 'above' | 'below';
  warning_threshold: number | null;
  period: Generated<string>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── TRA VFD Integration ──────────────────────────────────────────────────────

export interface TraVfdConfigTable {
  id: Generated<string>;
  tenant_id: string;
  // TRA credentials
  tin: string | null;
  cert_key: string | null;
  cert_serial: string | null;
  pfx_path: string | null;
  pfx_password: string | null;
  // From TRA registration response
  reg_id: string | null;
  serial: string | null;
  uin: string | null;
  vrn: string | null;
  receipt_code: string | null;
  username: string | null;
  password: string | null;
  token_path: string | null;
  tax_office: string | null;
  tax_code: Generated<string>;
  // Token cache
  access_token: string | null;
  token_expires_at: Date | null;
  // Counters
  gc: Generated<number>;
  dc: Generated<number>;
  dc_date: DateOnlyNull;
  gross_total: Generated<number>;            // Cumulative TZS total ever fiscalized (not a receipt count)
  // Z-Report tracking
  last_zreport_date: DateOnlyNull;
  // Config
  environment: Generated<string>;
  registered_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Customs Intelligence Suite ─────────────────────────────────────

export interface HsCodesTable {
  id: Generated<string>;
  code: string;
  level: number;
  description: string;
  parent_code: string | null;
  import_duty_rate: Generated<number>;
  vat_rate: Generated<number>;
  excise_rate: Generated<number>;
  rdl_rate: Generated<number>;
  cpf_rate: Generated<number>;
  ifs_rate: Generated<number>;
  pvoc_required: Generated<boolean>;
  di_required: Generated<boolean>;
  permits: string | null;
  restrictions: string | null;
  notes: string | null;
  unit: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CarrierDirectoryTable {
  id: Generated<string>;
  name: string;
  mode: string;              // 'OCEAN' | 'AIR' | 'ROAD' | 'RAIL'
  scac_or_iata: string | null;
  country: string | null;
  region: string | null;
  website: string | null;
  source_url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TradeInstitutionsTable {
  id: Generated<string>;
  name: string;
  acronym: string | null;
  category: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  source_url: string | null;
  scraped_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TradeProceduresTable {
  id: Generated<string>;
  source_id: number | null;
  name: string;
  kind: string;                    // 'IMPORT' | 'EXPORT' | 'TRANSIT' | 'REGISTRATION'
  product_keywords: string | null;
  summary: string | null;
  has_detail: Generated<boolean>;
  source_url: string | null;
  scraped_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TradeProcedureStepsTable {
  id: Generated<string>;
  procedure_id: string;
  step_no: number;
  name: string;
  description: string | null;
  institution_id: string | null;
  duration_estimate: string | null;
  cost_estimate: string | null;
  required_documents: string[];    // real JSONB — node-postgres auto-parses to a native array
  is_online: Generated<boolean>;
  source_url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TradeProcedurePrechecksTable {
  id: Generated<string>;
  procedure_id: string;
  question: string;
  help_text: string | null;
  options: { value: string; label: string }[];  // real JSONB — auto-parsed
  sort_order: Generated<number>;
}

export interface TradeWizardUsageCountersTable {
  tenant_id: string;
  period: string;                  // 'YYYY-MM'
  searches: Generated<number>;
}

export interface TradeWizardRunsTable {
  id: Generated<string>;
  tenant_id: string;
  procedure_id: string;
  answers: Record<string, string>; // real JSONB — auto-parsed
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface TradeWizardSearchesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  query: string | null;
  kind: string | null;
  results_count: Generated<number>;
  matched_procedure_id: string | null;
  created_at: Generated<Date>;
}

export interface ComplianceCheckLogTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  hs_code: string;
  hs_description: string | null;
  origin_country: string;
  total_checks: number;
  required_count: number;
  risk_level: string;
  created_at: Generated<Date>;
}

export interface WmaHsCodesTable {
  id: Generated<string>;
  hs_code_from: string;
  hs_code_to: string;
  hs_code_display: string;
  hs_description: string | null;
  sheet: 'A' | 'B';
  wma_class: string;
  act_description: string | null;
  schedule_ref: string | null;
  obligation_trigger: string;
  confidence: 'direct' | 'derived' | 'broad';
  notes: string | null;
  rigid_container_qty: string | null;
  other_container_qty: string | null;
  source_note: string | null;
  scraped_at: Generated<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface IcdDirectoryTable {
  id: Generated<string>;
  operator_type: string;
  name: string;
  email: string | null;
  tel: string | null;
  address: string | null;
  region: string | null;
  license_no: string | null;
  license_start: DateOnlyNull;
  license_exp: DateOnlyNull;
  source_url: string | null;
  scraped_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ClearingAgentsRegistryTable {
  id: Generated<string>;
  name: string;
  email: string | null;
  license_no: string | null;
  region: string | null;
  address: string | null;
  tel: string | null;
  source_url: string | null;
  scraped_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EacExciseSchedulesTable {
  id: Generated<string>;
  category: string;
  item_description: string;
  tz_rate: string | null;
  ke_rate: string | null;
  ug_rate: string | null;
  rw_rate: string | null;
  bi_rate: string | null;
  source_url: string | null;
  scraped_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PortTariffItemsTable {
  id: Generated<string>;
  authority: string;
  clause_ref: string | null;
  category: string;
  subcategory: string | null;
  item_name: string;
  unit: string | null;
  cargo_type: string | null;
  container_size: string | null;
  rate_amount: string | null;
  rate_currency: Generated<string>;
  rate_type: Generated<string>;
  min_charge: string | null;
  free_period: string | null;
  source_document: string;
  source_page: string | null;
  notes: string | null;
  is_placeholder: Generated<boolean>;
  status: Generated<string>;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ClearosRateCardItemsTable {
  id: Generated<string>;
  tenant_id: string;
  card: string;
  category: string;
  code: string | null;
  charge_name: string;
  unit: string | null;
  rate_amount: Generated<string>;
  rate_currency: Generated<string>;
  /** Floor for per-CBM/per-kg rates (LCL, Air). NULL = no minimum applies —
   *  distinct from 0, which would be a real (zero) floor. */
  min_charge: string | null;
  notes: string | null;
  sort_order: Generated<number>;
  icd_operator_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  updated_by: string | null;
}

export interface LandedCostSharesTable {
  id: Generated<string>;
  token: string;
  tenant_id: string;
  hs_code: string | null;
  description: string | null;
  customer_name: string | null;
  payload: any;
  view_count: Generated<number>;
  unlock_count: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
  expires_at: Date | null;
}

export interface LandedCostShareLeadsTable {
  id: Generated<string>;
  share_id: string;
  tenant_id: string;
  email: string;
  full_name: string | null;
  company: string | null;
  lead_id: string | null;
  created_at: Generated<Date>;
}

export interface CustomsPenaltiesTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_ref: string | null;
  hs_code: string | null;
  violation_type: string;
  declared_value: number | null;
  actual_value: number | null;
  declared_hs: string | null;
  actual_hs: string | null;
  duty_shortfall: Generated<number>;
  penalty_amount: Generated<number>;
  late_months: Generated<number>;
  currency: Generated<string>;
  status: Generated<string>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SanctionsEntriesTable {
  id: Generated<string>;
  source: string;
  source_uid: string;
  entry_type: string;
  primary_name: string;
  programs: string | null;
  listed_on: Date | null;
  remarks: string | null;
  raw: unknown | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SanctionsAliasesTable {
  id: Generated<string>;
  entry_id: string;
  alias_name: string;
}

export interface SanctionsSyncRunsTable {
  id: Generated<string>;
  source: string;
  started_at: Generated<Date>;
  completed_at: Date | null;
  status: Generated<string>;
  entries_count: number | null;
  error: string | null;
}

export interface SanctionsScreeningsTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: string;
  subject_id: string | null;
  screened_name: string;
  best_match_entry_id: string | null;
  best_match_name: string | null;
  best_match_score: number | null;
  status: Generated<string>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_note: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DangerousGoodsReferenceTable {
  id: Generated<string>;
  un_number: string;
  proper_shipping_name: string;
  class_or_division: string;
  subsidiary_risk: string | null;
  packing_group: string | null;
  air_transport_restriction: string | null;
  notes: string | null;
  created_at: Generated<Date>;
}

export interface DgDeclarationsTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: Generated<string>;
  subject_id: string | null;
  transport_mode: string;
  reference_id: string | null;
  un_number: string;
  proper_shipping_name: string;
  class_or_division: string;
  subsidiary_risk: string | null;
  packing_group: string | null;
  packaging_type: string | null;
  number_of_packages: number | null;
  net_quantity: number | null;
  quantity_unit: string | null;
  air_transport_restriction: string | null;
  shipper_name: string;
  shipper_address: string | null;
  consignee_name: string;
  consignee_address: string | null;
  emergency_contact: string | null;
  additional_handling_info: string | null;
  status: Generated<string>;
  issued_by: string | null;
  issued_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OriginRulesTable {
  id: Generated<string>;
  agreement_code: string;
  hs_match: string;
  description: string;
  criteria_type: string;
  criteria_text: string;
  max_non_originating_pct: number | null;
  source_citation: string;
  created_at: Generated<Date>;
}

export interface CertificatesOfOriginTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: Generated<string>;
  subject_id: string | null;
  agreement_code: string;
  hs_code: string;
  country_of_origin: string;
  matched_rule_id: string | null;
  eligibility_status: string;
  eligibility_basis: string | null;
  non_originating_value_pct: number | null;
  wholly_obtained_confirmed: boolean | null;
  exporter_name: string | null;
  exporter_address: string | null;
  consignee_name: string | null;
  consignee_address: string | null;
  goods_description: string | null;
  invoice_number: string | null;
  certificate_number: string | null;
  status: Generated<string>;
  issued_by: string | null;
  issued_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeliveryDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  doc_type: string;
  doc_number: string | null;
  subject_type: Generated<string>;
  subject_id: string | null;
  invoice_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_address: string | null;
  contact_person: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  delivery_address: string | null;
  city: string | null;
  containers: Generated<unknown>;
  carrier_name: string | null;
  vessel_voyage: string | null;
  driver_name: string | null;
  vehicle_no: string | null;
  driver_contact: string | null;
  release_conditions: string | null;
  discrepancy_notes: string | null;
  valid_from: Date | null;
  valid_until: Date | null;
  delivery_date: Date | null;
  status: Generated<string>;
  issued_by: string | null;
  issued_at: Date | null;
  dispatched_at: Date | null;
  delivered_at: Date | null;
  used_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DeliveryDocumentLinesTable {
  id: Generated<string>;
  document_id: string;
  description: string;
  qty_ordered: Generated<number>;
  qty_delivered: Generated<number>;
  unit: string | null;
  condition: string | null;
  remarks: string | null;
  sort_order: Generated<number>;
}

export interface DepotEquipmentTable {
  id: Generated<string>;
  tenant_id: string;
  equipment_number: string;
  equipment_type: string;
  condition: Generated<string>;
  location: string | null;
  status: Generated<string>;
  owner_carrier: string | null;
  last_movement_at: Date | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EquipmentInterchangeReceiptsTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: Generated<string>;
  subject_id: string | null;
  equipment_number: string;
  direction: string;
  party_name: string;
  condition_at_interchange: Generated<string>;
  damage_notes: string | null;
  seal_number: string | null;
  driver_name: string | null;
  vehicle_reg: string | null;
  signature_name: string | null;
  reference_number: string | null;
  occurred_at: Generated<Date>;
  created_by: string | null;
  created_at: Generated<Date>;
  release_document_id: string | null;
}

export interface HuduBIWidgetDefinitionsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  metric_key: string;
  chart_type: Generated<string>;
  filters: Generated<unknown>;
  sort_order: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HsClassificationEventsTable {
  id: Generated<string>;
  tenant_id: string;
  description: string;
  suggested: unknown | null;
  /** Null when suggestions were shown and none were taken. */
  accepted_code: string | null;
  source: Generated<string>;
  /** True when the accepted code was not the top suggestion — the
   *  correction signal the ranker learns from. */
  overrode_top: Generated<boolean>;
  record_id: string | null;
  shipment_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface TradeWizardOutcomesTable {
  id: Generated<string>;
  tenant_id: string;
  search_id: string | null;
  procedure_id: string;
  procedure_name: string | null;
  goal: string | null;
  predicted: unknown | null;
  outcome: Generated<string>;
  note: string | null;
  shipment_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface ComplianceOutcomesTable {
  id: Generated<string>;
  tenant_id: string;
  check_id: string | null;
  hs_code: string | null;
  origin_country: string | null;
  requirement: string;
  predicted: boolean;
  actual: string;
  shipment_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

// ── FinOps ▸ Landed cost (migration 932) — see docs/landed-cost/workflow.md ──
type LcJson = ColumnType<unknown, string | undefined, string>;

export interface LcRateCardsTable {
  id: Generated<string>;
  tenant_id: string;
  provider_kind: 'TPA' | 'ICD' | 'SWISSPORT' | 'SHIPPING_LINE' | 'COURIER' | 'TBS' | 'AGENT';
  provider_name: string;
  version: Generated<number>;
  status: Generated<'draft' | 'active' | 'retired'>;
  effective_from: string;
  source_document: string | null;
  currency: Generated<string>;
  billing_fx_rate: number | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LcRateCardItemsTable {
  id: Generated<string>;
  tenant_id: string;
  rate_card_id: string;
  code: string;
  label: string;
  charge_group: 'TPA' | 'ICD' | 'SHIPPING_LINE' | 'AIRPORT' | 'TBS' | 'AGENT' | 'DEPOSIT';
  unit: 'per_awb' | 'per_bl' | 'per_kg' | 'per_cbm' | 'per_mt' | 'per_container' | 'per_consignment' | 'pct';
  pct_basis: 'CIF' | 'FOB' | 'CUSTOMS_TAXES' | 'DISBURSED' | null;
  rate: number;
  rate_40ft: number | null;
  currency: Generated<string>;
  minimum: number | null;
  vat_applies: Generated<boolean>;
  modes: Generated<string[]>;
  dg_only: Generated<boolean>;
  include: Generated<'base' | 'if_applicable'>;
  confidence: Generated<'confirmed' | 'estimate' | 'placeholder'>;
  source: string | null;
  assumption_note: string | null;
  sort_order: Generated<number>;
}

export interface LcEstimatesTable {
  id: Generated<string>;
  tenant_id: string;
  estimate_number: string;
  root_id: string | null;
  version: Generated<number>;
  status: Generated<'draft' | 'quoted' | 'accepted' | 'proforma' | 'invoiced' | 'superseded' | 'cancelled'>;
  title: string | null;
  customer_id: string | null;
  client_name: string | null;
  consignee_name: string | null;
  consignee_tin: string | null;
  mode: 'FCL' | 'LCL' | 'AIR' | 'COURIER';
  incoterm: string | null;
  origin: string | null;
  destination: string | null;
  transport_doc_no: string | null;
  declaration_date: DateOnlyNull;
  shipment: LcJson;
  tax_settings: LcJson;
  switches: LcJson;
  fx_rate: number;
  fx_source: string | null;
  rate_snapshot: LcJson;
  document_facts: LcJson;
  totals: LcJson;
  warnings: LcJson;
  landed_cost_usd: Generated<number>;
  confidential: Generated<boolean>;
  created_via: Generated<'manual' | 'agent'>;
  quotation_id: string | null;
  invoice_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LcEstimateItemsTable {
  id: Generated<string>;
  tenant_id: string;
  estimate_id: string;
  line_no: number;
  description: string;
  hs_code: string;
  qty: number;
  unit_price: number;
  duty_rate: number;
  duty_rate_status: Generated<'confirmed' | 'unconfirmed'>;
  excise_rate: Generated<number>;
  origin_certificate: Generated<boolean>;
  result: LcJson;
}

export interface LcEstimateLinesTable {
  id: Generated<string>;
  tenant_id: string;
  estimate_id: string;
  sort_order: number;
  charge_group: string;
  code: string;
  label: string;
  basis: string;
  qty: number;
  rate: number;
  amount_usd: number;
  amount_tzs: number;
  vat_applies: Generated<boolean>;
  line_class: 'goods' | 'statutory' | 'third_party' | 'agent_revenue' | 'deposit';
  source: string | null;
  confidence: 'confirmed' | 'estimate' | 'placeholder';
  assumption_note: string | null;
  overridden: Generated<boolean>;
  actual_amount_usd: number | null;
  actual_reference: string | null;
  actual_recorded_by: string | null;
  actual_recorded_at: Date | null;
}

export interface LcDocumentChecksTable {
  id: Generated<string>;
  tenant_id: string;
  estimate_id: string;
  code: string;
  severity: 'info' | 'warning' | 'blocker';
  message: string;
  field: string | null;
  resolved: Generated<boolean>;
  resolution: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
}

export interface LcProformasTable {
  id: Generated<string>;
  tenant_id: string;
  estimate_id: string;
  proforma_number: string;
  status: Generated<'draft' | 'issued' | 'paid' | 'cancelled'>;
  currency: Generated<string>;
  lines: LcJson;
  disbursements_total: Generated<number>;
  agent_fees_total: Generated<number>;
  agent_vat_total: Generated<number>;
  deposits_total: Generated<number>;
  advance_requested: Generated<number>;
  advance_received: Generated<number>;
  received_at: DateOnlyNull;
  received_reference: string | null;
  valid_until: DateOnlyNull;
  issued_at: Date | null;
  sent_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface LandedCostRecordsTable {
  id: Generated<string>;
  tenant_id: string;
  shipment_ref: string | null;
  hs_code: string | null;
  description: string | null;
  cif_usd: number | null;
  fx_rate: number | null;
  cif_tzs: number | null;
  duty_rate: number | null;
  duty_amount: number | null;
  vat_amount: number | null;
  rdl_amount: number | null;
  cpf_amount: number | null;
  icd_amount: number | null;
  wharfage_amount: number | null;
  total_tzs: number | null;
  qty: Generated<number>;
  per_unit_tzs: number | null;
  source: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  /** Where the consignment came from. NULL means not recorded — corridor
   *  reporting must exclude those rather than bucket them as unknown. */
  origin_country: string | null;
  loading_point: string | null;
  loading_point_type: 'SEA_PORT' | 'AIRPORT' | 'BORDER_POST' | null;
  shipment_mode: string | null;
  /** Incoterm derived from the plain-language questions, never typed. */
  price_basis: 'EXW' | 'FOB' | 'CFR' | 'CIF' | null;
  /** The whole calculation — inputs and result — so a saved estimate can be
   *  reopened and re-rendered rather than only summarised. See migration 166. */
  payload: unknown | null;
  customer_name: string | null;
  customer_email: string | null;
  destination: string | null;
  title: string | null;
  /** The calculation this one was amended from. */
  parent_id: string | null;
  version: Generated<number>;
  item_count: number | null;
  share_token: string | null;
  /** The shipment this estimate was produced for, when there was one.
   *  No FK: shipment_cases is partitioned on (id, created_at). */
  shipment_id: string | null;
}

export interface TransitRouteRatesTable {
  id: Generated<string>;
  tenant_id: string;
  destination: string;
  border_post: string | null;
  distance_km: Generated<number>;
  transport_20ft_usd: Generated<number>;
  transport_40ft_usd: Generated<number>;
  weighbridge_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PettiWalletsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  gl_account_id: string;
  currency: Generated<string>;
  status: Generated<string>;
  default_workflow_id: string | null;
  category_workflow_overrides: Generated<string>; // JSONB: { [category]: workflowId }
  approver_user_id: string | null;
  approver_backup_user_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface PettiWorkflowsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  requires_department_approval: Generated<boolean>;
  is_system: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PettiDepositsTable {
  id: Generated<string>;
  tenant_id: string;
  wallet_id: string;
  amount: number;
  method: Generated<string>;
  gateway_provider: string | null;
  gateway_tx_ref: string | null;
  reference: string | null;
  ref: string | null;
  note: string | null;
  journal_entry_id: string | null;
  recorded_by: string | null;
  created_at: Generated<Date>;
  status: Generated<string>;
  reconciled_by: string | null;
  reconciled_at: Date | null;
  /** 930: where the money came from; owner_funds is booked as owed to the funder, not as a bank withdrawal. */
  funding_source: Generated<'company_bank' | 'owner_funds' | 'other'>;
  funded_by_user_id: string | null;
  funded_by_name: string | null;
}

export interface PettiWithdrawalRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  wallet_id: string;
  amount: number;
  category: Generated<string>;
  purpose: string;
  status: Generated<string>;
  requested_by: string;
  requested_at: Generated<Date>;
  approved_by: string | null;
  approved_at: Date | null;
  rejection_reason: string | null;
  disbursed_by: string | null;
  disbursed_at: Date | null;
  finance_expense_id: string | null;
  journal_entry_id: string | null;
  workflow_id: string | null;
  payee_name: string | null;
  on_behalf_of_user_id: string | null;
  ref: string | null;
}

export interface PettiTransfersTable {
  id: Generated<string>;
  tenant_id: string;
  from_wallet_id: string;
  to_wallet_id: string;
  amount: number;
  note: string | null;
  journal_entry_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  ref: string | null;
}

export interface PettiCountersTable {
  tenant_id: string;
  counter_type: string;
  next_seq: Generated<number>;
}

export interface PettiFlagsTable {
  id: Generated<string>;
  tenant_id: string;
  subject_type: string;
  subject_id: string;
  wallet_id: string;
  reason: string;
  status: Generated<string>;
  raised_by: string;
  resolved_by: string | null;
  resolved_at: Date | null;
  resolution_note: string | null;
  created_at: Generated<Date>;
}

export interface ReferenceCountriesTable {
  code: string;
  code3: string;
  name: string;
  is_eac: Generated<boolean>;
}

export interface VesselPositionsTable {
  mmsi: string;
  imo: string | null;
  vessel_name: string | null;
  vessel_type: string | null;
  latitude: number | null;
  longitude: number | null;
  speed: number | null;
  course: number | null;
  heading: number | null;
  nav_status: string | null;
  destination: string | null;
  eta_raw: string | null;
  draught: number | null;
  last_updated: Generated<Date>;
}

export interface GeofencesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  zone_type: Generated<string>;
  center_lat: number;
  center_lon: number;
  radius_km: number;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface GeofenceEventsTable {
  id: Generated<string>;
  geofence_id: string;
  mmsi: string;
  vessel_name: string | null;
  event_type: 'ENTER' | 'EXIT';
  latitude: number;
  longitude: number;
  occurred_at: Generated<Date>;
}

export interface VehiclesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  plate_number: string | null;
  type: Generated<string>;
  driver_name: string | null;
  driver_phone: string | null;
  device_id: string;
  status: Generated<string>;
  vin: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  color: string | null;
  ownership: Generated<string>;
  mileage_km: number | null;
  photo_url: string | null;
  fuel_type: string | null;
  group_name: string | null;
  purchase_vendor: string | null;
  purchase_date: DateOnlyNull;
  purchase_price: number | null;
  initial_odometer: number | null;
  financing_type: Generated<string>;
  in_service_date: DateOnlyNull;
  in_service_odometer: number | null;
  est_life_months: number | null;
  est_life_meter: number | null;
  est_resale_value: number | null;
  out_of_service_date: DateOnlyNull;
  out_of_service_odometer: number | null;
  lifecycle_notes: string | null;
  speed_limit_kmh: number | null;
  dimensions: string | null;
  transporter_id: string | null;
  device_secret: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Rated payload in kg (migration 955); null = not recorded, so utilisation is unknown. */
  payload_capacity_kg: number | null;
}

export interface VehicleIssuesTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  title: string;
  description: string | null;
  severity: Generated<string>;
  priority: Generated<string>;
  status: Generated<string>;
  reported_by: string | null;
  assigned_to: string | null;
  due_date: Date | null;
  due_odometer_km: number | null;
  odometer_km: number | null;
  resolved_odometer_km: number | null;
  source: Generated<string>;
  created_at: Generated<Date>;
  resolved_at: Date | null;
}

export interface VehicleExpensesTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  category: Generated<string>;
  description: string | null;
  amount: number;
  expense_date: DateOnlyGenerated;
  vendor_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  /** Fleet expense → customer invoice bridge, migration 260. */
  trip_id: string | null;
  billable: Generated<boolean>;
  invoice_id: string | null;
}

export interface VehicleMeterReadingsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  reading_km: number;
  source: Generated<string>;
  recorded_at: Generated<Date>;
  created_by: string | null;
}

export interface VehicleAssignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  driver_id: string;
  start_time: Date;
  end_time: Date | null;
  labels: string | null;
  comment: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface VehicleIssueEventsTable {
  id: Generated<string>;
  tenant_id: string;
  issue_id: string;
  event_type: string;
  description: string;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface VehicleSensorSnapshotsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  snapshot_type: string;
  payload: any;
  recorded_at: Date;
  created_at: Generated<Date>;
}

export interface VehiclePositionsTable {
  id: Generated<string>;
  vehicle_id: string;
  tenant_id: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  battery_pct: number | null;
  ignition: string | null;
  recorded_at: Generated<Date>;
}

export interface VehicleGeofenceEventsTable {
  id: Generated<string>;
  geofence_id: string;
  vehicle_id: string;
  tenant_id: string;
  event_type: 'ENTER' | 'EXIT';
  latitude: number;
  longitude: number;
  occurred_at: Generated<Date>;
}

export interface DriversTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  phone: string | null;
  license_number: string | null;
  license_expiry: DateOnlyNull;
  employee_id: string | null;
  assigned_vehicle_id: string | null;
  status: Generated<string>;
  photo_url: string | null;
  avatar_url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface VehicleVendorsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  vendor_type: Generated<string>;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  service_capabilities: Generated<string[]>;
  party_id: string | null;
}

export interface OpsExceptionActionsTable {
  id: Generated<string>; tenant_id: string; exception_key: string;
  exception_type: 'dock_late_eta' | 'dock_door_unavailable' | 'temperature_excursion'; subject_type: 'dock_appointment' | 'trip'; subject_id: string;
  action: 'reviewed' | 'assigned' | 'dismissed' | 'approved' | 'note'; assignee_id: string | null; note: string | null;
  proposal: unknown | null; result: unknown | null; actor_id: string | null; created_at: Generated<Date>;
}
export interface SealPickWavesTable {
  id: Generated<string>; tenant_id: string; compartment_id: string; wave_number: string; status: Generated<'planned' | 'released' | 'completed' | 'cancelled'>;
  sequence_method: 'as_listed' | 'by_location'; estimated_cells: number | null; request_key: string | null; created_by: string | null;
  released_by: string | null; released_at: Date | null; created_at: Generated<Date>;
}
export interface SealPickWaveLinesTable {
  id: Generated<string>; tenant_id: string; wave_id: string; fulfillment_line_id: string; lot_id: string; location_id: string | null;
  qty: string; pick_sequence: number; active: Generated<boolean>; task_id: string | null;
}
export interface SealReslotDecisionsTable {
  id: Generated<string>; tenant_id: string; lot_id: string; from_location_id: string | null; to_location_id: string | null;
  decision: 'accepted' | 'dismissed'; evidence: unknown; note: string | null; movement_id: string | null; actor_id: string | null; created_at: Generated<Date>;
}
export interface TripStopsTable {
  id: Generated<string>; tenant_id: string; trip_id: string | null; sequence: number | null; kind: Generated<'pickup' | 'drop'>;
  customer_id: string | null; contact_name: string | null; contact_phone: string | null; address: string;
  latitude: number | null; longitude: number | null; window_start: Date | null; window_end: Date | null;
  instructions: string | null; handling: Generated<string[]>; pod_required: Generated<'none' | 'signature' | 'photo' | 'signature_and_photo'>;
  parcels: number | null; weight_kg: number | null; reference: string | null;
  status: Generated<'pending' | 'arrived' | 'delivered' | 'failed' | 'returned' | 'cancelled'>;
  eta_at: Date | null; eta_computed_at: Date | null; arrived_at: Date | null; completed_at: Date | null;
  created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface TripStopAttemptsTable {
  id: Generated<string>; tenant_id: string; stop_id: string; trip_id: string | null; attempt_no: number;
  outcome: 'delivered' | 'failed'; failure_reason: 'recipient_absent' | 'refused' | 'address_not_found' | 'access_denied' | 'damaged' | 'closed' | 'other' | null;
  notes: string | null; received_by_name: string | null; evidence_url: string | null; recorded_by: string | null;
  via_driver_link: string | null; itinerary_revision: number | null; recorded_at: Generated<Date>;
}
export interface TripItineraryRevisionsTable {
  id: Generated<string>; tenant_id: string; trip_id: string; revision: number; plan_version: number; snapshot: unknown;
  reason: string | null; published_by: string | null; published_at: Generated<Date>;
}
export interface DriverItineraryLinksTable {
  id: Generated<string>; tenant_id: string; trip_id: string; driver_id: string | null; revision: number; token_hash: string;
  channel: 'sms' | 'none'; send_status: Generated<'pending' | 'sent' | 'failed' | 'not_sent'>; send_error: string | null;
  sms_message_id: string | null; send_attempts: Generated<number>; first_opened_at: Date | null; last_opened_at: Date | null;
  acknowledged_at: Date | null; expires_at: Date; created_by: string | null; created_at: Generated<Date>;
}
export interface DispatchSettingsTable {
  tenant_id: string; average_speed_kmh: Generated<number>; road_factor: Generated<number>; service_minutes: Generated<number>;
  fuel_litres_per_100km: number | null; fuel_price_per_litre: number | null; currency: string | null; updated_by: string | null; updated_at: Generated<Date>;
}

export interface TripsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  driver_id: string | null;
  trailer_id: string | null;
  customer_id: string | null;
  origin: string | null;
  destination: string | null;
  scheduled_start: Date | null;
  scheduled_end: Date | null;
  actual_start: Date | null;
  actual_end: Date | null;
  status: Generated<string>;
  cargo_desc: string | null;
  cargo_type: string | null;
  cargo_weight_kg: number | null;
  cargo_temp_c: number | null;
  load_capacity_pct: number | null;
  distance_km: number | null;
  notes: string | null;
  shipment_id: string | null;
  job_type: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  idempotency_key: string | null;
  // Revised ETA with its evidence, and the cold-chain band (migration 956).
  eta_at: Date | null;
  eta_updated_at: Date | null;
  eta_source: 'driver' | 'dispatcher' | 'telematics' | 'carrier' | 'import' | 'fixture' | null;
  requires_reefer: Generated<boolean>;
  cargo_temp_min_c: number | null;
  cargo_temp_max_c: number | null;
  // Dispatch execution (migration 957).
  depot_latitude: number | null;
  depot_longitude: number | null;
  plan_version: Generated<number>;
  published_revision: Generated<number>;
}

export interface MaintenanceRecordsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  vendor_id: string | null;
  service_type: string;
  description: string | null;
  cost: number | null;
  odometer_km: number | null;
  service_date: DateOnlyGenerated;
  next_due_date: DateOnlyNull;
  next_due_odometer: number | null;
  status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface PartsStockTable {
  archived_at: Date | null;
  id: Generated<string>;
  tenant_id: string;
  part_name: string;
  part_number: string | null;
  category: string | null;
  quantity: Generated<number>;
  unit_cost: number | null;
  reorder_level: Generated<number>;
  vendor_id: string | null;
  location_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WarehouseLocationsTable {
  seal_compartment_id: string | null;
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  zone: string | null;
  capacity_units: number | null;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SealDockClosuresTable {
  id: Generated<string>; tenant_id: string; compartment_id: string; door_location_id: string | null;
  starts_at: Date; ends_at: Date; reason: string; created_by: string | null; created_at: Generated<Date>;
}
export interface TripEtaUpdatesTable {
  id: Generated<string>; tenant_id: string; trip_id: string; previous_eta: Date | null; eta_at: Date;
  source: 'driver' | 'dispatcher' | 'telematics' | 'carrier' | 'import' | 'fixture'; observed_at: Date;
  note: string | null; recorded_by: string | null; created_at: Generated<Date>;
}
export interface WarehouseDockAppointmentRevisionsTable {
  id: Generated<string>; tenant_id: string; appointment_id: string; revision: number;
  action: 'created' | 'moved' | 'door_assigned' | 'cancelled' | 'released' | 'linked' | 'legacy_import';
  from_door_id: string | null; from_start: Date | null; from_end: Date | null;
  to_door_id: string | null; to_start: Date | null; to_end: Date | null;
  reason: string | null; proposal_id: string | null; actor_id: string | null; created_at: Generated<Date>;
}

export interface WarehouseDockAppointmentsTable {
  id: Generated<string>;
  tenant_id: string;
  dock_number: string | null;
  appointment_type: 'INBOUND' | 'OUTBOUND';
  vehicle_id: string | null;
  reference: string | null;
  scheduled_at: Date;
  status: Generated<string>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  // The plan (migration 956): facility, door, planned interval, links and revision.
  compartment_id: string | null;
  door_location_id: string | null;
  planned_end_at: Date | null;
  trip_id: string | null;
  consignment_id: string | null;
  requires_reefer: Generated<boolean>;
  revision: Generated<number>;
  original_scheduled_at: Date | null;
  original_planned_end_at: Date | null;
  original_door_location_id: string | null;
  request_key: string | null;
  released_at: Date | null;
  cancelled_reason: string | null;
  updated_by: string | null;
}

export type CargoManifestStage = 'JOB_SELECTION' | 'EQUIPMENT_ASSIGNMENT' | 'CARGO_CONFIRMATION' | 'LOAD_PLANNING' | 'LOAD_VERIFICATION' | 'DISPATCH';
export type CargoManifestStatus = 'DRAFT' | 'PLANNED' | 'APPROVED' | 'LOADING' | 'LOADED' | 'DISPATCHED' | 'DELIVERED';

export interface CargoManifestsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  status: Generated<CargoManifestStatus>;
  stage: Generated<CargoManifestStage>;
  job_type: string | null;
  shipment_id: string | null;
  booking_id: string | null;
  release_doc_id: string | null;
  vehicle_id: string | null;
  trailer_id: string | null;
  location_id: string | null;
  loading_bay: string | null;
  dock_number: string | null;
  seal_number: string | null;
  secondary_seal_number: string | null;
  planner_name: string | null;
  loader_name: string | null;
  checker_name: string | null;
  dispatcher_name: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  loading_started_at: Date | null;
  loading_completed_at: Date | null;
  dispatched_at: Date | null;
  exceptions_acknowledged: Generated<boolean>;
  discrepancy_notes: string | null;
  damage_notes: string | null;
  verification_checklist: Generated<Record<string, boolean>>;
  trip_id: string | null;
  origin: string | null;
  destination: string | null;
  container_length_cm: number;
  container_width_cm: number;
  container_height_cm: number;
  max_weight_kg: number;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CargoItemsTable {
  id: Generated<string>;
  tenant_id: string;
  manifest_id: string;
  label: string;
  unit_type: Generated<string>;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  weight_kg: number;
  quantity: Generated<number>;
  loaded_quantity: Generated<number>;
  damaged_quantity: Generated<number>;
  damage_description: string | null;
  stacking_max: Generated<number>;
  is_fragile: Generated<boolean>;
  handling_instructions: string | null;
  source_ref: string | null;
  color: string | null;
  placements: Generated<{ x: number; y: number; z: number }[]>;
  created_at: Generated<Date>;
}

export interface CargoDamageClaimsTable {
  id: Generated<string>;
  tenant_id: string;
  manifest_id: string;
  cargo_item_id: string;
  customer_id: string | null;
  damaged_quantity: number;
  damage_description: string | null;
  status: Generated<'OPEN' | 'APPROVED' | 'REJECTED'>;
  claimed_amount: number | null;
  approved_amount: number | null;
  currency: Generated<string>;
  credit_note_id: string | null;
  resolution_notes: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FuelLogsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  driver_id: string | null;
  liters: number;
  cost: number | null;
  odometer_km: number | null;
  station: string | null;
  vendor_id: string | null;
  logged_at: Generated<Date>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface VehicleDocumentsTable {
  comply_certificate_id: string | null;
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string;
  doc_type: Generated<string>;
  doc_number: string | null;
  issued_date: DateOnlyNull;
  expiry_date: DateOnlyNull;
  file_url: string | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 396. */
export interface TransportersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  contract_ref: string | null;
  rate_notes: string | null;
  status: Generated<string>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 396. */
export interface TrailersTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  registration_number: string | null;
  vin: string | null;
  trailer_type: Generated<string>;
  capacity_kg: number | null;
  axles: number | null;
  ownership: Generated<string>;
  transporter_id: string | null;
  status: Generated<string>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 396. */
export interface TrailerDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  trailer_id: string;
  doc_type: Generated<string>;
  doc_number: string | null;
  issued_date: DateOnlyNull;
  expiry_date: DateOnlyNull;
  file_url: string | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FleetRemindersTable {
  notified_at: Date | null;
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string | null;
  driver_id: string | null;
  title: string;
  reminder_type: Generated<string>;
  due_date: DateOnly;
  status: Generated<string>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DriverMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  driver_id: string;
  trip_id: string | null;
  sender_type: 'OPS' | 'DRIVER';
  sender_id: string | null;
  message: string;
  created_at: Generated<Date>;
}

export interface FleetAlertsTable {
  id: Generated<string>;
  tenant_id: string;
  vehicle_id: string | null;
  alert_type: string;
  severity: Generated<string>;
  message: string;
  acknowledged: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface AccountingIntegrationsTable {
  id: Generated<string>;
  tenant_id: string;
  provider: 'XERO' | 'SAGE' | 'QUICKBOOKS' | 'TALLY';
  status: Generated<'CONNECTED' | 'DISCONNECTED' | 'ERROR'>;
  config: Generated<Record<string, any>>;
  last_sync_at: Date | null;
  /** Encrypted (encryptSecret), same convention as mail-oauth's tenant_settings tokens. */
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  token_expires_at: Date | null;
  /** QuickBooks calls this realmId, Xero calls it tenantId — stored generically. */
  provider_org_id: string | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AccountingSyncLogsTable {
  id: Generated<string>;
  tenant_id: string;
  provider: string;
  entity_type: 'COA' | 'INVOICE' | 'BILL' | 'PAYMENT' | 'TEST_CONNECTION';
  entity_id: string;
  external_id: string | null;
  status: 'SUCCESS' | 'FAILED';
  error_message: string | null;
  synced_at: Generated<Date>;
}

export interface AccountingIntegrationEntityMapTable {
  id: Generated<string>;
  tenant_id: string;
  provider: string;
  local_type: 'customer' | 'supplier';
  local_id: string;
  external_id: string;
  created_at: Generated<Date>;
}

export interface EmailMessagesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  folder: Generated<'inbox' | 'sent' | 'drafts' | 'spam' | 'trash' | 'scheduled' | 'archive'>;
  from_name: Generated<string>;
  from_email: Generated<string>;
  to_addresses: Generated<any>;
  cc_addresses: Generated<any>;
  bcc_addresses: Generated<any>;
  subject: Generated<string>;
  body: Generated<string>;
  snippet: Generated<string>;
  read: Generated<boolean>;
  starred: Generated<boolean>;
  labels: Generated<any>;
  has_attachment: Generated<boolean>;
  /** Legacy single-attachment trio (migration 460) — still readable for any
   *  pre-461 row, no longer written by new code. Use `attachments` instead. */
  attachment_storage_key: string | null;
  attachment_filename: string | null;
  attachment_size: number | null;
  attachments: Generated<any>;
  thread_id: string;
  in_reply_to: string | null;
  message_id: string | null;
  in_reply_to_message_id: string | null;
  references_ids: Generated<any>;
  read_receipt_requested: Generated<boolean>;
  read_receipt_confirmed_at: Date | null;
  scheduled_at: Date | null;
  /** Set when scheduled-email-send.job.ts's deferred send fails — the row
   *  bounces back to 'drafts' with this populated rather than vanishing. */
  send_error: string | null;
  outbox_id: string | null;
  created_at: Generated<Date>;
  /** Which "Send mail as" alias (email_send_identities, migration 494) this
   *  message was actually sent from — null means "whichever was default at
   *  send time," the behavior every message had before this feature. */
  from_identity_id: string | null;
}

export interface EmailLabelsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  name: string;
  color: Generated<string>;
  created_at: Generated<Date>;
  hidden: Generated<boolean>;
}

export interface EmailQuickTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  name: string;
  subject: Generated<string>;
  body: Generated<string>;
  body_html: string | null;
  is_html: Generated<boolean>;
  category: Generated<string>;
  group_id: string | null;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface UserEmailAccountsTable {
  sync_claim_token: string | null;
  sync_claim_until: Date | null;
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  imap_enabled: Generated<boolean>;
  imap_host: string | null;
  imap_port: Generated<number>;
  imap_user: string | null;
  imap_pass: string | null;
  imap_encryption: Generated<'ssl' | 'tls' | 'none'>;
  imap_mark_as_read: Generated<boolean>;
  signature: Generated<string>;
  spam_blocklist: Generated<any>;
  last_synced_at: Date | null;
  last_sync_error: string | null;
  // Per-user send identity (migration 491) — 'platform' (default, unchanged
  // tenant/system-wide send behavior) | 'smtp' | 'outlook' | 'gmail'.
  send_protocol: Generated<'platform' | 'smtp' | 'outlook' | 'gmail'>;
  smtp_host: string | null;
  smtp_port: Generated<number>;
  smtp_user: string | null;
  smtp_pass: string | null;
  smtp_encryption: Generated<'ssl' | 'tls' | 'none'>;
  from_name: string | null;
  from_email: string | null;
  outlook_access_token: string | null;
  outlook_refresh_token: string | null;
  outlook_token_expires_at: Date | null;
  outlook_status: string | null;
  gmail_access_token: string | null;
  gmail_refresh_token: string | null;
  gmail_token_expires_at: Date | null;
  gmail_status: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  vacation_enabled: Generated<boolean>;
  vacation_start: Date | null;
  vacation_end: Date | null;
  vacation_subject: Generated<string>;
  vacation_message: Generated<string>;
  vacation_contacts_only: Generated<boolean>;
  vacation_domain_only: Generated<boolean>;
  vacation_replied_to: Generated<any>;
  forward_to_email: string | null;
  forward_keep_copy: Generated<boolean>;
  inbox_sort: Generated<'default' | 'unread_first' | 'starred_first'>;
  auto_advance: Generated<'list' | 'newer' | 'older'>;
}

export interface EmailRemoteMessagesTable {
  id: Generated<string>; tenant_id: string; account_id: string; user_id: string;
  mailbox_path: string; uid_validity: string; uid: number; message_id: string | null;
  seen_token: string; remote_deleted: Generated<boolean>; desired_patch: any | null; operation_error: string | null;
}

export interface EmailLiveChecksTable {
  id: Generated<string>; tenant_id: string; user_id: string; account_id: string;
  outbox_id: string | null; token: Generated<string>;
  status: Generated<'queued' | 'sent' | 'received' | 'failed'>;
  received_message_id: string | null; created_at: Generated<Date>; received_at: Date | null;
}
export interface TenantMailProviderConnectionsTable {
  id: Generated<string>; tenant_id: string; kind: 'cpanel' | 'google' | 'microsoft';
  config_ciphertext: string; updated_at: Generated<Date>;
}

export interface EmailSignaturesTable {
  id:                Generated<string>;
  tenant_id:         string;
  user_id:           string;
  name:              string;
  body_html:         Generated<string>;
  is_default_new:    Generated<boolean>;
  is_default_reply:  Generated<boolean>;
  created_at:        Generated<Date>;
  updated_at:        Generated<Date>;
}

export interface EmailSendIdentitiesTable {
  id:                        Generated<string>;
  tenant_id:                 string;
  user_id:                   string;
  from_name:                 string | null;
  from_email:                string;
  send_protocol:             Generated<'smtp' | 'outlook' | 'gmail'>;
  smtp_host:                 string | null;
  smtp_port:                 Generated<number>;
  smtp_user:                 string | null;
  smtp_pass:                 string | null;
  smtp_encryption:           Generated<'ssl' | 'tls' | 'none'>;
  outlook_access_token:      string | null;
  outlook_refresh_token:     string | null;
  outlook_token_expires_at:  Date | null;
  outlook_status:            string | null;
  gmail_access_token:        string | null;
  gmail_refresh_token:       string | null;
  gmail_token_expires_at:    Date | null;
  gmail_status:              string | null;
  is_default:                Generated<boolean>;
  reply_behavior:            Generated<'same_as_received' | 'always_default'>;
  created_at:                Generated<Date>;
  updated_at:                Generated<Date>;
}

export interface EmailFiltersTable {
  id:         Generated<string>;
  tenant_id:  string;
  user_id:    string;
  criteria:   Generated<any>;
  actions:    Generated<any>;
  created_at: Generated<Date>;
}

export interface EmailTemplatesTable {
  id:           Generated<string>;
  tenant_id:    string;
  template_key: string;
  category:     string; // 'transactional' | 'support' | 'account'
  subject:      string;
  body_html:    string;
  preheader: Generated<string>;
  body_plain: Generated<string>;
  locale: Generated<string>;
  status: Generated<'draft' | 'active' | 'archived'>;
  block_document: any | null;
  revision: Generated<number>;
  event_key: string | null;
  application: string | null;
  updated_by:   string | null;
  created_at:   Generated<Date>;
  updated_at:   Generated<Date>;
}

export interface EmailTemplateRevisionsTable {
  id: Generated<string>; tenant_id: string; template_key: string; revision: number;
  subject: string; preheader: Generated<string>; body_html: string; body_plain: Generated<string>;
  locale: Generated<string>; status: Generated<'draft' | 'active' | 'archived'>;
  block_document: any | null; created_by: string | null; created_at: Generated<Date>;
}

export interface EmailTemplateGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  scope: 'personal' | 'system';
  name: string;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EmailSystemTemplateLayoutsTable {
  tenant_id: string;
  template_key: string;
  group_id: string | null;
  sort_order: Generated<number>;
  updated_at: Generated<Date>;
}

export interface EmailOutboxTable {
  /** The request that wrote this row (migration 939); NULL for jobs. */
  request_id: string | null;
  id:              Generated<string>;
  tenant_id:       string;
  to_address:      string;
  cc_addresses:    any | null;
  from_name:       string | null;
  from_address:    string | null;
  subject:         string;
  body_html:       string;
  template_key:    string | null;
  source_app:      string | null;
  status:          Generated<'pending' | 'sending' | 'sent' | 'failed' | 'simulated' | 'cancelled'>;
  attempts:        Generated<number>;
  max_attempts:    Generated<number>;
  last_error:      string | null;
  next_attempt_at: Generated<Date>;
  created_at:      Generated<Date>;
  sent_at:         Date | null;
  /** Daily shipment-report automation (migration 258) — storage_key of a
   *  generated PDF to attach; NULL for every other email in this queue. */
  attachment_storage_key: string | null;
  attachment_filename:    string | null;
  /** Migration 598 — full envelope preservation for retry fidelity. */
  bcc_addresses:           any | null;
  user_id:                 string | null;
  from_identity_id:        string | null;
  in_reply_to_message_id:  string | null;
  references_ids:          any | null;
  message_id:              string | null;
  communication_delivery_id: string | null;
  attachments: Generated<any>;
  /** Migration 772 — extra headers (List-Unsubscribe) kept for retries. */
  headers: any | null;
  claim_token: string | null;
}

export interface ShipmentReportSharesTable {
  id: Generated<string>;
  token: string;
  tenant_id: string;
  shipment_id: string;
  view_count: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface UserTotpTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  secret: string;
  enabled: Generated<boolean>;
  backup_codes: Generated<any>;
  enabled_at: Date | null;
  created_at: Generated<Date>;
}

/** WebAuthn passkeys (Ondi M2) — TOTP stays in UserTotpTable above, see
 *  359_ondi_credentials_passkey_only.sql's own comment on why this table
 *  narrowed to passkeys only rather than duplicating it. */
export interface OndiCredentialsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  label: string;
  passkey_credential_id: string;
  passkey_public_key: string;
  passkey_counter: Generated<number>;
  passkey_transports: string | null;
  last_used_at: Date | null;
  created_at: Generated<Date>;
}

/** Personal KYC submissions (Ondi M4) — see 361_ondi_kyc.sql. */
export interface OndiKycSubmissionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  document_type: 'national_id' | 'passport' | 'drivers_license';
  document_storage_key: string;
  extracted_full_name: string | null;
  extracted_dob: string | null;
  extracted_document_number: string | null;
  extracted_nationality: string | null;
  extracted_expiry: string | null;
  mrz_raw: string | null;
  mrz_valid: boolean | null;
  ocr_confidence: string | null;
  status: Generated<'pending' | 'approved' | 'rejected'>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  rejection_reason: string | null;
  created_at: Generated<Date>;
}

/** Org identity — KYB + custom roles/groups + access requests (Ondi M5,
 *  migration 362). See that migration's own header for why these key
 *  directly off `tenants`, not the pre-existing `organizations` table
 *  (a different, cross-tenant customer-portal concept). */
export interface OndiOrgKybTable {
  id: Generated<string>;
  tenant_id: string;
  submitted_by: string;
  document_storage_key: string;
  extracted_company_name: string | null;
  extracted_registry_number: string | null;
  extracted_entity_type: string | null;
  extracted_status: string | null;
  extracted_incorporation_date: string | null;
  status: Generated<'pending' | 'verified' | 'rejected'>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  rejection_reason: string | null;
  created_at: Generated<Date>;
}

export interface OndiOrgRolesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  permissions: Generated<any>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface OndiOrgRoleMembersTable {
  id: Generated<string>;
  tenant_id: string;
  role_id: string;
  user_id: string;
  granted_by: string | null;
  created_at: Generated<Date>;
  // Just-in-Time-lite access (migration 364) — NULL means permanent, same
  // as every row before this column existed. A non-null value past its
  // date simply stops counting in hasOrgPermission() (org-rbac.ts); the
  // row is never auto-deleted, so it stays as a real record of who held
  // the permission and until when.
  expires_at: Date | null;
  // Provenance (migration 378) — NULL means directly/manually granted, same
  // as every row before this column existed. Non-null means this exact row
  // exists because of that group's membership, and disappears if the
  // person leaves the group or the group is deleted.
  granted_via_group_id: string | null;
  scope_entity_id: string | null;
  scope_site_id: string | null;
}

export interface OndiOrgGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  membership_type: Generated<string>;
  rule: unknown | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OndiOrgGroupMembersTable {
  id: Generated<string>;
  tenant_id: string;
  group_id: string;
  user_id: string;
  source: Generated<string>;
  added_at: Generated<Date>;
}

export interface OndiOrgGroupRolesTable {
  id: Generated<string>;
  tenant_id: string;
  group_id: string;
  role_id: string;
  created_at: Generated<Date>;
}

export interface OndiOrgAccessRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  role_id: string;
  reason: string | null;
  status: Generated<'pending' | 'approved' | 'denied'>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  created_at: Generated<Date>;
  // Dual-control / break-glass (migration 365) — required_approvals=1 is the
  // pre-existing single-approval behavior, unchanged. break_glass=true
  // requests set required_approvals=2 and always carry expires_in_hours, so
  // the resulting grant (via migration 364's expires_at) is never permanent.
  break_glass: Generated<boolean>;
  required_approvals: Generated<number>;
  expires_in_hours: number | null;
}

/** Auto-join-by-domain request queue — migration 380. See that migration's
 *  header for why this is a reviewed request, not a silent auto-join. */
export interface TenantJoinRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  email: string;
  password_hash: string;
  status: Generated<'pending' | 'approved' | 'denied'>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  deny_reason: string | null;
  created_user_id: string | null;
  created_at: Generated<Date>;
}

/** Benefits administration — migration 386. */
export interface HrBenefitPlansTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  type: 'health' | 'retirement' | 'life' | 'other';
  provider: string | null;
  description: string | null;
  employee_cost: Generated<string>;
  employer_cost: Generated<string>;
  currency: Generated<string>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface HrBenefitEnrollmentsTable {
  id: Generated<string>;
  tenant_id: string;
  employee_id: string;
  plan_id: string;
  status: Generated<'enrolled' | 'waived' | 'terminated'>;
  dependents: Generated<number>;
  notes: string | null;
  enrolled_at: Generated<Date>;
  terminated_at: Date | null;
}

/** Onboarding/offboarding checklists — migration 385. One editable
 *  template per type per tenant; hr_checklists are real per-person copies
 *  generated from it at join/deactivate time. */
export interface HrChecklistTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  type: 'onboarding' | 'offboarding';
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface HrChecklistTemplateItemsTable {
  id: Generated<string>;
  tenant_id: string;
  template_id: string;
  label: string;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
}
export interface HrChecklistsTable {
  id: Generated<string>;
  tenant_id: string;
  employee_id: string;
  type: 'onboarding' | 'offboarding';
  status: Generated<'in_progress' | 'completed'>;
  created_at: Generated<Date>;
  completed_at: Date | null;
}
export interface HrChecklistItemsTable {
  id: Generated<string>;
  tenant_id: string;
  checklist_id: string;
  label: string;
  sort_order: Generated<number>;
  done: Generated<boolean>;
  done_by: string | null;
  done_at: Date | null;
}

/** Disciplinary/case management — migration 384. */
export interface HrCasesTable {
  id: Generated<string>;
  tenant_id: string;
  employee_id: string;
  case_type: 'verbal_warning' | 'written_warning' | 'pip' | 'suspension' | 'termination' | 'grievance' | 'other';
  title: string;
  description: string | null;
  severity: Generated<'low' | 'medium' | 'high'>;
  status: Generated<'open' | 'in_progress' | 'resolved' | 'closed'>;
  opened_by: string | null;
  resolution: string | null;
  resolved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface HrCaseNotesTable {
  id: Generated<string>;
  tenant_id: string;
  case_id: string;
  author_id: string | null;
  note: string;
  created_at: Generated<Date>;
}

/** Per-seat license assignment — migration 383. Only meaningful for an app
 *  the tenant has explicitly put into 'restricted-apps' mode; see
 *  lib/app-license.ts. */
export interface UserAppAccessTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  app_id: string;
  granted_by: string | null;
  created_at: Generated<Date>;
}

/** One row per distinct approver's decision — see migration 365's header.
 *  UNIQUE(request_id, approver_id) is the actual dual-control enforcement. */
export interface OndiOrgAccessRequestApprovalsTable {
  id: Generated<string>;
  tenant_id: string;
  request_id: string;
  approver_id: string;
  decision: 'approve' | 'deny';
  reason: string | null;
  created_at: Generated<Date>;
}

/** Periodic access-review campaigns (Ondi M5, migration 369) — the
 *  sweep-and-reattest counterpart to ondi_org_access_requests' ad-hoc
 *  request/approve flow above. */
export interface OndiAccessReviewCampaignsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  status: Generated<'active' | 'completed' | 'cancelled'>;
  created_by: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export interface OndiAccessReviewItemsTable {
  id: Generated<string>;
  tenant_id: string;
  campaign_id: string;
  role_member_id: string | null;
  user_id: string;
  role_id: string | null;
  role_name: string;
  decision: Generated<'pending' | 'approved' | 'revoked'>;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Generated<Date>;
}

/** Joiner/leaver automation log (Ondi M7, migration 370). */
export interface OndiAutomationLogTable {
  id: Generated<string>;
  tenant_id: string;
  rule: 'joiner_default_role' | 'leaver_revoke_access';
  user_id: string;
  summary: string;
  created_at: Generated<Date>;
}

/** Front-desk visitor sign-in (Ondi M9, migration 372). */
export interface OndiVisitorsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  company: string | null;
  purpose: string | null;
  host_user_id: string | null;
  badge_code: string;
  checked_in_at: Generated<Date>;
  checked_out_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** Global marketplace app catalog (migration 077) — read via raw sql`` in
 *  store.routes.ts today; typed here so Ondi's Integrations page (M9) can
 *  read it through the normal query builder instead of adding a second
 *  raw-SQL reader for the same table. */
export interface MarketplaceAppsTable {
  id: Generated<string>;
  name: string;
  developer_id: string;
  developer_name: string;
  category: string;
  short_desc: string;
  long_desc: string;
  features: Generated<any>;
  permissions: Generated<any>;
  icon_url: string | null;
  webhook_url: string | null;
  status: Generated<string>;
  rating: Generated<number>;
  reviews_count: Generated<number>;
  installs: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  current_version_id: string | null;
}

/** Per-tenant webhook-event authorization for a marketplace app (migration
 *  156) — see domain-events.service.ts's dispatchToMarketplaceWebhooks(),
 *  the reader this table already had with no writer anywhere until Ondi's
 *  Integrations page (M9). */
export interface TenantMarketplaceInstallsTable {
  id: Generated<string>;
  tenant_id: string;
  app_id: string;
  webhook_secret: string;
  events_enabled: Generated<boolean>;
  installed_by: string | null;
  installed_at: Generated<Date>;
  revoked_at: Date | null;
}

/** OAuth 2.0 / OIDC provider (Ondi M6, migration 363) — platform-global,
 *  not tenant-scoped; see that migration's own header for why. */
export interface OndiOidcSigningKeysTable {
  id: Generated<string>;
  kid: string;
  public_key_pem: string;
  encrypted_private_key: string;
  algorithm: Generated<string>;
  enabled: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface OndiOauthClientsTable {
  id: Generated<string>;
  client_id: string;
  client_secret_hash: string | null;
  name: string;
  logo_url: string | null;
  redirect_uris: Generated<any>;
  first_party: Generated<boolean>;
  created_at: Generated<Date>;
  registered_via: Generated<'admin' | 'seed' | 'mcp_dcr'>;
  client_uri: string | null;
  software_id: string | null;
}

export interface McpWorkspacePolicyTable {
  tenant_id: string;
  staff_enabled: Generated<boolean>;
  customers_enabled: Generated<boolean>;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface McpToolSettingsTable {
  tenant_id: string;
  tool_id: string;
  enabled: boolean;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface McpConnectionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  actor_type: 'staff' | 'customer';
  customer_id: string | null;
  client_id: string;
  scopes: Generated<any>;
  status: Generated<'active' | 'revoked'>;
  created_at: Generated<Date>;
  last_used_at: Date | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

export interface McpCallLogTable {
  id: Generated<string>;
  tenant_id: string;
  connection_id: string | null;
  user_id: string | null;
  actor_type: string;
  client_id: string;
  tool_id: string;
  app_id: string;
  outcome: 'ok' | 'denied' | 'invalid' | 'error' | 'confirmation_required' | 'replayed';
  error_code: string | null;
  http_status: number | null;
  duration_ms: number | null;
  arg_names: Generated<any>;
  created_at: Generated<Date>;
}

export interface McpOauthCodesTable {
  code_hash: string;
  connection_id: string;
  tenant_id: string;
  user_id: string;
  client_id: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface McpRefreshTokensTable {
  token_hash: string;
  connection_id: string;
  tenant_id: string;
  user_id: string;
  client_id: string;
  scope: string;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface McpSessionsTable {
  id: string;
  tenant_id: string;
  connection_id: string;
  protocol_version: string;
  created_at: Generated<Date>;
  last_seen_at: Generated<Date>;
  ended_at: Date | null;
}

export interface McpWriteRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  connection_id: string;
  tool_id: string;
  idempotency_key: string;
  args_hash: string;
  confirmation_hash: string;
  status: Generated<'pending' | 'executing' | 'done' | 'failed'>;
  result: any | null;
  created_at: Generated<Date>;
  expires_at: Date;
  completed_at: Date | null;
}

export interface OndiOauthConsentsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  client_id: string;
  scopes: Generated<any>;
  granted_at: Generated<Date>;
}

export interface OndiSamlSpClientsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  entity_id: string;
  acs_url: string;
  slo_url: string | null;
  signing_certificate: string;
  enabled: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OndiSamlIdpSigningKeysTable {
  id: Generated<string>;
  kid: string;
  certificate_pem: string;
  encrypted_private_key: string;
  status: 'active' | 'previous' | 'revoked';
  created_at: Generated<Date>;
  retired_at: Date | null;
}

export interface OndiSamlIdpSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  client_id: string;
  user_id: string;
  name_id: string;
  session_index: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Generated<Date>;
}

/** Personal ▸ Wallet (368_ondi_wallet.sql) — secret_cipher is
 *  onsite-secrets.service.ts's encryptSecret() output, never selected
 *  outside the single-item reveal route. */
export interface OndiWalletItemsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  label: string;
  username: string | null;
  url: string | null;
  secret_cipher: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OndiWalletSharesTable {
  id: Generated<string>;
  tenant_id: string;
  item_id: string;
  owner_id: string;
  grantee_user_id: string;
  permission: string;
  created_at: Generated<Date>;
  revoked_at: Date | null;
}

export interface OndiRecoveryContactsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  contact_user_id: string;
  status: Generated<string>;
  created_at: Generated<Date>;
  responded_at: Date | null;
}

export interface OndiRecoveryRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  contact_id: string;
  status: Generated<string>;
  token: string;
  requested_at: Generated<Date>;
  responded_at: Date | null;
  cooldown_ends_at: Date | null;
  completed_at: Date | null;
}

export interface OndiTrustScoreSnapshotsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  score: number;
  tier: string;
  created_at: Generated<Date>;
}

/** SHA-256 hash-chain audit log (Ondi M0/M3) — schema only until M3 adds a
 *  writer; see 358_ondi_identity_foundation.sql's own header comment. */
export interface OndiAuthEventsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  event_type: string;
  ip: string | null;
  user_agent: string | null;
  metadata: Generated<any>;
  prev_hash: string | null;
  event_hash: string;
  created_at: Generated<Date>;
}

export interface PaymentMethodsTable {
  id: Generated<string>;
  tenant_id: string;
  created_by: string;
  type: Generated<'card' | 'mobile_money' | 'bank' | 'petti_wallet'>;
  label: string;
  brand: string | null;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  /** Set only when type = 'petti_wallet' — which of the tenant's own
   *  petti_wallets this method draws from. See migration 391. */
  petti_wallet_id: string | null;
  is_default: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SubscriptionInvoicesTable {
  id: Generated<string>;
  tenant_id: string;
  invoice_number: string;
  plan_code: string;
  seats: number;
  currency: Generated<string>;
  amount: number;
  /** Portion of `amount` from active add-ons (376_package_addons.sql /
   *  377_subscription_invoice_addons.sql), broken out so the Billing tab can
   *  show "Plan" + "Add-ons" as two real lines instead of one unexplained total. */
  addons_amount: Generated<number>;
  period_start: string;
  period_end: string;
  due_date: string;
  status: Generated<'due' | 'paid' | 'overdue' | 'cancelled'>;
  paid_at: Date | null;
  payment_method_id: string | null;
  tx_ref: string | null;
  created_at: Generated<Date>;
  // migration 504
  kind: Generated<'period' | 'proration' | 'data_product' | 'addons'>; // data_product: migration 996, addons: 1043
  gateway: string | null;
  gateway_ref: string | null;
  checkout_url: string | null;
  line_items: Generated<unknown>;
  dunning_stage: Generated<number>;
  last_dunning_at: Date | null;
  attempt_count: Generated<number>;
  last_attempt_at: Date | null;
  // migration 635
  billing_cycle: Generated<string>;
  price_snapshot: unknown | null;
  last_attempt_error: string | null;
  updated_at: Generated<Date>;
}

export interface BillingWebhookEventsTable {
  id: Generated<string>;
  gateway: string;
  event_id: string;
  event_type: string | null;
  payload: Generated<unknown>;
  outcome: string | null;
  received_at: Generated<Date>;
}

/** Migration 693 — hosted-checkout onboarding's pre-tenant staging row. */
export interface PendingSignupsTable {
  id: Generated<string>;
  tx_ref: string;
  payload: unknown;
  amount: number;
  currency: string;
  status: Generated<'pending' | 'completed' | 'failed' | 'expired'>;
  completed_tenant_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnboardingDraftsTable {
  id: Generated<string>;
  email: string;
  payload: unknown;
  step: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CloudRetentionPoliciesTable {
  id: Generated<string>;
  tenant_id: string;
  retention_class: string;
  retain_days: number;
  updated_by: string | null;
  updated_at: Generated<Date>;
}

export interface InvoiceSequencesTable {
  tenant_id: string;
  doc_type: 'invoice' | 'quotation' | 'purchase_order' | 'project' | 'contract' | 'change_request' | 'payment_request' | 'project_po' | 'grn' | 'credit_note' | 'bill';
  prefix: Generated<string>;
  pad_length: Generated<number>;
  next_number: Generated<number>;
}

export interface PlatformSupportTicketsTable {
  id: Generated<string>;
  tenant_id: string;
  ref_number: string;
  created_by: string;
  subject: string;
  category: Generated<string>;
  priority: Generated<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'>;
  status: Generated<'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Which app the report came from, so the bug queue can be triaged. */
  app: string | null;
  kind: Generated<string>;
  /** What the reporter was looking at. Read by a human; never an input. */
  context: unknown | null;
  record_id: string | null;
  resolution: string | null;
  resolved_at: Date | null;
  // Migration 919 — staff console case fields.
  owner_user_id: string | null;
  team_id: string | null;
  severity: Generated<'S1' | 'S2' | 'S3' | 'S4'>;
  escalated: Generated<boolean>;
  routing_reason: string | null;
  first_response_due_at: Date | null;
  first_response_at: Date | null;
  resolution_due_at: Date | null;
  due_at: Date | null;
  sla_paused_at: Date | null;
  sla_paused_seconds: Generated<number>;
  waiting_on: 'customer' | 'engineering' | 'third_party' | null;
  customer_outcome: Generated<'pending' | 'confirmed' | 'not_resolved'>;
  outcome_verified_by: string | null;
  outcome_verified_at: Date | null;
  incident_id: string | null;
  version: Generated<number>;
}

// ── Migration 919 — staff console (platform-scoped; dbPlatform only) ──────
export interface StaffRolesTable {
  id: Generated<string>; key: string; name: string; description: Generated<string>;
  permissions: Generated<string[]>; default_home: Generated<string>; broad_scope: Generated<boolean>;
  is_template: Generated<boolean>; created_at: Generated<Date>; updated_at: Generated<Date>; updated_by: string | null;
}
export interface StaffMembersTable {
  user_id: string; status: Generated<'active' | 'suspended'>; title: string | null; preferred_home: string | null;
  available: Generated<boolean>; max_open_cases: Generated<number>; created_by: string | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
interface StaffGrantCommon {
  id: Generated<string>; user_id: string; starts_at: Generated<Date>; expires_at: Date | null; reason: Generated<string>;
  granted_by: string | null; granted_at: Generated<Date>; revoked_at: Date | null; revoked_by: string | null;
}
export interface StaffRoleGrantsTable extends StaffGrantCommon { role_id: string }
export interface StaffPermissionOverridesTable extends StaffGrantCommon { permission: string; effect: 'allow' | 'deny' }
export interface StaffScopeGrantsTable extends StaffGrantCommon {
  scope_type: 'product' | 'customer' | 'all_products' | 'all_customers'; app_id: string | null; tenant_id: string | null; effect: Generated<'allow' | 'deny'>;
}
export interface StaffTeamsTable {
  id: Generated<string>; name: string; kind: 'product' | 'portfolio' | 'specialist'; description: Generated<string>;
  all_products: Generated<boolean>; all_customers: Generated<boolean>; is_fallback: Generated<boolean>; active: Generated<boolean>;
  created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface StaffTeamMembersTable {
  id: Generated<string>; team_id: string; user_id: string; member_role: Generated<'lead' | 'member'>;
  starts_at: Generated<Date>; expires_at: Date | null; added_by: string | null; added_at: Generated<Date>;
  removed_at: Date | null; removed_by: string | null;
}
export interface StaffTeamProductsTable { team_id: string; app_id: string }
export interface StaffTeamCustomersTable { team_id: string; tenant_id: string }
export interface StaffCustomerAccountsTable {
  tenant_id: string; owner_user_id: string | null; backup_owner_user_id: string | null;
  standing_authorization: Generated<boolean>; max_session_minutes: Generated<number>; notes: Generated<string>;
  updated_by: string | null; updated_at: Generated<Date>;
}
export interface StaffCustomerContactsTable {
  id: Generated<string>; tenant_id: string; user_id: string | null; name: string; email: string | null; phone: string | null;
  contact_role: Generated<'primary' | 'billing' | 'technical' | 'executive' | 'escalation'>; escalation_order: number | null;
  created_by: string | null; created_at: Generated<Date>;
}
export interface StaffAssignmentHistoryTable {
  id: Generated<string>; subject_type: 'customer' | 'case' | 'incident' | 'team_member' | 'role_grant' | 'scope_grant' | 'permission_override';
  subject_id: string; action: string; from_user_id: string | null; to_user_id: string | null;
  from_team_id: string | null; to_team_id: string | null; detail: Generated<unknown>; reason: Generated<string>;
  actor_user_id: string | null; created_at: Generated<Date>;
}
export interface PlatformCaseEventsTable {
  id: Generated<string>; ticket_id: string; event: string; detail: Generated<unknown>; actor_user_id: string | null; created_at: Generated<Date>;
}
export interface StaffSlaPoliciesTable {
  priority: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW'; first_response_minutes: number; resolution_minutes: number; business_hours_only: Generated<boolean>;
}
export interface StaffBusinessHoursTable {
  id: Generated<number>; timezone: Generated<string>; work_days: Generated<number[]>; start_minute: Generated<number>;
  end_minute: Generated<number>; holidays: Generated<string[]>;
}
export interface StaffRoutingRulesTable {
  id: Generated<string>; name: string; position: Generated<number>; app_id: string | null; category: string | null;
  priority: string | null; tenant_id: string | null; team_id: string; active: Generated<boolean>;
  created_by: string | null; created_at: Generated<Date>;
}
export interface PlatformIncidentsTable {
  id: Generated<string>; ref: string; app_id: string; title: string; severity: Generated<'S1' | 'S2' | 'S3' | 'S4'>;
  status: Generated<'investigating' | 'identified' | 'monitoring' | 'resolved'>; lens_item_id: string | null;
  public_summary: string | null; public_summary_approved_by: string | null; public_summary_approved_at: Date | null;
  owner_user_id: string | null; team_id: string | null; started_at: Generated<Date>; resolved_at: Date | null;
  created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface PlatformIncidentCustomersTable { incident_id: string; tenant_id: string; added_at: Generated<Date> }
export interface StaffAccessSessionsTable {
  id: Generated<string>; staff_user_id: string; tenant_id: string; app_id: string | null; actions: string[]; purpose: string;
  case_id: string | null; basis: 'customer_approval' | 'standing_authorization';
  status: 'pending_approval' | 'active' | 'ended' | 'revoked' | 'expired' | 'denied'; requested_minutes: number;
  approved_by: string | null; approved_at: Date | null; starts_at: Date | null; expires_at: Date; ended_at: Date | null;
  ended_by: string | null; end_reason: string | null; created_at: Generated<Date>;
}
export interface StaffAccessSessionEventsTable {
  id: Generated<string>; session_id: string; action: string; resource: string | null; outcome: 'ok' | 'denied' | 'error';
  detail: Generated<unknown>; created_at: Generated<Date>;
}
export interface StaffAuditLogTable {
  /** The request that wrote this row (migration 939); NULL for jobs. */
  request_id: string | null;
  id: Generated<string>; actor_user_id: string | null; action: string; target_type: string | null; target_id: string | null;
  tenant_id: string | null; app_id: string | null; purpose: string | null; outcome: 'ok' | 'denied' | 'error';
  detail: Generated<unknown>; ip_address: string | null; created_at: Generated<Date>;
}

export interface PlatformSupportAttachmentsTable {
  id: Generated<string>;
  ticket_id: string;
  tenant_id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number;
  storage_key: string;
  uploaded_by: string | null;
  created_at: Generated<Date>;
}

export interface PlatformSupportMessagesTable {
  id: Generated<string>;
  ticket_id: string;
  tenant_id: string;
  author_id: string;
  author_name: string;
  is_platform_staff: Generated<boolean>;
  content: string;
  created_at: Generated<Date>;
  visibility: Generated<'customer' | 'internal'>;
}

export interface AccountingMarketplaceRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  provider_id: string;
  provider_name: string;
  requested_by: string | null;
  status: Generated<'pending' | 'contacted' | 'completed' | 'declined'>;
  created_at: Generated<Date>;
}

export interface ChartOfAccountsTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  subtype: string | null;
  parent_id: string | null;
  description: string | null;
  is_system: Generated<boolean>;
  is_active: Generated<boolean>;
  normal_balance: 'DEBIT' | 'CREDIT' | null;
  currency: Generated<string>;
  entity_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface JournalEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  entry_number: string;
  entry_date: DateOnly;
  reference: string | null;
  description: string;
  status: Generated<string>;
  source_module: string | null;
  source_id: string | null;
  created_by: string | null;
  posted_at: Generated<Date>;
  voided_at: Date | null;
  voided_by: string | null;
  void_reason: string | null;
  entity_id: string | null;
  // Real reversal tracking (M0 of the FinOps tax build-out, migration 330)
  // — set on a reversal entry to the id of the entry it reverses, so
  // reverseBySource() can tell a reversal apart from a normal source-tagged
  // entry and never re-reverse its own reversal on a subsequent edit.
  reverses_entry_id: string | null;
  /** Migration 936 — the business event this entry records; unique per tenant among POSTED entries. */
  posting_key: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AccountingEntitiesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  entity_code: string;
  country_code: string | null;
  currency: Generated<string>;
  tax_id: string | null;
  registered_address: string | null;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface IntercompanyTransactionsTable {
  id: Generated<string>;
  tenant_id: string;
  from_entity_id: string;
  to_entity_id: string;
  description: string;
  amount: number;
  currency: Generated<string>;
  from_account_code: string;
  to_account_code: string;
  ar_journal_entry_id: string | null;
  ap_journal_entry_id: string | null;
  status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface JournalLinesTable {
  id: Generated<string>;
  journal_entry_id: string;
  account_id: string;
  debit: Generated<number>;
  credit: Generated<number>;
  description: string | null;
  currency: Generated<string>;
  exchange_rate: Generated<number>;
  dimensions: Generated<Record<string, string>>;
  sort_order: Generated<number>;
}

export interface PurchaseOrdersTable {
  id: Generated<string>;
  tenant_id: string;
  po_number: string;
  supplier_id: string | null;
  supplier_name: string | null;
  business_line_id: string | null;
  status: Generated<string>;
  order_date: DateOnlyNull;
  expected_date: DateOnlyNull;
  currency: Generated<string>;
  exchange_rate: Generated<number>;
  subtotal: Generated<number>;
  tax_amount: Generated<number>;
  total: Generated<number>;
  notes: string | null;
  warehouse_id: string | null;
  warehouse_name: string | null;
  payment_terms: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** 931: the tender (Projects RFQ) this order was awarded from, why it went to anyone but the lowest bidder, and when it left Draft. */
  rfq_id: string | null;
  award_reason: string | null;
  sent_at: Date | null;
}

export interface PurchaseOrderLinesTable {
  id: Generated<string>;
  po_id: string;
  description: string;
  category: string | null;
  qty: Generated<number>;
  unit_price: Generated<number>;
  tax_rate: Generated<number>;
  tax_code_id: string | null;
  tax_amount: Generated<number>;
  line_total: Generated<number>;
  received_qty: Generated<number>;
  sort_order: Generated<number>;
  item_id: string | null;
  item_uom: string | null;
}

export interface PurchaseOrderReceiptsTable {
  tenant_id: string;
  po_id: string;
  request_key: string;
  request_hash: string;
  resulting_status: string;
  movements_posted: number;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface PurchaseOrderReceiptLinesTable {
  tenant_id: string;
  po_id: string;
  request_key: string;
  po_line_id: string;
  description: string;
  received_qty: number;
  movement_id: string | null;
}

export interface PurchaseOrderReturnsTable {
  id: string;
  tenant_id: string;
  po_id: string;
  receipt_movement_id: string;
  quantity: number;
  reason: string;
  created_by: string | null;
  created_at: Generated<Date>;
  cancelled_at: Date | null;
  posted_at: Date | null;
  posted_by: string | null;
  stock_movement_id: string | null;
}

export interface SupplierReturnCreditEvidenceTable {
  return_id: string;
  tenant_id: string;
  bill_id: string;
  bill_line_id: string | null;
  supplier_reference: string;
  credit_date: string;
  net_amount: number;
  tax_amount: number;
  currency: string;
  recorded_by: string | null;
  recorded_at: Generated<Date>;
  journal_entry_id: string | null;
  vat_code: string | null;
  vat_kind: TaxCodeKind | null;
  vat_jurisdiction: string | null;
  vat_recoverable: boolean | null;
}

export interface HrTasksTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  category: Generated<string>;
  is_billable: Generated<boolean>;
  color: Generated<string>;
  active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrTimeEntriesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  task_id: string | null;
  task_name: string | null;
  is_billable: Generated<boolean>;
  started_at: Generated<Date>;
  ended_at: Date | null;
  duration_minutes: number | null;
  is_extended: Generated<boolean>;
  is_full_day: Generated<boolean>;
  notes: string | null;
  entry_type: Generated<string>;
  date: string;
  work_timezone: string | null;
  last_ack_at: Date | null;
  project_id: string | null;
  project_ref: string | null;
  work_item_app_id: Generated<string | null>;
  work_item_type: Generated<string | null>;
  work_item_id: Generated<string | null>;
  work_item_ref: Generated<string | null>;
  work_item_label: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OrgPermissionsTable {
  id: Generated<string>;
  tenant_id: string;
  role: string;
  resource: string;
  action: string;
  allowed: boolean;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OrgChartNodesTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string | null;
  label: string;
  job_title: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  avatar_color: Generated<string>;
  parent_id: string | null;
  position_x: number;
  position_y: number;
  node_type: Generated<string>;
  color: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── NexusHR Types ───────────────────────────────────────────────────────────

export interface HrLegalEntitiesTable {
  id: Generated<string>;
  tenant_id: string;
  legal_name: string;
  registration_no: string | null;
  tax_id: string | null;
  country_code: string;
  currency: Generated<string>;
  registered_address: string | null;
  shared_entity_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrLocationsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  timezone: Generated<string>;
  address: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrCostCentersTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrJobCatalogTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  job_grade: string | null;
  job_family: string | null;
  description: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrCompensationsTable {
  id: Generated<string>;
  tenant_id: string;
  /**
   * Migration 201 repointed this from hr_employments to users and this type was
   * not updated with it, so `tsc` kept accepting `employment_id` — a column the
   * database no longer has. The query would have failed at runtime; it never
   * did, only because hr_employments held no rows to trigger it.
   */
  user_id: string;
  effective_date: DateOnly;
  end_date: DateOnlyNull;
  base_salary: Generated<number>;
  currency: Generated<string>;
  pay_frequency: Generated<string>;
  created_at: Generated<Date>;
}

export interface HrCompensationComponentsTable {
  id: Generated<string>;
  tenant_id: string;
  compensation_id: string;
  name: string;
  type: string;
  amount: Generated<number>;
  is_taxable: Generated<boolean>;
  created_at: Generated<Date>;
}

// HrWorkflow{Definitions,Stages,Cases,Tasks,Conditions}Table were dropped in
// migration 173 along with the tables behind them — a third workflow engine
// nothing routed to. HR automation now emits domain events into Workflow Studio.

export interface HrDocumentsTable {
  id: Generated<string>;
  tenant_id: string;
  /** The person the document is about. Was person_id -> hr_people (0 rows). */
  user_id: string | null;
  name: string;
  type: string;
  storage_key: string;
  status: Generated<string>;
  expiry_date: Date | null;
  approval_status: Generated<string>;
  review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  category: Generated<string>;
  is_mandatory: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrContractsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  contract_type: 'PERMANENT' | 'FIXED_TERM' | 'PROBATION' | 'CASUAL' | 'INTERNSHIP';
  start_date: string;
  /**
   * NULL only for PERMANENT — a CHECK enforces it. A fixed-term contract with
   * no end date is precisely the record that expires without anyone noticing.
   */
  end_date: string | null;
  reference: string | null;
  document_id: string | null;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrEmergencyContactsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  name: string;
  relationship: string | null;
  phone: string;
  alt_phone: string | null;
  address: string | null;
  is_primary: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrDocumentTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  type: string;
  template_category: Generated<string>;
  country_code: string | null;
  body: string;
  placeholders: Generated<any>;
  version: Generated<number>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrDocumentRequirementsTable {
  id: Generated<string>;
  tenant_id: string;
  designation: Generated<string>;
  document_type: string;
  is_required: Generated<boolean>;
  expiry_warning_days: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrSignatureRequestsTable {
  id: Generated<string>;
  tenant_id: string;
  document_id: string;
  signer_role: string;
  signer_user_id: string | null;
  status: Generated<string>;
  sent_at: Generated<Date>;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrSignatureEventsTable {
  id: Generated<string>;
  tenant_id: string;
  request_id: string;
  event_type: string;
  ip_address: string | null;
  user_agent: string | null;
  recorded_at: Generated<Date>;
}

export interface HrAssetsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  type: string;
  serial_number: string;
  assigned_to: string | null;
  assigned_date: DateOnlyNull;
  returned_date: DateOnlyNull;
  condition_notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrGoalsTable {
  id: Generated<string>;
  tenant_id: string;
  owner_id: string;
  parent_goal_id: string | null;
  title: string;
  description: string | null;
  goal_type: Generated<string>;
  target_value: Generated<number>;
  current_value: Generated<number>;
  unit: Generated<string>;
  weight: Generated<number>;
  due_date: DateOnlyNull;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrGoalCheckinsTable {
  id: Generated<string>;
  tenant_id: string;
  goal_id: string;
  current_value: number;
  status: string;
  comment: string | null;
  recorded_by: string | null;
  created_at: Generated<Date>;
}

export interface HrReviewCyclesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  type: Generated<string>;
  start_date: DateOnly;
  end_date: DateOnly;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrReviewTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  sections: Generated<Record<string, any>>;
  rating_scale: Generated<any[]>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrReviewInstancesTable {
  id: Generated<string>;
  tenant_id: string;
  cycle_id: string;
  template_id: string;
  user_id: string;
  self_rating: number | null;
  manager_rating: number | null;
  final_rating: number | null;
  self_response: Generated<Record<string, any>>;
  manager_response: Generated<Record<string, any>>;
  calibration_notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrFeedbackNotesTable {
  id: Generated<string>;
  tenant_id: string;
  sender_id: string;
  recipient_id: string;
  message: string;
  is_visible_to_manager: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface HrSurveyTemplatesTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  description: string | null;
  questions: Generated<any[]>;
  is_anonymous: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrSurveyInstancesTable {
  id: Generated<string>;
  tenant_id: string;
  template_id: string;
  status: Generated<string>;
  ends_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrSurveyResponsesTable {
  id: Generated<string>;
  tenant_id: string;
  instance_id: string;
  answers: Generated<Record<string, any>>;
  /** Migration 381 — only ever set for a non-anonymous template's response;
   *  an anonymous submission writes NULL here regardless of who signed in. */
  user_id: string | null;
  created_at: Generated<Date>;
}

export interface HrWellnessProgramsTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  description: string | null;
  start_date: DateOnly;
  end_date: DateOnly;
  points: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Contacts App Types ───────────────────────────────────────────────────────

export interface ContactsTable {
  id: Generated<string>;
  tenant_id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  company_id: string | null;
  job_title: string | null;
  notes: string | null;
  birthday: DateOnlyNull;
  is_favorite: Generated<boolean>;
  avatar_url: string | null;
  status: Generated<string>;
  website: string | null;
  location: string | null;
  industry: string | null;
  company_size: string | null;
  sales_owner: string | null;
  last_contacted_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  source: Generated<string>;
  external_id: string | null;
  synced_at: Date | null;
  // Migration 438 — structured address, additive alongside the existing
  // freeform `location`.
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  address_postal_code: string | null;
  address_country: string | null;
  // Migration 438 — a real user reference; `sales_owner` (above) stays as
  // the fallback label for a name that doesn't resolve to a real account.
  sales_owner_id: string | null;
  // Migration 439 — which year this contact's birthday reminder last fired.
  birthday_notified_year: number | null;
  party_id: string | null;
}

export interface PartiesTable {
  id: Generated<string>; tenant_id: string; party_type: 'PERSON' | 'ORGANIZATION'; display_name: string;
  status: Generated<'ACTIVE' | 'INACTIVE' | 'ARCHIVED' | 'MERGED'>;
  visibility: Generated<'PRIVATE' | 'TEAM' | 'DEPARTMENT' | 'TENANT' | 'EXPLICIT_SHARE'>;
  owner_user_id: string | null; scope_id: string | null; source_system: Generated<string>;
  merged_into_id: string | null; created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface PartyPeopleTable { party_id: string; tenant_id: string; first_name: string; middle_name: string | null; last_name: string | null; preferred_name: string | null; title: string | null; birthday: DateOnlyNull; avatar_url: string | null }
export interface PartyOrganizationsTable { party_id: string; tenant_id: string; legal_name: string; trading_name: string | null; registration_number: string | null; tax_identifier: string | null; website: string | null; industry: string | null }
export interface PartyChannelsTable { id: Generated<string>; tenant_id: string; party_id: string; channel_type: string; value: string; normalized_value: string; label: Generated<string>; context: Generated<string>; is_primary: Generated<boolean>; is_verified: Generated<boolean>; status: Generated<string>; visibility: Generated<string>; source_entity: string | null; source_field: string | null; created_at: Generated<Date>; updated_at: Generated<Date> }
export interface PartyAffiliationsTable { id: Generated<string>; tenant_id: string; person_party_id: string; organization_party_id: string; relationship_type: Generated<string>; job_title: string | null; department: string | null; start_date: DateOnlyNull; end_date: DateOnlyNull; is_primary: Generated<boolean>; status: Generated<string>; created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date> }
export interface PartyRelationshipsTable { id: Generated<string>; tenant_id: string; from_party_id: string; to_party_id: string; relationship_type: string; context_type: string | null; context_id: string | null; metadata: Generated<unknown>; status: Generated<string>; created_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date> }
export interface PartyExternalRefsTable { id: Generated<string>; tenant_id: string; party_id: string; source_system: string; external_id: string; metadata: Generated<unknown>; created_at: Generated<Date> }
export interface PartySharesTable { id: Generated<string>; tenant_id: string; party_id: string; principal_type: string; principal_id: string; permission: Generated<string>; created_by: string | null; created_at: Generated<Date> }
export interface ResourceFileLinksTable { id: Generated<string>; tenant_id: string; file_id: string; resource_type: string; resource_id: string; relationship_type: Generated<string>; classification: string | null; created_by: string | null; created_at: Generated<Date> }

/** Migration 438. contacts.email stays the primary value — every existing
 *  dedup/import/sync path keeps working unmodified; this holds every value
 *  beyond the first. */
export interface ContactEmailsTable {
  id: Generated<string>;
  tenant_id: string;
  contact_id: string;
  label: Generated<'work' | 'personal' | 'other'>;
  email: string;
  is_primary: Generated<boolean>;
  created_at: Generated<Date>;
}

/** Migration 438 — same shape as ContactEmailsTable, for phone. */
export interface ContactPhonesTable {
  id: Generated<string>;
  tenant_id: string;
  contact_id: string;
  label: Generated<'work' | 'mobile' | 'home' | 'other'>;
  phone: string;
  is_primary: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface ContactSyncConnectionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  provider: Generated<string>;
  access_token: string;
  refresh_token: string | null;
  token_expires_at: Date | null;
  external_account_email: string | null;
  last_synced_at: Date | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
  contacts_synced_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ContactActivityLogTable {
  id: Generated<string>;
  tenant_id: string;
  contact_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  detail: string | null;
  created_at: Generated<Date>;
}

export interface ContactLabelsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  // Migration 441 — self-referential parent for nested labels. NULL = a
  // top-level label. Cycle-guarded in contacts.service.ts, not by the DB.
  parent_id: string | null;
  created_at: Generated<Date>;
}

export interface ContactLabelMappingsTable {
  contact_id: string;
  label_id: string;
}

/** Migration 442 — a saved filter with computed membership. `rules` is a
 *  JSON array of { field, op, value }; the allowed shapes and the SQL they
 *  compile to live in contacts.service.ts (SMART_FIELDS). */
export interface ContactSmartGroupsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  match_type: Generated<'all' | 'any'>;
  rules: Generated<unknown>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── ComplyOS Tables ──────────────────────────────────────────────────────────

export interface ComplyCertificatesTable {
  id:             Generated<string>;
  tenant_id:      string;
  cert_number:    string;
  name:           string;
  agency_code:    string;
  agency_name:    string;
  agency_class:   Generated<string>;
  issued_date: DateOnlyNull;
  expiry_date: DateOnlyNull;
  status:         Generated<string>;  // active | expiring | expired | revoked
  document_url:   string | null;
  external_ref:   string | null;
  auto_renew:     Generated<boolean>;
  last_synced_at: Date | null;
  metadata:       Generated<Record<string, any>>;
  customer_id:    string | null;
  reminder_90d_sent_at: Date | null;
  reminder_30d_sent_at: Date | null;
  non_renewal_risk:     string | null;
  // Phase F (migration 644) — canonical permit engine scope columns
  entity_id:      string | null;
  site_id:        string | null;
  holder_name:    string | null;
  holder_type:    string | null;
  jurisdiction:   Generated<string>;
  authority:      string | null;
  assurance:      Generated<string>;
  verified_at:    Date | null;
  verified_by:    string | null;
  industry_key:   string | null;
  created_at:     Generated<Date>;
  updated_at:     Generated<Date>;
}

export interface ComplyApplicationsTable {
  id:             Generated<string>;
  tenant_id:      string;
  app_number:     string;
  cert_type:      string;
  agency_code:    string;
  status:         Generated<string>;  // draft | submitted | review | issued | rejected | pending
  submitted_at:   Date | null;
  created_at:     Generated<Date>;
  updated_at:     Generated<Date>;
  created_by:     string;
  agency_ref:     string | null;
  notes:          string | null;
  linked_cert_id: string | null;
  metadata:       Generated<Record<string, any>>;
  customer_id:    string | null;
  license_catalog_id: string | null;
  // Migration 423 — see that migration's own header.
  sign_envelope_id: string | null;
}

export interface ComplyLicenseCatalogTable {
  id:                   Generated<string>;
  code:                 string;
  sn:                   number;
  category:             string;
  description:          string;
  tier:                 string | null;
  principal_fee:        string | null; // NUMERIC comes back as string via pg
  principal_currency:   Generated<string>;
  subsidiary_fee:       string | null;
  subsidiary_currency:  Generated<string>;
  notes:                string | null;
  requirements:         Generated<string[]>;
  created_at:           Generated<Date>;
}

export interface CmsSitesTable {
  id:          Generated<string>;
  tenant_id:   string;
  slug:        string;
  name:        string;
  domain:      string | null;
  is_default:  Generated<boolean>;
  settings:    Generated<any>;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsSiteSettingsTable {
  tenant_id:   string;
  site_title:  Generated<string>;
  tagline:     Generated<string>;
  logo_url:    Generated<string>;
  favicon_url: Generated<string>;
  accent_color: Generated<string>;
  updated_at:  Generated<Date>;
}

export interface CmsPagesTable {
  id:               Generated<string>;
  tenant_id:        string | null; // null = Hudumika platform page
  site_id:          string | null;
  slug:             string;
  title:            string;
  content:          Generated<string>;
  status:           Generated<string>; // draft | published | scheduled | trash
  seo_description:  string | null;
  canonical_url:    string | null;
  noindex:          Generated<boolean>;
  og_image:         string | null;
  author_id:        string | null;
  publish_at:       Date | null;
  trashed_at:       Date | null;
  locale:           Generated<string>;
  translation_group_id: Generated<string>;
  search_vector:    Generated<unknown>;
  template:         Generated<string>; // 'standard' | 'full-width' | 'landing' — §11
  created_at:       Generated<Date>;
  updated_at:       Generated<Date>;
}

export interface PrivacyPolicyVersionsTable {
  id: Generated<string>;
  cms_page_id: string;
  version: string;
  content_hash: string;
  title: string;
  effective_at: Date;
  published_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface PrivacyPolicyAcknowledgementsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  policy_version_id: string;
  acknowledged_at: Generated<Date>;
  acknowledgement_method: 'registration' | 'in_app';
  locale: Generated<string>;
  evidence: Generated<any>;
}

export interface CmsPostsTable {
  id:          Generated<string>;
  tenant_id:   string;
  site_id:     string | null;
  slug:        string;
  title:       string;
  content:     Generated<string>;
  status:      Generated<string>; // draft | published | scheduled | trash
  author_id:   string | null;
  category:    string | null;
  tags:        string | null;
  seo_description: string | null;
  canonical_url: string | null;
  noindex:     Generated<boolean>;
  og_image:    string | null;
  publish_at:  Date | null;
  trashed_at:  Date | null;
  locale:      Generated<string>;
  translation_group_id: Generated<string>;
  search_vector: Generated<unknown>;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsCommentsTable {
  id:          Generated<string>;
  tenant_id:   string;
  post_id:     string | null;
  author:      string;
  email:       string | null;
  content:     string;
  status:      Generated<string>; // approved | pending | spam
  created_at:  Generated<Date>;
}

export interface CmsMediaTable {
  id:             Generated<string>;
  tenant_id:      string;
  site_id:        string | null;
  filename:       string;
  storage_key:    string;
  mime_type:      string;
  size:           number;
  uploaded_by:    string | null;
  folder:         string | null;
  tags:           string | null;
  thumbnail_key:  string | null;
  created_at:     Generated<Date>;
}

// Migration 465 — the no-code Content Model Builder, additive alongside
// cms_pages/cms_posts (see that migration's own header comment).
export interface CmsContentModelsTable {
  id:          Generated<string>;
  tenant_id:   string;
  key:         string;
  name:        string;
  name_plural: string;
  description: string | null;
  icon:        Generated<string>;
  created_by:  string | null;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsContentFieldsTable {
  id:          Generated<string>;
  tenant_id:   string;
  model_id:    string;
  key:         string;
  label:       string;
  field_type:  string;
  required:    Generated<boolean>;
  help_text:   string | null;
  config:      Generated<any>;
  sort_order:  Generated<number>;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsContentEntriesTable {
  id:              Generated<string>;
  tenant_id:       string;
  site_id:         string | null;
  model_id:        string;
  slug:            string;
  title:           Generated<string>;
  status:          Generated<string>; // draft | published | scheduled | trash
  data:            Generated<any>;
  seo_description: string | null;
  author_id:       string | null;
  publish_at:      Date | null;
  locale:          Generated<string>;
  translation_group_id: Generated<string>;
  search_vector:   Generated<unknown>;
  created_at:      Generated<Date>;
  updated_at:      Generated<Date>;
}

export interface CmsComponentsTable {
  id:          Generated<string>;
  tenant_id:   string;
  key:         string;
  name:        string;
  blocks:      Generated<any>;
  created_by:  string | null;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsNavItemsTable {
  id:         Generated<string>;
  tenant_id:  string;
  site_id:    string | null;
  label:      string;
  target:     string;
  parent_id:  string | null;
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CmsWebhooksTable {
  id:         Generated<string>;
  tenant_id:  string;
  url:        string;
  secret:     string;
  events:     Generated<any>;
  enabled:    Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CmsRoleCapabilitiesTable {
  id:          Generated<string>;
  tenant_id:   string;
  role:        string;
  area:        string; // 'pages' | 'posts' | 'comments' | 'media' | 'content' | 'settings' | 'workflow' | 'releases' | 'approvals' | 'sites'
  can_view:    Generated<boolean>;
  can_manage:  Generated<boolean>;
  can_publish: Generated<boolean>;
  updated_by:  string | null;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CmsSavedFiltersTable {
  id:         Generated<string>;
  tenant_id:  string;
  model_id:   string;
  name:       string;
  status:     string | null;
  search:     string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface CmsFormsTable {
  id:              Generated<string>;
  tenant_id:       string;
  key:             string;
  name:            string;
  fields:          unknown; // JSONB CmsFormField[]
  success_message: string | null;
  notify_email:    string | null;
  created_by:      string | null;
  created_at:      Generated<Date>;
  updated_at:      Generated<Date>;
}

export interface CmsFormSubmissionsTable {
  id:         Generated<string>;
  tenant_id:  string;
  form_id:    string;
  data:       unknown; // JSONB Record<string, unknown>
  created_at: Generated<Date>;
}

export interface CmsPageviewDailyTable {
  id:            Generated<string>;
  tenant_id:     string;
  resource_type: string; // 'page' | 'post' | 'entry'
  resource_id:   string;
  day:           string; // DATE, YYYY-MM-DD
  count:         Generated<number>;
}

export interface CmsExperimentsTable {
  id:               Generated<string>;
  tenant_id:        string;
  key:              string;
  name:             string;
  status:           Generated<string>; // running | stopped
  variant_a_blocks: unknown; // JSONB CmsBlock[]
  variant_b_blocks: unknown; // JSONB CmsBlock[]
  variant_a_views:  Generated<number>;
  variant_b_views:  Generated<number>;
  created_by:       string | null;
  created_at:       Generated<Date>;
  updated_at:       Generated<Date>;
}

export interface CmsRevisionsTable {
  id:            Generated<string>;
  tenant_id:     string;
  resource_type: string; // 'page' | 'post' | 'entry'
  resource_id:   string;
  snapshot:      Generated<any>;
  author_id:     string | null;
  created_at:    Generated<Date>;
}

// ── Phase 3 Enterprise CMS Tables ──────────────────────────────────────────

export interface CmsWorkflowStatesTable {
  id:           Generated<string>;
  tenant_id:    string;
  site_id:      string | null;
  slug:         string;
  name:         string;
  color:        Generated<string>;
  sort_order:   Generated<number>;
  is_initial:   Generated<boolean>;
  is_published: Generated<boolean>;
  created_at:   Generated<Date>;
  updated_at:   Generated<Date>;
}

export interface CmsWorkflowTransitionsTable {
  id:                Generated<string>;
  tenant_id:         string;
  site_id:           string | null;
  from_state_id:     string;
  to_state_id:       string;
  name:              string | null;
  allowed_roles:     Generated<any>; // JSONB string[]
  requires_approval: Generated<boolean>;
  created_at:        Generated<Date>;
}

export interface CmsApprovalsTable {
  id:            Generated<string>;
  tenant_id:     string;
  resource_type: string; // 'page' | 'post' | 'entry'
  resource_id:   string;
  assigned_to:   string; // user sub
  assigned_by:   string | null;
  status:        Generated<string>; // 'pending' | 'approved' | 'rejected' | 'cancelled'
  due_date:      Date | null;
  decision_at:   Date | null;
  decision_note: string | null;
  created_at:    Generated<Date>;
  updated_at:    Generated<Date>;
}

export interface CmsReleasesTable {
  id:           Generated<string>;
  tenant_id:    string;
  site_id:      string | null;
  name:         string;
  description:  string | null;
  status:       Generated<string>; // 'draft' | 'scheduled' | 'published' | 'archived'
  publish_at:   Date | null;
  published_at: Date | null;
  created_by:   string | null;
  created_at:   Generated<Date>;
  updated_at:   Generated<Date>;
}

export interface CmsReleaseItemsTable {
  id:            Generated<string>;
  tenant_id:     string;
  release_id:    string;
  resource_type: string; // 'page' | 'post' | 'entry'
  resource_id:   string;
  target_status: Generated<string>;
  created_at:    Generated<Date>;
}

export interface CmsContentCommentsTable {
  id:            Generated<string>;
  tenant_id:     string;
  resource_type: string; // 'page' | 'post' | 'entry'
  resource_id:   string;
  author_id:     string;
  parent_id:     string | null;
  content:       string;
  block_id:      string | null;
  resolved:      Generated<boolean>;
  resolved_by:   string | null;
  resolved_at:   Date | null;
  created_at:    Generated<Date>;
  updated_at:    Generated<Date>;
}

export interface CmsTranslationGroupsTable {
  id:            Generated<string>;
  tenant_id:     string;
  resource_type: string;
  created_at:    Generated<Date>;
}

export interface ComplyObligationsTable {
  id:                   Generated<string>;
  tenant_id:            string;
  obligation_code:      string;
  agency_code:          string;
  agency_class:         Generated<string>;
  name:                 string;
  frequency:            string;
  mandatory:            Generated<boolean>;
  status:               Generated<string>;  // active | pending | expired | not-started
  due_date: DateOnlyNull;
  last_fulfilled_date: DateOnlyNull;
  linked_cert_id:       string | null;
  customer_id:          string | null;
  created_at:           Generated<Date>;
  updated_at:           Generated<Date>;
}

export interface ComplyRenewalsTable {
  id:            Generated<string>;
  tenant_id:     string;
  cert_id:       string;
  status:        Generated<string>;  // pending_review | approved | submitted | issued | failed | cancelled
  trigger:       Generated<string>;  // automatic | manual
  triggered_at:  Generated<Date>;
  approved_by:   string | null;
  approved_at:   Date | null;
  submitted_at:  Date | null;
  completed_at:  Date | null;
  notes:         string | null;
  linked_app_id: string | null;
  metadata:      Generated<Record<string, any>>;
  created_at:    Generated<Date>;
}

export interface ComplyAgencySyncsTable {
  id:              Generated<string>;
  tenant_id:       string;
  agency_code:     string;
  synced_at:       Generated<Date>;
  status:          string;  // success | failed | partial
  records_updated: Generated<number>;
  error:           string | null;
}

export interface ComplyAgencyDirectoryTable {
  code:         string;
  name:         string;
  category:     string;
  agency_class: Generated<string>;
  website:      string | null;
  phone:        string | null;
  location:     string | null;
  obligations:  Generated<string[]>;
  turnaround:   string | null;
  portal_type:  Generated<string>; // api | portal | manual | legal_firm
  created_at:   Generated<Date>;
  updated_at:   Generated<Date>;
}

export interface ComplyRemindersTable {
  id:          Generated<string>;
  tenant_id:   string;
  title:       string;
  agency_code: string | null;
  remind_date: DateOnly;
  notes:       string | null;
  created_by:  string;
  created_at:  Generated<Date>;
}

export interface ComplyProfilesTable {
  tenant_id:              string;
  sector:                 string;
  sub_sector:              string | null;
  ownership_structure:    string | null;
  employee_band:          string | null;
  jurisdiction:           Generated<string>; // TZ | KE | UG | RW
  created_at:             Generated<Date>;
  updated_at:             Generated<Date>;
}

export interface ComplyObligationRulesTable {
  id:              Generated<string>;
  jurisdiction:    string;
  sector:          string | null; // null = applies to all sectors
  agency_code:     string;
  obligation_code: string;
  name:            string;
  frequency:       string;
  mandatory:       Generated<boolean>;
  description:     string | null;
  created_at:      Generated<Date>;
}

export interface ComplyLegalFirmsTable {
  id:                  Generated<string>;
  name:                string;
  initials:            string;
  color:                string;
  specialties:         Generated<string[]>;
  agencies_handled:    Generated<string[]>;
  location:            string | null;
  founded_year:        number | null;
  rating:              Generated<number>;
  review_count:        Generated<number>;
  starting_price_label: string | null;
  description:         string | null;
  verified:            Generated<boolean>;
  created_at:          Generated<Date>;
}

export interface ComplyLegalEngagementsTable {
  id:               Generated<string>;
  tenant_id:        string;
  firm_id:          string;
  application_id:   string | null;
  engagement_type:  string;
  agency_code:      string | null;
  brief:            string;
  status:           Generated<string>; // requested | quoted | instructed | in_progress | milestone_due | completed | cancelled
  quoted_price:     string | null;
  created_by:       string;
  customer_id:      string | null;
  created_at:       Generated<Date>;
  updated_at:       Generated<Date>;
}

export interface ComplyLegalMilestonesTable {
  id:             Generated<string>;
  engagement_id:  string;
  description:    string;
  amount:         string | null;
  status:         Generated<string>; // pending | paid | released
  created_at:     Generated<Date>;
  updated_at:     Generated<Date>;
}

export interface ComplyLegalMessagesTable {
  id:             Generated<string>;
  engagement_id:  string;
  sender_type:    string; // tenant | firm
  sender_id:      string;
  body:           string;
  created_at:     Generated<Date>;
}

export interface ComplyBrelaSearchHistoryTable {
  id:            Generated<string>;
  tenant_id:     string;
  searched_by:   string;
  object_type:   string;
  inc_number:    string | null;
  company_name:  string | null;
  is_live:       Generated<boolean>;
  result_count:  Generated<number>;
  // JSONB array — stored/read as a JSON string (same convention as this
  // file's other JSONB-array columns, e.g. shipment_cases.containers):
  // pg's parameter binding doesn't reliably round-trip a raw JS array into
  // jsonb (an empty array can come back as `{}`), so callers must
  // JSON.stringify() on insert and JSON.parse() on read.
  results:       Generated<string>;
  created_at:    Generated<Date>;
}

// ── Phase F: Canonical Permit Engine (Migration 644) ─────────────────────────

export interface ComplyRequirementDefinitionsTable {
  id: Generated<string>;
  code: string;
  jurisdiction: Generated<string>;
  name: string;
  description: string | null;
  legal_instrument: string | null;
  source_url: string | null;
  industry_key: string | null;
  activity_type: string | null;
  holder_type: string | null;
  agency_code: string | null;
  frequency: Generated<string>;
  mandatory: Generated<boolean>;
  required_evidence: Generated<string>;
  applicability: Generated<string>;
  dependencies: Generated<string[]>;
  exemptions: Generated<string>;
  version: Generated<number>;
  effective_from: Generated<string>;
  effective_to: string | null;
  review_state: Generated<string>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ComplyFeeDefinitionsTable {
  id: Generated<string>;
  requirement_def_id: string;
  fee_type: string;
  name: string;
  currency: Generated<string>;
  amount: string | null;
  formula: string | null;
  formula_inputs: Generated<string>;
  grace_days: number | null;
  cap_amount: string | null;
  effective_from: Generated<string>;
  effective_to: string | null;
  source_reference: string | null;
  created_at: Generated<Date>;
}

export interface ComplyLifecycleCyclesTable {
  id: Generated<string>;
  tenant_id: string;
  cert_id: string | null;
  requirement_def_id: string | null;
  cycle_type: string;
  status: Generated<string>;
  owner_id: string | null;
  delegate_id: string | null;
  entity_id: string | null;
  site_id: string | null;
  jurisdiction: Generated<string>;
  agency_code: string | null;
  prerequisites: Generated<string>;
  deadline: string | null;
  budget_estimate: string | null;
  budget_currency: string | null;
  actual_cost: string | null;
  submission_ref: string | null;
  submission_date: string | null;
  authority_ref: string | null;
  outcome_date: string | null;
  outcome_notes: string | null;
  metadata: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ComplyLifecycleEvidenceTable {
  id: Generated<string>;
  tenant_id: string;
  cycle_id: string;
  file_id: string | null;
  file_name: string;
  file_url: string | null;
  evidence_type: Generated<string>;
  description: string | null;
  uploaded_by: string | null;
  created_at: Generated<Date>;
}

export interface ComplyJurisdictionPacksTable {
  id: Generated<string>;
  jurisdiction: string;
  name: string;
  country_code: string;
  subnational_code: string | null;
  coverage_level: Generated<string>;
  last_reviewed: string | null;
  reviewed_by: string | null;
  source_notes: string | null;
  requirement_count: Generated<number>;
  missing_areas: Generated<string[]>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Phase G: Permit Capture + Cross-App Checks (Migration 645) ───────────

export interface ComplyPermitCandidatesTable {
  id: Generated<string>;
  tenant_id: string;
  source_app: string;
  source_record_type: string | null;
  source_record_id: string | null;
  source_attachment_id: string | null;
  source_file_name: string;
  source_file_url: string | null;
  source_version: Generated<number>;
  classification: Generated<string>;
  confidence: string | null;
  classifier_type: string | null;
  holder_claim: string | null;
  issuer_claim: string | null;
  jurisdiction_claim: string | null;
  permit_number_claim: string | null;
  expiry_claim: string | null;
  issued_claim: string | null;
  captured_by: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_notes: string | null;
  status: Generated<string>;
  linked_cert_id: string | null;
  linked_cycle_id: string | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ComplyPermitChecksTable {
  id: Generated<string>;
  tenant_id: string;
  requesting_app: string;
  requesting_record_type: string | null;
  requesting_record_id: string | null;
  check_type: Generated<string>;
  entity_id: string | null;
  site_id: string | null;
  jurisdiction: Generated<string>;
  requirement_code: string | null;
  cert_id: string | null;
  result: Generated<string>;
  reasons: Generated<string[]>;
  assurance_level: Generated<string>;
  rules_version: number | null;
  freshness: Generated<string>;
  impact_action: Generated<string>;
  impact_notes: string | null;
  checked_at: Generated<Date>;
  checked_by: string | null;
  expires_at: Date | null;
}

export interface ComplyAppCoverageTable {
  id: Generated<string>;
  app_id: string;
  intake_path: Generated<string>;
  check_path: Generated<string>;
  coverage_status: Generated<string>;
  evidence_notes: string | null;
  last_verified: string | null;
  verified_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Phase H: Industry Workflows (Migration 646) ─────────────────────────

export interface IndustryWorkflowDefinitionsTable {
  id: Generated<string>;
  industry_key: string;
  app_id: string;
  workflow_code: string;
  name: string;
  description: string | null;
  category: Generated<string>;
  steps: Generated<string>;
  required_apps: Generated<string[]>;
  required_permits: Generated<string[]>;
  config_schema: Generated<string>;
  status: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface IndustryAppMatrixTable {
  id: Generated<string>;
  industry_key: string;
  app_id: string;
  status: Generated<string>;
  workflow_count: Generated<number>;
  evidence_notes: string | null;
  last_verified: string | null;
  verified_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantWorkflowInstancesTable {
  id: Generated<string>;
  tenant_id: string;
  workflow_def_id: string | null;
  industry_key: string;
  app_id: string;
  workflow_code: string;
  name: string;
  status: Generated<string>;
  config: Generated<string>;
  entity_id: string | null;
  site_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkflowTransactionsTable {
  id: Generated<string>;
  tenant_id: string;
  workflow_instance_id: string;
  step_code: string;
  step_name: string;
  source_app: string;
  target_app: string | null;
  status: Generated<string>;
  input_data: Generated<string>;
  output_data: Generated<string>;
  source_record_type: string | null;
  source_record_id: string | null;
  target_record_type: string | null;
  target_record_id: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  executed_by: string | null;
  error_message: string | null;
  created_at: Generated<Date>;
}

// ── Phase I: Launch Planner ───────────────────────────────────────────────

export interface LaunchCasesTable {
  id: Generated<string>;
  tenant_id: string;
  entity_id: string | null;
  title: string;
  description: string | null;
  status: Generated<string>;
  industries: Generated<string[]>;
  jurisdictions: Generated<string[]>;
  target_date: Date | null;
  actual_launch_date: Date | null;
  overall_readiness: Generated<number>;
  created_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LaunchCaseSitesTable {
  id: Generated<string>;
  tenant_id: string;
  launch_case_id: string;
  site_id: string | null;
  site_name: string;
  site_type: Generated<string>;
  jurisdiction: Generated<string>;
  address: string | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
}

export interface LaunchCaseProductsTable {
  id: Generated<string>;
  tenant_id: string;
  launch_case_id: string;
  product_name: string;
  product_type: Generated<string>;
  hs_code: string | null;
  industry_key: string | null;
  jurisdiction: Generated<string>;
  requires_permits: Generated<boolean>;
  metadata: Generated<string>;
  created_at: Generated<Date>;
}

export interface LaunchPlanItemsTable {
  id: Generated<string>;
  tenant_id: string;
  launch_case_id: string;
  requirement_def_id: string | null;
  title: string;
  description: string | null;
  category: Generated<string>;
  status: Generated<string>;
  priority: Generated<number>;
  jurisdiction: Generated<string>;
  authority: string | null;
  legal_basis: string | null;
  estimated_cost: number | null;
  actual_cost: number | null;
  currency: Generated<string>;
  estimated_days: number | null;
  deadline: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  owner_user_id: string | null;
  linked_cert_id: string | null;
  linked_cycle_id: string | null;
  linked_task_id: string | null;
  dependency_ids: Generated<string[]>;
  evidence_notes: string | null;
  exemption_reason: string | null;
  exemption_approved_by: string | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LaunchPlanSnapshotsTable {
  id: Generated<string>;
  tenant_id: string;
  launch_case_id: string;
  snapshot_type: Generated<string>;
  label: string | null;
  readiness_score: number | null;
  item_count: Generated<number>;
  completed_count: Generated<number>;
  blocked_count: Generated<number>;
  snapshot_data: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
}

// ── Phase J: Consultant delegation ───────────────────────────────────────────

export interface ProviderClientPortfoliosTable {
  id: Generated<string>;
  provider_tenant_id: string;
  client_tenant_id: string | null;
  client_name: string;
  client_type: Generated<string>;
  status: Generated<string>;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  industry_key: string | null;
  jurisdictions: Generated<string[]>;
  onboarded_at: Date | null;
  terminated_at: Date | null;
  termination_reason: string | null;
  metadata: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DelegationMandatesTable {
  id: Generated<string>;
  owner_tenant_id: string;
  provider_tenant_id: string;
  portfolio_id: string | null;
  mandate_code: string;
  title: string;
  purpose: string | null;
  status: Generated<string>;
  scope_entities: Generated<string[]>;
  scope_permits: Generated<string[]>;
  scope_apps: Generated<string[]>;
  allowed_actions: Generated<string[]>;
  document_scope: Generated<string>;
  history_scope: Generated<string>;
  effective_from: Generated<string>;
  effective_to: string | null;
  auto_renew: Generated<boolean>;
  authorized_by: string | null;
  authorized_at: Date | null;
  revoked_by: string | null;
  revoked_at: Date | null;
  revocation_reason: string | null;
  metadata: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MandateStaffAssignmentsTable {
  id: Generated<string>;
  mandate_id: string;
  provider_tenant_id: string;
  user_id: string;
  role_in_mandate: Generated<string>;
  granted_actions: Generated<string[]>;
  status: Generated<string>;
  granted_by: string | null;
  granted_at: Generated<Date>;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface DelegationAuditLogTable {
  id: Generated<string>;
  mandate_id: string;
  owner_tenant_id: string;
  provider_tenant_id: string;
  actor_user_id: string;
  on_behalf_of_tenant: string;
  action_type: string;
  action_detail: string | null;
  target_record_type: string | null;
  target_record_id: string | null;
  app_id: string | null;
  ip_address: string | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
}

export interface ProviderEngagementsTable {
  id: Generated<string>;
  provider_tenant_id: string;
  portfolio_id: string;
  mandate_id: string | null;
  title: string;
  engagement_type: Generated<string>;
  status: Generated<string>;
  fee_amount: number | null;
  fee_currency: Generated<string>;
  billing_type: Generated<string>;
  started_at: Date | null;
  completed_at: Date | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Phase K: Marketplace ─────────────────────────────────────────────────────

export interface MarketplaceProviderListingsTable {
  id: Generated<string>;
  provider_tenant_id: string;
  display_name: string;
  tagline: string | null;
  description: string | null;
  services: Generated<string[]>;
  jurisdictions: Generated<string[]>;
  industries: Generated<string[]>;
  status: Generated<string>;
  verification_status: Generated<string>;
  verification_evidence: Generated<string>;
  verified_at: Date | null;
  verified_by: string | null;
  avg_rating: number | null;
  review_count: Generated<number>;
  min_fee: number | null;
  max_fee: number | null;
  fee_currency: Generated<string>;
  contact_email: string | null;
  contact_phone: string | null;
  website_url: string | null;
  metadata: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MarketplaceEnquiriesTable {
  id: Generated<string>;
  client_tenant_id: string;
  provider_tenant_id: string;
  listing_id: string | null;
  subject: string;
  brief: string | null;
  services_requested: Generated<string[]>;
  jurisdictions: Generated<string[]>;
  urgency: Generated<string>;
  status: Generated<string>;
  budget_min: number | null;
  budget_max: number | null;
  budget_currency: Generated<string>;
  responded_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MarketplaceQuotationsTable {
  id: Generated<string>;
  enquiry_id: string | null;
  provider_tenant_id: string;
  client_tenant_id: string;
  quote_number: string;
  scope_description: string;
  line_items: Generated<string>;
  authority_fees: Generated<number>;
  professional_fees: Generated<number>;
  platform_charges: Generated<number>;
  variable_services: Generated<number>;
  total_amount: Generated<number>;
  currency: Generated<string>;
  valid_until: string | null;
  status: Generated<string>;
  accepted_at: Date | null;
  accepted_by: string | null;
  rejection_reason: string | null;
  metadata: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MarketplaceAssignmentsTable {
  id: Generated<string>;
  provider_tenant_id: string;
  client_tenant_id: string;
  engagement_id: string | null;
  mandate_id: string | null;
  quotation_id: string | null;
  title: string;
  description: string | null;
  assigned_to: string | null;
  status: Generated<string>;
  priority: Generated<string>;
  started_at: Date | null;
  due_date: string | null;
  completed_at: Date | null;
  reassigned_from: string | null;
  reassigned_at: Date | null;
  cancellation_reason: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MarketplaceMilestonesTable {
  id: Generated<string>;
  assignment_id: string;
  provider_tenant_id: string;
  title: string;
  description: string | null;
  evidence_type: Generated<string>;
  evidence_url: string | null;
  evidence_file_id: string | null;
  status: Generated<string>;
  submitted_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface MarketplaceDisputesTable {
  id: Generated<string>;
  assignment_id: string;
  raised_by_tenant: string;
  against_tenant: string;
  reason: string;
  details: string | null;
  status: Generated<string>;
  resolution: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Phase L: Enterprise metrics ─────────────────────────────────────────────

export interface PlatformMetricSnapshotsTable {
  id: Generated<string>;
  snapshot_date: Generated<string>;
  metric_type: string;
  total_tenants: Generated<number>;
  active_tenants: Generated<number>;
  total_users: Generated<number>;
  active_users_7d: Generated<number>;
  total_permits: Generated<number>;
  permits_expiring_30d: Generated<number>;
  total_subscriptions: Generated<number>;
  paid_subscriptions: Generated<number>;
  mrr_amount: Generated<number>;
  mrr_currency: Generated<string>;
  provider_count: Generated<number>;
  marketplace_engagements: Generated<number>;
  support_tickets_open: Generated<number>;
  queue_depth: Generated<number>;
  infrastructure: Generated<string>;
  computed_at: Generated<Date>;
}

export interface TenantMetricSnapshotsTable {
  id: Generated<string>;
  tenant_id: string;
  snapshot_date: Generated<string>;
  metric_type: Generated<string>;
  entity_count: Generated<number>;
  site_count: Generated<number>;
  user_count: Generated<number>;
  permit_count: Generated<number>;
  permits_active: Generated<number>;
  permits_expiring: Generated<number>;
  permits_expired: Generated<number>;
  compliance_score: number | null;
  total_cost_ytd: Generated<number>;
  cost_currency: Generated<string>;
  renewal_work_pending: Generated<number>;
  blockers: Generated<number>;
  app_usage: Generated<string>;
  computed_at: Generated<Date>;
}

export interface TenantResourceLimitsTable {
  id: Generated<string>;
  tenant_id: string;
  resource_type: string;
  max_allowed: number;
  current_usage: Generated<number>;
  enforcement: Generated<string>;
  overage_action: Generated<string>;
  last_checked_at: Date | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DurableJobsTable {
  id: Generated<string>;
  tenant_id: string | null;
  job_type: string;
  job_key: string | null;
  status: Generated<string>;
  payload: Generated<string>;
  result: string | null;
  priority: Generated<number>;
  max_retries: Generated<number>;
  retry_count: Generated<number>;
  error_message: string | null;
  scheduled_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
  expires_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BulkOperationsTable {
  id: Generated<string>;
  tenant_id: string;
  operation_type: string;
  source_type: string | null;
  target_type: string | null;
  status: Generated<string>;
  total_records: Generated<number>;
  processed_records: Generated<number>;
  failed_records: Generated<number>;
  error_summary: string | null;
  file_url: string | null;
  result_url: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Cloud / Drive File Manager ──────────────────────────────────────────────

export interface CloudFilesTable {
  id:          Generated<string>;
  tenant_id:   string;
  drive_id:    string;
  name:        string;
  type:        string; // 'folder' or a file extension
  size:        number | null;
  file_count:  Generated<number>;
  parent_id:   string | null;
  color:       string | null;
  description: string | null;
  owner_id:    string | null;
  owner_name:  Generated<string>;
  starred:     Generated<boolean>;
  is_trash:    Generated<boolean>;
  trashed_at:  Date | null;
  storage_key: string | null;
  mime_type:   string | null;
  share_token: string | null;
  entity_type: string | null;
  entity_id:   string | null;
  // Extracted text content for full-text search (migration 455) — populated
  // by the upload path for text/csv/md/json + PDF; null for everything else.
  // search_tsv is a stored generated column (name+description+search_text);
  // never written directly, and typed `unknown` since Kysely can't map tsvector.
  search_text: string | null;
  search_tsv:  Generated<unknown>;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
  // migration 499 — DocumentService (document.service.ts)
  idempotency_key: string | null;
  retention_class: string | null;
  // migration 504
  retain_until: Date | null;
  legal_hold: Generated<boolean>;
  legal_hold_reason: string | null;
  scan_status: string | null; // 'clean' | 'infected' | 'skipped'
  scanned_at: Date | null;
  storage_verified_at: Date | null;
  storage_missing: Generated<boolean>;
}

export interface CloudFileSharesTable {
  id:          Generated<string>;
  tenant_id:   string; // migration 455 — was absent; backfilled from cloud_files
  file_id:     string;
  person_name: string;
  role:        Generated<string>; // 'Viewer' | 'Editor'
  created_at:  Generated<Date>;
  // Real, checkable identity behind a share (migration 233) — null for
  // legacy/free-text-only shares, which stay display-only forever. Only
  // 'customer' | 'organization' are ever enforced by a route; a share with
  // no principal (including any principal_type='user') stays informational.
  principal_type: string | null;
  principal_id:   string | null;
}

export interface CloudFileAccessLogTable {
  id:         Generated<string>;
  tenant_id:  string;
  file_id:    string;
  version_id: string | null;
  user_id:    string | null; // null = anonymous public share-link fetch
  actor_name: Generated<string>;
  action:     'download' | 'preview' | 'version_download' | 'link_download' | 'signed_url';
  via:        Generated<'app' | 'public_link'>;
  ip:         string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}

export interface CloudFileCommentsTable {
  id:          Generated<string>;
  tenant_id:   string;
  file_id:     string;
  author_id:   string;
  author_name: string;
  content:     string;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CloudFileVersionsTable {
  id:               Generated<string>;
  tenant_id:        string;
  file_id:          string;
  storage_key:      string;
  size:             number | null;
  mime_type:        string | null;
  uploaded_by_id:   string | null;
  uploaded_by_name: Generated<string>;
  created_at:       Generated<Date>;
}

export interface CloudDrivesTable {
  id:         Generated<string>;
  tenant_id:  string;
  name:       string;
  type:       Generated<string>; // 'personal' | 'shared' | 'business' (migration 498)
  owner_id:   string | null;
  owner_name: Generated<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  managed_purpose: Generated<string | null>;
}

export interface CloudDriveMembersTable {
  id:             Generated<string>;
  tenant_id:      string; // migration 455 — was absent; backfilled from cloud_drives
  drive_id:       string;
  person_name:    string;
  role:           Generated<string>; // 'manager' | 'content_manager' | 'contributor' | 'commenter' | 'viewer'
  created_at:     Generated<Date>;
  // migration 498 — a real, checkable principal (only 'user' is enforced by
  // any route today); null on a legacy/free-text row, which stays
  // display-only forever, same convention as cloud_file_shares' own pair.
  principal_type: string | null;
  principal_id:   string | null;
}

export interface CloudExternalFilesTable {
  id:          Generated<string>;
  tenant_id:   string;
  provider:    string; // 'box' | 'dropbox' | 'mega' | 'onedrive'
  name:        string;
  type:        string; // 'folder' or a file extension
  size:        number | null;
  parent_id:   string | null;
  external_id: string | null; // provider's own file id (migration 455)
  web_url:     string | null;
  path:        string | null;
  created_at:  Generated<Date>;
  updated_at:  Generated<Date>;
}

export interface CloudStorageConnectionsTable {
  id:             Generated<string>;
  tenant_id:      string;
  provider:       string; // 'box' | 'dropbox' | 'mega' | 'onedrive'
  status:         Generated<string>; // 'connected' | 'disconnected'
  account_label:  string | null;
  auto_sync:      Generated<boolean>;
  connected_at:   Date | null;
  last_synced_at: Date | null;
  // BYO-OAuth credentials + tokens (migration 455) — client secret and both
  // tokens are AES-256-GCM ciphertext (onsite-secrets.service.ts), never plaintext.
  oauth_client_id:         string | null;
  oauth_client_secret_enc: string | null;
  access_token_enc:        string | null;
  refresh_token_enc:       string | null;
  token_expires_at:        Date | null;
  account_email:           string | null;
  last_sync_error:         string | null;
  created_at:     Generated<Date>;
  updated_at:     Generated<Date>;
}

export interface WorkflowStudioAppsTable {
  id:             Generated<string>;
  tenant_id:      string;
  name:           string;
  description:    string | null;
  icon:           Generated<string>;
  color:          Generated<string>;
  status:         Generated<string>; // 'ACTIVE' | 'PAUSED' | 'DRAFT'
  trigger_event:  string;
  trigger_config: Generated<string>;
  nodes:          Generated<string>;
  edges:          Generated<string>;
  last_run_at:    Date | null;
  run_count:      Generated<number>;
  created_by:     string | null;
  /** Key of the code subscriber this workflow replaces once ACTIVE — see
   *  migration 165 and studio/supersession.ts. NULL for tenant-authored ones. */
  supersedes_subscriber: string | null;
  /** Same shape as workflows.triggers — scopes an automation to a freight
   *  mode / consignment type / customer / country, not just an event. */
  targeting:      Generated<string>;
  created_at:     Generated<Date>;
  updated_at:     Generated<Date>;
}

/** Human-written platform notices for the header pill — migration 177. */
export interface AnnouncementsTable {
  id:         Generated<string>;
  /** NULL = every workspace sees it. Never filter this with a bare equals. */
  tenant_id:  string | null;
  title:      string;
  body:       string | null;
  link:       string | null;
  badge:      Generated<string>;
  starts_at:  Generated<Date>;
  ends_at:    Date | null;
  active:     Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AnnouncementDismissalsTable {
  announcement_id: string;
  user_id:         string;
  dismissed_at:    Generated<Date>;
}

/** ReactFlow workflow automations — migration 518. */
export interface WorkflowAutomationsTable {
  id:         Generated<string>;
  tenant_id:  string;
  user_id:    string;
  name:       string;
  nodes:      string; // JSONB stored as string by Kysely
  edges:      string; // JSONB stored as string by Kysely
  is_active:  Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** The assistant's transcript and its durable memory — migration 176. */
export interface AiConversationsTable {
  id:         Generated<string>;
  tenant_id:  string;
  /** Threads are per-person, not per-workspace. */
  user_id:    string;
  title:      string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AiMessagesTable {
  id:              Generated<string>;
  tenant_id:       string;
  conversation_id: string;
  role:            'user' | 'assistant';
  content:         string;
  /** What the assistant looked up to answer, so the answer can be audited. */
  tool_calls:      string | null;
  created_at:      Generated<Date>;
}

export interface AiMemoryTable {
  id:         Generated<string>;
  tenant_id:  string;
  /** NULL = the whole workspace remembers it; set = one person's own. */
  user_id:    string | null;
  content:    string;
  /** 'user' stated it outright; 'assistant' inferred it. Never conflated. */
  source:     Generated<'user' | 'assistant'>;
  source_conversation_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

// ── Agentic platform (migration 488) ──────────────────────────────────────

export interface AgentIdentitiesTable {
  id:            Generated<string>;
  tenant_id:     string;
  name:          string;
  kind:          Generated<'platform' | 'specialist'>;
  status:        Generated<'active' | 'disabled'>;
  owner_user_id: string | null;
  version:       Generated<number>;
  /** Migration 933. 'restricted' = only unexpired grants count, zero usable grants = no tools. */
  tool_access:   Generated<'unrestricted' | 'restricted'>;
  created_at:    Generated<Date>;
  updated_at:    Generated<Date>;
}

export interface AgentToolGrantsTable {
  id:          Generated<string>;
  tenant_id:   string;
  agent_id:    string;
  /** agent-registry.ts's AGENT_TOOL_REGISTRY id — code-defined, no FK target. */
  tool_id:     string;
  conditions:  Generated<string>; // JSONB
  granted_by:  string | null;
  expires_at:  Date | null;
  created_at:  Generated<Date>;
}

export interface AgentRunsTable {
  /** The request that wrote this row (migration 939); NULL for jobs. */
  request_id: string | null;
  id:                Generated<string>;
  tenant_id:         string;
  agent_id:          string | null;
  initiator_user_id: string;
  status:            Generated<'pending' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled'>;
  goal:              string;
  app_context:       string | null;
  provider:          string | null;
  model:             string | null;
  correlation_id:    string | null;
  cost_usd:          Generated<string>; // NUMERIC
  error_message:     string | null;
  created_at:        Generated<Date>;
  updated_at:        Generated<Date>;
  completed_at:      Date | null;
}

export interface AgentRunStepsTable {
  id:         Generated<string>;
  tenant_id:  string;
  run_id:     string;
  sequence:   number;
  step_type:  'plan' | 'message' | 'tool_call' | 'tool_result' | 'approval_requested' | 'transition';
  tool_id:    string | null;
  input:      Generated<string | null>; // JSONB
  output:     Generated<string | null>; // JSONB
  status:     Generated<'ok' | 'error' | 'skipped' | 'simulated'>;
  latency_ms: number | null;
  tokens_in:  number | null;
  tokens_out: number | null;
  error:      string | null;
  created_at: Generated<Date>;
}

export interface AgentApprovalsTable {
  id:                 Generated<string>;
  tenant_id:          string;
  run_id:             string;
  step_id:            string | null;
  tool_id:            string;
  requested_effect:   string;
  preview:            Generated<string | null>; // JSONB
  approver_role:      string;
  required_approvals: Generated<number>;
  status:             Generated<'pending' | 'approved' | 'rejected' | 'expired'>;
  decided_by:         string | null;
  decided_at:         Date | null;
  decision_note:      string | null;
  expires_at:         Date;
  created_at:         Generated<Date>;
}

export interface AgentApprovalDecisionsTable {
  id:          Generated<string>;
  tenant_id:   string;
  approval_id: string;
  approver_id: string;
  decision:    'approved' | 'rejected';
  note:        string | null;
  created_at:  Generated<Date>;
}

export interface AgentArtifactsTable {
  id:                 Generated<string>;
  tenant_id:          string;
  run_id:             string;
  kind:               'worklist' | 'draft' | 'report' | 'plan';
  title:              string;
  content:            string; // JSONB
  classification:     Generated<'internal' | 'sensitive'>;
  retention_days:     number | null;
  source_entity_type: string | null;
  source_entity_id:   string | null;
  created_at:         Generated<Date>;
}

export interface AgentEvidenceTable {
  id:              Generated<string>;
  tenant_id:       string;
  run_id:          string;
  step_id:         string | null;
  claim:           string;
  entity_type:     string | null;
  entity_id:       string | null;
  entity_version:  string | null;
  source_url:      string | null;
  accessed_at:     Generated<Date>;
  access_decision: Generated<'allowed' | 'denied'>;
  created_at:      Generated<Date>;
}

// Migration 489 — see apps/api/src/lib/ai-credits.ts for the balance
// computation this ledger feeds (plan's monthly_ai_credits minus this
// table's debits for the current period).
export interface AgentCreditLedgerTable {
  id:         Generated<string>;
  tenant_id:  string;
  period:     string;
  delta:      number;
  run_id:     string | null;
  reason:     string;
  created_at: Generated<Date>;
}

export interface WorkflowStudioRunsTable {
  reconciliation: Generated<unknown>;
  cancellation: Generated<unknown>;
  cancellation_acknowledged_at: Generated<Date | null>;
  worker_token: Generated<string | null>;
  worker_expires_at: Generated<Date | null>;
  active_step: Generated<unknown>;
  workflow_snapshot: Generated<unknown>;
  id:             Generated<string>;
  tenant_id:      string;
  workflow_id:    string;
  trigger_source: Generated<string>;
  status:         string; // 'SUCCESS' | 'RUNNING' | 'FAILED' | 'PARTIAL' | 'SIMULATED'
  payload:        Generated<string>;
  step_results:   Generated<string>;
  error_message:  string | null;
  duration_ms:    Generated<number>;
  /** The domain_events row that caused this run; NULL for manual/dry runs.
   *  BIGINT (domain_events.id is BIGSERIAL), surfaced as a string by node-pg.
   *  Unique per (workflow_id, domain_event_id) — see migrations 158/159. */
  domain_event_id: string | null;
  created_at:     Generated<Date>;
}

export interface OnsiteProjectsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  color: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteDomainsTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string | null;
  domain: string;
  registrar: string | null;
  nameservers: Generated<string>;
  registered_at: Date | null;
  expires_at: Date | null;
  auto_renew: Generated<boolean>;
  dns_status: Generated<string>;
  dns_checked_at: Date | null;
  ssl_status: Generated<string>;
  ssl_checked_at: Date | null;
  ssl_expires_at: Date | null;
  status: Generated<string>;
  notes: string | null;
  /** connected | bought | transfer — migration 759. */
  origin: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteDnsZonesTable {
  id: Generated<string>;
  tenant_id: string;
  domain_id: string;
  provider: string | null;
  external_id: string | null;
  status: Generated<string>;
  last_synced_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteDnsRecordsTable {
  id: Generated<string>;
  tenant_id: string;
  zone_id: string;
  name: string;
  type: string;
  value: string;
  ttl: Generated<number>;
  priority: number | null;
  external_id: string | null;
  synced_at: Date | null;
  sync_status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteSslCertificatesTable {
  id: Generated<string>;
  tenant_id: string;
  domain_id: string;
  provider: Generated<string>;
  issuer: string | null;
  subject: string | null;
  sans: Generated<string>;
  issued_at: Date | null;
  expires_at: Date | null;
  status: Generated<string>;
  last_checked_at: Date | null;
  last_error: string | null;
  acme_order_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteWebsitesTable {
  provider_connection_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  project_id: string | null;
  domain_id: string | null;
  name: string;
  type: Generated<string>;
  status: Generated<string>;
  hosting_provider: string | null;
  hosting_id: string | null;
  url: string | null;
  last_health_at: Date | null;
  last_health_status: number | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteApplicationsTable {
  provider_connection_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  project_id: string | null;
  domain_id: string | null;
  name: string;
  runtime: Generated<string>;
  repo_provider: string | null;
  repo_owner: string | null;
  repo_name: string | null;
  repo_url: string | null;
  /** Branch deployed when a deploy request does not name one (migration 210). */
  default_branch: Generated<string>;
  build_command: string | null;
  start_command: string | null;
  output_dir: string | null;
  port: number | null;
  auto_deploy: Generated<boolean>;
  status: Generated<string>;
  current_version: string | null;
  last_deployed_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteEnvironmentsTable {
  id: Generated<string>;
  tenant_id: string;
  application_id: string;
  name: string;
  branch: string | null;
  domain_id: string | null;
  status: Generated<string>;
  url: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteSecretsTable {
  id: Generated<string>;
  tenant_id: string;
  environment_id: string;
  key: string;
  value_cipher: string;
  is_secret: Generated<boolean>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteDeploymentsTable {
  provider_connection_id: Generated<string | null>;
  id: Generated<string>;
  tenant_id: string;
  application_id: string;
  environment_id: string;
  trigger: Generated<string>;
  triggered_by: string | null;
  commit_sha: string | null;
  commit_message: string | null;
  branch: string | null;
  tag: string | null;
  ci_provider: string | null;
  ci_pipeline_id: string | null;
  ci_build_url: string | null;
  status: Generated<string>;
  version: string | null;
  queued_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
  log_reference: string | null;
  error_message: string | null;
  created_at: Generated<Date>;
}

export interface OnsiteServersTable {
  id: Generated<string>;
  tenant_id: string;
  project_id: string | null;
  name: string;
  provider: Generated<string>;
  external_id: string | null;
  region: string | null;
  os: string | null;
  cpu_count: number | null;
  ram_mb: number | null;
  disk_gb: number | null;
  ip_address: string | null;
  ipv6_address: string | null;
  status: Generated<string>;
  last_checked_at: Date | null;
  cpu_percent: number | null;
  ram_percent: number | null;
  disk_percent: number | null;
  metrics_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteProviderConnectionsTable {
  id: Generated<string>;
  tenant_id: string;
  provider: string;
  name: string;
  config_cipher: string;
  access_token_cipher: string | null;
  refresh_token_cipher: string | null;
  token_expires_at: Date | null;
  external_id: string | null;
  external_name: string | null;
  status: Generated<string>;
  last_verified_at: Date | null;
  error_message: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * One row per uptime probe (migration 211).
 *
 * Append-only. onsite_health_checks.uptime_30d is derived from these rather
 * than written by hand, so an availability figure always has samples behind it.
 */
export interface OnsiteHealthCheckResultsTable {
  id: Generated<string>;
  tenant_id: string;
  check_id: string;
  checked_at: Generated<Date>;
  ok: boolean;
  status_code: number | null;
  response_ms: number | null;
  error: string | null;
}

export interface OnsiteBackupsTable {
  id: Generated<string>;
  tenant_id: string;
  trigger: 'manual' | 'scheduled';
  status: Generated<string>; // 'completed' | 'failed'
  snapshot: unknown; // jsonb — see onsite-backup.service.ts's OnsiteConfigSnapshot
  size_bytes: number;
  error_message: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface OnsiteHealthChecksTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  url: string;
  method: Generated<string>;
  expected_status: Generated<number>;
  timeout_ms: Generated<number>;
  interval_s: Generated<number>;
  status: Generated<string>;
  last_checked_at: Date | null;
  last_response_ms: number | null;
  last_status_code: number | null;
  last_error: string | null;
  uptime_30d: number | null;
  application_id: string | null;
  domain_id: string | null;
  notify_on_fail: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * AgencyHost M1 — the relationship between an agency tenant and a client
 * tenant it manages. Deliberately no `tenant_id` column: this table spans
 * two tenants by design (agency_tenant_id, client_tenant_id), same shape as
 * OrganizationsTable's own reasoning for having none. See migration
 * 243_agency_managed_tenants.sql for why it carries no RLS policy either.
 */
export interface AgencyManagedTenantsTable {
  id: Generated<string>;
  agency_tenant_id: string;
  client_tenant_id: string;
  status: Generated<string>; // 'active' | 'detached'
  attached_at: Generated<Date>;
  detached_at: Date | null;
  created_by: string | null;
  detached_by: string | null;
  created_at: Generated<Date>;
}

/**
 * AgencyHost M8 — a real commission earned by referring_tenant_id when
 * referred_tenant_id made its first real payment. No RLS — platform-level,
 * dual-tenant, same precedent as AgencyManagedTenantsTable. payout_method/
 * payout_note stay null until a SUPER_ADMIN manually records an out-of-band
 * payout (bank transfer etc.) — there is no real disbursement provider
 * connected anywhere in this platform yet; see referral-payout.service.ts.
 */
export interface ReferralCommissionsTable {
  id: Generated<string>;
  referring_tenant_id: string;
  referred_tenant_id: string;
  amount: string; // numeric(14,2) — Kysely/pg return numeric as string
  currency: string;
  rate: string; // numeric(5,4)
  source_payment_ref: string | null;
  status: Generated<string>; // 'pending' | 'flagged' | 'approved' | 'paid' | 'rejected'
  flagged_reason: string | null;
  created_at: Generated<Date>;
  decided_at: Date | null;
  decided_by: string | null;
  paid_at: Date | null;
  payout_method: string | null;
  payout_note: string | null;
}

/**
 * AgencyHost M7 — a tenant's public listing in the agency directory.
 * `tenant_id` is UNIQUE (one profile per agency). No RLS, deliberately —
 * same reasoning as marketplace_apps: an approved row must be visible to a
 * caller with no tenant session at all. client_count is intentionally NOT a
 * column here — it's a live COUNT(*) against agency_managed_tenants
 * computed at read time in onsite-agency-directory.routes.ts, never stored.
 */
export interface OnsiteAgencyProfilesTable {
  id: Generated<string>;
  tenant_id: string;
  headline: string;
  description: string;
  service_tags: Generated<unknown>; // jsonb string[]
  portfolio_links: Generated<unknown>; // jsonb string[]
  pricing_tier: string; // 'budget' | 'standard' | 'premium'
  region: string | null;
  languages: Generated<unknown>; // jsonb string[]
  status: Generated<string>; // 'pending' | 'approved' | 'rejected'
  profile_views: Generated<number>;
  inquiries_count: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteEmailDomainsTable {
  provider_config_ciphertext: string | null;
  required_dns_records: Generated<any>;
  id: Generated<string>;
  tenant_id: string;
  domain_id: string;
  provider: Generated<string>;
  mx_verified: Generated<boolean>;
  spf_verified: Generated<boolean>;
  dkim_verified: Generated<boolean>;
  dmarc_verified: Generated<boolean>;
  last_verified_at: Date | null;
  catch_all_action: Generated<string>;
  catch_all_address: string | null;
  status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OnsiteEmailMailboxesTable {
  provision_status: Generated<'unconfigured' | 'provisioning' | 'ready' | 'error' | 'review'>;
  provider_mailbox_id: string | null;
  provision_error: string | null;
  mailbox_secret_ciphertext: string | null;
  id: Generated<string>;
  tenant_id: string;
  email_domain_id: string;
  local_part: string;
  full_address: string;
  display_name: string | null;
  type: Generated<string>;
  linked_user_id: string | null;
  target_mailbox_id: string | null;
  forward_to: Generated<unknown>;
  quota_mb: number | null;
  usage_mb: Generated<number>;
  message_count: Generated<number>;
  status: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrClockSessionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  date: DateOnly;
  clock_in_at: Date;
  clock_out_at: Date | null;
  project_name: string | null;
  status: Generated<string>;
  total_break_minutes: Generated<number>;
  worked_minutes: number | null;
  /** WEB (default, ESS clock-in) | MANUAL (HR-entered) | DEVICE (biometric,
   *  see 379_attendance_devices.sql) — syncAttendanceFromSessions() in
   *  hr.routes.ts aggregates all three the same way. */
  source: Generated<string>;
  device_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrClockBreaksTable {
  id: Generated<string>;
  session_id: string;
  tenant_id: string;
  start_at: Date;
  end_at: Date | null;
  duration_minutes: number | null;
  created_at: Generated<Date>;
}

/** Device Management (379_attendance_devices.sql) — the registry. */
export interface AttendanceDevicesTable {
  id: Generated<string>;
  tenant_id: string;
  provider: Generated<string>;
  name: string;
  serial_number: string;
  /** Legacy plaintext is null after migration 756; only the one-time response has the raw value. */
  push_token: string | null;
  push_token_hash: string | null;
  timezone: string | null;
  location: string | null;
  status: Generated<string>;
  last_heartbeat_at: Date | null;
  last_sync_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Employee ↔ device-local-PIN links, one per device a person is enrolled on. */
export interface AttendanceDeviceEnrollmentsTable {
  id: Generated<string>;
  tenant_id: string;
  device_id: string;
  user_id: string;
  external_pin: string;
  method: Generated<string>;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** Raw punch log — written before reconciliation, kept as the audit trail of
 *  exactly what a device sent. user_id is null for an unmatched/orphan punch. */
export interface AttendanceDeviceEventsTable {
  id: Generated<string>;
  tenant_id: string;
  device_id: string;
  external_pin: string;
  user_id: string | null;
  punched_at: Date;
  source_local_time: string | null;
  device_timezone: string | null;
  raw_status: string | null;
  processed: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface AttendanceDeviceSyncLogsTable {
  id: Generated<string>;
  tenant_id: string;
  device_id: string;
  started_at: Generated<Date>;
  finished_at: Date | null;
  records_received: Generated<number>;
  records_matched: Generated<number>;
  status: Generated<string>;
  error: string | null;
}

export interface UserPresenceTable {
  user_id: string;
  tenant_id: string;
  last_active_at: Generated<Date>;
}

export interface BlissCallsTable {
  id: Generated<string>;
  tenant_id: string;
  caller_id: string;
  callee_id: string;
  kind: Generated<string>;
  status: Generated<string>;
  started_at: Generated<Date>;
  answered_at: Date | null;
  ended_at: Date | null;
  duration_seconds: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BlissMeetingsTable {
  id: Generated<string>;
  tenant_id: string;
  host_id: string;
  title: Generated<string>;
  join_code: string;
  kind: Generated<string>;
  status: Generated<string>;
  scheduled_at: Date | null;
  started_at: Date | null;
  ended_at: Date | null;
  locked: Generated<boolean>;
  password_hash: string | null;
  waiting_room_enabled: Generated<boolean>;
  chat_disabled: Generated<boolean>;
  screen_share_disabled: Generated<boolean>;
  // Guest (no-account) join, migration 368 — off by default; see
  // calls-public routes in calls.routes.ts for the actual guest flow.
  guest_join_enabled: Generated<boolean>;
  /** Auto-termination cap — see 408_bliss_meetings_duration_limit.sql and
   *  jobs/meeting-duration-limit.job.ts, which sweeps for and ends any
   *  ACTIVE meeting past started_at + this many minutes. */
  max_duration_minutes: Generated<number>;
  /** 'host' | 'time_limit' | null — set by endMeetingRow() in
   *  calls.routes.ts so participants see a real, specific reason. */
  end_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BlissMeetingParticipantsTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  // Nullable since migration 368 — a guest participant has guest_name set
  // instead (see that migration's identity CHECK).
  user_id: string | null;
  guest_name: string | null;
  role: Generated<string>;
  joined_at: Generated<Date>;
  left_at: Date | null;
  duration_seconds: Generated<number>;
  camera_disabled: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface BlissMeetingWaitingRoomTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  // Nullable since migration 368 — a guest row has guest_token set instead
  // (their poll-for-admission key, since they have no session to identify
  // the row by).
  user_id: string | null;
  guest_token: string | null;
  user_name: string;
  status: Generated<string>;
  requested_at: Generated<Date>;
  decided_at: Date | null;
}

export interface BlissMeetingBreakoutRoomsTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  name: string;
  created_at: Generated<Date>;
  closed_at: Date | null;
}

export interface BlissMeetingBreakoutAssignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  breakout_room_id: string;
  user_id: string;
  user_name: string;
  assigned_at: Generated<Date>;
}

export interface BlissMeetingSummariesTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  generated_by: string;
  summary_json: unknown;
  created_at: Generated<Date>;
}

export interface BlissMeetingPollsTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  question: string;
  options: any; // JSONB string[]
  created_by: string;
  created_by_name: string;
  created_at: Generated<Date>;
  closed_at: Date | null;
}

export interface BlissMeetingPollVotesTable {
  id: Generated<string>;
  tenant_id: string;
  poll_id: string;
  user_id: string;
  option_index: number;
  created_at: Generated<Date>;
}

export interface BlissMeetingQuestionsTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  user_id: string;
  user_name: string;
  text: string;
  answered: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface BlissMeetingQuestionUpvotesTable {
  id: Generated<string>;
  tenant_id: string;
  question_id: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface BlissMeetingTranscriptLinesTable {
  id: Generated<string>;
  tenant_id: string;
  meeting_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: Generated<Date>;
}

export interface HrJobOpeningsTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  department: string | null;
  location: string | null;
  employment_type: Generated<string>;
  status: Generated<string>;
  description: string | null;
  openings_count: Generated<number>;
  /** Migration 399 — set when this opening was published from an approved
   *  requisition; null for one created directly via POST /recruitment/openings. */
  requisition_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrInterviewsTable {
  id: Generated<string>;
  tenant_id: string;
  candidate_id: string;
  /** Migration 399 — which application this interview belongs to, so a
   *  candidate interviewing for one job never appears under another. */
  application_id: string | null;
  /** Migration 402 — the real calendar_events row this puts on the
   *  interviewer's own calendar; null when there's no interviewer to own
   *  one, or before this column existed. */
  calendar_event_id: string | null;
  interviewer_id: string | null;
  scheduled_at: Date;
  mode: Generated<string>;
  status: Generated<string>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrCandidatesTable {
  id: Generated<string>;
  tenant_id: string;
  /** Migration 399 — nullable now that hr_applications is the real
   *  candidate-x-job link; this column is legacy-read-only going forward. */
  job_opening_id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  stage: Generated<string>;
  rating: number | null;
  source: string | null;
  notes: string | null;
  avatar_url: string | null;
  /** Migration 403 — a candidate's profile: résumé (stored via the same
   *  MinioIntegration path hr_documents uses), free-text cover letter,
   *  skills, and education. */
  resume_storage_key: string | null;
  resume_filename: string | null;
  cover_letter: string | null;
  skills: string | null;
  education: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 399 — a candidate's application to one specific job opening.
 *  The pipeline unit (stage/rating/notes live here, not on hr_candidates),
 *  so one person can have several of these across different jobs. */
export interface HrApplicationsTable {
  id: Generated<string>;
  tenant_id: string;
  candidate_id: string;
  job_opening_id: string;
  applied_at: Generated<Date>;
  source: string | null;
  stage: Generated<string>;
  rating: number | null;
  notes: string | null;
  rejected_reason: string | null;
  /** Migration 403 — structured screening outcome. Disqualification reuses
   *  rejected_reason rather than a second, parallel field. */
  screening_score: string | null;
  screening_passed: boolean | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 399 — the approval gate a job opening now optionally goes
 *  through before it exists: DRAFT -> SUBMITTED -> APPROVED -> OPEN (or
 *  REJECTED/CANCELLED/CLOSED along the way). */
export interface HrRequisitionsTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  department_id: string | null;
  designation_id: string | null;
  hiring_manager_id: string | null;
  openings_count: Generated<number>;
  employment_type: Generated<string>;
  location: string | null;
  description: string | null;
  requirements: string | null;
  salary_min: string | null;
  salary_max: string | null;
  salary_currency: string | null;
  priority: Generated<string>;
  reason: Generated<string>;
  replacement_for_id: string | null;
  status: Generated<string>;
  rejected_reason: string | null;
  created_by: string | null;
  submitted_at: Date | null;
  approved_by: string | null;
  approved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 400 — an approved headcount for one department/year, kept
 *  separate from current headcount and open vacancies (both computed live,
 *  never stored) so the three numbers can never be conflated. */
export interface HrHeadcountPlansTable {
  id: Generated<string>;
  tenant_id: string;
  department_id: string;
  fiscal_year: number;
  approved_headcount: Generated<number>;
  budget_amount: string | null;
  budget_currency: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 401 — a course catalogue any employee can browse. */
export interface HrTrainingCoursesTable {
  id: Generated<string>;
  tenant_id: string;
  title: string;
  description: string | null;
  category: string | null;
  provider: string | null;
  duration_hours: string | null;
  is_certification: Generated<boolean>;
  validity_months: number | null;
  active: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 401 — one person's enrollment in one course; certificate_expiry_date
 *  is stored at completion time, not recomputed later from the course. */
export interface HrTrainingEnrollmentsTable {
  id: Generated<string>;
  tenant_id: string;
  course_id: string;
  user_id: string;
  status: Generated<string>;
  enrolled_at: Generated<Date>;
  completed_at: Date | null;
  score: string | null;
  notes: string | null;
  certificate_expiry_date: string | null;
  certificate_document_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 399 — a real offer, not a candidate stage label: compensation,
 *  expiry, approval, and a simple version chain via supersedes_offer_id. */
export interface HrOffersTable {
  id: Generated<string>;
  tenant_id: string;
  application_id: string;
  position_title: string;
  compensation_amount: string | null;
  compensation_currency: string | null;
  compensation_period: Generated<string>;
  start_date: string | null;
  expiry_date: string | null;
  status: Generated<string>;
  revision: Generated<number>;
  supersedes_offer_id: string | null;
  /** Migration 403 — the real, signable offer letter this created in the
   *  platform's own eSign app when the offer was sent. Null until sent, or
   *  for an offer sent before this column existed. */
  sign_envelope_id: string | null;
  decline_reason: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  sent_at: Date | null;
  viewed_at: Date | null;
  responded_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface HrTimesheetApprovalsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  period_start: DateOnly;
  period_end: DateOnly;
  status: Generated<string>;
  total_worked_minutes: Generated<number>;
  session_count: Generated<number>;
  submitted_at: Generated<Date>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  note: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Return DATE columns as the 'YYYY-MM-DD' strings they are.
 *
 * By default node-postgres parses OID 1082 (date) into a JS Date at LOCAL
 * midnight. Serialising that to JSON gives an instant in UTC, so on this
 * server (UTC+3) a start_date stored as 2026-01-15 reaches the client as
 * "2026-01-14T21:00:00.000Z" — a day early to anything reading the date part.
 * Verified: stored 2026-01-15, API returned 2026-01-14T21:00:00.000Z.
 *
 * A DATE has no time and no timezone, so materialising it as an instant was
 * always lossy; there is no correct offset to apply. Handing back the literal
 * text is the only lossless answer, and it fixes every date column at once
 * rather than one query at a time — leave dates, holidays, effective dates,
 * compensation dates. TIMESTAMPTZ (1184) is untouched: those really are
 * instants and Date is right for them.
 */
pg.types.setTypeParser(1082, (value: string) => value);

/*
 * The declared types for DATE columns, matching what the parser above actually
 * returns.
 *
 * They used to say `Date`, which stopped being true the moment that parser was
 * registered — and a wrong declaration on a runtime type change is worse than
 * no declaration, because it silences the compiler at exactly the sites that
 * now break. It cost two runtime crashes to learn: `expiry.getTime is not a
 * function` in the ComplyOS job, and 39 `as Date` casts across the services
 * asserting the same thing the compiler could no longer check.
 *
 * ColumnType, not a plain `string`, because Kysely uses these for writes too:
 * reads come back as 'YYYY-MM-DD', while inserts and updates still accept a
 * Date or a string, since Postgres does. Narrowing the write side would have
 * broken every call site that passes `new Date(...)`.
 */
export type DateOnly = ColumnType<string, Date | string, Date | string>;
export type DateOnlyNull = ColumnType<string | null, Date | string | null, Date | string | null>;
/** DATE with a database default — absent on insert. */
export type DateOnlyGenerated = ColumnType<string, Date | string | undefined, Date | string>;

// Phase 4 cutover (RLS enforcement project): the app's real day-to-day
// connection is the restricted, non-superuser, non-BYPASSRLS `hudumika_app`
// role (db/migrations/241_rls_restricted_roles.sql) — not the superuser
// DATABASE_URL, which now exists only as db/migrate.ts's migration
// credential (CREATE POLICY/ALTER TABLE/CREATE ROLE/GRANT all require it).
// This is the change that makes every RLS policy in the database load-bearing:
// until this flipped, the superuser connection bypassed RLS unconditionally
// regardless of policy, exactly as CLAUDE.md's tenant_id-filter rule assumed.
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL_APP,
});
// node-postgres: an idle pooled client stays connected to its backend, so a
// dropped connection (network blip, Postgres restart) emits 'error' on the
// *pool*, not on any in-flight query. With no listener, Node treats that as
// an unhandled error and crashes the entire process — every tenant, not just
// whichever request happened to be using that client. Reproduced live during
// the production-readiness audit (HUD-0021): "Connection terminated
// unexpectedly" from `pg` took the whole API down with no request in flight
// to catch it. Logging and letting the pool recycle the client is what
// node-postgres's own docs recommend; the pool creates a fresh connection on
// the next checkout.
pool.on('error', (err) => {
  console.error('[db pool] unexpected error on an idle client — pool will reconnect on next use:', err);
});

export const db = new Kysely<Database>({
  dialect: new PostgresDialect({
    pool,
  }),
});

// Separate connection, separate Postgres role (hudumika_readonly, granted
// SELECT-only — see db/migrations/084_readonly_role.sql). Used exclusively
// by the Query Builder's raw-SQL mode: even if the application-layer
// statement/keyword checks in services/queryBuilder.service.ts were somehow
// bypassed, this connection cannot execute a write or DDL statement at all.
const readonlyPool = new pg.Pool({
  connectionString: env.DATABASE_URL_READONLY,
});
// See the `pool.on('error', …)` comment above (HUD-0021) — same reason, same fix.
readonlyPool.on('error', (err) => {
  console.error('[db readonlyPool] unexpected error on an idle client — pool will reconnect on next use:', err);
});

export const dbReadonly = new Kysely<Database>({
  dialect: new PostgresDialect({
    pool: readonlyPool,
  }),
});

// Separate connection, separate Postgres role (hudumika_platform, granted
// BYPASSRLS — see db/migrations/241_rls_restricted_roles.sql). A narrow,
// explicitly-audited exception for the small set of confirmed
// SUPER_ADMIN-gated / genuinely cross-tenant call sites (SuperAdmin
// console, tenant management & reports, platform settings, lens,
// reference data, the two pre-tenant lookups in middleware/auth.ts) that
// legitimately need to read/write across tenant boundaries. Never import
// this for anything handling ordinary tenant traffic — use `db` inside
// withTenant() instead, so RLS (once enforced) actually applies.
const platformPool = new pg.Pool({
  connectionString: env.DATABASE_URL_PLATFORM,
});
// See the `pool.on('error', …)` comment above (HUD-0021) — same reason, same fix.
platformPool.on('error', (err) => {
  console.error('[db platformPool] unexpected error on an idle client — pool will reconnect on next use:', err);
});

export const dbPlatform = new Kysely<Database>({
  dialect: new PostgresDialect({
    pool: platformPool,
  }),
});

/**
 * Execute a db transaction with tenant isolation RLS parameter set.
 * Row-level security relies on the current_setting('app.tenant_id') matching tenant_id.
 */
/** The transaction handle withTenant() hands its callback — several services
 *  (consultant-delegation, marketplace, enterprise-metrics) annotate that
 *  parameter with this name but it was never actually exported. */
export type TenantDb = Transaction<Database>;

export async function withTenant<T>(
  tenantId: string | null,
  callback: (trx: Transaction<Database>) => Promise<T>
): Promise<T> {
  return await db.transaction().execute(async (trx) => {
    // Same statement, no extra round trip: the tenant for RLS, and the
    // request id as application_name so pg_stat_activity and slow-query logs
    // name the request (lib/request-context.ts). Both end with the transaction.
    const requestId = currentRequestId();
    await sql`SELECT set_config('app.tenant_id', ${tenantId ?? ''}, true), set_config('application_name', ${requestId ? `hudumika ${requestId}` : 'hudumika'}, true)`.execute(trx);
    return await callback(trx);
  });
}

export interface CloudUploadSessionsTable {
  id: Generated<string>; tenant_id: string; user_id: string; drive_id: string; parent_id: string | null;
  filename: string; size: number; mime_type: Generated<string>; chunk_bytes: number; received: Generated<number[]>;
  entity_type: string | null; entity_id: string | null; fingerprint: string | null;
  status: Generated<'open' | 'completed' | 'failed' | 'cancelled'>; file_id: string | null;
  expires_at: Date; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface CloudFileInvitesTable {
  id: Generated<string>; tenant_id: string; file_id: string; email: string; token_hash: string; role: Generated<string>;
  message: string | null; invited_by: string | null; expires_at: Date; revoked_at: Date | null; last_opened_at: Date | null;
  open_count: Generated<number>; created_at: Generated<Date>;
}

// ── Communication Event Registry ────────────────────────────────────────────
export interface TenantEventConfigsTable {
  id: Generated<string>; tenant_id: string; event_key: string;
  is_enabled: Generated<boolean>; channel: string | null; template_key: string | null;
  locale: string | null; recipient_rules: Generated<any>; channels: string[] | null;
  updated_by: string | null; updated_at: Generated<Date>;
}
export interface CommEventsTable {
  event_key: string; application: string; name: string; description: string; category: string;
  trigger_type: string; available_channels: Generated<string[]>; default_channel: Generated<string>;
  available_variables: Generated<any>; sample_context: Generated<any>; recipient_resolvers: Generated<string[]>;
  default_template: string | null; priority: Generated<string>; is_required: Generated<boolean>;
  is_system: Generated<boolean>; created_at: Generated<Date>;
}
export interface CommDeliveryLogTable {
  id: Generated<string>; tenant_id: string; event_key: string;
  recipient_email: string; recipient_name: string | null; template_key: string | null;
  channel: Generated<string>; subject: string | null; status: Generated<string>;
  provider: string | null; provider_id: string | null; error_message: string | null;
  retry_count: Generated<number>; idempotency_key: string | null; context_ref: string | null;
  sent_at: Date | null; created_at: Generated<Date>; updated_at: Generated<Date>;
  recipient_type: Generated<'TO' | 'CC' | 'BCC'>; locale: Generated<string>;
  actor_id: string | null; record_type: string | null; record_id: string | null; outbox_id: string | null;
}
export interface CommDeliveryAttemptsTable {
  id: Generated<string>; tenant_id: string; delivery_id: string; attempt_number: number;
  status: string; provider: string | null; provider_id: string | null;
  error_message: string | null; attempted_at: Generated<Date>;
}
export interface CommNotificationPreferencesTable {
  id: Generated<string>; tenant_id: string; user_id: string; event_key: string;
  email_enabled: Generated<boolean>; in_app_enabled: Generated<boolean>;
  frequency: Generated<'immediate' | 'daily_digest' | 'weekly_digest' | 'never'>;
  locale: Generated<string>; updated_at: Generated<Date>;
}

// ── Marketplace Email Templates ───────────────────────────────────────────
export interface MarketplaceEmailTemplatesTable {
  id: Generated<string>; title: string; slug: string; description: Generated<string>;
  category: Generated<string>; application: string | null; event_key: string | null;
  tags: Generated<string[]>; subject: string; preheader: Generated<string>;
  body_html: string; body_plain: Generated<string>; available_vars: Generated<string[]>;
  locale: Generated<string>; version: Generated<string>; preview_url: string | null;
  is_featured: Generated<boolean>; is_hudumika_official: Generated<boolean>;
  author_tenant_id: string | null; author_name: Generated<string>;
  status: Generated<string>; review_notes: string | null;
  published_at: Date | null; downloads: Generated<number>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface TenantMarketplaceImportsTable {
  id: Generated<string>; tenant_id: string; marketplace_template_id: string;
  local_template_key: string; source_version: string;
  update_available: Generated<boolean>; imported_at: Generated<Date>;
}

// ── PII Protection System (Migrations 520–527) ───────────────────────────────
export interface PiiDataDomainsTable {
  id: string; label: string; description: string | null;
  default_sensitivity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  requires_special_role: string[] | null; break_glass_eligible: Generated<boolean>;
}
export interface PiiFieldRegistryTable {
  id: Generated<string>; table_name: string; column_name: string;
  data_domain: string; sensitivity_level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  pii_category: string; requires_purpose: Generated<boolean>;
  requires_explicit_consent: Generated<boolean>; retention_days: number | null;
  notes: string | null;
}
export interface PiiAccessLogTable {
  id: Generated<string>; tenant_id: string;
  accessor_id: string | null; accessor_type: Generated<'USER' | 'API_KEY' | 'AGENT' | 'SERVICE'>;
  accessor_ref: string | null; subject_id: string | null;
  subject_table: string; subject_record_id: string;
  fields_accessed: string[]; data_domain: string; sensitivity_level: string;
  purpose: string | null; route: string | null; ip: string | null;
  user_agent: string | null; created_at: Generated<Date>;
}
export interface DataSubjectRequestsTable {
  id: Generated<string>; tenant_id: string; requester_id: string | null;
  requester_email: string; request_type: 'ACCESS' | 'ERASURE' | 'PORTABILITY' | 'RECTIFICATION' | 'RESTRICTION' | 'OBJECTION';
  status: Generated<'PENDING' | 'IN_REVIEW' | 'PROCESSING' | 'COMPLETED' | 'REJECTED' | 'PARTIALLY_COMPLETED' | 'CANCELLED'>;
  details: Generated<Record<string, unknown>>; identity_verified: Generated<boolean>;
  result_file_key: string | null; rejection_reason: string | null;
  created_at: Generated<Date>; due_at: Generated<Date>;
  processed_at: Date | null; processed_by: string | null;
}
export interface DsrProcessingLogTable {
  id: Generated<string>; request_id: string;
  step: string; actor_id: string | null; notes: string | null;
  metadata: Generated<Record<string, unknown>>; created_at: Generated<Date>;
}
export interface ProcessingActivitiesTable {
  id: Generated<string>; tenant_id: string; name: string; purpose: string;
  lawful_basis: 'CONSENT' | 'CONTRACT' | 'LEGAL_OBLIGATION' | 'VITAL_INTERESTS' | 'PUBLIC_TASK' | 'LEGITIMATE_INTERESTS';
  data_categories: Generated<string[]>; data_domains: Generated<string[]>;
  recipients: Generated<string[]>; retention_days: number | null;
  is_automated: Generated<boolean>; dpia_required: Generated<boolean>;
  dpia_completed_at: Date | null; is_active: Generated<boolean>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface ConsentRecordsTable {
  id: Generated<string>; tenant_id: string; user_id: string; activity_id: string;
  status: Generated<'ACTIVE' | 'WITHDRAWN' | 'EXPIRED'>;
  granted_at: Generated<Date>; withdrawn_at: Date | null; withdrawal_reason: string | null;
  evidence: Generated<Record<string, unknown>>; version: Generated<number>;
}
export interface DataRetentionPoliciesTable {
  id: Generated<string>; tenant_id: string | null; table_name: string;
  data_domain: string; retention_days: number;
  action_on_expiry: 'ANONYMISE' | 'PSEUDONYMISE' | 'DELETE' | 'ARCHIVE';
  legal_hold: Generated<boolean>; target_columns: Generated<string[]>;
  last_run_at: Date | null; is_active: Generated<boolean>; created_at: Generated<Date>;
}
export interface AppPrivacyManifestsTable {
  id: Generated<string>; client_id: string; version: Generated<number>;
  data_access: Generated<string[]>; purposes: Generated<string[]>;
  external_processing: Generated<boolean>; ai_processing: Generated<boolean>;
  retention_days: number | null; subprocessors: Generated<unknown[]>;
  deletion_supported: Generated<boolean>; privacy_policy_url: string | null;
  published_at: Date | null; is_current: Generated<boolean>; created_at: Generated<Date>;
}
export interface OauthResourceScopesTable {
  scope: string; resource: string; operation: string;
  sensitivity_level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; data_domain: string;
  description: string | null; requires_tenant_approval: Generated<boolean>;
  requires_hudumika_verification: Generated<boolean>; is_active: Generated<boolean>;
}

// ── Container Intelligence (Migration 551) ───────────────────────────────────
export interface TrackedContainersTable {
  id: Generated<string>;
  tenant_id: string;
  container_number: string;
  iso_code: Generated<string>;
  size_type: Generated<string>;
  ownership: Generated<string>;
  condition: Generated<string>;
  carrier_name: string | null;
  carrier_code: string | null;
  color_hex: string | null;
  lifecycle_stage: Generated<string>;
  shipment_id: string | null;
  customer_id: string | null;
  dimensions: Generated<Record<string, unknown>>;
  compliance: Generated<Record<string, unknown>>;
  current_depot: Generated<Record<string, unknown>>;
  classification: Generated<Record<string, unknown>>;
  cargo_breakdown: Generated<Record<string, unknown>>;
  notes: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  updated_by: string | null;
}

export interface ContainerSurveyReportsTable {
  id: Generated<string>;
  tenant_id: string;
  container_id: string;
  grade: Generated<string>;
  rating_label: string | null;
  survey_date: Generated<Date>;
  surveyor_name: string | null;
  surveyor_notes: string | null;
  photos: Generated<unknown[]>;
  created_at: Generated<Date>;
}

export interface ContainerRepairsTable {
  id: Generated<string>;
  tenant_id: string;
  container_id: string;
  description: string;
  repair_type: Generated<string>;
  repair_date: Generated<Date>;
  resolved: Generated<boolean>;
  resolved_at: Date | null;
  created_at: Generated<Date>;
}

export interface ContainerStageHistoryTable {
  id: Generated<string>;
  tenant_id: string;
  container_id: string;
  stage: string;
  location: string | null;
  notes: string | null;
  recorded_by: string | null;
  recorded_at: Generated<Date>;
}

export interface FinanceAccountingOutboxTable {
 id: Generated<string>; tenant_id: string; provider: 'QUICKBOOKS' | 'XERO'; provider_org_id: string;
 entity_type: 'INVOICE' | 'BILL' | 'INVOICE_PAYMENT' | 'BILL_PAYMENT'; entity_id: string;
 status: Generated<'PENDING' | 'RUNNING' | 'SUCCESS' | 'RETRY' | 'RECONCILE' | 'FAILED'>;
 attempts: Generated<number>; next_attempt_at: Generated<Date>; last_error: string | null;
 created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface PartsStockMovementsTable extends Omit<PartStockMovement, 'id' | 'created_at'> {
  id: Generated<string>; created_at: Generated<Date>;
}

// ─── Travel Workspace (Migration 612) ──────────────────────────────
export interface TravelTripsTable {
  id: Generated<string>; tenant_id: string; created_by: string;
  title: string; destination: string; country_code: string | null; cover_image: string | null;
  start_date: string | null; end_date: string | null;
  status: Generated<'planning' | 'upcoming' | 'active' | 'completed' | 'cancelled'>;
  budget_amount: Generated<number>; budget_currency: Generated<string>;
  notes: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface TravelItineraryItemsTable {
  id: Generated<string>; tenant_id: string; trip_id: string;
  day_number: Generated<number>; sort_order: Generated<number>;
  item_type: Generated<'flight' | 'hotel' | 'transport' | 'activity' | 'restaurant' | 'meeting' | 'other'>;
  title: string; description: string | null; location: string | null;
  start_time: Date | null; end_time: Date | null; confirmation: string | null;
  cost: number | null; currency: string | null;
  status: Generated<'planned' | 'confirmed' | 'cancelled'>;
  metadata: Generated<Record<string, unknown>>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface TravelBookingsTable {
  id: Generated<string>; tenant_id: string; trip_id: string | null; created_by: string;
  booking_type: Generated<'flight' | 'hotel' | 'car' | 'train' | 'bus' | 'ferry' | 'tour' | 'insurance' | 'other'>;
  provider: string | null; reference: string | null; title: string;
  status: Generated<'pending' | 'confirmed' | 'cancelled' | 'completed'>;
  start_date: Date | null; end_date: Date | null;
  cost: number | null; currency: string | null;
  passengers: Generated<unknown[]>; details: Generated<Record<string, unknown>>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

export interface TravelExpensesTable {
  id: Generated<string>; tenant_id: string; trip_id: string | null; created_by: string;
  category: Generated<'flights' | 'accommodation' | 'transport' | 'food' | 'activities' | 'insurance' | 'shopping' | 'other'>;
  description: string; amount: number; currency: Generated<string>;
  expense_date: Generated<string>; receipt_file_id: string | null;
  reimbursable: Generated<boolean>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}

// ── Renewal Finance Tables (Migration 651) ─────────────────────────────────

export interface ComplyRenewalCostLinesTable {
  id: Generated<string>;
  tenant_id: string;
  cycle_id: string;
  cert_id: string | null;
  entity_id: string | null;
  site_id: string | null;
  category: string;
  description: string;
  payee_type: string | null;
  payee_name: string | null;
  currency: Generated<string>;
  quantity: Generated<string>;
  unit_price: Generated<string>;
  tax_amount: Generated<string>;
  total_amount: Generated<string>;
  due_date: string | null;
  source_type: string | null;
  source_ref: string | null;
  assessment_date: string | null;
  assessment_version: Generated<number>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ComplyRenewalBudgetsTable {
  id: Generated<string>;
  tenant_id: string;
  cycle_id: string;
  version: Generated<number>;
  currency: Generated<string>;
  approved_amount: string;
  allocated_lines: Generated<string>;
  reason: string | null;
  status: Generated<string>;
  requested_by: string | null;
  requested_at: Generated<Date>;
  approved_by: string | null;
  approved_at: Date | null;
  rejection_reason: string | null;
  metadata: Generated<string>;
  created_at: Generated<Date>;
}

export interface ComplyRenewalAllocationsTable {
  id: Generated<string>;
  tenant_id: string;
  cost_line_id: string;
  cycle_id: string;
  allocation_type: string;
  finance_record_type: string;
  finance_record_id: string;
  currency: Generated<string>;
  amount: string;
  allocation_date: Generated<string>;
  reconciled: Generated<boolean>;
  reconciled_by: string | null;
  reconciled_at: Date | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface ComplyRenewalForecastsTable {
  id: Generated<string>;
  tenant_id: string;
  snapshot_date: Generated<string>;
  currency: Generated<string>;
  forecast_30d: Generated<string>;
  forecast_90d: Generated<string>;
  forecast_365d: Generated<string>;
  net_paid_ytd: Generated<string>;
  open_commitments: Generated<string>;
  approved_budget: Generated<string>;
  unpriced_count: Generated<number>;
  coverage_pct: string | null;
  rule_version: string | null;
  computed_by: Generated<string>;
  metadata: Generated<string>;
  created_at: Generated<Date>;
}

export interface ComplyRenewalAuditTable {
  id: Generated<string>;
  tenant_id: string;
  cycle_id: string | null;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  previous_value: string | null;
  new_value: string | null;
  reason: string | null;
  created_at: Generated<Date>;
}

export interface ZentraAuditEventsTable {
  id: Generated<string>;
  tenant_id: string;
  app_id: string;
  event_name: string;
  actor_id: string;
  actor_role: string | null;
  actor_name: string | null;
  actor_ip: string | null;
  actor_user_agent: string | null;
  resource_type: string;
  resource_id: string;
  action: string;
  outcome: 'success' | 'denied' | 'failure';
  correlation_id: string | null;
  schema_version: Generated<string>;
  safe_summary: string | null;
  safe_metadata: Generated<Record<string, unknown> | string>;
  created_at: Generated<Date>;
}

export interface ZentraEventOutboxTable {
  id: Generated<string>;
  tenant_id: string;
  app_id: string;
  event_name: string;
  payload: Record<string, unknown> | string;
  status: Generated<'pending' | 'processing' | 'completed' | 'failed'>;
  retry_count: Generated<number>;
  max_retries: Generated<number>;
  last_error: string | null;
  idempotency_key: string | null;
  scheduled_at: Generated<Date>;
  processed_at: Date | null;
  created_at: Generated<Date>;
}

export interface ZentraRiskRulesTable {
  id: Generated<string>;
  tenant_id: string;
  code: string;
  name: string;
  description: string;
  category: 'access_control' | 'data_exfiltration' | 'financial' | 'privilege' | 'operational' | 'telemetry';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  enabled: Generated<boolean>;
  parameters: Generated<Record<string, unknown> | string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ZentraRiskSignalsTable {
  id: Generated<string>;
  tenant_id: string;
  app_id: string;
  rule_id: string | null;
  rule_code: string;
  title: string;
  description: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: Generated<'NEW' | 'TRIAGED' | 'CASE_OPEN' | 'RESOLVED' | 'FALSE_POSITIVE'>;
  actor_id: string | null;
  actor_name: string | null;
  resource_type: string | null;
  resource_id: string | null;
  evidence_event_ids: Generated<string[] | string>;
  evidence_summary: string | null;
  resolution_notes: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  case_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ZentraInvestigationCasesTable {
  id: Generated<string>;
  tenant_id: string;
  case_number: string;
  title: string;
  summary: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: Generated<'OPEN' | 'INVESTIGATING' | 'REMEDIATION' | 'CLOSED'>;
  assigned_to_user_id: string | null;
  assigned_to_name: string | null;
  lead_signal_id: string | null;
  evidence_event_ids: Generated<string[] | string>;
  internal_notes: Generated<unknown[] | string>;
  timeline: Generated<unknown[] | string>;
  resolution: string | null;
  resolution_outcome: string | null;
  closed_by: string | null;
  closed_at: Date | null;
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ZentraPoliciesTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  resource_type: string;
  action: string;
  subject_type: 'role' | 'user' | 'team' | 'service';
  subject_id: string;
  effect: 'allow' | 'deny';
  condition_type: 'always' | 'owner_only' | 'assigned_only' | 'team_only' | 'classification_le' | 'amount_lt';
  condition_value: Generated<Record<string, unknown> | string>;
  enabled: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ZentraSettingsTable {
  id: Generated<string>;
  tenant_id: string;
  retention_days: Generated<number>;
  alert_email: string | null;
  alert_min_severity: Generated<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>;
  telemetry_monitoring_enabled: Generated<boolean>;
  monitored_apps: Generated<string[] | string>;
  dormant_threshold_hours: Generated<number>;
  updated_at: Generated<Date>;
  /** Migration 767: purge does nothing while on. */
  legal_hold: Generated<boolean>;
  /** Migration 767: a shorter retention period waiting out its 30-day delay. */
  retention_pending_days: number | null;
  retention_pending_at: Date | null;
}

export interface ZentraPlatformAuditTable {
  id: Generated<string>;
  actor_user_id: string | null;
  actor_name: string;
  actor_email: string;
  action: string;
  target_tenant_id: string | null;
  target_tenant_name: string | null;
  target_resource_type: string | null;
  target_resource_id: string | null;
  reason: string | null;
  ip_address: string | null;
  metadata: Generated<Record<string, unknown> | string>;
  created_at: Generated<Date>;
}

/** Zentra (765): append-only, hash-chained record of an investigation case. */
export interface ZentraCaseEventsTable {
  id: Generated<string>; tenant_id: string; case_id: string;
  kind: 'created' | 'note' | 'status' | 'assignment' | 'severity' | 'evidence_added' | 'resolved';
  actor_id: string | null; actor_name: string; body: string | null;
  data: Generated<Record<string, unknown>>; prev_hash: string | null; hash: string;
  created_at: Generated<Date>;
}

// ── ComplyOS Governance (migration 930) ─────────────────────────────────────
export interface GovApproverStep {
  label: string;
  roles?: string[];
  permission?: string | null;
  user_ids?: string[];
  count: number;
  /** 'group' = the approver's authority must be group-wide (central sign-off). */
  scope?: 'entity' | 'group';
}
export interface GovProcessRequirement {
  tender?: { min_quotes?: number; lowest_or_reason?: boolean; respect_deadline?: boolean };
  split_window_days?: number;
  require_request_approval?: boolean;
}
export interface GovAuthorityRulesTable {
  id: Generated<string>; tenant_id: string; rule_code: string; version: Generated<number>; name: string;
  decision_type: string; scope_entity_id: string | null; include_children: Generated<boolean>;
  department_id: string | null; min_amount: string | number | null; max_amount: string | number | null;
  currency: Generated<string>; approvers: Generated<GovApproverStep[]>; distinct_people: Generated<boolean>;
  reserved: Generated<boolean>; process: Generated<GovProcessRequirement>; notes: string | null;
  status: Generated<'draft' | 'pending_approval' | 'active' | 'retired'>;
  effective_from: string | Date | null; effective_to: string | Date | null;
  created_by: string | null; activated_by: string | null; activated_at: Date | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export type GovConformance = 'followed' | 'deviated' | 'pending' | 'unverified' | 'not_governed';
export type GovDecisionStatus = 'pending' | 'approved' | 'rejected' | 'executed' | 'cancelled';
export interface GovDecisionsTable {
  id: Generated<string>; tenant_id: string; decision_number: string; decision_type: string;
  source_app: string; source_type: string; source_id: string; source_ref: string | null;
  entity_id: string | null; site_id: string | null; department_id: string | null;
  title: string; description: string | null; justification: string | null;
  amount: string | number | null; currency: string | null;
  counterparty_type: string | null; counterparty_id: string | null; counterparty_name: string | null;
  requester_id: string | null; rule_id: string | null; rule_code: string | null; rule_version: number | null;
  status: Generated<GovDecisionStatus>; conformance: Generated<GovConformance>;
  facts: Generated<Record<string, unknown>>; attachments: Generated<unknown[]>; reconstructed: Generated<boolean>;
  requested_at: Generated<Date>; decided_at: Date | null; executed_at: Date | null; evaluated_at: Date | null;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface GovDecisionApprovalsTable {
  id: Generated<string>; tenant_id: string; decision_id: string; user_id: string | null; user_name: string | null;
  role_at_time: string | null; step_label: string | null; decision: 'approved' | 'rejected' | 'executed';
  comment: string | null; source: Generated<string>; decided_at: Generated<Date>; created_at: Generated<Date>;
}
export type GovSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export interface GovDeviationsTable {
  id: Generated<string>; tenant_id: string; decision_id: string; code: string; severity: GovSeverity;
  summary: string; detail: Generated<Record<string, unknown>>;
  status: Generated<'open' | 'explained' | 'accepted_exception' | 'false_positive' | 'remediated'>;
  resolution: string | null; exception_expires_at: string | Date | null;
  resolved_by: string | null; resolved_at: Date | null; signal_raised: Generated<boolean>;
  created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface GovPolicyChangesTable {
  id: Generated<string>; tenant_id: string; area: string; key: string; entity_id: string | null;
  before_value: unknown; after_value: unknown; changed_by: string | null; changed_by_name: string | null;
  approval_decision_id: string | null; created_at: Generated<Date>;
}

// ── Pulse (migrations 771–772) ──────────────────────────────────────────────
export type PulseSource = 'contacts' | 'leads' | 'customers';
export type PulseChannel = 'email' | 'sms' | 'whatsapp';
export interface PulseSegmentsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  source: PulseSource;
  match_type: Generated<'all' | 'any'>;
  rules: Generated<any>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseConsentsTable {
  id: Generated<string>;
  tenant_id: string;
  channel: PulseChannel;
  address: string;
  status: 'subscribed' | 'unsubscribed' | 'bounced' | 'complained';
  source: string;
  evidence: Generated<any>;
  changed_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseCampaignsTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  channel: PulseChannel;
  status: Generated<'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed'>;
  segment_id: string | null;
  subject: string | null;
  preheader: string | null;
  from_name: string | null;
  reply_to: string | null;
  body_html: string | null;
  body_text: string | null;
  whatsapp_template: any | null;
  ab_test: any | null;
  utm_campaign: string | null;
  scheduled_at: Date | null;
  started_at: Date | null;
  sent_at: Date | null;
  total_recipients: Generated<number>;
  last_error: string | null;
  /** Migration 773 — set on the hidden campaign behind a journey message step. */
  journey_id: string | null;
  journey_step_id: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseSendsTable {
  id: Generated<string>;
  tenant_id: string;
  campaign_id: string;
  variant: string | null;
  source: string;
  source_id: string | null;
  recipient_name: string | null;
  address: string;
  token: string;
  short_code: string;
  status: Generated<'queued' | 'held' | 'sent' | 'failed' | 'skipped'>;
  skip_reason: string | null;
  outbox_id: string | null;
  error: string | null;
  sent_at: Date | null;
  opened_at: Date | null;
  open_count: Generated<number>;
  clicked_at: Date | null;
  click_count: Generated<number>;
  unsubscribed_at: Date | null;
  bounced_at: Date | null;
  /** Migration 773 — the journey enrollment this send belongs to. */
  enrollment_id: string | null;
  created_at: Generated<Date>;
}
export interface PulseLinksTable {
  id: Generated<string>;
  tenant_id: string;
  campaign_id: string;
  position: number;
  url: string;
  click_count: Generated<number>;
}
export interface PulseEventsTable {
  id: Generated<string>;
  tenant_id: string;
  campaign_id: string;
  send_id: string;
  type: 'open' | 'click' | 'unsubscribe' | 'bounce' | 'complaint';
  link_id: string | null;
  ip_hash: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}
export interface PulseJourneysTable {
  id: Generated<string>;
  tenant_id: string;
  name: string;
  description: string | null;
  status: Generated<'draft' | 'active' | 'paused' | 'archived'>;
  source: PulseSource;
  trigger: any;
  steps: Generated<any>;
  goal: any | null;
  reentry: Generated<'never' | 'after_exit'>;
  quiet_hours: any | null;
  version: Generated<number>;
  published_at: Date | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseJourneyEnrollmentsTable {
  id: Generated<string>;
  tenant_id: string;
  journey_id: string;
  source: string;
  source_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  status: Generated<'active' | 'completed' | 'exited' | 'failed' | 'excluded'>;
  step_index: Generated<number>;
  next_run_at: Generated<Date>;
  exit_reason: string | null;
  entered_at: Generated<Date>;
  finished_at: Date | null;
}
export interface PulseJourneyStepRunsTable {
  id: Generated<string>;
  tenant_id: string;
  journey_id: string;
  enrollment_id: string;
  step_id: string;
  step_type: string;
  status: 'done' | 'skipped' | 'failed';
  detail: Generated<any>;
  ran_at: Generated<Date>;
}
export interface PulseFormSettingsTable {
  id: Generated<string>;
  tenant_id: string;
  form_id: string;
  enabled: Generated<boolean>;
  create_lead: Generated<boolean>;
  email_field: string | null;
  name_field: string | null;
  phone_field: string | null;
  company_field: string | null;
  consent_field: string | null;
  consent_value: string | null;
  updated_by: string | null;
  updated_at: Generated<Date>;
}
export interface PulseTouchpointsTable {
  id: Generated<string>;
  tenant_id: string;
  person_key: string;
  channel: 'email' | 'sms' | 'whatsapp' | 'form';
  campaign_id: string | null;
  form_id: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  occurred_at: Generated<Date>;
}
export interface PulseConversionsTable {
  id: Generated<string>;
  tenant_id: string;
  kind: 'lead' | 'deal_won' | 'payment';
  entity_id: string;
  person_key: string | null;
  value: Generated<string>;
  first_touch_id: string | null;
  last_touch_id: string | null;
  occurred_at: Generated<Date>;
  event_id: Generated<string>;
}
export type PulseNetwork = 'facebook' | 'instagram' | 'linkedin' | 'x';
export interface PulseSocialAccountsTable {
  id: Generated<string>;
  tenant_id: string;
  network: PulseNetwork;
  external_id: string;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  access_token: string;
  refresh_token: string | null;
  token_expires_at: Date | null;
  status: Generated<'connected' | 'expired' | 'disconnected'>;
  last_error: string | null;
  connected_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseSocialPostsTable {
  id: Generated<string>;
  tenant_id: string;
  status: Generated<'draft' | 'scheduled' | 'publishing' | 'published' | 'partly_published' | 'failed' | 'cancelled'>;
  body: Generated<string>;
  link_url: string | null;
  image_url: string | null;
  scheduled_at: Date | null;
  published_at: Date | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface PulseSocialPostTargetsTable {
  id: Generated<string>;
  tenant_id: string;
  post_id: string;
  account_id: string;
  body_override: string | null;
  status: Generated<'pending' | 'published' | 'failed'>;
  external_post_id: string | null;
  external_url: string | null;
  error: string | null;
  published_at: Date | null;
  metrics: any | null;
  metrics_at: Date | null;
}
export interface PulseAdAccountsTable {
  id: Generated<string>; tenant_id: string; network: 'google' | 'meta'; external_id: string; name: string; currency: string | null;
  access_token: string; refresh_token: string | null; token_expires_at: Date | null;
  status: Generated<'connected' | 'expired' | 'disconnected'>; last_error: string | null; synced_at: Date | null;
  connected_by: string | null; created_at: Generated<Date>; updated_at: Generated<Date>;
}
export interface PulseAdCampaignsTable {
  id: Generated<string>; tenant_id: string; account_id: string; external_id: string; name: string; status: string;
  daily_budget: string | null; budget_ref: string | null; objective: string | null; synced_at: Generated<Date>;
}
export interface PulseAdMetricsDailyTable {
  id: Generated<string>; tenant_id: string; campaign_id: string; day: string;
  impressions: Generated<string>; clicks: Generated<string>; spend: Generated<string>; conversions: Generated<string>;
}
export interface PulseAdAudiencesTable {
  id: Generated<string>; tenant_id: string; account_id: string; segment_id: string | null; external_id: string | null; name: string;
  uploaded: Generated<number>; status: Generated<'pending' | 'synced' | 'failed'>; last_error: string | null; synced_at: Date | null;
  created_by: string | null; created_at: Generated<Date>;
}
export interface PulseTargetAccountsTable {
  id: Generated<string>; tenant_id: string; customer_id: string; tier: Generated<number>; owner_id: string | null; notes: string | null;
  score: Generated<number>; score_detail: Generated<any>; scored_at: Date | null; hot_since: Date | null;
  created_by: string | null; created_at: Generated<Date>;
}

// ── Axis worker assignments (migration 911) ─────────────────────────────────
export interface HrAssignmentsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  worker_type: Generated<'EMPLOYEE' | 'CONTRACTOR' | 'CASUAL' | 'INTERN'>;
  is_primary: Generated<boolean>;
  legal_entity_id: string | null;
  location_id: string | null;
  department_id: string | null;
  designation_id: string | null;
  manager_id: string | null;
  job_title: string | null;
  fte: Generated<string>;
  start_date: string;
  end_date: string | null;
  start_reason: 'HIRE' | 'TRANSFER' | 'PROMOTION' | 'REHIRE' | 'ADDITIONAL' | 'CORRECTION' | 'BACKFILL';
  end_reason: 'TRANSFER' | 'PROMOTION' | 'RESIGNATION' | 'TERMINATION' | 'END_OF_CONTRACT' | 'RETIREMENT' | 'DEATH' | 'REDUNDANCY' | 'OTHER' | null;
  status: Generated<'PENDING' | 'ACTIVE' | 'VOIDED'>;
  notes: string | null;
  corrects_id: string | null;
  void_reason: string | null;
  voided_by: string | null;
  voided_at: Date | null;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Migration 912: append-only record of every change to recorded time. */
export interface HrTimeCorrectionsTable {
  id: Generated<string>;
  tenant_id: string;
  user_id: string;
  work_date: string;
  record_type: 'SESSION' | 'ATTENDANCE';
  record_id: string;
  before_values: unknown;
  after_values: unknown;
  reason: string;
  corrected_by: string;
  corrected_at: Generated<Date>;
  payroll_run_id: string | null;
  payroll_run_status: string | null;
  review_status: Generated<'NOT_NEEDED' | 'PENDING' | 'REVIEWED'>;
  review_outcome: 'NO_PAY_CHANGE' | 'ADJUST_NEXT_RUN' | null;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
}
