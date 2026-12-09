# Gulax: one build prompt (supersedes the 2026-12-07 11-section brief)

Paste this whole file to the agent that will build. It is the single source for what Gulax is,
what already exists, what is missing, how to build it, how to test it and what demo data to load.

Repository: `D:\Apps\Hudumika`. Read `CLAUDE.md`, `AGENTS.md`, `docs/gereji/COORDINATION.md` and
`docs/gereji/MULTI_INDUSTRY_REDESIGN_AUDIT.md` before writing code. Where this prompt and an older
document disagree, this prompt wins.

---

## 1. What Gulax is

Gulax (formerly Gereji) is a multi-industry spares and servicing platform that runs on Hudumika.

- **Spares marketplace.** An autospares shop (or any parts business) opens its own storefront
  inside the Gulax marketplace and sells there.
  - **Industries.** The shop picks one or more industries: cars, motorcycles, bajaj/tuk-tuks,
    boats and outboards, generators, aircraft, air compressors, air conditioners, or a custom
    industry.
  - **Environment.** That choice sets up catalogue fields, compatibility (which part fits which
    machine), units of measure, terminology and compliance rules.
  - **Sale or hire.** Each item or unit is **for sale, for hire, or either**. Stock stays one
    balance whichever way it leaves.
  - **Two price levels:**
    - **verified garages and fundis** buy at the shop's **trade (discounted) price**;
    - **machine owners** buy directly at the **retail price**.
- **Servicing.** Workshops and independent technicians ("fundis": an aircon tech, a motorcycle
  mechanic, a generator technician) keep every customer machine on a service plan. Plans are
  driven by distance (km/miles), running hours (engine, flight, hydraulic), cycles or calendar
  time, whichever comes first. Each key component has its own interval: engine, tyres, brakes,
  battery, chain, impeller and so on.
- **Customers** get a digital service card per machine, service reports, and reminders that
  actually arrive (in-app, email, or SMS through Hudumika SMS, with consent) for what is due and
  why.
- **Insurance marketplace.** Insurers sell cover in two lines:
  - **machine cover** for owners' cars and other machines;
  - **garage business cover** for workshops: premises and tools, public liability, and customer
    vehicles in the garage's custody.
- **Asset financing marketplace**, for any financeable machine, not only cars.
- **SuperAdmin data layer.** Hudumika staff can monitor and analyse data across all tenants
  (workspaces, users, machines, service history, spares, policies, loans) and turn it into
  governed, consented, anonymised data products that can be sold.

**ANGA is dropped as a product.** Aviation becomes one industry like the others. Its strict rules
(certificates, quarantine, prohibited parts, AOG urgency, licensed sign-off) become the aviation
**compliance pack**, which any industry that needs strict traceability can switch on. ANGA's
records move into the shared catalogue (§5.4).

### 1.1 The name

The product is **Gulax** everywhere a person sees it. That covers the UI, page titles, emails,
SMS sender text, the Hudumika app tile, the Ondi client display name, docs and the domain
(`gulax.<domain>`). The code still lives under `gereji/` until the rename workstream (§5.0) moves
it, so paths in this prompt still say `gereji`.

## 2. Non-negotiable rules

1. **Tenant isolation.**
   - Every query has an explicit `tenant_id` filter and runs inside `withTenant()`.
   - Row-Level Security is ENABLED and FORCED on every new table, with a tenant policy.
   - Only the audited staff paths use `dbPlatform`. Prove isolation across tenants in tests.
2. **No fabrication.**
   - No invented records, providers, prices, insurer or lender decisions, or camera events.
   - No timer pretending to be an integration, and no "sent" or "paid" without the real call.
   - A missing provider gets an honest sandbox or manual-decision path that is labelled as such.
3. **Demo data is labelled demo data.**
   - It lives in seed scripts and in demo tenants only.
   - It is never mixed into a real tenant, never shown as live activity, and can be removed by the
     same script.
4. **Migrations.**
   - Use the next free number in the range your agent owns (see `COORDINATION.md`).
   - Make them idempotent (`IF NOT EXISTS`, guarded `ALTER`). Never rename or edit an applied one.
   - Apply only your own.
5. **Ownership and coordination.**
   - Read `COORDINATION.md` first and update your status row there.
   - Edit shared files line by line and don't overwrite the other agent's work.
   - Don't restart a server another agent started.
6. **Irreversible steps need the user's approval:** deleting data, retiring routes, cutting over
   from gereji-app.
7. **Money** goes through Hudumika FinOps (GL, invoices, payments, deposits, loans). No second
   ledger.
