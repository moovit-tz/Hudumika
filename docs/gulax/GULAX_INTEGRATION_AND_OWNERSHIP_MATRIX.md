# Gulax Integration Register & Domain Ownership Matrix

**Updated:** 11 December 2026  
**Baseline HEAD:** `5717e2fd` (`master` + WS1–WS9 & staging/Ondi fixes)

## 1. Domain & Authoritative Writer Ownership

| Domain / Entity | Authoritative Service | Port | Storage Tables | Clients |
|---|---|---|---|---|
| Identity, Ondi OIDC, Membership, Entitlements | Hudumika Core (`apps/api`) | `3001` | `users`, `tenants`, `tenant_settings`, `ondi_oauth_*`, `organizations`, `organization_users` | `gulax-web`, `gulax-api`, `gulax-mobile` |
| Customer Master (CRM Contacts) | Hudumika Core (`apps/api`) | `3001` | `customers`, `parties` | `gulax-web` (`/v1/gulax/customers`) |
| FinOps GL, Invoices, Payments, Reversals, Deposits, Loans | Hudumika Core (`apps/api`) | `3001` | `sales_invoices`, `invoice_payments`, `gl_entries`, `finance_loans`, `gulax_store_orders` | `gulax-web`, `apps/api` market routes |
| Asset Passport, Trust Claims (`V0..V4`), Transfers, Sharing | Hudumika Core (`apps/api`) | `3001` | `gulax_assets`, `gulax_asset_identifiers`, `gulax_asset_transfers`, `gulax_asset_disputes`, `gulax_share_links` | `gulax-web`, `gulax-mobile` |
| Yard, Wash Bookings, Public `/book/[token]` | Hudumika Core (`apps/api`) | `3001` | `gulax_yard_spaces`, `gulax_visits`, `gulax_wash_bookings`, `gulax_yard_booking_links` | `gulax-web` (`/api/public-booking/*` bypassed in `proxy.ts`) |
| Insurance & Asset Finance Marketplaces | Hudumika Core (`apps/api`) | `3001` | `gulax_ins_*`, `gulax_finance_*` | `gulax-web` |
| Industries, Destinations, Profiles, Unified Stock Commitments | Gulax Domain API (`gulax-api`) | `3003` | `gulax_workspace_industries`, `gulax_payment_destinations`, `gulax_profiles`, `gulax_transactable_units`, `gulax_unit_commitments` | `gulax-web`, `gulax-mobile` |
| Service Plans, Bookings, Digital Cards, Reminders, CCTV | Gulax Domain API (`gulax-api`) | `3003` | `gulax_service_*`, `gulax_digital_service_cards`, `gulax_service_reminders`, `gulax_cameras` | `gulax-web`, `gulax-mobile` |

## 2. Hudumika & External Integration Matrix (`INT-01`..`INT-21`)

