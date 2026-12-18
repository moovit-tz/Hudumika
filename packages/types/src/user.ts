// ─── Hudumika User & Auth Types ───────────────────────────────

// ── Hudumika App IDs ─────────────────────────────────────────

export type AppId =
  | 'clearos'    // Customs Clearance & Freight
  | 'finops'     // Finance & Accounts
  | 'complyos'   // Compliance
  | 'bliss'      // Support & Helpdesk
  | 'nexushr'      // People & HR
  | 'onesite'    // Web & CMS
  | 'onsite'     // Hosting, domains, DNS & cloud infrastructure. Distinct from
                 // 'onesite' above despite the one-letter difference: that is
                 // the CMS (/cms, CMSShell, cms.routes.ts). OnsiteShell shipped
                 // declaring appId="onesite", so both apps resolved to one
                 // identity — same colour, same label, same entitlement — and
                 // Onsite appeared in neither the launcher nor the hub.
  | 'ondi'       // Identity & Access
  | 'tracking'   // Vehicle GPS & Geospatial Tracking
  | 'cloud'      // File Storage
  | 'ai'         // AI Assistant
  | 'workspace'  // Tenant Admin & Settings
  | 'admin'      // Platform Super Admin Console
  | 'email'      // Hudumika Email
  | 'crm'        // Customers & Leads
  | 'contacts'   // Google Contacts Clone
  | 'store'      // Hudumika Marketplace — add-ons & plugins
  | 'calendar'   // Calendar — free app
  | 'tasks'      // Tasks / To-do — free app
  | 'demurrage'    // Container demurrage tariffs & tracking (split out of ClearOS)
  | 'cargotracker' // AWB/BL shipment tracking (split out of ClearOS)
  | 'seal'         // Bonded / customs-controlled warehouse + standard inventory (merged)
  | 'studio'       // Workflow Studio — the platform's automation control plane
  | 'hudubi'       // Data Layer & AI Analytics Engine
  | 'petti'        // Tenant petty-cash wallet — deposits, request/approve/disburse withdrawals
  | 'pos'          // Point of Sale — register checkout, shifts, standalone entry (migration 709), reuses FinancePos.tsx
  | 'notes'        // Google Keep style notes app — free app
  | 'sign'         // eSign — DocuSign/Google eSign style electronic signature platform
  | 'sms'          // Bulk/transactional SMS — quick send, groups, templates, campaigns
  | 'projects'   // Enterprise project management app: boards, milestones, Gantt, timesheets, contracts
  | 'developer'  // Hudumika Developer Platform — API Gateway, Credentials, Metering, Marketplace
  | 'travel'     // Travel workspace — trip planning, itineraries, bookings, expenses
  | 'tuma'       // Tuma — parcel logistics: booking, dispatch, delivery, tracking, agents, floats
  | 'lexcore'    // LexCore — ERP for law firms: matters, time/billing, trust accounts, conflicts
  | 'ngao'       // Ngao — PDPC privacy/data-protection compliance: assessments, registers, incidents
  | 'gulax'     // Gulax — automotive workshop: vehicle records, job cards, estimates, labour, parts
  | 'zentra'     // Zentra — Trust, Risk, Audit & Compliance platform
  | 'pulse'      // Pulse — marketing: segments, campaigns, journeys, social, ads, attribution
  | 'lens';        // Internal developer record — SuperAdmin only, never customer-facing

export const ALL_APP_IDS: AppId[] = [
  'clearos', 'finops', 'complyos', 'bliss',
  'nexushr', 'onesite', 'onsite', 'ondi', 'tracking', 'cloud', 'workspace', 'admin', 'email', 'crm', 'contacts', 'store',
  'calendar', 'tasks', 'notes', 'sign', 'sms',
  'demurrage', 'cargotracker', 'seal', 'studio', 'hudubi', 'petti', 'pos', 'projects', 'developer', 'travel',
  'tuma', 'lexcore', 'ngao', 'gulax', 'zentra', 'pulse',
  // Internal tooling. Present so the app shell and design system can resolve it
  // like any other app; the launcher filters it out for non-SuperAdmins and
  // both its route and its endpoints require that role.
  'lens',
];

