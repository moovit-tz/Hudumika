# Gulax Multi-Industry Redesign — Phase 1 System Review & Architecture Plan

**Captured Date:** 2026-12-07  
**Workspace:** `D:\Apps\Hudumika`  
**Initial `git status --short`:**
```
 M apps/api/src/jobs/index.ts
 M gulax/gulax-app/app/(dashboard)/dashboard/gms/_gms-client.tsx
 M gulax/gulax-app/app/buildora-theme.css
 m tuma/tuma-api
 m tuma/tuma-web
?? gulax/gulax-app/.gulax-cameras.json
?? gulax/gulax-app/app/(dashboard)/dashboard/gms/_cctv-rail.tsx
?? gulax/gulax-app/app/api/gms/cameras/
```

---

## 1. Current System Inventory & Workflow Status

| Domain / Workflow | UI (`gulax-app`) | Next API Adapter | Hudumika API (`apps/api`) | Persistence / Migrations | Status | Gaps / Notes |
|---|---|---|---|---|---|---|
| **Workspaces & Industry Selection** | `lib/workspaces.ts` (6 fixed workspaces: GMS, Store, Finance, Insurance, ANGA, Admin) | `/api/settings` | `/v1/gulax/me`, `/v1/gulax/settings` | `945_gulax_workspace_settings.sql` | **Partial** | Hard-coded workspaces; no multi-industry selection, default industry, custom industry metadata, or industry-adaptive UI/templates. |
| **Ondi Auth & Launch from Hudumika** | `lib/auth.ts`, `app/auth/ondi/route.ts`, `proxy.ts` | `/api/auth/[...nextauth]` | `services/ondi-api`, `apps/web/src/lib/gulax-app.ts` | `667_ondi_gulax_client.sql`, `940_gulax_api_scopes.sql` | **Working** | Rejects `CUSTOMER` role (`gulaxRoleFor` blocks customer portal); needs customer & fleet-rep portal access plus contractor assignment scoping. |
| **Vehicles & Job Cards (GMS)** | `dashboard/gms`, `dashboard/jobcards/*`, `dashboard/vehicles/*` | `/api/jobcards/*`, `/api/vehicles/*` | `gulax-crud.routes.ts`, `gulax-workshop.routes.ts` | `671_gulax_domain_tables.sql`, `941_gulax_workshop_fields.sql`, `946_gulax_job_part_issues.sql` | **Partial** | Defect #4: `jobcards/[id]/page.tsx` silently swallows `listIssuedParts`, `listWarrantyClaims`, and `listAssets` failures. |
| **CCTV Cameras & Auto-Logs** | `dashboard/gms/_cctv-rail.tsx` | `/api/gms/cameras/*` | None | `.gulax-cameras.json` (local file) | **Partial / Defective** | Defect #3: Local file persistence instead of API/Postgres; auto-seeds fabricated plate logs & shows unconditional `LIVE` badge on standby cameras. |
| **Store / Marketplace & Checkout** | `dashboard/store/*`, `dashboard/marketplace/*` | `/api/ec/*` | `gulax-store.routes.ts` (`/v1/gulax/store`) | `944_gulax_store_orders.sql` | **Partial / Defective** | Defect #1: Hard-coded M-Pesa/Tigo/Airtel/NMB details; submitted ref concatenated into notes. Defect #2: No `requestKey` from cart drawer, snake_case/camelCase mismatch (`order_number` vs `orderNumber`), replay omits `order_number`, receipt wiped on `clear()`. Defect #5: `getStats()` caps monthly totals at 200 orders. |
| **Asset Passports, Components, Meters, TCO** | `dashboard/assets/*`, `dashboard/reports/tco` | `/api/assets/*` | `gulax-assets.routes.ts` (`/v1/gulax/assets`) | `943_gulax_lifecycle_platform.sql`, `952_gulax_asset_lifecycle.sql`, `953_gulax_asset_meter_carry.sql` | **Partial** | Supports 11 classes, 6 meter types, append-only history, fuel, TCO, fitted components. Missing: component-independent meter/interval tracking, tire positions/rotation, versioned service templates (9 industries), due-soon/overdue/stale-meter schedule engine, customer digital service card. |
| **Hire / Rentals** | `dashboard/hire/*` | `/api/hire/*` | `gulax-hire.routes.ts` (`/v1/gulax/hire`) | `962_gulax_hire.sql` | **Working (Partial for unified)** | Overlap exclusion, deposits via GL 2180, return/damage/settlement work. Missing: unified `sale_only / rental_only / sale_or_rental` catalog item/unit mode, cross-channel commitment lock (sale vs rental vs workshop), maintenance hold state. |
| **Catalogue & Interactive Diagrams** | `dashboard/catalogue/*`, `dashboard/diagrams/*` | `/api/catalog/*`, `/api/diagrams/*` | `gulax-catalog.routes.ts`, `gulax-diagrams.routes.ts`, `gulax-platform.routes.ts` | `949_gulax_catalog_ingestion.sql`, `950_gulax_diagram_editor.sql` | **Working** | Needs multi-industry compatibility tags & unified sale/rental transaction modes while preserving single stock balance. |
| **Insurance** | `dashboard/insurance/*` | `/api/insurance/*`, `/api/tiramis/*` | `gulax-crud.routes.ts` | `943_gulax_insurance_links.sql` | **Partial / Defective** | Defect #6: Quote page link drops estimate params; policy form has no editable premium; `settings-client.tsx:528` links to broken `/dashboard/store/insurance`. |
| **Asset Finance** | `dashboard/store/finance/*` | `/api/financing/*` | `gulax-financing.routes.ts` | FinOps loan tables | **Working** | Regression check required (disbursement, repayment, reversal, credit refund). |
| **Yard & Wash** | `dashboard/yard/*` | `/api/yard/*` | `gulax-yard.routes.ts` | `951_gulax_yard_visits.sql` | **Working** | Regression check required (holds, billing, release). |
| **Warranty, Recalls, Specialist Workshops** | `dashboard/warranty/*`, `dashboard/recalls/*` | `/api/warranty/*`, `/api/stock-trace/*`, `/api/specialist/*` | `gulax-specialist.routes.ts`, `gulax-recalls.routes.ts` | `963_gulax_warranty_recovery.sql`, `964_recalls_provenance_transit.sql`, `966_gulax_specialist_workshops.sql` | **Working** | Regression check required. |
| **Sharing & Supplier Portal** | `app/shared/[token]`, `app/supplier/[token]`, `dashboard/suppliers` | `/api/sharing/*`, `/api/supplier-portal/*` | `gulax-sharing.routes.ts`, `gulax-supplier-portal.routes.ts` | `960_gulax_supplier_portal.sql`, `967_gulax_share_links_audit_exports.sql` | **Working** | Extendable for digital service card sharing & contractor revocations. |
| **Field Sync** | `dashboard/field-sync` | `/api/platform/*` | `gulax-platform.routes.ts` | `943_gulax_lifecycle_platform.sql` | **Working** | Offline sync deduplication present; include in regression check. |
| **Fundi Bookings, Customer Portal & Actionable Reminders** | Missing | Missing | Hudumika `jobs/index.ts`, `notification.service.ts`, `mail.service.ts`, `sms.service.ts` exist | None for Gulax reminders/bookings/cards | **Missing** | Build full booking → inspection → estimate → approval → work → sign-off → digital service card → actionable reminder loop. |

