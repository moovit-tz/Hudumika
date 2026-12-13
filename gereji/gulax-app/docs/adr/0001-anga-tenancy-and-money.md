# ADR-0001: ANGA-in-Gereji foundational decisions

**Status:** Accepted
**Context:** ANGA PartsOS's PRD and implementation plan (`docs/prd/`, `docs/impl/`) were
written assuming a brand-new dedicated monorepo (Postgres, tRPC, BullMQ). The decision was
made to build ANGA as a module inside the existing Gereji app instead. That requires
resolving the three open decisions the implementation plan's own "Prompt 1" calls for
(SEAL boundary, multi-tenancy, money representation), plus a fourth this codebase's
existing RBAC model forces: roles.

## 1. SEAL boundary

**Decision:** Not applicable. No SEAL system exists in this codebase or portfolio at time
of writing. ANGA owns all of its own inventory and customs data end to end (PRD §10
"Option B"). Revisit only if a SEAL system is actually introduced later.

## 2. Multi-tenancy

**Decision:** Reuse Gereji's existing pattern rather than introduce Postgres RLS. Every new
`anga_*` table gets a `companyId` column; every query filters with
`eq(table.companyId, session.user.companyId)`, exactly like every existing Gereji table and
route (`app/api/insurance/*`, `app/api/ec/*`, etc.).

**Why:** Gereji runs on SQLite (better-sqlite3), which has no row-level-security feature to
port the PRD's Postgres-RLS ask onto. Introducing Postgres just for ANGA would fork the
host app's persistence layer — a much larger and riskier change than the module itself.

**Consequence (accepted, not hidden):** tenant isolation is **app-layer only** — enforced by
disciplined `companyId` filtering in every query, not by a database-enforced policy. This is
weaker than the PRD's request. If ANGA later needs the stronger guarantee (e.g. for an OEM
security questionnaire ahead of consignment, PRD §7 "Security"), that's the trigger to
revisit — not before.

## 3. Money representation

**Decision:** Existing Gereji tables (`invoice`, `quote`, `part`, `job_item`, etc.) use
`real` (float) for money and will **not** be retrofitted — out of scope and unrelated to
ANGA. Every **new** ANGA money-bearing table, starting with quotes in the next phase, uses
**integer minor units + a currency-code column**, per the PRD's non-negotiable rule 5.

**Why:** the PRD is explicit and non-negotiable on this ("Never floats. Ever."), and ANGA's
billing/cycle-billing/consignment-settlement modules are exactly the kind of recurring,
proration-heavy money logic where float drift is a real defect risk (see implementation
plan §6, the four cycle-billing invariants). Deciding now avoids relitigating it when the
Quote module is built.

**Consequence:** ANGA and the rest of Gereji will have two different money conventions
side by side. This is intentional — it is cheaper and safer than either retrofitting all of
Gereji's existing float columns or weakening ANGA's money handling to match them.

**Not yet triggered:** Phase 0 (Catalogue) has no money fields, so this decision has no
code impact yet — it's recorded now so it isn't reopened later.

## 4. Roles

**Decision:** ANGA does not introduce new user roles. It reuses Gereji's existing 5 roles
(`super_admin`, `owner`, `admin`, `mechanic`, `receptionist`) and its existing flat
`view:x`/`manage:x` permission-pair convention (`lib/permissions.ts`). Phase 0 adds
`view:anga`/`manage:anga`, granted to `super_admin`/`owner`/`admin` — the same shape as the
existing `finance` module.

**Why:** Gereji's role field is a single flat string per user, shared across every module a
company enables (a company using ANGA also uses garage-management roles like `mechanic` for
the same login). Introducing 9 parallel aviation-specific roles (`AOG_OFFICER`, `QUALITY`,
`CUSTOMS`, etc. — PRD §4) would either collide with the existing role field or require a
second, parallel RBAC system — disproportionate for what Phase 0 (Catalogue) needs.

**Consequence (deferred, not solved):** PRD requirements that are explicitly role-gated by
persona (e.g. M3.3's certificate override requiring a `QUALITY` role, M4.4's AVL override)
will be modeled as new fine-grained *permissions* when those modules are built — e.g.
`override:anga-cert`, `override:anga-avl` — assignable to whichever of the 5 existing roles
a company decides should hold quality authority, rather than as new role values. This is
flagged here so it's a deliberate choice each time, not a surprise.
