# Hudumika on Next.js behind nginx

Decided 2026-12-01. The web app moves from a Vite single-page app behind Caddy to a standalone Next.js app behind nginx, the pattern tuma-web, custodia.hudumika.com and source.hudumika.com already use. The Fastify API (`apps/api`) stays its own service: "web + api", like tuma-web and tuma-api.

## Decisions

| Question | Decision |
|---|---|
| Domain | `hudumika.com`. The main app is `app.hudumika.com`; each product can also run on `<name>.hudumika.com` in single-app mode. `.tz` hosts keep working during the switch. |
| Renamed products | ComplyOS is **Custodia** (`custodia.`), Lens is **Source** (`source.`), eSign's host is `sign.`. Display names changed; internal ids and paths (`complyos`, `lens`, `/complyos`, `/lens`) did not, because entitlements and saved settings key on them. |
| Where it runs | The Contabo deployment (`deploy/contabo`), not the 13.140.152.64 box the separate apps use. |
| Working alongside other sessions | No fork and no freeze: `apps/next` renders `apps/web/src` directly, so edits there reach both apps. Routes move to Next one product at a time. |

## Layout

```
apps/web/src        the app's source (unchanged home for pages, components, CSS)
apps/web            Vite dev server, still usable during the move (npm run dev:web)
apps/next           Next.js app: root layout, catch-all route, config (npm run dev:next, port 5190)
apps/api            Fastify API (unchanged)
deploy/contabo      compose: api, next, gateway (nginx + certbot), db, redis, clamav, backup
deploy/contabo/nginx  gateway config: render-config.sh, gateway-entrypoint.sh, snippets
```

## How apps/next works (phase 1)

- `app/[[...slug]]/` renders `apps/web/src/App.tsx` (React Router inside) in the browser only (`ssr: false`), because ~320 files read `window`/`localStorage` at module scope. Same URLs, same UI.
- **Webpack, not Turbopack.** `apps/web` imports TypeScript files with `.js` specifiers; Next 16 honours `experimental.extensionAlias` only under webpack. Vite's `?url` import (pdf.js worker) maps to webpack `asset/resource`.
- **Tailwind v4** runs through `apps/next/postcss.config.mjs` with `base` pointed at `apps/web`; without it the class scanner finds nothing and buttons lose their styles.
- **Env:** `apps/web/src/lib/env.ts` reads `VITE_*` under Vite and `NEXT_PUBLIC_*` under Next. Add new settings there, by name.
- **Static files:** `apps/web/public` is copied into `apps/next/public` before dev and build (`scripts/sync-public.mjs`; the copy is gitignored).
- **API in development:** `next.config.ts` rewrites the API paths to `127.0.0.1:3001` (before the catch-all). In production nginx does it.
- **Build gotchas (fixed):** Tailwind's own production optimiser unquotes `[class*="-tabs "]`, which Next's cssnano rejects, so `optimize: false` (Next minifies instead). `@hudumika/types` is aliased to its source, because a production build would otherwise take its stale `dist/` and drop newer exports. `tsconfig.json` includes `../web/src` with `composite` off so Next's typecheck covers the app.
- **Page titles:** the root layout sets no `metadata.title`. Next streams metadata and rendered its `<title>` after the app mounted, overwriting the per-page title from `AutoSEO` (found by the screenshot baseline). The default title is a plain `<title>` in `app/layout.tsx`'s `<head>`.
- **Plan gate:** `RequireAppEnabled` used to render the app while entitlements loaded. Under Next the app loads sooner, so a gated app (Tuma, Gereji, Ngao, LexCore) called the API first and its 403 popped an "Error" dialog over "Not included in your plan". It now shows `PageLoading` until entitlements arrive (cached per session), and `resetEntitlementsCache()` refetches for mounted consumers. This race existed under Vite too, hidden by slower dev loading.
- **Verified 2026-12-02:** `next build --webpack` passes (typecheck included, 0 import warnings); the standalone server (`node apps/next/server.js`) served /login, the API rewrite and static files with 200, and the hub, ClearOS, FinOps, SEAL and Custodia rendered with their headings.
- **Next version:** 16.4.6. 16.0–16.4.4 carry moderate advisories (npm audit, Dec 2026); tuma-web is still on 16.4.3.

## Phase 2a: metadata and hosts on the server

