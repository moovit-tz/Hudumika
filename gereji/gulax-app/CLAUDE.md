@AGENTS.md

## ANGA PartsOS module

Aviation spare-parts sell/rent/consign module, built inside this app (not a separate repo).

- `docs/prd/ANGA-PartsOS-PRD.md` — full requirements, modules M1–M14.
- `docs/impl/ANGA-PartsOS-Implementation-Plan.md` — phasing/sprints, annotated with how each
  decision was adapted to Gereji's actual stack.
- `docs/domain/glossary.md` — domain language. Use these terms exactly.
- `docs/domain/state-machines.md` — declared transition tables. Source of truth.
- `docs/adr/0001-anga-tenancy-and-money.md` — SEAL boundary (N/A), tenancy (`companyId`
  app-layer scoping, no RLS), money (new `anga_*` tables use integer minor units; legacy
  Gereji tables stay `real`), roles (no new roles — `view:anga`/`manage:anga` permissions
  on the existing 5 roles).

**Current phase:** Phase 0 (Foundation) and Phase 1 (AOG Desk) done; Phase 2 (The Shop)
started. Shipped so far:
- Platform audit hook (`anga_audit_event`).
- Catalogue (M1): `anga_part`/`anga_part_alternate`, PN normalisation, `/dashboard/anga`.
- Parties (M4): `anga_customer` + `anga_aircraft` (fleet registry, "customer 360" at
  `/dashboard/anga/customers/[id]`), `anga_supplier` + `anga_supplier_certification`
  (`/dashboard/anga/suppliers`), and the AVL gate itself (`lib/anga/avl.ts`,
  `assertSupplierApproved`) — pure and unit-tested, but **not yet wired into a PO flow**
  since purchase orders don't exist until M6. Override-by-Quality-role (the other half of
  M4.4) is still deferred per ADR-0001 decision 4.
- RFQ intake (M5.1–M5.3, Sprint 1.1): `anga_rfq`/`anga_rfq_item`, the queue board at
  `/dashboard/anga/rfqs`, and `POST /api/anga/rfqs/ingest` — a channel-agnostic intake seam
  for a future email/WhatsApp adapter to call. **No real email-parsing or WhatsApp Business
  API integration exists** — there's no credentials/infra for either in this codebase.
  `aircraftReg`/`requiredBy`/`aogFlag` live on the RFQ header, not per-line as the PRD's
  literal M5.2 wording suggests (see the plan notes from that session). Availability
  checking (M5.3) is still a stub — every RFQ requires manual sourcing.
- Quote engine (M5.4–M5.6, Sprint 1.2): `anga_quote`/`anga_quote_item` — the **first ANGA
  table that actually carries money**, in integer minor units per ADR-0001 decision 3. Cost
  build-up (`lib/anga/quote-costing.ts`, pure + unit-tested) sums part cost/freight/duty-VAT/
  clearance/handling into `lineCostMinor`, applies `marginPercent` to get `sellPriceMinor` —
  quote totals are always the sum of line sell prices, never an independently-entered figure.
  Multi-currency via a manually-entered FX rate + buffer snapshot (`fxRate`/`fxBufferPercent`
  on the quote) — **no live FX-rate feed**. Versioning via `POST /api/anga/quotes/[id]/version`
  (clones to a new draft, marks the original `superseded`). Page at `/dashboard/anga/quotes`.
  **Explicitly not built:** PDF generation, email/WhatsApp send, a scheduled expiry sweep
  (expiry is a derived `validUntil < now` badge, not a cron-driven status change), or
  customer-portal accept/decline (recorded by staff via the same status control used
  everywhere else, since the customer portal is M13.1/Sprint 1.6). `DELETE` is blocked
  unless `status === "draft"` — a narrower rule than the rest of ANGA's hard-delete routes,
  flagged as a known gap against PRD rule 6 ("nothing hard-deletes") rather than silently
  fixed everywhere.

- AOG case & SLA engine (M9, Sprint 1.3): `anga_aog_case` + `anga_aog_milestone_event` +
  `anga_aog_pause_event`. The milestone chain (`lib/anga/aog-milestones.ts`,
  `MILESTONE_ORDER`/`assertCanAdvance`) enforces the linear 10-step sequence from
  `docs/domain/state-machines.md` §3 — no skipping, no going backward. The SLA clock
  (`lib/anga/aog-sla.ts`, `computeAogSla`) is a pure function over openedAt/target/pause
  events — **17 unit tests**, including overlapping-pause merging, pause-at-breach, and
  out-of-order events, per the implementation plan's own explicit ask for this sprint.
  Advancing a case is blocked (409) while a pause is open; pausing/resuming enforce
  single-open-pause invariants the same way. Case board at `/dashboard/anga/aog` doubles as
  the shift-handover view (an "open cases only" filter) rather than a separate page.
  **Explicitly not built:** any real notification on breach (M9.4), WhatsApp/SMS (M9.7,
  [P2] in the PRD anyway), customer tracker (M9.8, needs the M13.1 portal), analytics/
  post-case-review (M9.9/M9.10, both [P2]) — breach is a computed badge, nothing pages
  anyone. Target resolution is entered manually per case, not derived from a configurable
  SLA-tier policy engine the PRD doesn't actually specify. No `DELETE` route — an AOG case
  has no draft state, unlike every other ANGA entity.

