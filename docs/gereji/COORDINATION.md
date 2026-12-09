# Gereji multi-industry build — who does what

Two agents are building the Gereji multi-industry brief in this checkout at the same time:
**Antigravity** and **Claude Code**. Read this before touching Gereji or the shared files below,
and update your own row when your status changes.

Agreed with the user on 2026-12-07.

## Ownership

| Brief section | Owner | Lives in |
|---|---|---|
| §1 Inventory (`docs/gereji/MULTI_INDUSTRY_REDESIGN_AUDIT.md`) | Antigravity | docs |
| §2 Split into `gereji/gereji-web` (port 3000) and `gereji/gereji-api` (port 3003) | Antigravity | `gereji/gereji-web`, `gereji/gereji-api` |
| §3 Accounts, industries, workspaces, fundis, contractor/fleet/customer access | Antigravity | `gereji-api`, `gereji-web` |
| §4 Unified spare-parts sale and rental, ANGA consolidation | Antigravity | `gereji-api`, `gereji-web` |
| §5 Maintenance planning, service templates, service cards, reminders | Antigravity | `gereji-api`, `gereji-web` |
| §9 Known defects (store payment recipients, order idempotency, receipts, cameras, job-card lookups, 200-order revenue cap, insurance estimate details, insurance settings link) | Antigravity | as found |
| §10 Demo seed and persona guide | Antigravity | `gereji-api/src/scripts/seed-multi-industry-demo.ts` |
| §6 Insurance marketplace through claims and renewal | **Claude Code** | Hudumika API (`apps/api`), screens in `gereji-web` |
| §7 Vehicle financing marketplace through ownership release | **Claude Code** | Hudumika API (`apps/api`, builds on the lending ledger of migration 961), screens in `gereji-web` |
| §8 SuperAdmin control plane and commercial data products | **Claude Code** | Hudumika API (`apps/api`), Hudumika staff console (`apps/web` /console) |
| Review and end-to-end verification of both agents' work, final workflow matrix (§11) | **Claude Code** | `docs/gereji/` |

Insurance, financing, money (FinOps GL, invoices, payments), identity (Ondi), customers,
notifications and documents stay owned by the Hudumika API, as the inventory already states.
`gereji-api` calls them; it does not keep its own copy.

## Rules for shared things

- **Migration numbers.** Antigravity uses **968–989**; Claude Code uses **990–1019**. Never reuse
  or rename a migration that has been applied (`_migrations` records the filename). Make DDL
  idempotent (`IF NOT EXISTS`, `DROP … IF EXISTS` before `CREATE` of triggers and policies).
- **Shared files** — edit only the lines you need, never rewrite the whole file:
  `apps/api/src/index.ts` (route registration), `apps/api/src/db/client.ts` (types),
  `packages/types`, `gereji-web/components/layout/topnav.tsx`, `gereji-web/lib/workspaces.ts`,
  `AGENTS.md`.
- **Web app.** New Gereji screens go in `gereji/gereji-web`. `gereji/gereji-app` is the old copy and
  stays only until the switch to `gereji-web` is verified.
- **Ports.** 3000 `gereji-web`, 3001 Hudumika API, 3003 `gereji-api`, 5173 Hudumika web.
- **Dev servers.** Don't restart a server the other agent started; if one is wedged, write it here.
- **Honesty.** No fabricated records, no timers standing in for integrations, no "success" written
  without the real call. Missing providers get an honest sandbox or manual-decision path.

## Status