8. **Before calling anything done**, run `npm run verify` at the repo root, plus each Gulax
   project's own typecheck, lint and tests.

## 3. Architecture (Tuma-style split)

Follow `tuma/tuma-api` + `tuma/tuma-web`:
- two sibling projects, deployed separately;
- the web app talks to its API only over HTTP;
- identity comes from Ondi.

```
browser ─► gereji/gereji-web  (Next.js, port 3000; Auth.js + Ondi OIDC; tokens stay server-side)
              │  HTTP + the user's Ondi access token
              ├─► gereji/gereji-api  (Fastify + Kysely, port 3003)  — Gulax domain
              └─► Hudumika API       (apps/api, port 3001)           — shared platform services
gereji-api ─► Hudumika API (service calls for customers, invoices, notifications, documents …)
```

**gereji-api owns:**
- industries and industry packs, workspace profiles and roles, provider (fundi) accounts and
  assignments;
- the unified catalogue, compatibility, sale and hire modes, unit commitments and hire contracts;
- machines/assets, components and meters;
- service templates, plans and schedules, bookings, inspections, sign-off and digital service
  cards;
- the reminder engine and its scheduled job, plus cameras.

**Hudumika API owns** (reached over HTTP, never by reading its tables from the web app):
- Ondi identity, memberships and entitlements;
- the customer master (Contacts);
- FinOps (invoices, payments, GL, deposits, loans);
- Notifications, Email, SMS and WhatsApp;
- the document vault (Drive), Tasks, Calendar and Workflow Studio;
- the insurance and finance marketplaces (§6, §7);
- the staff console and data products (§8).

**gereji-web** reads and writes only through those two APIs. It has no database driver. Its
`lib/data/*` modules are typed clients.

**gereji-app** (legacy) is frozen. It is retired only after parity is proven and the user
approves.

## 4. Review: what exists today (2026-12-08)

Status key:
- **Done** — built and verified.
- **Partial** — built, but gaps are listed.
- **Broken** — built, but doesn't work in real use.
- **Missing** — not built.

### 4.1 Platform and the split

| Area | Status | Evidence | What's wrong or missing |
|---|---|---|---|
| gereji-web / gereji-api split | Partial | `gereji/gereji-web`, `gereji/gereji-api` (7 route files, ~2,300 lines) | Only **6 web pages** call gereji-api (`industries`, `fundi`, `customer-portal`, `reminders`, `unified-catalogue`, the cart drawer) plus cameras. ~27 `lib/data/*` modules still call `apps/api /v1/gereji/*`. Decide per domain where it lives and move it. |
| **gereji-api authentication** | **Fixed 2026-12-08** (identity now resolved by Hudumika; see `COORDINATION.md`). Was Broken: | `gereji-api/src/index.ts:31`, `middleware/auth.ts` | Ondi access tokens are **RS256** (`apps/api/src/lib/oidc.ts`). gereji-api verifies an **HS256 shared secret** (`JWT_SECRET`, with a public default). Real sign-ins are therefore rejected. Tests pass only because they sign their own HS256 tokens. Fix: verify against Ondi's JWKS like `tuma-web/src/server/adapters/ondi.ts`, with no fallback secret. Also check the user is active, the session isn't revoked and the current role (`apps/api/src/middleware/auth.ts` from line 167). Map Ondi roles to Gulax roles. Ondi tokens carry no `customer_id`; resolve it server-side. |
| Entitlement gate | **Fixed 2026-12-08** (Hudumika enforces it on `/v1/gereji/me`). Was Broken: | `requireGerejiEntitlement` | Fails open on DB error. A workspace with the entitlement off still gets in if it ever configured industries. |
| gereji-api running in dev | Missing | `/health` on 3003 doesn't answer | Add it to the dev startup docs and scripts, and to deploy (Contabo nginx, Dockerfile target). |
| Hudumika app integration | Partial | Customers and FinOps used via `apps/api` | Reminders, bookings and cards don't use Notifications, Calendar, Tasks, Drive or Workflow Studio. See §5.10. |

### 4.2 Accounts, industries and spares

