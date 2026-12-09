# ANGA PartsOS — Implementation Plan for Claude Code

**Companion to:** ANGA PartsOS PRD v1.0
**Audience:** the person driving Claude Code, plus Claude Code itself
**Approach:** one engineer + Claude Code, shipping a usable AOG desk in ~12 weeks and the full rental/consignment engine by month 9

> **Note (this repo):** the original version of this document assumed a brand-new dedicated
> monorepo (Postgres, tRPC, BullMQ, `packages/core/*`). ANGA is instead being built **as a
> module inside the existing Gereji app** — see `docs/adr/0001-anga-tenancy-and-money.md`
> for how the decisions below were adapted to Gereji's actual stack (SQLite + Drizzle,
> next-auth, plain REST routes, no job queue). The phase/sprint breakdown and domain rules
> below remain the source of truth for *what* to build; the concrete tech choices in §1.3
> and the repo layout in §3 describe the original green-field plan and are kept for
> reference, not followed literally.

---

## 1. Operating model

### 1.1 How to work with Claude Code on this project

| Rule | Why |
|---|---|
| **Always use Plan Mode first for any task touching the data model, billing, or state machines** | These are the parts where a wrong shape costs weeks. Read the plan, argue with it, *then* let it write |
| **One vertical slice per session** | "Build the exchange contract lifecycle" not "build M7". Sessions that span modules produce architecture drift |
| **Tests before the interesting logic** | The billing engine and state machines must be test-first. Everything else can be test-after |
| **Commit at every green build, with a real message** | Your only defence against a session that goes sideways |
| **Never let Claude Code write a migration without you reading it** | Data loss is the one unrecoverable failure mode |
| **Keep `CLAUDE.md` current** | It's the project's memory across sessions. Update it at the end of each phase, not "later" |
| **Use subagents for research/review, not for writing core domain code** | Domain consistency degrades when parallel agents touch the same aggregates |
| **Write an ADR for every non-obvious decision** | `docs/adr/NNNN-title.md`. Ten minutes now, days saved in month six |

### 1.2 Session rhythm

```
1. Open with context:   "Read CLAUDE.md and docs/prd/ANGA-PartsOS-PRD.md §M7. We're building 7C."
2. Plan mode:           "Plan the implementation. Do not write code yet."
3. Review the plan.     Push back. Cut scope. Name the files you expect to change.
4. Execute:             "Implement step 1 and 2 only. Stop and show me the tests."
5. Verify:              run tests, run the app, eyeball the actual screen
6. Commit + update CLAUDE.md if anything structural changed
```

### 1.3 Recommended tech stack

Chosen for: one developer, Claude Code's strongest training density, cheap hosting, offline tolerance, and the ability to hire in Dar es Salaam later.

| Layer | Choice | Rationale |
|---|---|---|
| Language | **TypeScript** end to end | One language, shared types between API and UI, best Claude Code fluency |
| Framework | **Next.js 15 (App Router)** | Server components, single deployable, portals and admin in one app |
| API | **tRPC** internally + **REST/OpenAPI** for external partners | Type-safe internal calls; a documented REST surface for OEM/airline integration later |
| DB | **PostgreSQL 16** | Row-level security for tenancy, JSONB for regime rules, strong constraints — non-negotiable for stock and money |
| ORM | **Drizzle** | Explicit SQL-shaped migrations you can actually read before approving |
| Jobs/queues | **BullMQ + Redis** | Cycle billing, SLA clocks, cert expiry sweeps, notification fan-out |
| Auth | **Better Auth** or **Auth.js** with org/tenant support | Self-hosted, no per-user pricing that punishes growth |
| Storage | **S3-compatible** (Cloudflare R2 / Backblaze B2) | Certificate vault; content-addressed, write-once |
| PDF | **React-PDF** or **Playwright → PDF** | Quotes, ATA 106, contracts, statements |
| UI | **Tailwind + shadcn/ui** | Fast, consistent, Claude Code writes it accurately |
| Mobile (warehouse) | **PWA** first, Expo later if native scanning demands it | Offline queue + camera barcode scan covers 90% of need |
| Testing | **Vitest** (unit), **Playwright** (e2e), **fast-check** (property tests on billing) | |
| Hosting | Containers on Hetzner/DO/Fly + managed Postgres, or Vercel + Neon | Keep it boring and cheap |
| Observability | Sentry + structured logs + Better Stack uptime | |

If there is an existing house stack from ComplyOS/Hudumika/SEAL, **use it instead** — consistency across the portfolio beats theoretical fit, and shared auth/notification/document services are a large saving.

