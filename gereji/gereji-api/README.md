# `@hudumika/gereji-api`

Standalone Fastify + TypeScript + Kysely API for Gereji's multi-industry spare-parts, equipment rental, and maintenance platform (default port **3003**).

## Scripts
- `npm run dev` — Run with `tsx watch` on `http://0.0.0.0:3003`
- `npm run build` — Compile TypeScript to `dist/`
- `npm run start` — Start compiled server (`node dist/index.js`)
- `npm run typecheck` — `tsc --noEmit`
- `npm run test` — Run Vitest unit & domain tests
- `npm run seed:demo` — Run idempotent multi-industry demo seeder

## Health & Readiness
- `GET /health` — Liveness probe
- `GET /ready` — Database connectivity check

## Security & Tenancy
- **Sign-in is resolved by Hudumika, not here** (`src/lib/identity.ts`).
  - The caller's Ondi access token is sent to Hudumika's `GET /v1/gereji/me`. Hudumika checks the RS256 signature and expiry, revocation, consent and scopes, that the user is active, workspace suspension, and the Gulax entitlement (plan, add-ons, overrides).
  - A successful answer is cached for at most 30 s and never past the token's expiry. Failures are not cached.
  - If Hudumika can't be reached, requests are refused (503).
  - There is no local signing secret; `HUDUMIKA_API_URL` is required in production.
- **Writes need write access.** An Ondi app token whose scopes lack `gereji.write` can read but not write (403).
- **Gulax roles** come from the user's active `gereji_profiles` row (`gulaxRoleFor` in `src/middleware/auth.ts`).
  - customer → `CUSTOMER` (with `customer_id`), fleet_rep → `FLEET_REP`, independent_fundi → `INDEPENDENT_FUNDI`, company_technician → `TECHNICIAN`, aviation_quality → `AVIATION_QUALITY` plus `manage:anga-quality`.
  - Workspace admins and managers keep their Hudumika role.
- Tests inject a resolver (`buildGerejiApi({ resolveIdentity })`). `src/tests/identity.test.ts` covers the Hudumika resolver against a stubbed fetch.
- Every database query executes inside `withTenant(tenantId, ...)` setting `app.tenant_id` for Postgres RLS (`FORCE ROW LEVEL SECURITY`) in addition to explicit `WHERE tenant_id = ...`.