| Area | Status | Evidence | What's wrong or missing |
|---|---|---|---|
| Industry selection and packs | Partial | `gereji-api/src/lib/industry-templates.ts` (cars, motorcycles, bajaj, marine, generators, aviation, compressors, ac, custom); `routes/industries.routes.ts`; migration 968 | Packs carry terminology, meters, tasks and report fields. Missing: catalogue attribute sets and compatibility schema per industry; an onboarding wizard that sets the environment; per-industry UI adaptation across the app. |
| Profiles, roles, fundis, fleets | Partial | `routes/profiles.routes.ts` (profiles, contractor assignments, fleet authorisations) | No self-service sign-up for an independent fundi or a spares seller (each needs an own workspace, via Ondi). No invitation flow into Ondi. Role names don't match Ondi's. |
| Unified catalogue, sale/hire modes | Partial | `routes/catalog-unified.routes.ts` (units, commit/release, reconciliation); hire in `apps/api gereji-hire.routes.ts` (migration 962); store in `gereji-store.routes.ts` | Sale vs hire mode per item/unit exists only on "transactable units". Store, hire and catalogue are three surfaces, not one. Store payment verification goes nowhere (no route confirms a mobile-money or bank payment). |
| ANGA | To retire | 5 route files `apps/api/src/routes/gereji-anga*.ts`, `/dashboard/anga/*`, `anga_*` tables | UI already de-branded (home card and switcher removed; Operations ▸ Aviation link). Its data and rules aren't yet in the unified catalogue / aviation pack. |

### 4.3 Servicing and reminders

| Area | Status | Evidence | What's wrong or missing |
|---|---|---|---|
| Assets, components, meters | Partial | `apps/api gereji-assets.routes.ts` (migrations 943, 952, 953); `service-plans.routes.ts` (readings, component replace, tyre rotation) | Good base: engine swap keeps the odometer, tyre positions exist. Missing: one registry UI per customer across industries; meter readings from customers and fundis; stale-meter handling in the UI. |
| Service templates and schedule engine | Partial | `service-plans.routes.ts` (templates, apply, schedule, record); `lib/service-schedule-engine.ts` + tests; migration 969 | Templates cover the user's list well (see §6). Missing: tenant-editable versioned templates in the UI; per-component plans visible to customers; overdue/due-soon dashboards. |
| Bookings, sign-off, digital service card | Partial | `bookings.routes.ts` (bookings, transitions, service cards, amend, customer portal) | Missing: inspection checklist, estimate → customer approval, work, sign-off; link to job cards and FinOps invoices; a printable/shareable service report; the card shown to customers in their own login. |
| Reminders | Partial | `reminders.routes.ts` (list, preferences, `run-evaluation`, manual), `local_comms_capture` | **Nothing is ever sent.** No scheduled evaluation job; `run-evaluation` is manual. No call to Hudumika Notifications/Email/SMS/WhatsApp. Insurance renewal and loan-instalment reminders are not wired. |
| Customer portal | Partial | `customer-portal/page.tsx`; route `/customer-portal` | Ondi blocks the `CUSTOMER` role from Gulax (`gerejiRoleFor`). The fleet-rep login path isn't proven end to end. |

### 4.4 Marketplaces, data layer, cameras, tests

| Area | Status | Evidence | What's wrong or missing |
|---|---|---|---|
| Insurance marketplace (§6) | Done, with gaps | `apps/api gereji-insurance-market.routes.ts`, migrations 994–995, `docs/gereji/INSURANCE_MARKETPLACE.md`, screens `insurance/market` | Gaps (from the doc): no insurer API adapter (manual decision only, honestly); no expiry/lapse sweep or renewal reminders; no commission clawback; the claim → service card link isn't shown; documents are references only. |
| Financing marketplace (§7) | Done, with gaps | `gereji-finance-market.routes.ts`, migrations 990–993, `FINANCE_MARKETPLACE.md`, screens `store/finance/market` | Lender decisions are manual (no lender API). Instalment reminders aren't wired to the reminder engine. Only vehicles are tested; equipment classes are not. |
| SuperAdmin data layer (§8) | Done, with gaps | migration 996, `/v1/staff/data`, `/v1/data-products`, console `/console/data`, `DATA_PRODUCTS.md` | Not yet fed by gereji-api domains: service history, component failures, spares demand, hire utilisation. No real buyers or prices yet (placeholders). Browser check incomplete. |
| Cameras | Partial | gereji-api `cameras.routes.ts` (now add/remove + Settings ▸ CCTV Cameras) | gereji-web's rail reads camelCase but gereji-api returns snake_case. HLS needs `hls.js` (pending user approval). RTSP needs go2rtc. |
| Demo data | Partial | `gereji-api/src/scripts/seed-multi-industry-demo.ts` | **Thin:** 14 inserts — 2 customers, 2 assets, 1 booking, 1 card, 1 reminder. No demo for spares sellers, fundis, insurers, lenders, policies, loans, hire, data products or cameras. |
| Tests | Partial | 13 cases in `gereji-api/src/tests` (journeys A–G); apps/api tests for §6–§8 | gereji-api journeys use fake HS256 tokens. No browser test of any journey. |

