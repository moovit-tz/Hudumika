# §8 SuperAdmin control plane and commercial data products

This document is for engineers and platform staff working on Hudumika's data control plane. It covers how SuperAdmin staff monitor the platform, investigate a customer's records, and build and sell aggregated data products.

| | |
|---|---|
| Migration | `996_data_products.sql` |
| API | `routes/staff-data.routes.ts` (`/v1/staff/data`) and `routes/data-products.routes.ts` (`/v1/data-sharing`, `/v1/data-products`) |
| Services | `services/data-products/` (`sources`, `engine`, `governance`, `monitoring`, `runs`, `catalog`) |
| Console | `apps/web/src/pages/console/ConsoleData.tsx`, at `/console/data`, `/console/data/products/:id` and `/console/data/investigations/:id` |
| Background job | `data-products`, every 10 minutes: queued runs, scheduled refreshes, retention purge |
| Tests | `src/tests/data-engine.test.ts` (engine, 6 tests) and `src/tests/data-products.test.ts` (routes, 9 tests) |

## Three activities, three permissions

Monitoring, investigation and commercial datasets are separate activities. Each has its own permissions; holding one never grants another.

| Activity | Permissions | Role template |
|---|---|---|
| Monitoring (aggregates only) | `data.monitor` | Platform Analyst (also has `data.define`) |
| Identifiable investigation | `data.investigate`, `data.unmask`, `data.export_identifiable` | Support Investigator (scoped to the customers they own) |
| Commercial datasets | `data.define`, `data.publish`, `data.entitle` | Commercial Publisher |
| Governance and second-person approvals | `data.govern`, `data.approve` | Data Steward (platform-wide) |

Every call writes `staff_audit_log`. Investigations never create a `staff_access_sessions` row, so there is no impersonation. The routes refuse impersonated sessions (`requireStaffMember`).

## Monitoring

`GET /v1/staff/data/monitor` returns 22 metrics in 7 groups:

- Adoption
- Assets
- Service
- Store
- Rental
- Insurance and finance
- Integrations

Every metric carries its definition, unit, denominator, source columns, freshness, coverage (workspaces contributing) and `filters_applied`. A metric that ignores a filter says so rather than pretending.

The filters are period, country, industry, asset class, provider and workspace.

- Unknowns stay visible. For example, "Assets with no industry recorded" and contracts on assets with no class are both reported.
- Assets are counted once per VIN or serial number across workspaces.
- Workspace rows only cover workspaces in the staff member's customer scope.

## Governance

### Field catalogue

`data_field_catalog` is synced from `information_schema` for every table a source or subject reads.

- Columns that look personal or sensitive are classified as such automatically.
- Everything else starts **unreviewed**.
- A sync never loosens a decision a steward has made.

Console access and commercial use are recorded separately: `authorized_uses` and `commercial_eligible`. A database CHECK stops personal, sensitive or unreviewed fields from ever being marked commercial.

A commercial definition is refused (409) until every field in its lineage is cleared.

### Disclosure policy

`data_policy` holds a single row with these settings. Changing it is audited, with the before and after values.

- Minimum workspaces and records per cell
- Dominance limit
- Stricter minimum for restricted sources
- Rare-value threshold
- Preview and export limits
- Longest period
- Export expiry
- Investigation lifetime
- Whether identifiable exports need approval
- Retention of derived results

### Consent

- Only the workspace itself opts in or out, through `PUT /v1/data-sharing`. This needs an admin acting as a person (not an API key) and the current consent text version.
- A workspace that has never decided is excluded from commercial data.
- Staff record contract terms in `data_participation_terms`: excluded sources, and rights to restricted sources (which need a contract reference). Terms never opt anyone in.
- Restricted sources (insurance portfolio) need consent **and** a recorded right.
- Withdrawing consent removes the workspace from the next computation.

## The engine (`engine.ts`)

`computeDataset(spec, policy)` takes these steps in order:

1. Fetch observations from the source for the period.
2. Apply consent, terms and rights (commercial purpose only; operational sees every workspace).
3. Convert money to USD at the nearest `fx_rates` rate within 45 days. Values with no rate are counted as missing and left out.
4. Coarsen rare dimension values to `other`. `unknown` stays a visible value.
5. Aggregate, then apply primary suppression: too few workspaces or records, or one dominant contributor.
6. Apply complementary suppression across every one-dimension margin (period included), so a blanked cell cannot be recovered by subtraction.
7. Apply filters **after** suppression. Filtering to a single blanked cell returns it blank.
8. Apply the row limit.

The result includes a quality report: suppressed shares, coverage, unknowns, coarsening, missing exchange rates and the observed range.

Contributor and record counts are banded, never exact.

### Sources

Each source's notes state how it treats returns, cancellations and missing data, and whether figures are observed or derived.

- **`parts_demand`**
  - Store order lines give sold, returned and cancelled quantities, sales value and realised unit price.
  - Lost, expired or cancelled aviation RFQ lines give unmet demand.
  - Stock position is a snapshot taken today.
  - Observed sales are kept separate from unmet demand.