---

## 2. ANGA Capability Disposition Matrix

| ANGA Capability | Current Location | Proposed Destination | Affected Records / Permissions | Reversible / Approval Note |
|---|---|---|---|---|
| **Standalone "ANGA PartsOS" Workspace Brand/Tab** | `lib/workspaces.ts` (`id: "anga"`) | **Proposed Retirement Candidate (Branding/Nav)** — Replaced by enabling `aviation` industry inside unified Gulax | Nav bookmarks to `/dashboard/anga/*` | **Reversible**: Keep `/dashboard/anga/*` as live compatibility routes & redirect/alias views; zero data deleted. Final removal of legacy alias paths requires explicit approval. |
| **Parts Catalogue (`anga_parts`)** | `gulax-anga.routes.ts`, `dashboard/anga/inventory` | **Shared Gulax Capability** (unified catalogue view + aviation fields preserved) | `anga_parts` rows | Preserved in-place and surfaced in unified catalogue when `aviation` industry is enabled. |
| **Serialized / Lot Stock Units (`anga_stock_units`)** | `gulax-anga-inventory.routes.ts` | **Shared Gulax Capability** (4-axis stock model generalized to all serialized industries, e.g., marine/generators) | `anga_stock_units`, `anga_stock_locations` | Preserved in-place; shared commitment lock prevents double-allocation. |
| **Suppliers & AVL Approval (`anga_suppliers`)** | `gulax-anga.routes.ts`, `dashboard/anga/suppliers` | **Shared Gulax Capability** (with optional AVL quality gate for aviation) | `anga_suppliers`, `anga_supplier_certifications` | Preserved in-place. |
| **RFQs & Versioned Quotes (`anga_rfqs`, `anga_quotes`)** | `gulax-anga-quotes.routes.ts` | **Shared Gulax Capability** | `anga_rfqs`, `anga_quotes` | In-flight RFQs/quotes remain completable at both `/dashboard/anga/rfqs|quotes` and unified views. |
| **Goods Receipt & Inspection (`anga_goods_receipts`)** | `gulax-anga-inventory.routes.ts`, `dashboard/anga/receiving` | **Shared Gulax Capability** (aviation adds mandatory quality inspection + quarantine) | `anga_goods_receipts` | Preserved in-place. |
| **Aircraft Applicability (`anga_customer_aircraft`)** | `gulax-anga.routes.ts` | **Aviation-Specific Capability** (shown when `aviation` industry is enabled) | `anga_customer_aircraft` | Preserved in-place. |
| **Certificates, ATA 106, Trace Chain, Quarantine, Prohibited-Part Block, `manage:anga-quality`** | `gulax-anga-inventory.routes.ts`, `dashboard/anga/inventory/[id]/ata106` | **Aviation-Specific Capability** | `anga_certificates`, `anga_trace_chain` | Hard shipment gate & prohibited-part block strictly preserved. |
| **AOG Cases & SLA Engine (`anga_aog_cases`)** | `gulax-anga-aog.routes.ts`, `dashboard/anga/aog` | **Aviation-Specific Capability** | `anga_aog_cases` | Preserved in-place; surfaced under Aviation operations when enabled. |
| **Legacy `/v1/gulax/anga/*` & `/dashboard/anga/*` URLs** | `apps/api` & `gulax-web` | **Compatibility Routes** | Bookmarks, external links, in-flight workflows | Kept operational throughout migration. |