// ── Roles ────────────────────────────────────────────────────
export type UserRole =
  | 'SUPER_ADMIN'    // Platform operator — all tenants
  | 'ADMIN'          // Clearing company director — own tenant
  | 'MANAGER'        // Operations manager — all cases, finance oversight
  | 'FINANCE'        // Finance officer — financial data, approvals
  | 'SALES'          // Sales officer — leads, quotations, customers
  | 'SENIOR'         // Senior clearing officer — all cases, limited metrics
  | 'JUNIOR'         // Junior clearing officer — assigned cases, escalates up
  | 'CUSTOMER'       // Customer portal — own consignments only, one tenant
  | 'ORG'            // Organization portal — same real-world company tracked
                      // across every tenant that has linked a customer record
                      // to it. Structurally different from CUSTOMER: no
                      // tenant_id claim at all: see customer-identity vs
                      // organizations.routes.ts. Locked to an explicit route
                      // allowlist in middleware/auth.ts, not free to browse
                      // the rest of the API the way other roles are.
  | 'GUEST'          // An external, no-account meeting guest (Bliss "join
                      // like Zoom/Meet/Teams", calls.routes.ts's
                      // calls-public routes). Never a real users row — the
                      // token is minted straight off a name typed into a
                      // public join form. Blocked outright by
                      // middleware/auth.ts's authenticate() (via the JWT's
                      // typ:'guest' claim, checked before role is ever
                      // read) from every ordinary API route; the ONLY thing
                      // it's valid for is the /v1/calls/signal WebSocket,
                      // and even there it's scoped to the one meeting it
                      // was issued for. Unlike ORG, not given any allowlist
                      // at all — it has zero legitimate REST surface.
  // Legacy aliases kept for backward compatibility
  | 'TENANT_ADMIN'   // @deprecated — treated as ADMIN
  | 'OFFICER';       // @deprecated — treated as JUNIOR

export const INTERNAL_ROLES: UserRole[] = [
  'SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR',
];

export const ALL_ROLES: UserRole[] = [
  'SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'CUSTOMER',
];

// ── User ─────────────────────────────────────────────────────

export type LockscreenBgMode = 'landscape' | 'aurora' | 'image' | 'slider' | 'video';
export type LockscreenWeatherEffect = 'auto' | 'none' | 'rain' | 'mist' | 'snow' | 'sunbeams' | 'stars';
export type LockscreenWidgetId = 'clock' | 'weather' | 'calendar' | 'events' | 'milestones';

export interface LockscreenWidgetBox {
  /** Left position in % of viewport/stage width (0..95) */
  x: number;
  /** Top position in % of viewport/stage height (0..92) */
  y: number;
  /** Width in % of viewport/stage width */
  w: number;
  /** Height in % of viewport/stage height */
  h: number;
}

export interface LockscreenWidgetsConfig {
  clock?: boolean;
  weather?: boolean;
  calendar?: boolean;
  holidays?: boolean;
  events?: boolean;
  milestones?: boolean;
}

export interface LockscreenCustomMilestone {
  title?: string;
  date?: string; // YYYY-MM-DD
}

export interface LockscreenWidgetSettings {
  clock_24h?: boolean;
  clock_seconds?: boolean;
  clock_show_location?: boolean;
  clock_label?: string;
  weather_unit?: 'C' | 'F';
  weather_city_override?: string;
  weather_detailed?: boolean;
  calendar_monday_first?: boolean;
  custom_event?: {
    title?: string;
    date?: string; // YYYY-MM-DD
  };
}