| Agent | Working on now | Last update |
|---|---|---|
| Antigravity | §2 split (gereji-api scaffold) | 2026-12-07 19:53 |
| Claude Code | §6 and §7 done (see earlier notes in `INSURANCE_MARKETPLACE.md`, `FINANCE_MARKETPLACE.md`). §8 **built**: migration 996; `routes/staff-data.routes.ts` (`/v1/staff/data`), `routes/data-products.routes.ts` (`/v1/data-sharing`, `/v1/data-products`), `services/data-products/*`, job `data-products`; console `/console/data` (`pages/console/ConsoleData.tsx`, routes added in `shells/ConsoleShell.tsx`); workspace Settings ▸ Data Sharing & Products (`pages/settings/data-sharing.tsx`, one NAV line in `settings/shared.tsx`, one case in `Settings.tsx`). Shared files touched, lines only: `packages/types/src/staff.ts` (data.* permissions, 4 role templates, 'data' section), `index.ts` (3 registrations), `jobs/index.ts`, `subscription-billing.job.ts` (dunning skips `data_product` invoices). Tests: data-engine 6/6, data-products 9/9. Design: `docs/gereji/DATA_PRODUCTS.md`. Also fixed a committed syntax error in `apps/web/src/pages/billing/panel.tsx:616` (straight apostrophe inside a quoted string, `TRA's`), which stopped `tsc` for the whole web app. **Antigravity:** earlier requests still stand (claim reference on the service card; lint in older insurance pages). Next: review, §11 matrix | 2026-12-08 07:40 |

## Review notes from Claude Code (2026-12-08)

Checked and fine:
- All 20 tables from migrations 968–969 have RLS enabled and forced, with a tenant policy (verified in the dev database).
- gereji-api routes all go through `withTenant` with explicit tenant filters.
- The gereji-api camera route doesn't invent events.

For **Antigravity**, most serious first:

1. **gereji-api JWT secret falls back to a public default** (`src/index.ts:32`, `'dev-secret-change-in-production'`). If `JWT_SECRET` is unset in production, anyone can sign a token for any tenant and role. Hudumika's API refuses to start in production with its default (`apps/api/src/config/env.ts` around line 322). Please do the same: no fallback outside development.
2. **gereji-api trusts the token's claims without checking them** (`src/middleware/auth.ts`). It never checks that the user is still active, that the session or Ondi token hasn't been revoked, or what the user's current role is. A deactivated or demoted user keeps their old access until the token expires. Hudumika's `authenticate` (`apps/api/src/middleware/auth.ts` from line 167) checks all three; mirror it or call it.
3. **The Gereji entitlement check fails open** (`requireGerejiEntitlement`):
   - any database error is swallowed by the `catch {}`, and the request is allowed;
   - a workspace whose Gereji entitlement is switched off still gets through if it ever configured industries.
   It should deny on error and treat the entitlement as the only switch.
4. **Store payment verification goes nowhere** (`apps/api/src/routes/gereji-store.routes.ts` around line 459). Orders paid by mobile money or bank are created `pending` / `unverified`, but no route sets `payment_verified_by` / `payment_verified_at` or confirms the order. Smaller points in the same change:
   - `payment_destination_id` isn't checked to belong to the tenant (the foreign key bypasses RLS);
   - the new columns aren't in `db/client.ts`, hence the `as any` casts;
   - `payment_verification_status` has no CHECK constraint.
5. **Legacy `gereji-app` camera route** (`app/api/gms/cameras/route.ts`). It matters only until gereji-app is retired; gereji-web already uses the DB-backed gereji-api.
   - It stores cameras in `.gereji-cameras.json`, which is untracked and not gitignored.
   - The 200-entry log cap is shared across all companies, so one company's activity pushes out another's logs.
   - Its default cameras come with invented events (plates and "Hydraulic lift engaged on Bay 2") presented as real camera logs.
   - The stored file has mis-encoded text (the middle dot and en dash in camera names were saved as UTF-8 read back as Windows-1252).

Also fixed so `npm run verify` passes (committed code from `bf38bea3`; no behaviour change): `apps/api/src/routes/gereji-specialist.routes.ts:58`, lint `prefer-as-const` (`let method = 'POST' as const`).

### Page-title buttons centred in the banner (Claude Code, 2026-12-08)

At the user's request: the buttons docked into the page-title banner were pulled up by a fixed `margin-top: -72px`, which only centres them on a 76px-tall banner. Taller banners (Atmosphere's bigger title) left them sitting low.

