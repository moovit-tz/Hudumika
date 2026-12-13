# Gulax Evidence-Weighted §20 Production Readiness Scorecard

**Updated:** 11 December 2026  
**Baseline HEAD:** `5717e2fd` (`master` + WS1–WS9 + Customer Ondi `/ondi/authorize` + `/api/health` proxy fixes)  
**Computed Score:** **`88.50 / 100.00`** (sum of verified sub-criteria in [readiness-manifest.json](file:///d:/Apps/Hudumika/docs/gereji/readiness-manifest.json))  
**Release Decision:** **`READY FOR STAGING` — HOLD PRODUCTION CUTOVER** pending external blockers below.

> Per Master §20, zero credit is awarded for external partner APIs, unconfigured SMS carriers, missing mobile device hardware runs, or remote Contabo VPS TLS/Restic cutover not executed in this environment.

## 1. Criterion-Level Breakdown

| Category | Weight | Verified Points | Share | Observed Evidence & Explicit Zero-Credit Deductions |
|---|---:|---:|---:|---|
| Security & authorization | 15.00 | 13.00 | 86.7% | RLS + `FORCE RLS`, role/license `403` guards, live 7-role Ondi Playwright SSO + `CustomerPortalShell` fix + `hr_devices` revocation (`+13.00`). Deducted `-2.00`: production WAF/TLS rotation & pen-test on Contabo VPS. |
| Financial & inventory integrity | 15.00 | 15.00 | 100.0% | Store verify→reject `409`, `974` append-only FinOps reversal GL/receipts, `request_key` idempotency, destination verification `409`/`403`, trade tamper `403`, single-unit commitment lock (`Store`/`Hire`/`Workshop` + `1x201 / 9x409`), Cover clawback/interim-final payouts, Capital pre-disbursement cover gate + payoff/release (`+15.00`). |
| Core functional completeness | 12.00 | 10.50 | 87.5% | Split monorepo + `@gulax/contracts`, 13+ custom industries & modes, GMS, Yard/Wash, Fundi license/affiliation/digital card/multi-rule schedules, ANGA quarantine/rollback rehearsal, Cover 4 non-vehicle lines, Capital 4 facility types (`+10.50`). Deducted `-1.50`: live external SMS carrier & native mobile device binary. |
| Backend & DB reliability | 10.00 | 10.00 | 100.0% | Migrations `974–977`, `gereji-api` (`37/37`), `apps/api` (`13/13` files, `89/89`, `0` skips), double-seed idempotency across 4 tenants (`:5433` & `:15433`), real 196.7 MB `pg_dump` → `pg_restore` (`895` migrations) + DDL rollback drill (`+10.00`). |
| Frontend & UX | 10.00 | 8.50 | 85.0% | `gereji-web` Vitest (`252/252`), `npm run verify` clean, Next 16 standalone Docker build clean, Playwright `1440px`/`390px` zero overflow, Classic/Atmosphere x Light/Dark switch, keyboard `Tab`, `503` outage & `Retry` recovery (`+8.50`). Deducted `-1.50`: physical Android/iOS device UX walkthrough. |
| Automated & E2E testing | 10.00 | 9.00 | 90.0% | `387/387` unit & Postgres tests passing after final edits (`37 + 252 + 9 + 89`, `0` skips) + 7-role live Chromium Ondi E2E + `E2E-A..R` / `XAPP-01..14` verification (`+9.00`). Deducted `-1.00`: native mobile Detox/Maestro & external SMS E2E. |
| Platform & partner integrations | 8.00 | 6.00 | 75.0% | `XAPP-01..14` verified against live Postgres/Fastify (`Ondi`, `CRM`, `Calendar/Tasks`, `Drive/Sign/Sharing`, `Freight`, `Workflow Studio`, `Developer`, `Support`, `Audit/Entitlements`) + reminder state/quota/retry contract tests (`+6.00`). Deducted `-2.00`: live SMS carrier webhook (`SMS_WEBHOOK_SECRET` unset) & external insurer/bank partner APIs. |
| Deployment & recovery | 8.00 | 6.50 | 81.3% | Built `gulax-api-staging:test` & `gulax-web-staging:test`, fixed `proxy.ts` `/api/health` unauthenticated access, verified inside-network nginx routing + `/ready` + `docker restart` + `504→200` recovery + isolated backup/restore (`+6.50`). Deducted `-1.50`: remote Contabo VPS TLS & Restic S3 restore. |
| Performance & scalability | 5.00 | 4.00 | 80.0% | Measured localhost benchmark (`fleetRes` `128.36 rps`/`p95=320ms`, `catalogRes` `160.77 rps`/`p95=277ms`, `tplRes` `516.58 rps`/`p95=27.4ms`, `stockRace` `1x201 / 9x409` at `p95=532ms`) (`+4.00`). Deducted `-1.00`: multi-replica staging soak test. |
| Privacy & governance | 5.00 | 4.00 | 80.0% | PII-redacted public passport shares & `410` revocation, Data Products suppression/consent/steward approval/withdrawal (`15/15`), SHA-256 audit export (`+4.00`). Deducted `-1.00`: external Legal/TIRA/PDPA compliance sign-off. |
| Documentation & operational support | 2.00 | 2.00 | 100.0% | Updated Traceability (`E2E-A..R`, `XAPP-01..14`), Integration & Ownership Matrix (`INT-01..21`), 4-tenant deterministic demo seed (`--reset`), Readiness Manifest & Scorecard (`+2.00`). |
| **Total** | **100.00** | **88.50** | **88.5%** | **`READY FOR STAGING` (Local Docker staging + live multi-role Ondi + Postgres + Next build all verified; production blockers remain external/hardware).** |

## 2. External Blockers & Remaining Acceptance Gates

1. **SMS Carrier Sandbox Delivery (`Platform / Tenant Ops`):** Set provider credentials and `SMS_WEBHOOK_SECRET`, then deliver 1 real sandbox reminder to a consenting test handset and verify webhook `delivered` callback counter increment.
2. **External Insurer & Bank Partner APIs (`Cover / Capital Partners`):** Manual insurer/lender marketplace flows are fully functional and DB/UI-verified; connect partner sandboxes for automated TIRA policy/certificate issuance and direct bank disbursement webhooks.
3. **Physical Mobile Device Build (`Mobile QA`):** Run `gereji/gereji-mobile` (`9/9` Vitest passing locally) on an Android emulator/device and iOS Simulator to confirm Expo cold boot, Ondi PKCE deep-link return, and offline→restart→account-switch→online reading sync.
4. **Remote Contabo Production Cutover (`Infra / DevOps`):** Run `deploy/contabo/compose.yaml`, configure TLS certs, and execute remote `deploy/contabo/restore-check.sh` against Restic object storage.
5. **Legal & Regulatory Sign-Off (`Legal / Compliance`):** Complete TIRA insurance intermediary, BOT lending disclosure, and PDPA review before production traffic.