## 5. What to build (workstreams, in order)

Each workstream ends with tests and a browser check as the affected user (see §8). Don't start
one until the one before passes.

### 5.0 Rename to Gulax

**User-facing (do first, low risk).**
- Every visible "Gereji" becomes "Gulax": UI strings in all 4 languages, page titles, metadata
  and favicon text.
- Also: email and SMS templates, the Hudumika app tile and nav entry, the Ondi client
  `display_name`, the Settings ▸ Modules labels, the docs.

**Code.**
- Rename `gereji/gereji-web` → `gulax/gulax-web` and `gereji/gereji-api` → `gulax/gulax-api`
  (package names, Docker targets, nginx server block, env var names with the old ones still read
  as fallbacks).
- Do it in one commit-sized step with `npm run verify` green before and after.
- Coordinate first: the other agent's open work moves too.

**API paths.**
- New `/v1/gulax/*`. Keep `/v1/gereji/*` as an alias until every caller has moved. Remove the
  alias only with the user's approval.

**Database.**
- Tables keep their `gereji_*` prefix. Applied migrations must never be renamed, and renaming
  live tables buys nothing.
- Record this in `AGENTS.md` so nobody "fixes" it later.

**Ondi.**
- Keep the existing client id (changing it would sign everyone out). Change only its display name
  and redirect URIs for the new domain.

### 5.1 Platform fixes (blockers, first)

1. gereji-api verifies Ondi access tokens against Ondi's JWKS.
   - Check issuer, audience and expiry.
   - Refuse to start in production without configuration; remove the HS256 secret path.
   - Then re-check the user, session and role against Hudumika, or call Hudumika's
     introspection/`/v1/gereji/me`.
   - Map Ondi roles to Gulax roles in one table. Resolve `customer_id` and fundi or fleet
     membership server-side.
2. The entitlement gate denies on error, and the Gulax entitlement is the only switch.
3. Rewrite the gereji-api tests to use real RS256 tokens from a test key set, the same path
   production uses.
4. Start gereji-api in the dev scripts and add it to the deploy config (prepared, not deployed).
5. Decide and document, per domain, which API owns it (table in §3). Move the gereji-web data
   modules accordingly, one domain at a time, keeping the old path working until the new one is
   verified.

### 5.2 Accounts, profiles and onboarding

Account types:

| Type | What they get |
|---|---|
| Spares seller (autospares shop) | Own workspace and own storefront in the Gulax marketplace; picks industries; sells and/or hires; sets retail and trade prices. |
| Workshop / garage | Own workspace; picks industries; job cards, plans, cards; buys spares at trade price once verified; can buy garage business cover. |
| Independent fundi | **Always their own workspace, working like an agent.** See the fundi rules below this table. |
| Fleet owner | Machines across providers; authorises providers; sees all cards. |
| Customer | Sees own machines, cards, reports, reminders, quotes, policies and loans; books service. |
| Insurer / lender partner | Works the marketplace queue (§5.7, §5.8). |
| Hudumika staff | Console and data layer (§5.9). |

**Independent fundi rules** (aircon tech, motorcycle mechanic, generator tech …):
- Own login, own customers, machines, plans, cards and reminders, which stay theirs.
- Can affiliate with several garages and spares shops at the same time, the way an agent works
  under several networks.
- A garage can assign them named jobs or machines (time-boxed, revocable, scoped). They see only
  what is assigned.
- Once verified, they buy at trade price.
- If a shop or garage sets a referral or job commission, it is paid through FinOps; Gulax never
  invents one.

- **Sign-up:** Ondi creates the identity and workspace. Gulax onboarding then asks: account type
  → industries → sale/hire → payment destinations → first machine or first catalogue item. It
  ends with the environment set.
- **Invitations:** staff, fundis, customers and fleet reps are invited through Ondi (email/SMS
  link), never with a password typed by someone else.
- **Permissions:** one role → permission table shared by web and API; the UI hides, the API
  enforces.

### 5.3 Industry environment

- An **industry pack** = terminology, asset identifier (plate, VIN, hull number, tail number,
  serial), meter types, catalogue attribute set, compatibility keys, service templates, report
  fields, compliance pack, default sale/hire behaviour.
- Built-in packs: cars, motorcycles, bajaj, marine (boats/outboards/inboards), generators,
  aviation (general aviation), air compressors, air conditioners. Plus a custom pack the workspace
  defines.
- A workspace can run several industries. Lists, forms and reports adapt to the industry of the
  record shown.