- **`maintenance`**
  - Completed job cards give turnaround, labour cost and parts cost.
  - Component removals are also counted.
- **`rental`**
  - Measures: hire days, available fleet days, utilisation, and advertised, agreed and realised rates.
  - Advertised prices are kept separate from realised ones.
- **`insurance_portfolio`** (restricted)
  - Measures: policies, median rate, claim frequency, loss ratio.
  - Attributed to the insurer.

## Definitions, runs and exports

- **Definitions** are versioned: saving a key again retires the previous version. Each version records its lineage (the fields it reads) and an optional weekly or monthly refresh.
- **Runs** freeze a result:
  - each run is claimed with `FOR UPDATE SKIP LOCKED`;
  - each run keeps the definition's dimension order;
  - results are purged after the retention period.
- **Dataset exports** need a stated purpose and expire.
  - Only the requester can download, and every download is logged in `data_export_access`.
  - The requester or an approver can revoke an export, which purges its payload.

## Investigations

`POST /investigations` needs:

- a customer inside the staff member's scope (otherwise 404);
- a case reference;
- a purpose of at least 15 characters;
- the subjects needed (assets, customers, job cards, orders, hire, policies, loans, repayments).

An investigation expires after `investigation_hours`.

- **Masking.** Reads are masked by default. Any column not classified public, internal or confidential is masked.
- **Unmasking** needs `data.unmask`.
- **Logging.** Every read is logged to `data_access_log` and `staff_audit_log`, with the purpose recorded as `CASE: purpose`.
- **Identifiable exports** need `data.export_identifiable`. When the policy says so, they need a **different** person's approval. They expire within 7 days.

## Data products

The lifecycle is propose → approve rights → define → check → submit → review and publish → sell → deliver and meter → renew, withdraw or revoke.

- **Two-person rule.** The person who approves rights cannot be the proposer. The reviewer cannot be the submitter.
- **Definitions.** `define` needs an active commercial definition on the product's source.
- **Checks.** `check` runs these:
  - dataset computed;
  - every field cleared;
  - rights approved, including the restricted basis where the source is restricted;
  - cohort large enough;
  - something publishable left after suppression.
  - Missing exchange rates and stale data produce warnings, not failures.
- **Publishing** freezes the checked result as version N and supersedes the previous version.
- **Seeded catalogue.** `POST /products/seed` adds four proposals with full catalogue text:
  - parts demand and availability index;
  - maintenance and component benchmark;
  - rental utilisation and pricing benchmark;
  - insurance portfolio benchmark (restricted, complimentary to contributing insurers).
- **Entitlements:**
  - An entitlement covers exactly one version: the current published one.
  - Detail is `standard` (every period) or `summary` (latest period only).
  - Each entitlement lists its delivery channels and has an expiry.
- **Billing:**
  - A priced entitlement raises a `subscription_invoices` row of kind `data_product`, in USD and due.
  - Access starts only once the invoice is paid; it activates when it is next requested.
  - The dunning ladder skips `data_product` invoices, so an unpaid data purchase never locks the buyer's workspace.
  - A complimentary entitlement needs a reason.
- **Delivery:** `GET /v1/data-products/:key/data?version=N` returns JSON (dashboard or api channel) or CSV (download channel).
  - Usage is metered per channel in `data_usage`.
  - Expired, revoked and wrong-version requests are refused, and suppressed cells stay blank.
- **Withdraw** stops new sales; current buyers keep access until their entitlements expire.
- **Revoke** ends all access at once and purges published results.

## What the tests prove

`data-products.test.ts` creates disposable tenants and places real store orders through the store API (in this month, under a user-assigned country code). It then shows:

- the four roles' powers are disjoint;
- a MANAGER cannot opt a workspace in;
- contract terms do not opt anyone in;
- a non-participant's sales never reach a commercial cell, but do appear in operational analytics, under that permission;
- suppression (cohort and complementary) survives filtering and delivery to buyers;
- a buyer gets only the version bought, only after payment, until expiry, and loses access on revocation; summary detail and the CSV are checked too;
- investigations are masked, unmaskable with permission, logged, scope-limited and create no access session;
- an identifiable export needs another person's approval, and revoking it stops downloads;
- withdrawing consent changes the next computation.

The test restores the field decisions it made, opts its sellers back out, revokes its products and staff, and resets the tenants' country.

## Workspace side

Workspace ▸ Settings ▸ Data Sharing & Products (`apps/web/src/pages/settings/data-sharing.tsx`) shows:

- **Consent.** The consent text and the workspace's current decision. Only administrators see the buttons to change it.
- **Purchased data.** What this workspace has bought, with a dashboard view and a CSV download for each.
- **Catalogue.** The published products, each with its audience, question, methodology, limitations, permitted use, coverage, delivery, price and a sample.

There is no self-serve checkout. A purchase is granted by a Commercial Publisher in the console, which raises a billing invoice.

## Not yet done

- There are no real buyers or prices. The seeded prices are placeholders for the commercial team, and nothing has been sold.
- The new screens have been checked only up to the console's Monitoring tab. The rest wait on a browser session (the dev session hit the idle lock).