- Inventory core (M2.1–M2.3, Sprint 2.1): the **four-axis stock status model** —
  `anga_stock_unit` carries `condition`/`ownership`/`customsStatus`/`availability` as four
  independent columns, never collapsed (PRD rule 1). `condition` (`lib/anga/stock-condition.ts`)
  and `availability` (`lib/anga/stock-availability.ts`) each enforce the exact graphs declared
  in `docs/domain/state-machines.md` §1–2, including their blanket rules transcribed
  literally: SCRAP is reachable from `SV/OH/IN/RP/AR/US` but **not** `NE`/`NS` (a new part
  must be inspected first); QUARANTINE is reachable from any non-terminal state. **202 tests
  total**, including exhaustive 9×9 and 8×8 transition-matrix checks (every declared pair
  allowed, every other pair throws). `ownership`/`customsStatus` are enum-validated only, no
  transition graph — per `state-machines.md`'s own note that those axes don't need one at
  this depth. All four axes only change via `POST /api/anga/stock-units/[id]/transition`
  (never a direct `PATCH` — "no direct status assignment outside the domain layer"), and
  every successful transition is audited. `anga_location` is one flat bin-addressable table
  (warehouse+zone+rack+shelf+bin+`customsZone`), not a 3-table zone/rack/bin hierarchy.
  Rotable life data (TSN/CSN/TSO/CSO, last shop visit, warranty) lives directly on the stock
  unit. **Explicitly not built:** the goods-receipt/inspection/quarantine intake workflow
  (M2.4–M2.5, that's Sprint 2.2), shelf-life alerts, cycle counting, min/max reorder, bonded-
  register reconciliation — all separately-scoped later work.

- Receiving, inspection, quarantine (M2.4–M2.5, Sprint 2.2): `anga_goods_receipt` +
  `anga_goods_receipt_line` — a workflow layer that *drives* Sprint 2.1's state machines
  rather than duplicating status logic. `lib/anga/goods-receipt-disposition.ts`
  (`resolveDisposition`) maps an inspection outcome to condition/availability targets and
  calls the existing `assertCanTransitionCondition` internally, so an illegal starting state
  (e.g. inspecting an already-`SCRAP` unit) still throws. **No PO entity exists** (M6 was
  skipped) — receiving references `anga_supplier` + a free-text `poReference` instead.
  This sprint is also the real trigger for the `QUALITY`-gated permission ADR-0001 deferred:
  **`manage:anga-quality`** is now a distinct permission (`lib/permissions.ts`), granted only
  to `super_admin`/`owner` — **not** `admin` (mirrors the existing `manage:settings`/
  `manage:billing` precedent of "admin sees but doesn't hold the most sensitive controls").
  Both the inspection endpoint and the existing stock-unit `/transition` route (when
  releasing `QUARANTINE`→`AVAILABLE`) require it — verified end-to-end with a real `admin`
  test user getting 403 on both while non-quality actions still succeed. M3.3's certificate-
  override gate (Sprint 2.3) will reuse this same permission. "E-signature" = the
  authenticated actor + timestamp already captured by the existing `audited()` wrapper, not
  a drawn/cryptographic signature. **Explicitly not built:** the mobile PWA / camera barcode
  scanning / offline-sync receiving flow (M2.6, needs infra this codebase doesn't have).

- Certificate & traceability vault (M3, Sprint 2.3 — the PRD's own "★★ unlocks Phase 3
  revenue" module): `anga_certificate` + `anga_trace_chain_link`, and `anga_part.
  certificateRequired` (an explicit flag — deliberately not inferred from `serialised`,
  since the two concepts aren't the same thing). The **M3.3 hard shipment gate** is wired
  directly into the existing `/api/anga/stock-units/[id]/transition` route at the
  `ALLOCATED → SOLD` move — exactly where `docs/domain/state-machines.md` §2 already said it
  belonged ("Shipment confirmed (M3.3 cert gate applies)"), so there was no need to invent a
  parallel "shipment" entity (M6 sales orders still don't exist). `lib/anga/certificate-
  gate.ts` (`assertCertifiedForShipment`) is pure and unit-tested. Missing-certificate blocks
  can be overridden with a written reason by `manage:anga-quality` holders only — permanently
  audited as `transition:availability:SOLD:override` — verified end-to-end (block → attach
  cert → succeeds; block → override with reason → succeeds + audited; a real `admin` test
  user correctly 403'd on the override path). **Bonus fix, same mechanism:** M1.4's
  prohibited-parts hard block on shipping was never actually wired up when Catalogue shipped
  — now enforced at the same `SOLD` gate, unconditionally, **no override field even
  consulted** (verified: supplying an override reason on a prohibited part still 409s).
  **Explicitly not built:** file upload/object storage (certificates carry full metadata +
  an optional `documentUrl` link, not an upload pipeline), real PDF generation (M3.5's ATA
  106 form is a print-friendly HTML page at `/dashboard/anga/inventory/[id]/ata106`, browser
  print-to-PDF instead of a rendering pipeline), OCR ingestion/validity-rules-engine/Ch.16
  export (M3.6–M3.8, all [P2]/[P3] in the PRD itself).

**Out of scope, still queued:** rental/exchange/consignment (M7/M8), customs (M10), wiring
the AVL gate into purchase orders once M6 exists, and PDF/email/portal/live-FX/job-queue
infrastructure generally (nothing in this codebase provides any of that yet) — build these
in later sessions, one vertical slice at a time.