| ID | Capability | Source / Consumer | Contract / Endpoint | Auth / Scope | Current Status & External Dependency Ownership |
|---|---|---|---|---|---|
| `INT-01` | Ondi Identity & Revocation | `apps/api` → `gulax-api`, `gulax-web`, `gulax-mobile` | `GET /v1/gulax/me`, `/.well-known/openid-configuration`, `/v1/oauth/token`, `/v1/hr/devices/:id/revoke` | Ondi RS256 Bearer + PKCE; 30s cache (`fail-closed` on `503`); `CustomerPortalShell` mounts `/ondi/authorize` | `verified (API + 7-role live Ondi Chromium E2E)` |
| `INT-02` | Workspace & Organization Switcher | `apps/web` (`LauncherApps`) ↔ `gulax-web` (`/auth/ondi`, `/api/workspaces`) | `${GULAX_URL}/auth/ondi?next=/dashboard`, multi-org membership check | Active workspace + `gulax` entitlement + membership status check | `verified (DB/API + Playwright)` |
| `INT-03` | Billing / Entitlements | `apps/api` (`requireEntitlement('gulax')`) | Enforced on `/v1/gulax/me` & all core/domain Gulax routes | `tenant_settings -> enabled-apps.gulax`; disabling returns `403` | `verified (DB test)` |
| `INT-04` | CRM / Contacts & Vehicle Link | `apps/api` (`/v1/customers`, `/v1/gulax/customers`) | Canonical `customers` table; cross-tenant foreign-key checks | `TENANT_ADMIN`/`SALES` allowed; `CUSTOMER` gets `403` | `verified (XAPP-02)` |
| `INT-05` | FinOps GL, Invoices & Reversals | `apps/api` (`gulax-store`, `gulax-hire`, `invoice-payment.service.ts`) | `GLService.post`, `recordInvoicePayment`, `reverseInvoicePayment` (`974`) | Manager/Finance role guard; Cashier blocked from reverse | `verified (DB test + Owner/Cashier UI)` |
| `INT-06` | Payment Destinations & Store Verification | `gulax-api` + `apps/api` (`gulax-store.routes.ts`) | `POST /orders`, `/verify-payment`, `PATCH /payment-destinations/:id/verify` | Verify→reject blocked (`409`); unverified destination blocked (`409`); verifier role guard (`403`) | `verified (DB test + Perf race 1x201/9x409)` |
| `INT-07` | Shared Lending & Facilities | `apps/api` (`gulax-finance-market.routes.ts`, `industry-domains.service.ts`) | Facility disbursements, `payoffLoan`, cover-invalidation `409` gate, reversal | Separate dealer & lender tenants + RLS; live bank disbursement adapters manual/open | `verified (DB integration)`; **External bank partner API: manual / partner-owned** |
| `INT-08` | Cloud Drive & Secure Sharing | `apps/api` (`files`, `gulax-sharing.routes.ts`) | `/v1/files`, `/v1/gulax/sharing/links`, `/v1/gulax-share/:token` | `CUSTOMER` denied `403`; share token revokes to `410` | `verified (XAPP-04)` |
| `INT-09` | eSign Envelopes | `apps/api` (`sign.routes.ts`, `sign-documents.routes.ts`) | `/v1/sign/envelopes`, `/send` | Authenticated workspace sender | `verified (XAPP-04)` |
| `INT-10` | Calendar & Tasks | `apps/api` (`tasks.routes.ts`, `calendar.routes.ts`) | `/v1/tasks/events`, `/v1/tasks/items` | Authenticated staff; single-slot in-place reschedule | `verified (XAPP-03)` |
| `INT-11` | Workflow Studio & Outbox | `apps/api` (`studio/executor.ts`, `domain-events.service.ts`) | `executeAndRecord` (`invoice.payment_recorded`), `domainEventId` dedupe | Exactly-once trigger per `domainEventId` (`run2 === null`) | `verified (XAPP-09)` |
| `INT-12` | Comms & Reminder Dispatch Bridge | `gulax-api` (`reminders.routes.ts`) → `apps/api` (`gulax-platform.routes.ts`) | `POST /v1/gulax/reminders/run-evaluation`, `/platform/reminders/dispatch`, `/callbacks` | Persisted state counters, opt-out, quota, missing provider, retry & idempotent callback | `verified (local contract)`; **External SMS carrier (`Africa's Talking`/`Twilio`/`Beem`): blocked on `SMS_WEBHOOK_SECRET` & carrier creds (Tenant/Ops owner)** |
| `INT-13` | Public Booking & Supplier Portals | `gulax-web` (`proxy.ts`) → `apps/api` | `/api/public-booking/[token]/*`, `/api/supplier-portal/*`, `/api/health` | Negative lookahead in `proxy.ts` permits unauthenticated `/api/health` + token portals | `verified (code + Docker nginx probe)` |
| `INT-14` | HuduFreight & SEAL Logistics | `apps/api` (`freight-booking.routes.ts`, `seal.service.ts`) | `/v1/freight-bookings`, hold/release transitions | Staff role enforced; `CUSTOMER` denied (`403`) | `verified (XAPP-06)` |
| `INT-15` | HuduBI & Commercial Data Products | `apps/api` (`staff-data.routes.ts`, `data-products.routes.ts`) | `/v1/staff/data/*`, `/v1/data-products/*` | Steward 2-person approval, opt-in consent, cell suppression, expiry, withdrawal | `verified (XAPP-10: 15/15)` |
| `INT-16` | Developer Console & Gateway | `apps/api` (`developer.routes.ts`, `developer.service.ts`) | `/v1/developer/keys`, `/v1/developer/gateway/health` | Sandbox key `ak_sand_*` + HMAC webhook check; `401` after revoke | `verified (XAPP-11)` |
| `INT-17` | Support & Qualification Escalation | `apps/api` (`support.routes.ts`) + `gulax-api` (`profiles.routes.ts`) | `/v1/support/tickets`, license expiration check on `/complete` | Expired license blocks sign-off (`403`) until renewed (`trade_verified`) | `verified (XAPP-12)` |
| `INT-18` | Compliance & Audit Export | `apps/api` (`gulax-sharing.routes.ts`) | `/v1/gulax/sharing/audit-export` | SHA-256 checksummed CSV export for entitled workspace | `verified (XAPP-13)` |
| `INT-19` | Insurance Market Partner Adapters | `apps/api` (`gulax-insurance-market.routes.ts`) | Manual underwriter quote/bind/claim/clawback workflow active | Platform underwriter verification required before publish | `verified (manual/DB)`; **External TIRA / insurer partner APIs: manual mode (Partner Insurer owner)** |
| `INT-20` | Mobile Companion Offline Sync | `gulax/gulax-mobile` → `gulax-api` | `POST /v1/gulax/service-plans/assets/:assetId/readings`, `v2` queue | User+tenant scoped; `base_version` `409` + `request_key` idempotency | `verified (unit/API)`; **Physical Android/iOS Expo build & device run pending (Mobile QA owner)** |
| `INT-21` | Staging & Disaster Recovery | `deploy/contabo/*` + `gulax-api-staging:test` + `gulax-web-staging:test` | Nginx `/health`, `/ready`, `/api/health`, `pg_dump`/`pg_restore` | Rehearsed locally on isolated Docker network + `:15433` Postgres | `verified (local Docker)`; **Contabo VPS TLS + Restic remote restore pending (Infra owner)** |