**(This repo, in practice):** Next.js 16 App Router, SQLite via better-sqlite3 + Drizzle, next-auth v5 (JWT), plain REST route handlers (no tRPC), no job queue yet, no PDF/email pipeline yet. See the ADR for how this changes M1–M14 scope order.

---

## 2. Pre-build decisions (week 0 — do not skip)

### 2.1 Resolve the six open decisions in PRD §12

Timebox to three days. Write each answer as an ADR.

### 2.2 Name the bounded contexts

```
Catalogue      part master, alternates, applicability, ATA chapters
Inventory      stock units, locations, movements, counts, statuses
Traceability   certificates, trace chains, QA gates
Commerce       RFQ, quote, sales order, purchase order, pricing
Hire           rental / exchange / loan contracts, rate cards, cores, cycle billing
Consignment    agreements, consignor liability, settlements, pools
Operations     AOG cases, SLA clocks, shipments, repair orders
Compliance     customs jobs, bonds, regimes, duty calculation, bonded register
Billing        invoices, payments, AR, fiscal receipts, consignor settlement
Platform       tenancy, identity, RBAC, audit, notifications, documents, search
```

Each becomes a top-level module directory. **Cross-context calls go through a published interface, never a direct table read.** This is what keeps a solo project from becoming unmaintainable at 60k lines.

**(This repo):** contexts become `anga_*`-prefixed table groups plus a `lib/anga/` domain-logic directory inside `gereji-app`, not separate packages — Platform/tenancy/RBAC/identity are already provided by the host app and are reused rather than rebuilt.

### 2.3 Draw the SEAL boundary (the most important decision)

Two viable options:

**Option A — SEAL owns bonded physical inventory**
PartsOS holds commercial records and calls SEAL for: goods receipt, putaway, bin location, bonded register, customs status.
*Pros:* no duplicate customs logic, SEAL's investment reused. *Cons:* network dependency in the pick/pack path, two systems for the storekeeper.

**Option B — PartsOS owns everything, SEAL not used for ANGA**
*Pros:* one system, one UX, faster. *Cons:* re-implements bonded warehouse logic; SEAL and PartsOS diverge.

**Recommendation:** Option B for Phase 1–2 (speed matters more than elegance while proving the business), with the Inventory and Compliance contexts written behind interfaces so Option A remains a swap, not a rewrite. Record this as ADR-0001.

**(This repo):** N/A — no SEAL system exists in this codebase. ANGA owns all its own inventory/customs data. See `docs/adr/0001-anga-tenancy-and-money.md`.

### 2.4 Build the reference data set before the app

Claude Code works dramatically better with real shapes. Prepare, in `/seed`:

- 200 real part numbers across the East African fleet mix (ATR 42/72, DHC-8, B737NG/MAX, A320, CRJ, Cessna Caravan, PC-12) covering consumables, expendables and rotables
- 5 customers with fleets, 8 suppliers, 3 repair vendors, 2 consignors
- 10 sample certificates (redacted 8130-3, EASA Form 1, ATA 106, CofC) as PDFs
- 20 historical AOG scenarios with real timings
- 5 real rental/exchange commercial terms
- The current TZS/USD rate and a small FX history

**(This repo, Phase 0):** a smaller seed (~15–20 part numbers) is sufficient to prove the catalogue vertical slice; the full 200-line reference set can grow sprint by sprint as later modules need it.

---

## 3. Repository structure

```
anga-partsos/
├── CLAUDE.md                     # project memory — see §4
├── README.md
├── docs/
│   ├── prd/ANGA-PartsOS-PRD.md
│   ├── adr/0001-seal-boundary.md
│   ├── domain/                   # glossary, state machines, ER diagrams
│   └── runbooks/
├── apps/
│   ├── web/                      # Next.js: admin + portals
│   └── worker/                   # BullMQ processors
├── packages/
│   ├── db/                       # Drizzle schema + migrations + seed
│   ├── core/                     # domain modules (one dir per bounded context)
│   │   ├── catalogue/
│   │   ├── inventory/
│   │   ├── traceability/
│   │   ├── commerce/
│   │   ├── hire/
│   │   ├── consignment/
│   │   ├── operations/
│   │   ├── compliance/
│   │   ├── billing/
│   │   └── platform/
│   ├── api/                      # tRPC routers + REST/OpenAPI adapters
│   ├── ui/                       # shared components
│   ├── documents/                # PDF templates
│   └── integrations/             # whatsapp, mobile-money, tra-vfd, storage, email
├── e2e/                          # Playwright
└── seed/                         # reference data (§2.4)
```

**Module internal shape** (enforce this everywhere):

