# Gereji Multi-Industry Redesign — Phase 1 System Review & Architecture Plan

**Captured Date:** 2026-12-07  
**Workspace:** `D:\Apps\Hudumika`  
**Initial `git status --short`:**
```
 M apps/api/src/jobs/index.ts
 M gereji/gereji-app/app/(dashboard)/dashboard/gms/_gms-client.tsx
 M gereji/gereji-app/app/buildora-theme.css
 m tuma/tuma-api
 m tuma/tuma-web
?? gereji/gereji-app/.gereji-cameras.json
?? gereji/gereji-app/app/(dashboard)/dashboard/gms/_cctv-rail.tsx
?? gereji/gereji-app/app/api/gms/cameras/
```

---

## 1. Current System Inventory & Workflow Status

| Domain / Workflow | UI (`gereji-app`) | Next API Adapter | Hudumika API (`apps/api`) | Persistence / Migrations | Status | Gaps / Notes |
|---|---|---|---|---|---|---|
| **Workspaces & Industry Selection** | `lib/workspaces.ts` (6 fixed workspaces: GMS, Store, Finance, Insurance, ANGA, Admin) | `/api/settings` | `/v1/gereji/me`, `/v1/gereji/settings` | `945_gereji_workspace_settings.sql` | **Partial** | Hard-coded workspaces; no multi-industry selection, default industry, custom industry metadata, or industry-adaptive UI/templates. |
| **Ondi Auth & Launch from Hudumika** | `lib/auth.ts`, `app/auth/ondi/route.ts`, `proxy.ts` | `/api/auth/[...nextauth]` | `services/ondi-api`, `apps/web/src/lib/gereji-app.ts` | `667_ondi_gereji_client.sql`, `940_gereji_api_scopes.sql` | **Working** | Rejects `CUSTOMER` role (`gerejiRoleFor` blocks customer portal); needs customer & fleet-rep portal access plus contractor assignment scoping. |
| **Vehicles & Job Cards (GMS)** | `dashboard/gms`, `dashboard/jobcards/*`, `dashboard/vehicles/*` | `/api/jobcards/*`, `/api/vehicles/*` | `gereji-crud.routes.ts`, `gereji-workshop.routes.ts` | `671_gereji_domain_tables.sql`, `941_gereji_workshop_fields.sql`, `946_gereji_job_part_issues.sql` | **Partial** | Defect #4: `jobcards/[id]/page.tsx` silently swallows `listIssuedParts`, `listWarrantyClaims`, and `listAssets` failures. |
| **CCTV Cameras & Auto-Logs** | `dashboard/gms/_cctv-rail.tsx` | `/api/gms/cameras/*` | None | `.gereji-cameras.json` (local file) | **Partial / Defective** | Defect #3: Local file persistence instead of API/Postgres; auto-seeds fabricated plate logs & shows unconditional `LIVE` badge on standby cameras. |
| **Store / Marketplace & Checkout** | `dashboard/store/*`, `dashboard/marketplace/*` | `/api/ec/*` | `gereji-store.routes.ts` (`/v1/gereji/store`) | `944_gereji_store_orders.sql` | **Partial / Defective** | Defect #1: Hard-coded M-Pesa/Tigo/Airtel/NMB details; submitted ref concatenated into notes. Defect #2: No `requestKey` from cart drawer, snake_case/camelCase mismatch (`order_number` vs `orderNumber`), replay omits `order_number`, receipt wiped on `clear()`. Defect #5: `getStats()` caps monthly totals at 200 orders. |
| **Asset Passports, Components, Meters, TCO** | `dashboard/assets/*`, `dashboard/reports/tco` | `/api/assets/*` | `gereji-assets.routes.ts` (`/v1/gereji/assets`) | `943_gereji_lifecycle_platform.sql`, `952_gereji_asset_lifecycle.sql`, `953_gereji_asset_meter_carry.sql` | **Partial** | Supports 11 classes, 6 meter types, append-only history, fuel, TCO, fitted components. Missing: component-independent meter/interval tracking, tire positions/rotation, versioned service templates (9 industries), due-soon/overdue/stale-meter schedule engine, customer digital service card. |
| **Hire / Rentals** | `dashboard/hire/*` | `/api/hire/*` | `gereji-hire.routes.ts` (`/v1/gereji/hire`) | `962_gereji_hire.sql` | **Working (Partial for unified)** | Overlap exclusion, deposits via GL 2180, return/damage/settlement work. Missing: unified `sale_only / rental_only / sale_or_rental` catalog item/unit mode, cross-channel commitment lock (sale vs rental vs workshop), maintenance hold state. |
| **Catalogue & Interactive Diagrams** | `dashboard/catalogue/*`, `dashboard/diagrams/*` | `/api/catalog/*`, `/api/diagrams/*` | `gereji-catalog.routes.ts`, `gereji-diagrams.routes.ts`, `gereji-platform.routes.ts` | `949_gereji_catalog_ingestion.sql`, `950_gereji_diagram_editor.sql` | **Working** | Needs multi-industry compatibility tags & unified sale/rental transaction modes while preserving single stock balance. |
| **Insurance** | `dashboard/insurance/*` | `/api/insurance/*`, `/api/tiramis/*` | `gereji-crud.routes.ts` | `943_gereji_insurance_links.sql` | **Partial / Defective** | Defect #6: Quote page link drops estimate params; policy form has no editable premium; `settings-client.tsx:528` links to broken `/dashboard/store/insurance`. |
| **Asset Finance** | `dashboard/store/finance/*` | `/api/financing/*` | `gereji-financing.routes.ts` | FinOps loan tables | **Working** | Regression check required (disbursement, repayment, reversal, credit refund). |
| **Yard & Wash** | `dashboard/yard/*` | `/api/yard/*` | `gereji-yard.routes.ts` | `951_gereji_yard_visits.sql` | **Working** | Regression check required (holds, billing, release). |
| **Warranty, Recalls, Specialist Workshops** | `dashboard/warranty/*`, `dashboard/recalls/*` | `/api/warranty/*`, `/api/stock-trace/*`, `/api/specialist/*` | `gereji-specialist.routes.ts`, `gereji-recalls.routes.ts` | `963_gereji_warranty_recovery.sql`, `964_recalls_provenance_transit.sql`, `966_gereji_specialist_workshops.sql` | **Working** | Regression check required. |
| **Sharing & Supplier Portal** | `app/shared/[token]`, `app/supplier/[token]`, `dashboard/suppliers` | `/api/sharing/*`, `/api/supplier-portal/*` | `gereji-sharing.routes.ts`, `gereji-supplier-portal.routes.ts` | `960_gereji_supplier_portal.sql`, `967_gereji_share_links_audit_exports.sql` | **Working** | Extendable for digital service card sharing & contractor revocations. |
| **Field Sync** | `dashboard/field-sync` | `/api/platform/*` | `gereji-platform.routes.ts` | `943_gereji_lifecycle_platform.sql` | **Working** | Offline sync deduplication present; include in regression check. |
| **Fundi Bookings, Customer Portal & Actionable Reminders** | Missing | Missing | Hudumika `jobs/index.ts`, `notification.service.ts`, `mail.service.ts`, `sms.service.ts` exist | None for Gereji reminders/bookings/cards | **Missing** | Build full booking → inspection → estimate → approval → work → sign-off → digital service card → actionable reminder loop. |