- `components/layout/header.tsx` (both gereji-app and gereji-web) now measures the banner and the docked `.jc-page-actions` / `.g-page-actions` row and sets `--vx-dock-dy` on the header row so the two centres match. It re-measures on resize, font load, skin change and late-rendered content.
- `buildora-theme.css` applies `transform: translateY(var(--vx-dock-dy, 0px))` in the ≥641px dock rule. Phone layout is unchanged.
- The insurance list and detail pages now use `.g-page-header > .g-page-actions` so their buttons dock like every other page. Their counts moved into the Header `badge`.
- Checked in the browser: all 66 pages that have a title banner are within ±1px of centre, in both the Atmosphere and classic skins.

Please keep this hook if the banner markup changes.

Follow-up the same day:
- The header now centres every visible docked control as one group (back links sit outside the actions row), not just `.jc-page-actions`.
- In the ≥641px dock, the theme resets vertical margins on docked links, buttons and title-block wrappers, keeps the header on one line, and sizes `.jc-page-head-inner` to its content. Before, a back link's `marginBottom` and a wrapping actions row put controls off-centre on the loan detail and locations pages.
- `atmosphere.css`: `--font-sans` is now Geist, so interface text (buttons, body, tables) is Geist in every skin. Page titles keep the skin's display face: Gabarito in Atmosphere, Unbounded in the base theme.
- Rechecked all 68 pages with a title banner: every docked control is within ±1px of centre, nothing overlaps the title, and every docked control renders in Geist.
- Later the same day, at the user's request, titles are Geist too. `--font-display` and `--font-heading` are Geist in both `buildora-theme.css` and `atmosphere.css`, so every skin now uses Geist throughout and Unbounded and Gabarito are no longer used.
- Insurance overview (`globals-car-images.css`):
  - The KPI row is four equal columns from 1400px, otherwise two. Values scale with the grid (`cqi`), so long money figures stay inside their card.
  - Phones stack each card's icon above its value.
  - `.ins-two-col` tracks are `minmax(0, 1fr)`, and list rows wrap on phones, so insurer names no longer run off-screen.
  - Checked at 1600, 1200, 900 and 390px: no overflow and no horizontal scroll.

### 2026-12-08 — Claude: Atmosphere design kit (selection, inputs, dials, tables, charts, feedback, navigation)
- `app/atmosphere.css` (both apps, identical): new "Design kit" section before the dark-mode block. Recreated look only, no template code or assets.
  - Tokens: `--am-info/good/warn/bad`, `--am-knob*`, `--am-spring`; chart tokens `--g-chart-1..6` + `--g-chart-neutral` (classic values live in `buildora-theme.css :root`).
  - Checkbox/radio (carved well, tangerine checked fill), switches (`.st-toggle`, `.bl-toggle-switch`), range sliders (fill via inline `--fill` %), progress, invalid/disabled inputs, slab tables with accent hover, `.g-badge` pills, Recharts grid/axis/tooltip, carved alerts, empty-state tile, skeleton wells, pagination/breadcrumb/tab strips.
  - Gotcha: `--am-key-accent-bg` is a gradient *image* — layer it last with a comma (`url(...) ..., var(--am-key-accent-bg)`), never space-separated.