- **Titles:** `generateMetadata` in `app/[[...slug]]/page.tsx` (via `lib/route-metadata.ts`) puts the title, description and Open Graph tags into the first HTML for every path. It uses the same rule as `<AutoSEO/>` (`routeTitle` and `fullTitle` in `apps/web/src/lib/seo.ts`) and the same names: platform branding over `APP_LABELS`, which moved to `apps/web/src/lib/appDefaults.ts`. So the browser keeps the server's title. A tenant that renames an app still gets its own name once the app loads.
- **No streamed metadata:** `htmlLimitedBots: /.*/`. Streamed, the `<title>` arrived after the app had set its own and replaced it.
- **Branding source:** `lib/platform-branding.ts` reads `GET /v1/platform/branding`. The copy is cached for 5 minutes, and the request times out after 1.5 s, falling back to the last good copy or defaults.
- **Product hosts:** `proxy.ts` (Next 16's name for middleware) redirects `/` on a product host to its product (`custodia.hudumika.com/` → `/complyos`), keeping the query and https. The host table is `appForHost()` in `apps/web/src/lib/appEntry.ts`, shared with the browser.
- **Data fix:** the stored global branding still named `lens` "Lens"; it is now "Source", to match the rename. No tenant had its own name for it.

## Phase 2b: public pages

- **Done:** content-aware metadata for the public pages, so link previews and crawlers get the real title, description, canonical URL, `noindex` and OG image (`lib/public-content.ts`, `publicMetadata()` in `lib/route-metadata.ts`).
  - Covered: Terms, Privacy, Why Custodia (platform CMS pages), and tenants' public sites under `/site/<tenant>/…` (site, page, blog post, model entry).
  - Titles follow each page's own `usePageSEO` rule, so the browser keeps them.
  - Only the same unauthenticated, published-only endpoints the browser calls are used. Responses are cached for 60 s and requests time out after 1.5 s.
- **Not done:** rendering the page bodies on the server. All of these pages fetch their content in `useEffect`, so rendering them on the server today would only produce their loading state. Each needs to take server-loaded data first, which is done page by page with 2d. Help isn't public: its API needs a session.
- **Stored content still to rename:** the `why-complyos` platform page is titled "Why ComplyOS", and its text uses the old name.

## Phase 2c: one router module

- All 526 files that used React Router now import from `apps/web/src/lib/router.ts`. That module re-exports React Router, so behaviour is unchanged.
- An ESLint `no-restricted-imports` rule (root `eslint.config.mjs`) rejects new direct `react-router-dom` imports in `apps/web/src`.
- `useLocation`, `useParams`, `useSearchParams`, `useNavigate` and `Link` go through an adapter when a `<RouterAdapterProvider>` is above them; otherwise they are React Router's. The module never imports Next, so the Vite build is untouched.

## Phase 2d: products onto Next routes (pilot: public sites)

`/site/<tenant>/…` (OneSite, tenants' public websites) is the first product on a real Next route: `apps/next/app/site/[tenant]/[[...path]]/`.

- **Server-loaded data:** `lib/site-data.ts` loads what `OneSitePublic`'s own effects would, from the same public endpoints, passing a preview token through, not cached. `OneSitePublic` takes it as `initial` and skips its first fetches. The page body is in the HTML: crawlers and visitors without JavaScript get the content. An unknown site, page, post or entry is a real 404.
- **Next navigation:** `apps/next/lib/next-router-adapter.tsx` implements the five router calls on `next/navigation` and `next/link`. `useParams` maps the URL through the same `<Route path>` patterns `App.tsx` uses, so the page code is unchanged. Moving between site pages is a client-side Next navigation, with fresh server data each time (the page is keyed by route).
- **Hydration-safe:** the page reads its path from the router, not `window`. Visitor-segment rules render with the default segment, then switch to the visitor's own after mounting. `lib/pageState.ts` no longer touches `HTMLInputElement` at import.
- **Unchanged:** the Vite app and the catch-all still render the same component through React Router.
- **Found on the way:** the site header used `var(--lp-green)`, which was never defined, so every tenant site showed white header text on no background, under Vite as well. It now uses the tenant accent, like the rest of `OneSitePublic.css`.
- **Dates:** a server-rendered site page formats dates in UTC first, matching the server HTML, and switches to the visitor's timezone after mounting.

**Second batch: Terms, Privacy, Why Custodia** (`apps/next/app/(platform-pages)/`, done 2026-12-02)

- The same page components, given the CMS page and the platform branding from the server. Content and table of contents are in the HTML; navigation between them, and "Back" into the app, is client-side.
- Rendered per request (`dynamic = 'force-dynamic'`): the CMS API is not reachable at build time.
- Shared pieces this needed, now usable by the next products:
  - `useCMSPage(slug, initial)`.
  - `extractTOC` without the DOM (`lib/cmsToc.ts`).
  - `useBranding` with a `BrandingSeedContext`: the first render uses the server's branding, then reads this browser's copy as before.
  - `useOptionalAuth()`, which returns null outside an `AuthProvider`. `useBranding` uses it, because these pages have no AuthProvider.

- **Pattern for the next product:**
  1. Make the page take server data and stop reading `window` during render.
  2. Add `app/<product>/…/page.tsx` to load that data, and a client wrapper with the adapter and the page's route patterns.
  3. Verify server HTML, hydration (no console errors) and client-side navigation on a production build.
  4. Any shared hook the page uses must not read `localStorage`/`window` while computing its first state, or must take a seed (as `useBranding` does). A page that reads request data should be `force-dynamic`.
  5. Wrap the page in `RouteShell` (`apps/next/lib/route-shell.tsx`): global styles, the SuperAdmin design system and the router adapter.
  6. Signed-in products need the API session forwarded from the server request and an SSR-safe app shell (`WorkspaceApp`, sidebar, `AuthProvider`), which is a larger step.

**Third batch: booking pages and the agency directory** (`apps/next/app/book/[slug]/`, `apps/next/app/agency-directory/`, done 2026-12-02)

- `/book/<slug>`: the host, meeting title, length and timezone are in the HTML. The title is "<meeting> with <host>", which is more specific than the SPA's title from the slug. An unknown or switched-off page is a real 404. The date and slot picker renders after mounting, since "today" and the slot times depend on the visitor's clock and timezone (checked in Los Angeles and Dar es Salaam, with no hydration errors). The hand-drawn host initials are now `PersonAvatar`; the public API returns only the host's name, so it shows initials.
- `/agency-directory`: the unfiltered listing is in the HTML and the page doesn't refetch it; a filter calls the API as before. Agencies' logos are `tenants.logo_url`, and a few are still inline data URIs (up to 87 KB, in the HTML and again in the RSC payload). Tenant logos still need the move platform logos got (mig 937) before the directory grows.
- **Design system on Next routes:** the Vite app mounts `DesignSystemProvider` at its root, so its pages get the SuperAdmin accent, density, shape and icon library. The Next routes didn't, so they showed default tokens; this also affected the site and legal pages from the first two batches. `RouteShell` now mounts it on every migrated route, and the accent and icon library match Vite on all five routes. It isn't added to the root layout, because the catch-all already renders the Vite app with its own provider. The tokens are still applied in the browser (as in Vite), so the first paint uses the defaults; rendering them on the server is open.
- **Not moved:**
  - `/sign/verify` is an interactive tool (QR scan, upload, compare), and its result lists signers' names and emails. Those shouldn't sit in cacheable server HTML, so it stays client-rendered.
- The filter row on `/agency-directory` (a narrow search box beside a full-width budget select) looks the same under Vite; it's an existing layout issue, not from the move.

**Signed-in pages: the visitor's session on the server** (`apps/next/lib/session.ts`, pilot `/pay/invoice/:id`, done 2026-12-02)

- `apiAsVisitor(path)` calls the API as the visitor; `sessionUser()` is `/v1/identity/me`, once per request. The API authenticates, checks roles and applies RLS exactly as for the browser's own calls; the server adds no permissions of its own.
- **Forwarded:**
  - Only the access cookies (`hudumika_access`, `hudumika_org_access`). The refresh cookie never leaves the request.
  - `User-Agent`, `Accept-Language`.
  - `X-Forwarded-For` as the gateway set it. Verified: a request with `X-Forwarded-For: 203.0.113.9` is logged by the API against 203.0.113.9 for both server-side calls, so tenant IP allow-lists, rate limits and audit logs see the visitor.
- **Expired or invalid token:** the call fails, and the page renders as signed out and then loads in the browser, whose refresh flow renews the session. The server never refreshes or sets cookies.
- `AuthProvider` takes `initialUser`. The first render (server and browser) is signed in. It merges into the browser's stored user only when both are the same account, because the stored user has fields `/identity/me` lacks, such as `impersonated_by`.
- `/pay/invoice/<id>`:
  - The invoice is in the HTML for a signed-in customer or finance user, and the browser makes no invoice request. Vite made two.
  - Signed-out visitors get the sign-in card, as before.
  - `noindex`, and `Cache-Control: private, no-store` (Next sets this because the page reads cookies).
  - It now refetches only when the invoice or the account changes, not when the same account's details refresh.
  - Checked against Vite: same text, no hydration errors.

**The workspace shell on the server; FinOps is the first product** (`apps/next/app/(products)/`, done 2026-12-02)

`/finance/…` and `/finops/…` render FinOps on the server: providers, frame, sidebar, header and the page.

- **How it was found:** a Node script server-rendered a shell (`renderToString`, then React's waiting `prerender`) inside the real providers, with CSS imports stubbed, and listed every error and every Suspense section that fell back to the browser. Every module on the Notes and FinOps paths imported cleanly on the server. All failures were render-time reads of browser state, fixed below.
- **Server snapshots for module stores.** 22 `useSyncExternalStore` calls in `data/*Store.ts`, `productData` and `taxCodeData` had no server snapshot. Each now returns a fixed initial value, never the module's own variable: on the server, module state is shared by every visitor. The calendar's "today" is a fixed date there.
- **`lib/hydration.ts`:**
  - `useBrowserValue(read, fallback)` covers per-browser values read during render: sidebar collapsed, open sections, right sidebar, dark mode, layout width, fullscreen, launcher order, icon library, idle lock, mobile breakpoint.
  - `useCanUseDom()` guards portals into `document.body`.
  - Both use `useSyncExternalStore`'s server snapshot. It's in effect on the server and while hydrating, so the hydration render matches the server HTML; every other render reads the real value at once. That covers the whole Vite app (no hydration, so no change) and components mounted later.
  - It's per component, because streamed Suspense sections hydrate after the rest of the page. A first version used a page-level "hydrated" flag and mismatched there (the icon library).
- **Seeds** (React context, never module state):
  - `EntitlementsSeedContext`, so the plan gate doesn't start in a loading state.
  - `BrandingSeed.values`: the stored-branding keys exactly as the browser's branding sync would write them. `platformBrandingEntries` and `tenantBrandingEntries` are now pure functions in `lib/brandingEntries.ts`, used by both the sync and the server. The per-app getters (colour, logo, name) read through the seed.
- **Language:**
  - The language in effect is mirrored into a `hudumika_lang` cookie, written on load and on every change, which includes a tenant default once applied.
  - `resolveLocale()` (`i18n/locale.ts`) is shared: the browser uses stored choice, then cookie, then browser language, then English; the server uses cookie, then `Accept-Language`, then English.
  - On the server each render gets its own i18n instance (`serverI18n`), because the module's instance is shared by every request.
- **Shared with App.tsx, so the two can't drift:**
  - `AppProviders` / `AppHosts`: the provider stack.
  - `SignedInFrame`, `PageStateRestorer`, `LockScreenGate`: banner, `main`, clock-in widget, restore-after-sign-in, lock screen.
  - App.tsx now uses them too.
- **Routing:**
  - `NextBackedRouter` is a real React Router `<Router>` whose location is Next's URL, so the shells' `<Routes>`, `<Navigate>` and `<Outlet>` work unchanged.
  - Links within the product use the History API, which Next tracks: verified instant, with no server request and no reload.
  - Links elsewhere go through Next's router.
- **What the server decides, and what it hands to the browser-only app as before:** it renders the product only when it reads a staff session whose role the product allows (`products.ts`, same roles as App.tsx's `RequireRoles`) and the entitlements. The browser-only app gets these cases instead:
  - no session, or an expired token;
  - an organisation-portal cookie (that portal takes precedence in the app);
  - a customer or other role;
  - an API that didn't answer.
- **Before first paint:** a small inline script on product pages applies the stored layout width. It also hides the app (class `idle-locked`) for a tab that was idle-locked, until the lock screen mounts, so a reload never shows the page behind the lock.
- **Known first-render differences** (they apply right after mounting):
  - Phones get the desktop layout first, because the server can't know the screen size.
  - A collapsed sidebar opens, then collapses again.
  - The dark-mode tint on the app colour arrives after mounting.
- **Pages' own data** still loads in effects, so a page renders its frame with empty or zero values, then fills in, as in Vite. Seeding a page's data from the server is per-page work.
- **Not covered by the shell work:** a page's own browser-only reads. For example, `NotesApp` reads `window` while rendering, so that section falls back to the browser. Fixing those is per page, as each product moves.
**All product shells on Next routes** (done 2026-12-02)

- 35 products now have their own route under `app/(products)/<prefix>/[[...path]]`:
  - `finance`/`finops`, `clearos`, `nexushr`, `bliss`, `cloud`, `complyos`, `seal`, `email`, `crm`, `contacts`, `store`, `ondi`, `tracking`, `cargotracker`;
  - `cms`, `studio`, `onsite`, `hudubi`, `petti`, `sms`, `developer`, `travel`, `tuma`, `lexcore`, `ngao`, `gereji`, `zentra`, `pulse`;
  - `calendar`, `tasks`, `projects`, `notes`, `sign`, `lens`, `design-system`.
- **The registry** (`products.ts`) mirrors App.tsx:
  - Prefixes for each product.
  - Roles: only where App.tsx has `RequireRoles` (FinOps, Lens, Design System). Otherwise any signed-in staff role; customers get their own portal there.
  - Exclusions: paths under a prefix that App.tsx routes to another page. `/sign/verify` and `/sign/public` go to the browser-only app.
  - `/clearos/trade-wizard` is a Next redirect.
  - Still on the catch-all: the hub (`/`), the staff console and SuperAdmin (`/console`, `/admin`), the customer and organisation portals, and the redirect-only prefixes (`/ai`, `/inventory`, `/oneid`, `/dev`, `/customers`, `/demurrage`, `/onepi`).
- **Node render of every shell, fixed until all 36 rendered with no fallbacks:**
  - Bliss loaded Leaflet statically through the Support Network map; it's now lazy (also a smaller Bliss bundle in Vite).
  - SEAL's selected compartment, the design-system page's stored settings, Email's screen width, and the `useDesignSystem` tokens and version are now deferred browser values.
  - Calendar and Notes read their deep-link query from the router, not `window.location`.
  - Shells the demo plan excludes were rendered with the app forced on in the script's seed only.
- **Production sweep of every product's index (Next and Vite):** every product the plan includes renders its shell on the server, with no errors and the same final URL as Vite. Plan-excluded products show the same plan notice. Two errors were found and fixed:
  - `/design-system`: a hydration mismatch on the active version pill. The `useDesignSystem` state is now deferred.
  - `/tracking`: an existing bug. The dashboard's four decorative route lines used percentages in SVG path data, which browsers reject, so they never drew under Vite either. They now use a 0–100 `viewBox`.
- **Deep sweep:** the first three sidebar pages of every product, hard-loaded on the production build (68 pages), 62 of them clean. All six failures were fixed:
  - **Four server-render errors,** where React fell back to rendering the page in the browser:
    - `useFinanceDraft`'s key used `location`, and `useSessionDraft` read a saved draft during render. Both are server-safe now; a saved draft is read before the first save, so it's never overwritten.
    - Command Center's board/list choice, Bliss and Support's inbox view, and Cloud's view and sort are now deferred values.
    - `useMediaQuery` (13 callers) is a deferred value.
    - Tracking's five map pages (Leaflet) render through `ClientOnly`: the server sends a loading state and never imports Leaflet.
  - **Two text mismatches,** both from dates formatted with the runtime's default locale: "2 Dec" against "Dec 2", "18:44" against "06:45 PM". See below.
- **Design-system pages:** `resolveAppColorDetails(appId, { stored })` can ignore this browser's stored colours. The overview, guidance and preview pages pass `stored: useCanUseDom()`, so they hydrate on defaults and then show the stored colours. The App Configurator, an editor over browser-held branding, renders browser-only.
- **Final pass on the production build:**
  - All 68 deep pages and all 35 product indexes are clean, including after other products have stored their design tokens.
  - FinOps navigation, back and hub behave as in Vite.
  - The public pages and invoice payment still pass.
  - Lint, typechecks and `check:design-system` pass.
- **Dates and numbers in the visitor's locale and timezone** (`apps/next/lib/visitor-intl.ts`, loaded from `instrumentation.ts`):
  - The app formats with the runtime's defaults in about 830 places. On the server those defaults are the server's own, so React threw that HTML away.
  - The browser now records its formatting locale and timezone in a `hudumika_intl` cookie.
  - The Next server runs each request in its own async context holding them. Without the cookie it uses the first `Accept-Language` entry and the server's timezone.
  - Default-locale `toLocale*String`, `Intl.DateTimeFormat` and `Intl.NumberFormat` calls use that context; a locale of `undefined` or `[]` counts as default. Explicit locales are untouched.
  - It's per request (AsyncLocalStorage), so one visitor's settings never reach another's page.
  - Values computed from "now" can still differ by a few seconds at a minute boundary; React then re-renders that section in the browser.

**The hub and the customer portal** (done 2026-12-02)

- **The hub (`/`)** is rendered on the server for signed-in staff. Signed-out visitors still get the browser-rendered sign-in page.
  - `HubPage` moved out of App.tsx into `pages/HubPage.tsx`; both apps use it.
  - The landing style (Advanced hub or Agentic home) comes from the account and the workspace, which `/identity/me` reports. A browser's own override applies after mounting.
  - The dev-only single-app override is read once hydrated. Product hosts are redirected by `proxy.ts` before this.
  - Links out of the hub are Next navigations to each product's route.
- **The customer portal** (`shells/CustomerPortalShell.tsx`, moved out of App.tsx) is rendered on the server for a CUSTOMER session on any path, as App.tsx does.
  - Navigation stays in the page.
  - `/pay/invoice/<id>` shows inside the portal for customers, as in Vite. Before this, the Next route showed it without the portal frame.
  - Checked on Next and Vite at phone width: home, billing, quotations, support and profile have the same text, with no errors.
  - Fixed while moving it: the profile button drew hand-made initials, and is now `PersonAvatar`. The bar's fallback colour was a hardcoded orange, and is now `var(--teal)`.
- **Icons:** `<Icon>` now follows `<html data-icon-library>` through one shared MutationObserver (`useSyncExternalStore`, with the default set as the server snapshot). Before, icons that mounted before the platform's tokens arrived kept the default set until something sent `hudumika-ds-updated`. That's a race Vite also had, hidden by its slower page loads.
- **Verification after this batch:** all 68 deep pages are clean, and the hub, the customer portal and FinOps pass against Vite.
  - The index sweep once showed a text mismatch on `/design-system`, the last page in a 35-product run.
  - Sixteen targeted reloads (in sweep order, via the lens-to-hub redirect, and after other products) and a dev run with the same visits came back clean.
  - It's intermittent, internal-only and recoverable: React re-renders the section in the browser. Open: catch it with a dev diff when it next happens.

**The staff console, `/admin` and the sign-in page** (done 2026-12-03)

- **`/console`** is a registry product. Its access (`GET /v1/staff/me`) is read on the server and passed through `StaffSeedContext`, so the console starts with its navigation and scope instead of a loading state. Who may open which section is still the console's own check.
  - The scope banner's environment label (Production, Staging, Local) comes from the browser's host name. It's left out of the server HTML and shown right after mounting, so it never states the wrong environment, even briefly.
  - Checked as the demo super admin: overview, customers, staff and cases hydrate cleanly.
- **`/admin/…`** (retired SuperAdmin) is a server redirect into the console, using the same `consolePathForLegacyAdmin` mapping the browser used. Unknown paths go to `/console`, as before.
- **The welcome / sign-in page at `/`** is rendered on the server for a visitor with no session at all.
  - A visitor still holding a refresh cookie, or an organisation-portal session, is really signed in, so they get the browser-only app, which renews the session and shows their page.
  - The page's light/dark choice applies after mounting.
  - `NextBackedRouter` turns a navigation to the page already open (e.g. `/` right after signing in on it) into a server refresh, so the signed-in page renders.
- **Still browser-rendered:**
  - The organisation portal. `GET /v1/org/me` now exists (org sessions only: inactive or removed users get 401), so the server can read the org user. Rendering the portal on Next is still to do, and needs testing with a real organisation sign-in; no org demo account with a known password exists.
  - The rest of the sign-in flow (`/ondi/login`, password reset, sign-up) and the redirect-only prefixes.

- **Adding the next product:** add it to `products.ts` (prefixes and roles) and to `SHELLS` in `product-page.tsx`, then add `app/(products)/<prefix>/[[...path]]/page.tsx`. Run the Node script against its shell, fix what it lists, then check hydration in `next dev` (its error names the exact element).

## Production (deploy/contabo)

- `next` service: the standalone server (`node apps/next/server.js`, port 3000). `HUDUMIKA_API_ORIGIN=http://api:3001` tells it where the API is. Until 2026-12-02 compose didn't set it, so in production every server-side read (branding, titles, page content, the session) would have gone to 127.0.0.1 inside the container and silently fallen back to the browser.
- `gateway`: nginx + certbot. API paths (`/v1`, `/auth`, `/ws`, `/iclock`, `/mcp`, `/health`, `/jwks.json`, OIDC/OAuth discovery) go to `api` (or `admin-api` on `ADMIN_DOMAIN`), everything else to `next`. One certificate per host over HTTP-01; a host whose DNS isn't here yet is skipped and retried.
- `APP_HOSTS` (space-separated) adds product hosts. The gateway serves them, and the API trusts their origins for CORS and `/ws` (`trustedOrigins()` in `apps/api/src/config/env.ts`).
- `deploy.sh` builds, health-checks and rolls back `next` with the rest; it now also checks `https://$APP_DOMAIN/login`.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 0. Decide and scaffold | apps/next, Dockerfile targets, nginx gateway, compose, deploy/rollback, `.com` hosts, renames | Done 2026-12-01; not deployed |
| 1. Lift as-is | Every page through the catch-all; screenshot parity against Vite | Done locally 2026-12-02: 59 routes × light/dark × 390/1440 on Vite and the Next production server (236 pairs). Titles, headings and final URLs match; 212 pairs within 1 % of pixels and the rest are load-timing (Next finishes loading sooner, e.g. the alert banner and data appear). Two real bugs found and fixed: page titles (above) and the plan gate (below). `/custodia` and `/source` redirects verified |
| 2. Real routes per product | In steps that keep the Vite app working: **2a** server metadata + host handling; **2b** server-rendered public pages; **2c** one router module in front of React Router (526 files); **2d** products onto Next routes one at a time | 2a, 2c done 2026-12-02; 2b metadata done, bodies come with 2d per page; 2d done 2026-12-02 for the public pages (sites, Terms/Privacy/Why Custodia, booking, agency directory); session forwarding done with `/pay/invoice` as the first signed-in page; the workspace shell renders on the server and all 35 product shells have their own routes; the hub, console/admin and the customer and organisation portals remain on the catch-all |
| 3. Optional splits | A product sold on its own gets its own Next app and database (Tuma-style) | Only on demand |

## Not done yet

- Nothing is deployed. The nginx gateway was run in Docker locally on 2026-12-02 (`--target web`, with forwarders named `api`, `admin-api` and `next` on a user-defined network, self-signed certificates). Verified:
  - Port 80 redirects to HTTPS and serves the ACME webroot.
  - API paths go to the API, and everything else to Next: `/health`, `/v1`, `/jwks.json`, OIDC discovery, and a `/ws` upgrade (101).
  - Product hosts are served, and the `/custodia` redirect works.
  - Body limit: 30 MB passes, 60 MB returns 413.
  - HTTP/2 negotiates, and `server_tokens` is off.
  - The admin host returns 404 outside `ADMIN_ALLOWED_CIDRS`; inside, `/` redirects to `/console`, with DENY/noindex headers.
  - A host whose certificate failed to issue is logged and skipped while the gateway keeps serving.
  - Fixed during the test: a host without a certificate, or a bare IP, used to get the first host's certificate and app. A default 443 server now refuses those handshakes (`ssl_reject_handshake`).
  - Not tested: real Let's Encrypt issuance (needs public DNS), and the full compose stack.
- HSTS is now an opt-in gateway setting (`HSTS_MAX_AGE`, `HSTS_INCLUDE_SUBDOMAINS`; see deploy/contabo/README.md), off until every host is on HTTPS for good. Rendered and checked with the setting off, on, and set to an invalid value.
- Passkeys: `WEBAUTHN_RP_ID=hudumika.com` (opt-in) makes one passkey work on every app host under it. Sign-in and registration then accept every trusted origin under that domain (`webauthnExpectedOrigins`, tested in `webauthn-rp-id.test.ts`). It's left unset (bound to `APP_DOMAIN`) until switched on, because changing it invalidates passkeys registered under the old value. Set it before people register passkeys on the `.com` hosts.
- The live custodia/source/tuma `.com` hosts point at the other server. Moving one here is a DNS change plus an `APP_HOSTS` entry, and it replaces that separate app with this repo's version.