---

## 2. ANGA Capability Disposition Matrix

| ANGA Capability | Current Location | Proposed Destination | Affected Records / Permissions | Reversible / Approval Note |
|---|---|---|---|---|
| **Standalone "ANGA PartsOS" Workspace Brand/Tab** | `lib/workspaces.ts` (`id: "anga"`) | **Proposed Retirement Candidate (Branding/Nav)** — Replaced by enabling `aviation` industry inside unified Gereji | Nav bookmarks to `/dashboard/anga/*` | **Reversible**: Keep `/dashboard/anga/*` as live compatibility routes & redirect/alias views; zero data deleted. Final removal of legacy alias paths requires explicit approval. |
| **Parts Catalogue (`anga_parts`)** | `gereji-anga.routes.ts`, `dashboard/anga/inventory` | **Shared Gereji Capability** (unified catalogue view + aviation fields preserved) | `anga_parts` rows | Preserved in-place and surfaced in unified catalogue when `aviation` industry is enabled. |
| **Serialized / Lot Stock Units (`anga_stock_units`)** | `gereji-anga-inventory.routes.ts` | **Shared Gereji Capability** (4-axis stock model generalized to all serialized industries, e.g., marine/generators) | `anga_stock_units`, `anga_stock_locations` | Preserved in-place; shared commitment lock prevents double-allocation. |
| **Suppliers & AVL Approval (`anga_suppliers`)** | `gereji-anga.routes.ts`, `dashboard/anga/suppliers` | **Shared Gereji Capability** (with optional AVL quality gate for aviation) | `anga_suppliers`, `anga_supplier_certifications` | Preserved in-place. |
| **RFQs & Versioned Quotes (`anga_rfqs`, `anga_quotes`)** | `gereji-anga-quotes.routes.ts` | **Shared Gereji Capability** | `anga_rfqs`, `anga_quotes` | In-flight RFQs/quotes remain completable at both `/dashboard/anga/rfqs|quotes` and unified views. |
| **Goods Receipt & Inspection (`anga_goods_receipts`)** | `gereji-anga-inventory.routes.ts`, `dashboard/anga/receiving` | **Shared Gereji Capability** (aviation adds mandatory quality inspection + quarantine) | `anga_goods_receipts` | Preserved in-place. |
| **Aircraft Applicability (`anga_customer_aircraft`)** | `gereji-anga.routes.ts` | **Aviation-Specific Capability** (shown when `aviation` industry is enabled) | `anga_customer_aircraft` | Preserved in-place. |
| **Certificates, ATA 106, Trace Chain, Quarantine, Prohibited-Part Block, `manage:anga-quality`** | `gereji-anga-inventory.routes.ts`, `dashboard/anga/inventory/[id]/ata106` | **Aviation-Specific Capability** | `anga_certificates`, `anga_trace_chain` | Hard shipment gate & prohibited-part block strictly preserved. |
| **AOG Cases & SLA Engine (`anga_aog_cases`)** | `gereji-anga-aog.routes.ts`, `dashboard/anga/aog` | **Aviation-Specific Capability** | `anga_aog_cases` | Preserved in-place; surfaced under Aviation operations when enabled. |
| **Legacy `/v1/gereji/anga/*` & `/dashboard/anga/*` URLs** | `apps/api` & `gereji-web` | **Compatibility Routes** | Bookmarks, external links, in-flight workflows | Kept operational throughout migration. |