- **Compliance packs** (opt-in): aviation (certificates such as ATA 106 / Form 1 / 8130-3,
  trace chain, quarantine, prohibited parts, licensed sign-off, AOG urgency). Reuse ANGA's tested
  state machines from `gereji/gereji-app/docs/domain/state-machines.md`; don't rewrite them.

### 5.4 Spares: one catalogue, sale and hire

**Catalogue.**
- One catalogue item can have serialised or lot units.
- Each unit is `sale_only | hire_only | sale_or_hire`, plus a condition (new, used, refurbished,
  overhauled).
- Compatibility per industry: make/model/year/engine for vehicles; engine model for outboards;
  aircraft type for aviation; kVA/engine for generators; BTU/brand for ACs.

**Stock.**
- One stock balance. A commitment lock stops the same unit being sold, hired and fitted in a
  workshop at the same time.
- A hire return can put a unit into a maintenance hold.

**Sale.**
- Order → FinOps invoice → payment (M-Pesa/Tigo/Airtel/bank via the workspace's verified payment
  destinations) → verification step → fulfilment → receipt.
- Idempotent checkout (request key); a retry never deducts stock twice.

**Hire.**
- Quote → contract → deposit (GL 2180) → handover → return → damage assessment → settlement.
  This flow already exists in `gereji-hire`; fold it into the catalogue UI.

**Gulax marketplace (multi-seller).**
- **Storefronts.**
  - Each spares shop opens its own storefront: name, logo from its Hudumika workspace, industries,
    location, delivery or pickup options, verified payment destinations.
  - Buyers search across all shops by industry and compatibility ("parts that fit my Bajaj RE
    2019").
- **Two price levels per item:**
  - **retail** for machine owners;
  - **trade** for verified garages and fundis (a discount the shop sets per item, category or
    customer).
  - The buyer's price level comes from their verified account type, never from a field the buyer
    can edit.
  - A garage gets trade price after the shop or Gulax verifies it (business registration, TIN,
    workshop location). Verification can be revoked.
- **Buying.**
  - A garage buys for stock or for a specific job card; the parts land on that job.
  - An owner buys for their own machine; the part is recorded on the machine passport, with
    warranty.
- **Money.**
  - Each sale is the seller's invoice in FinOps, paid to the seller's verified destination.
  - If Gulax charges a marketplace commission, it is a separate FinOps line set by Hudumika staff,
    shown to the seller before they list.
- **Disputes and returns.** Return request → seller decision → refund or credit through FinOps,
  logged on both sides.

**ANGA into the shared catalogue (decided: migrate).**
- Copy every `anga_*` record into its shared home: parts → catalogue items with aviation
  attributes; stock units → units with the four status axes; suppliers, RFQs, quotes, receipts →
  their shared tables; certificates, trace chain and AOG → the aviation compliance pack. The
  mapping is in the audit's disposition matrix (§2).
- Write it as an idempotent migration with a reconciliation report: counts and totals per table,
  old vs new, which must match.
- Point `/dashboard/anga/*` and `/v1/gereji/anga/*` at the shared screens and API (redirects and
  aliases).
- **Ask the user for approval** before dropping the `anga_*` tables or the old routes. Until then
  they stay, read-only.

### 5.5 Servicing: plans, bookings, cards, reports

**Machines.** One registry per customer across industries, with:
- a passport per machine (identifier, make/model/year, meters, owner/fleet, fitted components);
- full history, appended only.

**Service plans.**
- A machine gets plans from the industry template, which the workspace can edit and version.
- Each task has an interval in days and/or meter (km, miles, engine hours, flight hours, hydraulic
  hours, cycles), a mode (`calendar_only | meter_only | whichever_first`), lead time and lead
  meter. Some tasks need licensed sign-off (aviation).

**Key components** (engine, tyres per position, brakes, battery, chain, impeller, filters, belts,
capacitors …):
- each has its own plan and its own wear record;
- swapping a component starts its interval fresh without touching the machine's meter.

**Meter readings** come from the workshop, the fundi, the customer (with a photo of the
odometer/hour meter) or telematics later. Flag stale or impossible readings.

**Workflow.** Booking (from a reminder, the portal or the desk) → check-in → inspection checklist
from the template → estimate → customer approval (in the portal or by link) → work (parts issued
from stock) → quality check / sign-off → **digital service card** + **service report** → FinOps
invoice → next due dates recomputed → reminders scheduled.

**Digital service card.**
- One per machine, showing completed services, deferred items, next due by date and meter,
  fitted parts with warranty, and the provider.
- Shareable by revocable link; visible in the customer's login.
- Internal notes are never shown.

**Service report:** a PDF/printable page per visit with findings, photos (Drive), parts, labour
and recommendations.

### 5.6 Reminders that actually arrive

- **Scheduled evaluation job** (daily, plus on every meter reading) computes due-soon, due and
  overdue per task, component, policy renewal and loan instalment. Use the same job locking and
  idempotency as Hudumika's jobs.
- **Delivery (decided: Hudumika SMS, inside the payment package):**
  - channels are in-app (Hudumika Notifications), email (Hudumika Mail) and **SMS through the
    Hudumika SMS app**, all over the API;
  - WhatsApp is out of scope for now;
  - SMS is **included in the workspace's Hudumika plan**: each plan carries a monthly SMS
    allowance, read from Hudumika's plan and quota system, not a separate Gulax setting;
  - usage counts against that allowance and shows in Settings ▸ Billing & Usage;
  - near the limit, the workspace owner is warned. At the limit, SMS stops and reminders fall
    back to in-app and email, marked "SMS not sent: allowance used", until the plan is upgraded or
    the month resets;
  - nothing is charged per message outside the plan;
  - the sender ID is Hudumika's (or the workspace's own, once approved by the SMS provider), with
    "Gulax" in the message text;
  - honours consent per channel, quiet hours, time zone, suppression and STOP opt-outs;
  - every send is recorded with the provider's result;
  - with no provider configured, the reminder is queued and shown as "not sent: no provider",
    never as sent.