```
core/hire/
├── domain/          entities, value objects, state machines, pure business rules — NO I/O
├── application/     use cases / services, orchestration, transactions
├── infrastructure/  repositories, external adapters
├── contracts/       the public interface other contexts may import
└── __tests__/
```

Pure domain logic with no I/O is what makes the billing engine testable, and the billing engine is where the money is.

**(This repo):** the above is the green-field layout and is **not** how ANGA is actually organised here. In `gereji-app`, the equivalent is:

```
gereji-app/
├── db/schema.ts              # anga_* tables live alongside existing tables
├── lib/anga/                 # pure domain logic (no I/O) — e.g. pn-normalize.ts, audit.ts
├── lib/permissions.ts        # view:anga / manage:anga added to the existing flat model
├── app/api/anga/*/route.ts   # REST handlers, same convention as app/api/insurance, app/api/ec
├── app/(dashboard)/dashboard/anga/   # pages, same convention as dashboard/insurance, dashboard/gms
└── docs/{prd,impl,domain,adr}/       # this document, the PRD, glossary, state machines, ADRs
```

---

## 4. CLAUDE.md — drop this in at repo root

```markdown
# ANGA PartsOS

Aviation spare parts platform for East Africa: sell, rent/exchange/loan, and hold
OEM stock on consignment — with airworthiness traceability and EAC customs built in.

## Read before writing code
- docs/prd/ANGA-PartsOS-PRD.md — full requirements, module numbering M1–M14
- docs/domain/glossary.md — domain language. USE THESE TERMS EXACTLY.
- docs/adr/ — decisions already made. Do not relitigate without asking.

## Architecture
- Monorepo, TypeScript, Next.js 15 App Router, Postgres + Drizzle, tRPC, BullMQ.
- Bounded contexts under packages/core/*. Cross-context access ONLY via
  `contracts/`. Never import another context's domain/ or infrastructure/.
- Domain layer is pure: no DB, no fetch, no Date.now(), no randomness.
  Inject a Clock and an IdGenerator.

## Non-negotiable domain rules
1. A stock unit carries FOUR independent statuses — condition, ownership,
   customs status, availability. Never collapse them into one enum.
2. Transaction type (sale/exchange/loan/rental/consignment) is ORTHOGONAL to
   ownership. Enforce with a policy matrix, never with if-chains.
3. A certified part CANNOT ship without a valid linked release certificate.
   Override requires Quality role + reason + audit entry. This gate is sacred.
4. Consigned stock is NEVER counted in ANGA inventory value.
5. Money is integer minor units + currency code. Never floats. Ever.
6. Every business-significant event writes an immutable audit record.
   Nothing hard-deletes; use soft-delete + status.
7. All timestamps stored UTC, displayed East Africa Time.
8. Serial numbers are unique per part number, not globally.
9. Prohibited items (oxygen generators, explosive devices) are hard-blocked at
   quote, order and ship. No override.

## Conventions
- Files kebab-case. Types PascalCase. DB tables snake_case plural.
- Every state transition goes through the entity's state machine. No direct
  status assignment outside the domain layer.
- Errors: typed domain errors, never bare throws with strings.
- Migrations: one concern per migration, reversible, human-reviewed. NEVER run a
  destructive migration without explicit approval in the conversation.

## Commands
- `pnpm dev` / `pnpm test` / `pnpm test:e2e` / `pnpm db:migrate` / `pnpm db:seed`
- `pnpm typecheck` and `pnpm lint` must pass before any commit.

## Current phase
Phase 1 — AOG Desk. In scope: M4, M5, M9, M6(basic), M10(manual), M12(invoicing),
M13.1, platform. OUT of scope: rental engine, consignment, WMS depth, marketplaces.
If a task seems to require out-of-scope work, STOP and ask.
```

**(This repo):** the actual current-phase status for ANGA-in-Gereji lives in `gereji-app/CLAUDE.md` (appended below the existing `@AGENTS.md` include), not as a standalone root file, and reads "Phase 0 — Foundation + Catalogue (M1)" rather than the Phase 1 text above.

---

## 5. Phase-by-phase build

Each sprint below is one to two Claude Code sessions. The prompts are written to be pasted directly.

---

### PHASE 0 — Foundation (4 weeks)

#### Sprint 0.1 — Skeleton & tenancy