export interface LockscreenConfig {
  bg_mode?: LockscreenBgMode;
  image_url?: string;
  slider_images?: string[];
  slider_interval_sec?: number;
  video_url?: string;
  water_ripples?: boolean;
  weather_effect?: LockscreenWeatherEffect;
  widgets?: LockscreenWidgetsConfig;
  widget_order?: LockscreenWidgetId[];
  widget_layouts?: Partial<Record<LockscreenWidgetId, LockscreenWidgetBox>>;
  widget_settings?: LockscreenWidgetSettings;
  custom_milestone?: LockscreenCustomMilestone;
}

// Optional self-service profile fields with no dedicated columns — stored as
// one JSONB blob on users.profile rather than one column each, since none of
// these are ever filtered/joined on.
export interface UserProfileFields {
  bio?: string;
  job_title?: string;
  city?: string;
  country?: string;
  timezone?: string;
  language?: string;
  website?: string;
  cover_url?: string;
  cover_position?: { x: number; y: number }; // background-position percentages, drag-to-reposition
  landing_style?: 'advanced' | 'basic'; // overrides the tenant's default at Settings > Landing Experience
  hide_presence?: boolean; // opt out of the online/clocked-in status dot being shown to colleagues (Profile > Personal Info > Privacy)
  timesheet_exempt?: boolean; // HR-admin-set (NexusHR > Staff > this person) — hides the clock-in prompt everywhere for someone genuinely not measured by a timesheet
  lockscreen?: LockscreenConfig;

  // HR/Staff Fields
  employee_code?: string;
  department?: string;
  reports_to?: string;
  employment_type?: string;
  address?: string;
  gender?: string;
  date_of_birth?: string;
  biometric_id?: string;
}

export interface User {
  id: string;
  tenant_id: string;
  email: string;
  password_hash?: string;     // never sent to client
  role: UserRole;
  name: string;
  phone?: string;
  avatar_url?: string;        // base64 or URL of profile photo
  avatar_initials?: string;   // computed from name, e.g. 'MK'
  profile?: UserProfileFields;
  location_id?: string;       // assigned location for officers
  app_permissions?: AppId[];  // null/undefined = access to all apps; array = restricted set
  active: boolean;
  last_login_at?: string;
  created_at: string;
  updated_at: string;
}

// ── User (safe for client consumption) ───────────────────────

/**
 * `impersonated_by`/`impersonated_by_name` are session properties (carried on
 * the JWT, see JWTPayload below), not columns on the `users` row itself — a
 * real user record never has them, only a session minted by /auth/impersonate
 * or /auth/impersonate-customer does. Echoed back here so the client can
 * derive `isImpersonating` from the (cookie-authenticated) user object rather
 * than from a token it can no longer read directly.
 */
export type SafeUser = Omit<User, 'password_hash'> & {
  impersonated_by?: string;
  impersonated_by_name?: string;
  org_permissions?: string[];
};

// ── Tenant ───────────────────────────────────────────────────

/**
 * SaaS plan tiers — each tier is a superset of the one below it.
 *
 *  starter     → CRM only (Customers, Leads, Quotes, Chat, Support)
 *  operations  → + Shipments, Consignments, Demurrage, Declarations
 *  finance     → + Full Finance Suite (Invoices, Bills, Reports, Accounts)
 *  enterprise  → + HR/People, Payroll, Integrations, Advanced Analytics
 *  professional→ legacy alias treated as finance
 */
