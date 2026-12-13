# Gereji

Gereji is the workshop, garage, fleet-lifecycle and aviation-parts (ANGA) app of Hudumika. There is one Gereji:
- it runs as its own Next.js app (this folder);
- it opens from Hudumika's Gereji tile already signed in;
- it keeps **no database of its own**.

Every read and write goes to Hudumika's API as the signed-in Ondi user. Hudumika enforces the tenant, the role, the `gereji` entitlement, the Ondi scopes and row-level security.

## How it fits together

```
browser ─► Gereji (this app; the Auth.js session holds the Ondi access + refresh token)
             server components / route handlers / server actions
               └─► lib/hudumika/client.ts ── Bearer <Ondi token> ──► Hudumika API /v1/gereji/...
Hudumika ▸ Gereji tile or any /gereji/* link ─► <GEREJI_URL>/auth/ondi?next=/dashboard/...
```

- **`lib/hudumika/client.ts`**: the only data source. It is server-only, and the token never reaches the browser.
- **`lib/hudumika/public.ts`**: calls to Hudumika's public endpoints. They are token-scoped and need no session.
- **`lib/data/*`**: one module per domain (job cards, estimates, invoices, yard, assets, financing, store, suppliers, ANGA…).
- **`app/auth/ondi`**: the single sign-in entry. `next` must be a same-origin path.
- **`proxy.ts`**: protects `/dashboard/*` and `/api/*` (except Auth.js), and refreshes the token.
- **Lint rule** (`eslint.config.mjs`): forbids `@/lib/db`, Drizzle, `better-sqlite3` and libsql. The old SQLite database was removed on 2026-12-07.

## Supplier price lists

There are no supplier accounts.
- A manager issues a supplier a private link at **Dashboard ▸ Suppliers**. The link lasts 30 days, and issuing a new one withdraws the old one.
- The supplier opens `/supplier/<token>` and keeps their prices and availability for that garage up to date.
- Hudumika stores only a hash of the token. Every change goes into an append-only history.
- Hudumika code:
  - backend: `apps/api/src/routes/gereji-supplier-portal.routes.ts` (migration 960);
  - tests: `apps/api/src/tests/gereji-supplier-portal.test.ts`.

## Running locally

1. Start the Hudumika API (`npm run dev:api` at the repo root, port 3001) and the web app (`npm run dev:web`, port 5173). The web app is the Ondi issuer in development.
2. In this folder, put these in `.env.local`:
   - `HUDUMIKA_API_URL` (`http://127.0.0.1:3001`);
   - `ONDI_ISSUER` (`http://localhost:5173`);
   - `ONDI_CLIENT_ID` and `ONDI_CLIENT_SECRET` for the `hudumika-gereji` client;
   - `AUTH_SECRET`;
   - `NEXT_PUBLIC_APP_URL` (`http://localhost:3000`).
3. Run `npm install`, then `npm run dev -- --port 3000`.

In development, Hudumika's Gereji tile points at `http://localhost:3000`. Elsewhere it uses `VITE_GEREJI_URL` / `NEXT_PUBLIC_GEREJI_URL`. Without that setting, Hudumika keeps serving its older built-in Gereji pages (`apps/web/src/lib/gereji-app.ts`).

Checks: `npx tsc --noEmit -p .` and `npx eslint`.

## Deploying (prepared, not live)

Everything below is in `deploy/contabo`:
- **Image:** Dockerfile target `gereji`.
- **Container:** compose service `gereji`, behind the opt-in profile `gereji`.
- **Gateway:** an nginx host block, written only when `GEREJI_DOMAIN` is set and its certificate exists. The gateway also requests that certificate.

To turn it on:
1. Point the domain's DNS at the server.
2. Set `GEREJI_DOMAIN`, `GEREJI_AUTH_SECRET` and `GEREJI_ONDI_CLIENT_SECRET`.
3. Register `https://<GEREJI_DOMAIN>/api/auth/callback/ondi` as a redirect URI of the `hudumika-gereji` Ondi client.
4. Rebuild the `next` image. The tile URL is set when the image is built.
5. Run `docker compose --profile gereji up -d`.

## ANGA

The aviation-parts module's own notes are in [CLAUDE.md](CLAUDE.md) and `docs/`.