> **Prompt:** Read CLAUDE.md. Set up the monorepo per docs/architecture: pnpm workspaces, Next.js 15 app, Drizzle + Postgres, Vitest, Playwright, Biome. Then implement the Platform context: organisations (tenants), users, sessions, and RBAC with the roles AOG_OFFICER, SALES, WAREHOUSE, QUALITY, CUSTOMS, FINANCE, ADMIN, CUSTOMER_PORTAL, CONSIGNOR_PORTAL. Use Postgres row-level security keyed on tenant id — every domain table gets a tenant_id and an RLS policy. Write tests proving a user in tenant A cannot read tenant B's rows through any query path. Plan first; don't write code until I approve.

**DoD:** app boots; login works; RLS cross-tenant test suite green; CI runs typecheck + tests on push.

*(This repo: tenancy/auth/RBAC already exist in Gereji and are reused — see the ADR. The "roles" list above is not implemented as new user roles; it becomes fine-grained permissions layered onto the existing 5 roles, added module by module as each module needs them.)*

#### Sprint 0.2 — Audit, documents, notifications

> **Prompt:** Implement three platform services. (1) Audit: an append-only `audit_events` table with actor, tenant, entity type/id, action, before/after JSONB, reason, timestamp, plus an `audited()` wrapper used by application services. (2) Documents: S3-compatible storage with content-addressed keys, SHA-256 hash stored, write-once semantics, signed URLs for download, and a PDF render service backed by Playwright. (3) Notifications: channel-agnostic dispatcher with email, SMS and WhatsApp adapters behind one interface, per-user preferences, and a `notifications_log`. Ship a stub adapter for each so tests don't hit the network.

**DoD:** any service call can emit an audit event; a PDF renders from a template; a notification fans out to two channels in tests.

*(This repo: only the audit piece is built in Phase 0, as `anga_audit_event` + `lib/anga/audit.ts`. Documents/notifications are deferred until a module actually needs them — Gereji has no existing PDF/email/notification pipeline to hook into yet.)*

#### Sprint 0.3 — Catalogue

> **Prompt:** Implement the Catalogue context per PRD M1.1–M1.5. Part master with PN normalisation (search-normalised column alongside the display form), manufacturer/CAGE, ATA chapter, UOM, alternates and one-way/two-way interchangeability, supersession chains, and the flags: serialised, rotable, shelf-life, hazmat class, export-controlled, prohibited. Include a search that finds "AN960-10" from "an960 10". Include the prohibited-item hard block as a domain rule with a test. Seed from seed/parts.csv.

**DoD:** 200 seeded parts searchable; supersession resolves; prohibited part cannot be added to any transaction (test proves it at the domain layer).

*(This repo: this sprint — adapted, smaller seed — is bundled into the same session as 0.1/0.2 above, since the Platform-equivalent work is much smaller when tenancy/auth already exist.)*

#### Sprint 0.4 — Parties

> **Prompt:** Implement Customers, Suppliers and the Approved Vendor List per M4.1–M4.4. Customers get credit limit, terms, currency, TIN/VAT profile, addresses, contacts, escalation contacts, and a fleet registry (registration, type, MSN, base). Suppliers get approval status with scope and expiry, certifications on file (AS9120 / ISO 9001 / ASA-100 / FAA AC 00-56), and an approval gate: creating a PO to an unapproved or expired supplier throws a domain error that only a QUALITY user can override, with the override audited.

**DoD:** AVL gate tested both ways; customer 360 screen shows fleet.

*(This repo: explicitly deferred to the next session after Phase 0 Foundation + Catalogue, to respect "one vertical slice per session.")*

---

### PHASE 1 — AOG Desk (8 weeks) — *the thing that earns money first*

#### Sprint 1.1 — RFQ intake

> **Prompt:** Implement M5.1–M5.3. One `rfqs` aggregate with multi-line items (PN, qty, acceptable conditions, required-by, aircraft reg, AOG flag) and a `source` discriminator: PORTAL, EMAIL, WHATSAPP, PHONE, MARKETPLACE. Build the unified RFQ queue board with SLA colouring. Build the email-ingestion adapter (webhook receives a parsed email, creates a draft RFQ needing human confirmation) and the WhatsApp inbound adapter behind the same interface. Availability check stub returns "no stock" for now — Phase 2 fills it in. Plan first.

#### Sprint 1.2 — Quote engine

> **Prompt:** Implement M5.4–M5.6. Quote with versioning and a cost build-up: part cost, freight, duty, VAT, clearance fee, handling, margin. Margin visible only to internal roles. Multi-currency with an FX rate snapshot captured at quote time and a configurable buffer percentage. Money as integer minor units throughout. Validity window with automatic expiry via a scheduled job. PDF generation. Accept/decline transitions. Write property tests over the cost build-up: total always equals the sum of components; margin percentage recomputes correctly at any currency.