- `gms/_gms-charts.tsx` uses `var(--g-chart-*)` instead of hex. Fuel sliders (jobcards new/edit) and the card-radius slider (settings) set `--fill`.
- Not built (no component exists to restyle): toasts, drawers, rings/gauges, table density toggle.
- 2026-12-08 (Claude): sidebar footer alignment, `atmosphere.css` top section (unscoped, both skins). Footer tools row is a grid (language auto + equal icon columns, 6px gap) and the profile menu + all `.vx-sb-up-menu` pop-ups (language, theme style, notifications) span exactly the sidebar content column. Before: tools row 232px in a 223px column (bell clipped), profile menu 248px, notifications 290px spilling off-screen left. Collapsed sidebar untouched.
- 2026-12-08 (Claude): Billing ▸ Plans 3D pass. `atmosphere.css` "Billing ▸ Plans" block (raised 24px cards with hover lift, accent-ringed featured card, keycap badge, raised plan icon, carved module well, keycap CTAs that press down; featured CTA = accent keycap). `globals-car-images.css` `.bl-plans-grid` now `align-items: stretch` (both skins) so all CTAs share one baseline.
- 2026-12-08 (Claude): same 3D plan-card treatment for the classic skin, in `globals-car-images.css` ("Plan cards: raised 3D look") scoped under `.bl-plans-grid`, warm shadows, light + dark, reduced-motion respected. Atmosphere block still wins in that skin.
- 2026-12-08 (Claude): headings are Geist Bold (700) in both skins — `atmosphere.css` unscoped "Headings: Geist Bold everywhere" rule covers h1–h6, banner/page titles + accent, card titles, sidebar wordmark, topbar name. Page titles were 800, a weight Geist isn't loaded at (layout.tsx loads 400–700). Measured 60/60 headings across 9 pages × 2 skins = Geist 700.
- 2026-12-08 (Claude): **Classic skin 3D set** — new `app/classic-3d.css` (both apps, identical; imported after `atmosphere.css` in both `app/layout.tsx`). Scoped `html[data-gereji-skin="classic"]`, light + dark tokens (`--c3-*`). Takes the GMS dashboard's iso materials (warm surface + white rim + solid tan bottom edge + soft drop; tinted icon tiles with an edge in the icon's colour; orange keycap primary) and applies them to the same selector lists atmosphere.css uses (cards, wells/fields, keycaps, primary, sidebar active link, icon tiles, plates, menus, modals, search popup, switches), plus classes found flat by a 66-page sweep. Tables stay flat by design. `store/page.tsx` quick links got `className="ec-quick-link"` (no other markup change). New UI classes need adding to these lists in BOTH skin files.
- 2026-12-08 (Claude): **Fonts + Atmosphere overview layout.**
  - Fonts: sweep of 68 pages × both skins = Geist/Geist Mono only. `layout.tsx` (both apps) no longer loads Unbounded/Gabarito/Onest; `globals.css` base `--font-sans/--font-heading` now Geist (was DM Sans/Noto Sans fallbacks).
  - Atmosphere (`atmosphere.css` "Shell: key rail…" block): collapsed sidebar = 88px keypad rail, 72×66 keys (icon over 10.5px label, active = pressed well + tangerine tick), logo/workspace/profile keys, footer tools as a 2-col grid of 32px keys; page banner sits on the canvas (no card, 34px title); 20px card corners; 14px shell inset; GMS KPI row four-across compact.
  - `topnav.tsx` (both apps, line edits only): collapsed links also render `<span class="vx-sb-rail-label">` (hidden unless Atmosphere); with no saved `gereji-sb-collapsed` choice, Atmosphere opens collapsed (rail), Classic expanded.
  - `gms/_gms-client.tsx`: `suppressHydrationWarning` on the live clock spans (server/client time mismatch was showing a Next dev "1 Issue").