export type TenantPlan =
  // Dormant until a SuperAdmin activates it (393_free_tier_and_seat_tiering.sql,
  // packages.is_active = false) — a genuinely usable $0 entry tier, not just a
  // trial countdown, aimed at lowering the trust barrier for a first-time,
  // cash-conscious buyer.
  | 'free'
  | 'starter'
  | 'growth'
  | 'scale'
  | 'enterprise'
  | 'operations' // legacy
  | 'finance'    // legacy
  | 'professional' // legacy
  // Internal marker, never purchased directly (packages.is_active = false) —
  // a client tenant created and managed by an agency (AgencyHost M1). Grants
  // nothing on its own; 'onsite' access while attached comes from
  // middleware/entitlement.ts checking agency_managed_tenants directly, not
  // from this plan's (nonexistent) package_features rows.
  | 'agency-managed'
  // Real, purchasable (packages.is_active = true) — grants only 'onsite'.
  // The landing spot for a former agency-managed client once its
  // agency_managed_tenants relationship ends (AgencyHost M3/M4), and the
  // direct answer for a signup that wants hosting alone.
  | 'onsite-standalone'
  // Migration 635 — Tanzania-first TZS commercial plans (Phase 1).
  // Coexist with USD plans during transition; new TZ signups get these.
  | 'starter-tzs'
  | 'business-tzs'
  | 'scale-tzs'
  // Migration 692 — the $0 substrate a standalone-product signup (e.g.
  // SEAL-only, no Hudumika Business) uses instead of a paid tier. Grants
  // no tier-gated feature on its own, same shape as 'agency-managed'/
  // 'onsite-standalone' above — real access comes from the tenant's
  // separate tenant_product_subscriptions rows, not this plan.
  | 'workspace-free';

export const PLAN_LEVELS: Record<TenantPlan, number> = {
  free:         0,
  'agency-managed': 0, // grants no tier-gated feature on its own — see TenantPlan's doc comment
  'onsite-standalone': 0, // grants exactly one feature (onsite), not a tier
  starter:      1,
  operations:   2,
  growth:       2,
  professional: 3, // legacy alias
  finance:      3, // legacy alias
  scale:        3,
  enterprise:   4,
  'starter-tzs': 1,
  'business-tzs': 2,
  'scale-tzs':   3,
  'workspace-free': 0,
};

/** Returns true when the tenant's current plan includes the required tier. */
export function planHas(userPlan: TenantPlan, required: TenantPlan): boolean {
  return PLAN_LEVELS[userPlan] >= PLAN_LEVELS[required];
}

/**
 * Which roles are available per plan tier.
 * Higher plans include all roles from lower plans.
 */
export const PLAN_ROLES: Record<TenantPlan, UserRole[]> = {
  free:         ['ADMIN', 'CUSTOMER'],
  'agency-managed': ['ADMIN', 'CUSTOMER'],
  'onsite-standalone': ['ADMIN', 'CUSTOMER'],
  starter:      ['ADMIN', 'SALES', 'CUSTOMER'],
  operations:   ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR'],
  growth:       ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR'],
  professional: ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR', 'FINANCE', 'MANAGER'],
  finance:      ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR', 'FINANCE', 'MANAGER'],
  scale:        ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR', 'FINANCE', 'MANAGER'],
  enterprise:   ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'CUSTOMER'],
  'starter-tzs': ['ADMIN', 'SALES', 'CUSTOMER'],
  'business-tzs': ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR', 'FINANCE', 'MANAGER'],
  'scale-tzs':   ['ADMIN', 'SALES', 'CUSTOMER', 'JUNIOR', 'SENIOR', 'FINANCE', 'MANAGER'],
  'workspace-free': ['ADMIN', 'CUSTOMER'],
};

export type CustomerAccountType = 'individual' | 'company';

export interface Tenant {
  account_type?: CustomerAccountType | null;
  id: string;
  slug: string;               // e.g. 'msomi-freight'
  name: string;
  plan: TenantPlan;
  wa_phone_id?: string;       // WhatsApp Business phone ID
  wa_token?: string;          // Meta Cloud API token (encrypted)
  smtp_config?: string;       // SMTP config JSON (encrypted)
  logo_url?: string;
  primary_color?: string;     // custom branding
  active: boolean;
  created_at: string;
  updated_at: string;
}

// ── Customer ─────────────────────────────────────────────────

export type CustomerCategory = 'enterprise' | 'sme' | 'individual';
export type PreferredChannel = 'WHATSAPP' | 'EMAIL' | 'WECHAT';