**DoD:** a quote PDF that ANGA would actually send a customer; FX snapshot immutable after issue.

#### Sprint 1.3 — AOG case & SLA engine ★

> **Prompt:** Implement M9.1–M9.6, the highest-value module in this phase. AOG case with aircraft reg/type, operator, station, criticality, assigned officer. A milestone-based SLA clock: REQUEST_RECEIVED → PART_LOCATED → QUOTE_ISSUED → CUSTOMER_APPROVED → PO_PLACED → COLLECTED → IN_FLIGHT → LANDED → CUSTOMS_CLEARED → DELIVERED, each with target and actual timestamps. Support **pause reasons** (AWAITING_CUSTOMER, PUBLIC_HOLIDAY, CARRIER_DELAY, CUSTOMS_QUERY) with resumption, so elapsed SLA time excludes paused intervals. Escalation rules fire notifications on breach. Implement the clock as a pure domain function over an ordered event list — given events, compute elapsed, remaining, breached. Test-first with at least 15 cases covering overlapping pauses, pause-at-breach, and out-of-order events. Add a shift-handover view and a case timeline.

**DoD:** clock maths correct under every pause permutation; breach escalation notification fires in a test.

#### Sprint 1.4 — Purchase, shipment, delivery

> **Prompt:** Implement minimal M6 and purchasing: purchase order to a supplier (AVL-gated), shipment record with carrier/AWB/incoterm/declared value/dimensions, and proof of delivery capture. Link shipments to AOG cases so milestone timestamps update automatically when a shipment status changes. No warehouse depth yet — Phase 2 handles stock.

#### Sprint 1.5 — Customs job (manual) & invoicing

> **Prompt:** Implement M10.1–M10.3 at manual-entry depth: a customs job attached to a shipment with regime (HOME_CONSUMPTION, WAREHOUSING, TEMPORARY_IMPORT, TRANSIT, RE_EXPORT), declaration reference, entry date, assessed duty and VAT, bond reference, release date, and a per-regime document checklist that gates progression. Add a bond ledger: value, utilised, available, expiry, with an alert job at 80% utilisation. Then M12.1–M12.4: invoice, credit note, proforma, multi-currency with FX gain/loss, AR ageing, and payment capture with a mobile-money adapter interface (implement one provider, stub the rest). Customs milestones must push into the AOG SLA clock.

#### Sprint 1.6 — Customer portal & go-live

> **Prompt:** Implement M13.1: customer portal with RFQ submission, quote view and accept/decline, order and shipment tracking, live AOG case tracker, and invoice download. Portal users are scoped to their own customer via RLS — write tests proving customer A cannot see customer B's anything. Then produce a go-live checklist: seed migration plan, user training notes, runbook for the 24/7 desk, and a rollback plan.

**Phase 1 exit criteria:** three people run every AOG case in the system for two consecutive weeks with no spreadsheet fallback.

---

### PHASE 2 — The Shop: WMS + certificates (10 weeks)

#### Sprint 2.1 — Inventory core ★

> **Prompt:** Implement M2.1–M2.3, the foundation everything else stands on. Locations → zones → racks → bins, with a `customs_zone` attribute separating bonded from duty-paid physically. Stock units: serialised (1:1 with serial, unique per PN) and batch (quantity + lot + shelf-life expiry). Implement the four-axis status model exactly as specified in CLAUDE.md, each axis as its own column with its own state machine. Build a transition engine that validates against a declared transition table and refuses illegal moves, writing an audit event on every change. Rotable life data: TSN, CSN, TSO, CSO, last shop visit, warranty window. Plan first, and show me the transition tables before implementing.

**DoD:** illegal transitions impossible outside the domain layer; audit trail reconstructs any unit's full history.

#### Sprint 2.2 — Receiving, inspection, quarantine

> **Prompt:** Implement M2.4–M2.5. Goods receipt against a PO, incoming inspection (visual/dimensional, documentation completeness, quantity) with accept / quarantine / reject outcomes, and putaway with bin assignment. Quarantine is a queue owned by QUALITY; release requires a QUALITY user and an e-signature, both audited. Build the mobile receiving flow as a PWA screen with camera barcode scanning and an offline queue that syncs when connectivity returns.

#### Sprint 2.3 — Certificate & traceability vault ★★