- Each reminder carries a one-tap action: book, approve the estimate, renew the policy, pay the
  instalment.
- Fundis and workshops see a reminder queue for their own customers, and can send manual reminders
  through the same pipeline.

### 5.7 Insurance marketplace (finish it)

**Already built (§6):** insurer catalogue, products, quote request → offers → bind → policy →
premium collection through FinOps → claims (FNOL → assessment → approved estimate → repair job →
settlement to the workshop) → renewal.

**Still to build:**
- **Two lines of business.**
  - **Machine cover** for owners: cars first, then other insurable machines.
  - **Garage business cover** for workshops:
    - premises and tools;
    - public liability;
    - customer vehicles in the garage's custody (garage keepers' cover);
    - optionally, the workshop's own fleet.
  - Insurers publish products per line. A garage gets quotes from its own workspace using its
    profile (location, bays, staff, turnover, vehicles held per day) and the policy attaches to
    the workspace.
  - A claim for a customer's car damaged in the garage runs against the garage's policy, not the
    owner's.
- Renewal and lapse sweep through the §5.6 reminder engine.
- Commission clawback on cancellation.
- Claim ↔ service card ↔ job card link visible on both sides.
- An insurer partner portal for manual decisions.
- An adapter interface for a real insurer API, with no fake integration.

### 5.8 Financing marketplace (finish it)

**Already built (§7):** lender catalogue, application → lender offers → acceptance → disbursement
through the lending ledger (migration 961) → repayment schedule (frequency, balloon) → payoff →
ownership release.

**Still to build:**
- Equipment classes beyond vehicles (generators, outboards, compressors, ACs, aircraft parts).
- An insurance condition met by a §5.7 policy or eligible external cover.
- Instalment and arrears reminders through §5.6.
- A lender partner portal; collateral linked to the machine passport.
- Release documents in Drive.

### 5.9 SuperAdmin data layer (extend §8)

**Monitoring across all tenants:** workspaces, users, machines by industry, service activity,
spares sales and hire, policies, claims, loans, reminder delivery, provider performance.

**Analysis and data mining** on governed datasets:
- component failure rates by make/model/climate;
- service-interval compliance;
- parts demand by region and industry;
- hire utilisation;
- claim frequency and severity;
- loan performance against maintenance behaviour.

**Products to sell** (only with tenant data-sharing consent, anonymised, minimum group size
enforced, every export logged):
- market reports;
- parts demand forecasts for distributors;
- risk scores for insurers;
- residual-value curves for lenders;
- reliability indices for manufacturers.

Reuse §8's engine, definitions, runs, exports and billing; add Gulax datasets from gereji-api
through an API that only Hudumika staff can call.

### 5.10 Use the other Hudumika apps (all over the API)

| Need | Hudumika app |
|---|---|
| Identity, invitations, roles, entitlements | Ondi |
| Customers, fleet companies, suppliers | Contacts / CRM |
| Invoices, payments, deposits, GL, loans, commissions | FinOps |
| Reminders and notices | Notifications, Email, SMS, WhatsApp |
| Photos, reports, certificates, policy and loan documents | Drive (document vault) |
| Bookings on a calendar, technician availability | Calendar (booking pages) |
| Follow-ups, deferred work, claim tasks | Tasks |
| Approval chains (estimate approval, claim approval, payment verification) | Workflow Studio |
| Support chat with customers | Bliss |
| Staff monitoring and data products | Console, Data products |

