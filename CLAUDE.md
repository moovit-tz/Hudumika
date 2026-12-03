# Hudumika

Multi-tenant logistics/customs/finance/HR platform. Fastify API in `apps/api`, React SPA in `apps/web`, Next.js in `apps/next`, Postgres via Kysely.

- Backend patterns, verification and known traps: [`AGENTS.md`](AGENTS.md)
- Front-end rules (page titles, avatars, design system): [`apps/web/CLAUDE.md`](apps/web/CLAUDE.md)
- Design reasoning and tokens: [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md)

## Tenant isolation

- Every query has an explicit `.where('tenant_id', '=', user.tenant_id)`.
- Every route or service that touches the database runs inside `withTenant(tenantId, ...)`. The narrow, audited set of cross-tenant/platform call sites uses `dbPlatform` instead.
- Querying the bare `db` singleton outside `withTenant()` is a real bug. Row-Level Security is enforced and rejects it; RLS is a second line of defense, not a substitute for the two rules above.

## Before calling anything done

Run `npm run verify` (type checks for all three apps, the design-system checks and lint).