> **Prompt:** Implement M3.1–M3.5. This is the module that unlocks Phase 3 revenue, so build it properly. Certificate entity: type (FAA_8130_3, EASA_FORM_1, UK_CAA_FORM_1, TCCA_FORM_ONE, CASA_FORM_1, ANAC_F100, COFC, ATA_106, TEARDOWN_REPORT, NON_INCIDENT_STATEMENT), issuing authority, issuing organisation approval reference, form serial, issue date, tag date, expiry, linked document (content-hashed, write-once). Trace chain: an ordered list of ownership hops from a regulated source to ANGA, each with its own document, rendered as a visual chain. Then the hard gate: `ShipmentService.confirm()` throws unless every certified line has a valid linked certificate of an accepted type; override requires QUALITY role plus a written reason, permanently audited. Finally, generate ANGA's outbound ATA 106 material certification form as a PDF populated from the unit record with an electronic countersignature. Structure the certificate record so an ATA Spec 2000 Chapter 16 electronic export is a later addition, not a refactor.

**DoD:** cannot ship a certified part without a cert; generated ATA 106 survives a customer document audit; trace chain renders end-to-end for a used rotable.

#### Sprint 2.4 — Availability & fulfilment

> **Prompt:** Replace the Phase 1 availability stub with the real M5.3 engine: check own stock → consigned stock → repairable pool → forecast repair returns → external sourcing, respecting reservations and allocations. Then M6.2–M6.5 in full: allocation of specific units, back-orders, pick lists, packing with ATA 300 packaging category and ISPM-15 flag, document-pack assembly (invoice + packing list + certificates + ATA 106 + DG declaration), and dispatch. Availability check must complete in under 2 seconds against 50,000 units — write a benchmark test.

#### Sprint 2.5 — Repair orders

> **Prompt:** Implement M11.1–M11.4. Repair order to an approved MRO vendor with scope, quoted TAT, cost ceiling and warranty status. TAT tracking with overrun alerts; the unit remains visible in inventory as IN_REPAIR with an expected return date that feeds the availability forecast. Vendor quote approval workflow when actual scope exceeds the ceiling. Return-to-service: capture the certificate, update condition to SV or OH, reset TSO/CSO, capitalise repair cost into unit value. Also implement M11.5 warranty capture at RTS — record warranty terms against the serial so a removal inside the window auto-flags a claim at intake before any out-of-warranty cost is incurred.

#### Sprint 2.6 — Shelf life, counting, landed cost

> **Prompt:** Implement M2.7 (shelf-life and cure-date monitoring with 90/60/30-day alerts and automatic quarantine on expiry via a nightly job), M2.8 (cycle counting with variance approval, plus full stocktake mode), M2.11 (min/max/reorder with a suggested replenishment run), and M12.8 (landed cost: allocate freight, duty, clearance and handling across receipt lines by value or weight, configurable, to produce true unit cost).

**Phase 2 exit criteria:** the warehouse runs on scans; zero certificate-less shipments; stock accuracy above 98% on a full count.

---

### PHASE 3 — Rental, Exchange & Consignment (12 weeks) — *the profit engine*

#### Sprint 3.1 — Rate cards & availability calendar

> **Prompt:** Implement M7.1–M7.6. Rate cards at PN or part-class level with daily/weekly/monthly rates, duration-tier pricing (rate steps down at 7/30/90 days), minimum rental period and minimum charge. Charge components: base rate, delivery, collection, damage waiver, insurance, late-return penalty, cleaning/inspection fee, extension rate. Customer-specific negotiated overrides. Then the availability calendar per serialised unit — booked, on hire, in transit, in repair, blocked — with reservation holds that expire, and a hard constraint that no serial can be double-booked. Enforce the no-double-booking rule with a database exclusion constraint over a time range, not just application logic.

#### Sprint 3.2 — Contract lifecycle ★

> **Prompt:** Implement M7.7–M7.11. A `hire_agreements` aggregate with a `type` discriminator: EXCHANGE, LOAN, RENTAL, LEASE — each with its own required fields and its own state machine, but one shared lifecycle skeleton (DRAFT → CONFIRMED → OUT → ON_HIRE → RETURN_PENDING → RETURNED → CLOSED, with a CONVERTED_TO_SALE terminal branch). Out-hire captures a condition report with photos, meter/hours reading where applicable, and an e-signed contract. Support extensions, early return, and swap-out. Return captures an inspection, a condition assessment against the out-hire report, damage charge raising, and restocking. Security handling: deposit, bank guarantee or credit hold, released on clean return. Show me the four state machines before you implement them.

#### Sprint 3.3 — Core control ★