## 6. Service catalogue per industry (check the templates against this)

`gereji-api/src/lib/industry-templates.ts` already has most of this. Verify each line exists as a
template task with the right interval basis, and add what is missing.

**Cars** (distance or calendar time, whichever first)
- Oil and filter.
- Brakes: pads, rotors, fluid.
- Tyres: rotation, balance, alignment, pressure, punctures.
- Fluids: coolant, transmission, power steering, washer.
- Battery and electrical: battery, alternator, starter, lights.
- Suspension and steering: shocks, struts, tie rods, bushings.

**Motorcycles** (distance or calendar time)
- Oil and filter, often shared with the clutch/gearbox.
- Chain, belt or shaft: clean, lubricate, tension.
- Tyres and brakes: tread, pressure, pads, fluid.
- Air filter and spark plugs.
- Clutch, throttle and brake cables.

**Bajaj / three-wheelers** (distance or calendar time)
- As motorcycles.
- Plus: differential oil, drum brakes and three-tyre rotation.

**Boat engines** (engine hours or season)
- Oil, and lower-unit gear oil.
- Water pump and impeller.
- Fuel system: fuel/water separator, carburettor or injectors, fuel stabiliser.
- Anodes and greasing.
- Plugs, belts and battery.

**Generators** (running hours)
- Oil and filter.
- Air and fuel filters.
- Spark plug (petrol) or glow plugs/injectors (diesel).
- Battery and load test.
- Fuel lines and tank: drain water, check for leaks.

**Aircraft, general aviation** (flight hours or calendar time; licensed sign-off)
- 100-hour and annual inspections.
- Oil and filter, with oil analysis.
- Airframe and controls, cables, landing gear, tyres, brakes, skin and rivets.
- Avionics, pitot-static and batteries.
- Magnetos, plugs, fuel lines and filters.

**Air compressors** (running hours or calendar time)
- Oil, for oil-lubricated units.
- Intake filter.
- Tank drain.
- Belts, safety relief valve and pressure switch.
- Separator and dryer elements.

**Air conditioners** (calendar time)
- Filters.
- Evaporator and condenser coils.
- Drain line.
- Refrigerant and leaks.
- Capacitors, contactors, wiring and fans.

## 7. Demo data everywhere

One script per API, idempotent and removable (`seed:demo` / `seed:demo --remove`). It writes only
to clearly named demo tenants, never to a real tenant.

**Workspaces:**
- two autospares shops with storefronts in the marketplace:
  - one for cars;
  - one for motorcycles, bajaj and generators, which sells and hires;
  - each with retail and trade prices;
- a verified car garage, which buys at trade price and holds garage business cover;
- a marine and outboard shop;
- an aviation parts and MRO shop (compliance pack on);
- two independent fundis (aircon tech, motorcycle mechanic);
- a fleet owner (boda-boda fleet + delivery vans);
- one insurer partner and one lender partner.

**People:** owner, manager, fundi, customer and fleet-rep users for each workspace, with Ondi
identities created through the real Ondi path. Credentials live in the seed's example-config file,
never in chat.

**Records** for every workspace:
- machines in each industry, with meter history;
- applied plans, with some services due soon, some due now and some overdue;
- completed visits with cards and reports;
- deferred items and reminders in every state;
- catalogue items with compatibility;
- sale orders through to payment verification: one garage trade order fitted to a job card, and
  one owner retail order recorded on the owner's machine;
- SMS reminders counted against the plan allowance, including one workspace at its limit that
  falls back to in-app and email;
- a hire contract through return and settlement;
- an owner's motor policy with a claim tied to a repair job;
- a garage business policy with a custody-damage claim;
- a loan from offer to two repayments;
- cameras on standby.

**Data layer:** consented demo tenants feed one published dataset and one sample data product.

The seed's guide lists every demo login and what to click to see each journey
(`docs/gereji/LOCAL_STARTUP_AND_DEMO_GUIDE.md`).

## 8. Testing and checks

**API tests** (real RS256 tokens), per journey:
1. Seller onboarding → industry environment → catalogue → idempotent sale → payment verification
   → invoice in FinOps.
2. Hire with deposit, return, damage and settlement; the commitment lock blocks a parallel sale.
3. Fundi account → own customer → machine → plan → reminder sent (or "not sent: no provider") →
   booking → sign-off → card → customer sees the card without internal notes.