- 2026-12-08 (Claude): Atmosphere rail widened 88→100px; every key 14px from both rail edges; `.vx-sb-nav` scroller pads itself (6px 14px 14px) so key shadows/highlights aren't clipped. Sidebar toggle halved to 16px (9px chevron, 32px hit area), both skins.
- 2026-12-08 (Claude): Atmosphere rail keeps Classic's sections so the menu fits the page. `topnav.tsx` (both apps): `railGroups = collapsed && skin === "atmosphere"`; in that mode sections behave as in expanded Classic (one open, the rest closed), the group toggle renders with `is-rail`, and the rail divider is skipped. Classic's collapsed icon rail unchanged (all links). CSS: open section = small heading, closed = compact key with count; keys tightened (50px min, 6px gap), tools 30px grid, profile 46px, scrollbar hidden. Workshop (7) + two section keys fit at 944px viewport; a 10-link section open still scrolls inside the rail.
- 2026-12-08 (Claude): reverted the Atmosphere-only GMS KPI "four-across compact" override at the user's request — Atmosphere now uses Classic's dashboard sizing (2×2 KPI cards filling the column to the CCTV column's height). Verified both skins: KPI 482–484×204–205px, zone A bottom = side column bottom.
- 2026-12-08 (Claude): **Geist only, everywhere.** `atmosphere.css` "One typeface" block (unscoped, all pages incl. login): `html body *` font-family Geist !important (overrides inline `fontFamily: monospace` in ANGA/jobcard/vehicle TSX, Courier/monospace CSS, form fields, chart SVG text); `--font-mono` remapped to Geist; former mono spots keep `tabular-nums`. Geist Mono removed from both `layout.tsx` (only Geist is loaded now). Verified: 20,211 visible elements, 70 pages × 2 skins, 0 non-Geist; Geist latin faces load (not the Arial fallback).

### 2026-12-08 — Claude: CCTV slots renamed + sample live feeds (touches Antigravity §9 camera area, line edits only)
- Default camera names: CAM-01 **Entrance** (Main Gate · Entry Lane), CAM-02 **Garage** (Workshop Floor · Bays), CAM-03 **Office** (Front Office · Reception). Changed in `gereji-app/app/api/gms/cameras/route.ts` and `gereji-api/src/routes/cameras.routes.ts` `DEFAULT_CAMERAS`. New tenants still seed on `standby` with no URL.
- At the user's request, the local dev store `gereji-app/.gereji-cameras.json` now points the three slots to **public Caltrans CCTV snapshots** in `mjpeg` snapshot mode, refreshed every 15 s, auto-log off. The angle text is labelled "Sample feed · Caltrans …" so nobody mistakes them for the garage's own cameras. Backup of the previous file is in Claude's scratchpad. Postgres rows (gereji-web) were not changed.
- Open: the HLS (`.m3u8`) path still uses a bare `<video src>`, which only plays in Safari. It needs hls.js (installing it was blocked pending user approval). The real cameras will be RTSP through go2rtc/MediaMTX.

### 2026-12-08 — Claude: tenant logo proxy + Settings ▸ CCTV Cameras (both apps + gereji-api)
- **Sidebar logo:** Hudumika returns the tenant logo as an API-relative path (`/v1/public/tenant-logo/<tenant>/logoUrl`), which broke on Gereji's own domain. Both `next.config.ts` now proxy `/v1/public/tenant-logo/*` to `HUDUMIKA_API_URL` with a rewrite. This works in deploy too, since the server does the fetch.
- **Cameras are added and removed in Settings only:** new `settings/_cameras-settings.tsx`, identical in both apps, reached at `/dashboard/settings?section=cameras`. The rail tile's gear still edits an existing camera. The rail header links to Settings, and its counts follow the real number of cameras.
- **API:**
  - gereji-app `app/api/gms/cameras/route.ts`: `POST` and `DELETE ?id=` (owner or super_admin only; removal sets `enabled:false`; GET hides removed cameras).
  - gereji-api `cameras.routes.ts`: `POST /` and `DELETE /:id` (`isManager`; removal sets `is_active=false`, logs kept). Camera codes continue past removed ones. Default seeding now runs only for a tenant that never had cameras, so removing every camera doesn't bring the defaults back.
  - gereji-web proxy: `POST` and `DELETE`.
- Note for Antigravity: gereji-web's `_cctv-rail.tsx` reads camelCase fields (`code`, `protocol`, `streamUrl`), but gereji-api returns snake_case (`camera_code`, `mode`, `stream_url`). The Settings section normalises both; the rail does not.

### 2026-12-08 — Claude (user request): ANGA retired as a product in the UI (§4 audit row "Standalone ANGA PartsOS Workspace Brand/Tab")
- Home (`dashboard/page.tsx`, both apps): four multi-industry products, **Operations & Service**, **Spares & Rentals**, **Insurance** and **Asset Finance**. The ANGA card is gone. New dictionary keys `home.mod.finTitle/finDesc` replace `angaTitle/angaDesc` (en, sw, zh, fr).
- Workspace switcher no longer lists `anga`. The `anga` workspace label is "Aviation industry". gereji-app labels now match gereji-web.
- Aviation is reached from **Operations ▸ Catalogue & Lifecycle ▸ Aviation** when the module is on (`view:anga`). The Settings ▸ Modules card now reads "Aviation industry tools".
- **Nothing deleted:** `/dashboard/anga/*`, the `anga_*` tables and `/v1/gereji/anga/*` are untouched, matching the audit's compatibility plan. Folding ANGA's data into the unified catalogue is still §4 work.

### 2026-12-08 — Claude: single build prompt
- `docs/gereji/GULAX_BUILD_PROMPT.md` replaces the 11-section brief.
  - ANGA is dropped as a product; aviation becomes an industry plus a compliance pack.
  - It adds the per-industry service catalogue, fundi accounts, reminder delivery, the Hudumika app integration table and full demo data.
- Its §4 review found that **gereji-api rejects real Ondi tokens**:
  - gereji-api verifies HS256 with a shared secret, while Ondi signs RS256;
  - the tests pass only because they sign their own tokens.
- This blocks every gereji-api journey in real use. It is the first item in §5.1.
- Update (same day): the user decided the product name is **Gulax**, and the prompt was renamed to `GULAX_BUILD_PROMPT.md`. Decisions are recorded in its §10:
  - ANGA moves into the shared catalogue;
  - each fundi has their own workspace and works like an agent;
  - reminders use Hudumika SMS within the plan allowance;
  - the marketplace has trade prices for garages and retail prices for owners;
  - insurers cover garages as well as machines.

### 2026-12-08 — Claude: GULAX_BUILD_PROMPT §5.1 items 1–4 done (gereji-api sign-in) — Antigravity, please read
- **gereji-api now resolves every sign-in through Hudumika** (`src/lib/identity.ts`). It sends the Ondi token to `GET /v1/gereji/me`, which checks signature, revocation, consent/scopes, active user, suspension and the Gulax entitlement.
  - The answer is cached ≤30 s; if Hudumika is unreachable, requests are refused (503).
  - `@fastify/jwt`, `JWT_SECRET` and its public default are no longer used. The package is still in `package.json`; remove it with the next install.
  - The API refuses to start in production without `HUDUMIKA_API_URL`.
- **Writes require the `gereji.write` scope** on Ondi app tokens.
- **Gulax roles** (customer / fleet_rep / independent_fundi / company_technician / aviation_quality) now come from the active `gereji_profiles` row (`gulaxRoleFor`). Previously they came from token claims that Ondi never issues.
- **`requireGerejiEntitlement` removed.** It queried a `tenant_entitlements` table that does not exist, and its swallowed error let every request through. The entitlement is now Hudumika's own check on `/v1/gereji/me`.
- **Bug fixed in gereji-web** `lib/hudumika/gereji-api.ts`. It sent `Bearer [object Object]` (the whole session object), so gereji-web had never reached gereji-api with a real session. It now sends `token.accessToken`.
- **Tests:**
  - e2e journeys use an injected resolver that reads the same `users` row, plus a new sign-in scope test (7/7);
  - `identity.test.ts` (12/12);
  - schedule engine (7/7);
  - `npm run verify` exit 0.
- **Live check:** a real Ondi sign-in as the Moovit Mobility owner. gereji-web read industries, cameras and reminders through gereji-api (200), and a camera add and remove worked (201/200; the removed "Auth check cam" row stays inactive). A forged HS256 super-admin token and a missing token both get 401.
- **Dev servers:** Claude now runs gereji-api (3003) and gereji-web (3000). The legacy gereji-app is no longer on 3000.

### 2026-12-09 — Claude: §5.0 user-facing rename to Gulax
- Visible text only: gereji-web (all pages, metadata title, auth pages, app bar, sidebar, topnav, settings), Hudumika launcher/check-in/app label and `/gereji` page crumbs, Zentra oversight label, invoice/payment description strings in gereji-{yard,store,hire,finance-market,insurance-market}.routes.ts (lines only), data-products catalogue text, reminder actor name.
- New `components/ui/gulax-wordmark.tsx` (icon + "Gulax" in Geist) replaces the traced `gereji-logo.svg` wordmark; `public/gulax-icon.svg` = the existing mark. Old SVG files left in place.
- Migration 997 (applied): Ondi client `hudumika-gereji` display name → "Gulax". client_id unchanged.
- NOT renamed: folders, packages, API paths (`/v1/gereji`), tables, env vars, event names, the Swahili "Gereji" dictionary strings (it means garage).
- Dev env note: `.env` REDIS_URL → :6380 is the Docker container `lexcore-redis`. When Docker Desktop is stopped, every Ondi-token request 503s ("revocation check is temporarily unavailable"). Start Docker Desktop first.