> **Prompt:** Implement M7.12–M7.15, exchange-specific core control. A core due register: expected core PN/SN, due date, days outstanding, value at risk, with an ageing view. Escalation ladder sending reminders at T-7, T-0 and T+7, then automatic conversion of the agreement to an outright sale at list price at T+N per contract terms — generating the sales invoice and closing the core obligation. Core receipt flow: receive → inspect → route to repair → return to serviceable pool. BER handling: if the repair estimate exceeds the agreed ceiling, raise a customer decision task with options pay-excess / convert-to-sale / scrap, and hold the agreement until answered. Test the T+N conversion with a frozen clock across timezone boundaries.

#### Sprint 3.4 — Cycle billing engine ★★

> **Prompt:** Implement M7.16–M7.19. An automated cycle billing run (daily/weekly/monthly per agreement) that generates invoices for every active hire, with correct proration for part periods, stop-billing on the actual return date, minimum-charge enforcement, tier-rate transitions mid-period, extension re-rating, and zero-rated free-loan-under-warranty (billed at zero but utilisation tracked). Build the rate calculation as a pure function: given an agreement, a rate card, a period and an event history, return invoice lines. Then write property-based tests with fast-check asserting: (1) the sum of all period invoices for a completed hire equals a single whole-period calculation; (2) no day is ever billed twice; (3) no day between out and return is ever unbilled; (4) currency rounding never loses or creates minor units. Also add utilisation analytics per unit — days on hire over days owned, revenue per unit, payback against acquisition cost. This module handles money on a recurring basis; treat every edge case as a defect until proven otherwise.

**DoD:** the four properties hold across 10,000 generated cases; a 45-day hire spanning three calendar months produces three correct invoices unattended.

#### Sprint 3.5 — Consignment ★

> **Prompt:** Implement M8.1–M8.5. Consignment agreement: consignor, dates, commercial model (revenue share percentage / fixed handling fee / storage fee per unit per month), minimum sale price, currency, settlement cadence, ageing-return period, insurance responsibility. Consigned stock must be fully segregated — assert in tests that it never appears in any ANGA inventory valuation query. Every transaction on a consigned unit (sale, exchange, loan, rental) creates a consignor liability line at the moment of the event, with the correct split for that transaction type — the split rules differ per type and must live in a policy table, not in code branches. Then the consignor portal (M8.4): live stock, movements, ageing, transactions, downloadable statements. Then the automated monthly consignor statement and settlement file (M8.5): units sold and hired, gross, ANGA share, net due, storage fees, with a PDF and a CSV.

**DoD:** an OEM auditor can reconcile every unit and every movement from the portal alone; statements generate within one business day of month-end with no manual assembly.

#### Sprint 3.6 — Temporary import for hire movements

> **Prompt:** Implement M10.6. A rotable that goes out on loan or rental to a Kenyan or Ugandan operator and comes back must be handled as a temporary export/import so it is not duty-assessed twice. Link hire agreements to customs jobs with the TEMPORARY_IMPORT / RE_EXPORT regimes, track the return deadline against the customs permission period separately from the commercial return date, and alert when the customs deadline is nearer than the contract deadline. This is a real cash risk — model it explicitly.

#### Sprint 3.7 — Executive analytics

> **Prompt:** Implement M14.7: dashboards for revenue and margin by business line (rush-parts / shop / consignment), AOG SLA performance, rotable utilisation, stock ageing, core exposure, bond utilisation, and DSO. Build these as materialised views refreshed on a schedule, not live aggregate queries.

---

### PHASE 4 — Scale (ongoing)

| Sprint | Scope |
|---|---|
| 4.1 | Marketplace integration: canonical inventory export + generic inbound RFQ webhook; connect Rotabull first, then evaluate direct ILS / PartsBase / Locatory / ePlane |
| 4.2 | Rules-based auto-quote (M5.7), then a learned pricing suggestion once there is enough history |
| 4.3 | TANCIS / TRA declaration integration (M10.7), exemption certificate management |
| 4.4 | Pool management across multiple operators (M8.7) |
| 4.5 | Supplier portal (M13.3), public consumables webshop with mobile-money checkout (M13.4) |
| 4.6 | Open API + webhooks (M14.10); OCR certificate ingestion (M3.6); ATA Spec 2000 Ch.16 e-certificates (M3.8) |
| 4.7 | Multi-tenant SaaS packaging — sell PartsOS to other EAC distributors |

---

## 6. Testing strategy

| Layer | Tool | Coverage expectation |
|---|---|---|
| Domain (pure logic) | Vitest | **95%+** — this is where the business lives |
| Billing & SLA maths | fast-check property tests | The four billing invariants (Sprint 3.4) plus SLA clock permutations |
| State machines | Vitest, exhaustive transition tables | 100% of declared transitions, plus a test that every undeclared transition throws |
| Application services | Vitest with in-memory repos | Happy path + every domain error |
| API | Vitest + supertest | Auth, RBAC, tenant isolation on every route |
| Tenant isolation | Dedicated suite | Every table, every access path — run in CI on every push |
| E2E | Playwright | Six critical journeys (below) |