---

## 3. Separated Project Architecture (`gulax/gulax-api` & `gulax/gulax-web`)

Following `tuma/tuma-api` and `tuma/tuma-web` sibling project organization while preserving real Hudumika Ondi authentication, Postgres RLS tenant isolation (`withTenant`), and single-writer ownership:

- **`gulax/gulax-web`** (Port **`3000`**): Standalone Next.js 16 + React 19 + Auth.js v5 (Ondi OIDC) web application. Keeps Ondi tokens strictly server-side in encrypted httpOnly session cookies.
- **`gulax/gulax-api`** (Port **`3003`** — verified unused across the entire monorepo; sits cleanly alongside `3001` Hudumika API and `3002` LexCore API): Standalone Fastify + TypeScript + Kysely + Postgres API owning all Gulax multi-industry domain workflows, recurring reminder evaluation jobs, and persistence.
- **Authoritative Ownership Matrix:**
  - **Gulax API (`gulax/gulax-api`, port 3003)**: Industries & onboarding, workspace payment destinations, profiles & contractor/fleet assignments, unified catalogue/compatibility/unit commitments, rentals/hire extensions, asset service plans/components/templates, fundi bookings & digital service cards, actionable reminders & local comms capture, operational CCTV cameras & logs.
  - **Hudumika API (`apps/api`, port 3001)**: Ondi identity/OIDC/memberships, Customers master, FinOps GL/invoices/deposits/payments/financing, Notification service (`NotificationService`), Document vault (`cloud_files`), Workflow Studio, and legacy `/v1/gulax/*` compatibility paths (single Postgres DB & shared migrations prevent split-brain writes).