---

## 3. Separated Project Architecture (`gereji/gereji-api` & `gereji/gereji-web`)

Following `tuma/tuma-api` and `tuma/tuma-web` sibling project organization while preserving real Hudumika Ondi authentication, Postgres RLS tenant isolation (`withTenant`), and single-writer ownership:

- **`gereji/gereji-web`** (Port **`3000`**): Standalone Next.js 16 + React 19 + Auth.js v5 (Ondi OIDC) web application. Keeps Ondi tokens strictly server-side in encrypted httpOnly session cookies.
- **`gereji/gereji-api`** (Port **`3003`** — verified unused across the entire monorepo; sits cleanly alongside `3001` Hudumika API and `3002` LexCore API): Standalone Fastify + TypeScript + Kysely + Postgres API owning all Gereji multi-industry domain workflows, recurring reminder evaluation jobs, and persistence.
- **Authoritative Ownership Matrix:**
  - **Gereji API (`gereji/gereji-api`, port 3003)**: Industries & onboarding, workspace payment destinations, profiles & contractor/fleet assignments, unified catalogue/compatibility/unit commitments, rentals/hire extensions, asset service plans/components/templates, fundi bookings & digital service cards, actionable reminders & local comms capture, operational CCTV cameras & logs.
  - **Hudumika API (`apps/api`, port 3001)**: Ondi identity/OIDC/memberships, Customers master, FinOps GL/invoices/deposits/payments/financing, Notification service (`NotificationService`), Document vault (`cloud_files`), Workflow Studio, and legacy `/v1/gereji/*` compatibility paths (single Postgres DB & shared migrations prevent split-brain writes).