**The six journeys that must never break:**
1. AOG call → RFQ → quote → approval → PO → shipment → customs → delivery
2. Goods receipt → inspection → quarantine → QA release → putaway
3. Sale of a certified part with full document pack (and the blocked attempt without a cert)
4. Exchange out → core not returned → automatic conversion to sale
5. Rental out → mid-term extension → return with damage → final invoice
6. Consigned unit sold → consignor liability → monthly statement → settlement

---

## 7. Delivery timeline

```
Month 1        Phase 0  Foundation
Month 2–3      Phase 1  AOG Desk                    ← first revenue system, go live
Month 4–6      Phase 2  WMS + Certificate vault     ← warehouse opens
Month 7–9      Phase 3  Rental / Exchange / Consignment  ← OEM conversations become credible
Month 10+      Phase 4  Scale
```

Aligned to the deck's capital sequencing: Phase 1 software lands with the Step 1 rush-parts launch, Phase 2 with the Step 2 warehouse, Phase 3 with the Step 3 consignment push. **Do not build Phase 3 early.** The consignment engine's requirements will change materially once real OEM term sheets exist, and building it against imagined terms is the most expensive mistake available here.

---

## 8. Budget reality check

| Item | Annual |
|---|---|
| Hosting (app, Postgres, Redis, storage) | $1,800–3,600 |
| Sentry, uptime, email, domain | $600–1,200 |
| WhatsApp Business API / SMS | $600–2,400 (volume-dependent) |
| Claude Code subscription | $1,200–3,000 |
| Rotabull or marketplace subscriptions (Phase 4) | $6,000–24,000 |
| **Phase 1–3 run cost** | **≈ $4,000–10,000/yr** |

Against the deck's $35,000 software allocation across Steps 1 and 3, this leaves meaningful headroom for the engineering time — and compares with roughly $250/user/month for a comparable cloud aviation ERP that would still have no EAC customs, no TRA fiscal receipting, and no mobile money.

---

## 9. First three prompts, verbatim

**Prompt 1 — repository and decisions**

> I'm building ANGA PartsOS, an aviation spare parts sales/rental/consignment platform for East Africa. Read docs/prd/ANGA-PartsOS-PRD.md fully. Then, in plan mode, propose: (a) the monorepo structure per §3 of the implementation plan, (b) the initial Drizzle schema for the Platform and Catalogue contexts only, and (c) three ADRs — SEAL boundary, multi-tenancy approach, money representation. Do not write any code yet. I want to review the schema shape before a single migration exists.

**Prompt 2 — domain glossary**

> Create docs/domain/glossary.md from PRD §5, then docs/domain/state-machines.md containing the declared transition tables for: stock unit condition, stock unit availability, hire agreement (all four types), AOG case milestones, and customs job regimes. These tables are the source of truth — code will be generated from them, so make them exhaustive and mark every transition with the role permitted to perform it.

**Prompt 3 — foundation**

> Execute Sprint 0.1 from the implementation plan. Monorepo scaffold, Next.js 15 app, Drizzle + Postgres, Vitest, Playwright, CI. Then the Platform context: organisations, users, sessions, RBAC with the nine roles, and Postgres row-level security keyed on tenant_id. Finish with a tenant-isolation test suite that attempts cross-tenant reads through every query path and proves they fail. Stop after the tests and show me the results before committing.

---

## 10. Anti-patterns to watch for

| Symptom | Fix |
|---|---|
| Claude Code proposes a single `status` column on stock units | Reject. Four axes, always. Point it back at CLAUDE.md rule 1 |
| Billing logic creeping into the API layer | Rate calculation is a pure function in `core/hire/domain`. Nothing else may compute money |
| Direct table reads across bounded contexts | Route through `contracts/`. Add a lint rule banning cross-context deep imports |
| "I'll add the audit trail later" | Never happens. `audited()` wrapper from Sprint 0.2 or it doesn't merge |
| Floats for currency | Integer minor units. Add a lint rule and a schema test |
| A certificate gate with a convenient bypass flag | The gate is the product. Override is role-gated, reasoned and audited — nothing else |
| Growing "utils" and "helpers" directories | Every function belongs to a bounded context. If it doesn't, the context is missing |
| Phase 3 features appearing in Phase 1 sessions | Stated scope in CLAUDE.md "Current phase" — update it every phase and hold the line |