export interface Customer {
  id: string;
  tenant_id: string;
  name: string;                // company name
  contact_name?: string;       // primary contact person
  email?: string;
  phone?: string;
  phone_wa?: string;           // WhatsApp number (+2557XXXXXXXX)
  phone_wechat?: string;       // for Chinese customers
  category?: CustomerCategory;
  preferred_channel?: PreferredChannel;
  tax_id?: string;             // TIN for invoicing
  avatar_color?: string;       // hex color for avatar background
  avatar_initials?: string;    // computed from company name
  logo_url?: string;           // real company logo, served via /v1/identity/customers/:id/avatar
  assigned_officer_id?: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  // BRELA-derived company profile fields — only populated for companies
  // imported via ComplyOS's BRELA Search ('brela_import'), left undefined
  // for ordinary manually-created customers.
  source?: string;                   // 'manual' | 'brela_import'
  registry_number?: string;          // BRELA registration/incorporation number (dedup key)
  entity_type?: string;              // e.g. "Private Limited Company", "Business Name"
  registration_status?: string;      // e.g. "Registered", "Pending Annual Return"
  registered_address?: string;
  incorporation_date?: string;
}

// ── Auth Types ───────────────────────────────────────────────

export interface LoginInput {
  email: string;
  password: string;
  totp?: string; // 6-digit code, required only when the account has 2FA enabled (see user_totp)
}

export interface CustomerOTPInput {
  phone_wa: string;
}

export interface CustomerVerifyInput {
  phone_wa: string;
  otp: string;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: SafeUser;
}

export interface JWTPayload {
  sub: string;          // user_id
  tenant_id: string;
  role: UserRole;
  email: string;
  name: string;
  iat: number;
  exp: number;
  device_id?: string;   // hr_devices.id created at sign-in — lets a specific session be revoked (see hr_devices.revoked_at)
  // Set only by /auth/impersonate and /auth/impersonate-customer — the real
  // SUPER_ADMIN users.id (and a name snapshot, so audit/UI never need a join
  // back to a possibly-deleted user) behind a session whose role/tenant_id
  // claims belong to whoever is being impersonated. Absent on every normal
  // login. See isPlatformSuperAdmin() in middleware/rbac.ts.
  impersonated_by?: string;
  impersonated_by_name?: string;
  // 'refresh' marks a refresh token (rejected as an API credential —
  // middleware/auth.ts). 'guest' marks a Bliss meeting-guest token (rejected
  // from every ordinary route the same way, for the opposite reason: it was
  // never a real login at all — see the GUEST role comment above). Absent
  // on every normal access token issued at real sign-in.
  typ?: 'refresh' | 'guest';
  // Guest tokens only — the one meeting this token is allowed to join-room
  // into over the signaling socket. Checked in calls.routes.ts's WS handler
  // so a guest link to meeting A can never be replayed to join meeting B.
  meetingId?: string;
}

// ── Organization (platform-level identity, spans tenants) ──────

/** Login credentials for `POST /auth/org-login`. A separate table
 *  (organization_users) and endpoint from staff/customer login — see
 *  migration 230 and auth.routes.ts. */
export interface OrgLoginInput {
  email: string;
  password: string;
}

export interface Organization {
  id: string;
  name: string;
  email?: string;
  tax_id?: string;
  created_at: string;
  updated_at: string;
}

/** Client-safe shape of an organization_users row. No tenant_id — an
 *  Organization is a peer of `tenants`, not scoped to one. */
export interface SafeOrgUser {
  id: string;
  org_id: string;
  email: string;
  name: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface OrgAuthTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: SafeOrgUser;
}

/** JWT claims for an 'ORG'-role login. Structurally different from
 *  JWTPayload: no tenant_id at all, and no device_id (V1 has no
 *  per-device "sign out" support for org logins). middleware/auth.ts locks
 *  this role to an explicit route allowlist rather than trusting every
 *  route file to reject an unfamiliar shape on its own. */
export interface OrgJWTPayload {
  sub: string;          // organization_users.id
  org_id: string;
  role: 'ORG';
  email: string;
  name: string;
  iat: number;
  exp: number;
}