4. A km-based and an hours-based plan computing due dates; a component swap restarts only that
   component.
5. Aviation compliance: quarantine and prohibited part blocked; licensed release succeeds.
6. Insurance: quote → bind → premium → claim → repair job → settlement → renewal reminder.
7. Financing: application → offer → disbursement → instalment reminder → payoff → release.
8. Data layer: a tenant without consent is excluded; minimum group size enforced; export logged.
9. Cross-tenant isolation on every new table; revoked fundi and fleet access stops at once.
10. Marketplace pricing:
    - a verified garage sees and pays the trade price;
    - an owner sees and pays retail;
    - an unverified garage pays retail;
    - a tampered price in the request is ignored.
11. SMS allowance: sends count against the plan; at the limit, SMS stops and in-app and email
    still go out with "allowance used" recorded.
12. ANGA migration reconciliation: counts and totals match, old and new; aviation gates still
    block on the migrated records.
13. Garage cover: a quote from the garage's profile → policy on the workspace → custody claim
    against the garage's policy.
14. Rename: `/v1/gereji/*` aliases still answer the same as `/v1/gulax/*`; no "Gereji" left in
    user-visible text (search the built output).

**Browser checks:** as each actor (owner, fundi, customer, fleet rep, insurer, lender, staff), at
390 px and 1440 px, light and dark, in both Gulax skins.

**Workflow matrix (§11)** in `docs/gereji/`: for every journey, list
`UI → web adapter → API route → tables → Hudumika app used → test → browser check`, each marked
pass/fail with the evidence.

**Run:** `npm run verify` at the root; typecheck, lint and test in `gereji-api` and `gereji-web`.

## 9. Order of work

0. §5.0 user-facing rename to Gulax. The code and folder rename waits until step 1 is green.
1. §5.1 platform fixes, because nothing else can be verified with real sign-in until they're done.
2. §5.2 accounts and onboarding, then §5.3 industry environment.
3. §5.5 servicing and §5.6 reminders (the core customer value).
4. §5.4 spares, including the ANGA migration (stop for approval before dropping anything).
5. §5.7 insurance and §5.8 financing gaps.
6. §5.9 data layer extension.
7. §7 demo data, then §8 full matrix.
8. Retire gereji-app, with the user's approval.

## 10. Decisions (recorded 2026-12-08)

**Made by the user:**
1. **Name.** The product is **Gulax** (§1.1, §5.0).
2. **ANGA.** Its records move into the shared catalogue and the aviation compliance pack. Old
   tables and routes are dropped only after the reconciliation matches **and** the user approves
   (§5.4).
3. **Fundis.** Each fundi has their own workspace and works like an agent: affiliated with several
   garages and shops, with assignments that can be revoked (§5.2).
4. **Reminders.** In-app, email and **Hudumika SMS**, with SMS included in the workspace's Hudumika
   plan allowance and no per-message charge (§5.6).
5. **Marketplace.** Spares shops open storefronts in Gulax. Verified garages and fundis buy at
   trade price; owners buy at retail (§5.4).
6. **Insurance.** Insurers cover owners' machines (cars first) **and** garages: premises and
   tools, liability, and customer vehicles in custody (§5.7).

**Made by Claude at the user's request ("do the decision"); the user can change any of them:**
7. **Data products.**
   - Tenants share data only if they opt in.
   - A Hudumika staff member with the data steward permission approves each product's price and
     each buyer in the console. No sale happens without that approval.
   - Tenants are not paid in version 1. They get the aggregate insight reports for their own
     industry free.
   - Revisit once real revenue exists.
8. **Insurers and lenders.**
   - No real partner is assumed. Decisions are made by hand by the partner's own users in their
     partner portal.
   - Demo partners exist only in demo tenants.
   - An API adapter is added when a real partner signs, with no placeholder integration.
9. **Live video.**
   - Add `hls.js` (a standard browser library) to gulax-web so HLS streams play in Chrome, Edge
     and Firefox.
   - RTSP cameras (most CCTV) go through **go2rtc**, which runs at the garage on a small on-site
     computer, and the garage pastes its HTTP URL in Settings ▸ CCTV Cameras.
   - Gulax doesn't host video.
   - Until a garage connects its own cameras, slots stay on standby; the public sample feeds are
     for the demo tenant only.
10. **Marketplace commission.**
    - None by default.
    - Hudumika staff can set a percentage per seller or plan. It is shown to the seller before
      they list, and charged as its own FinOps line.
