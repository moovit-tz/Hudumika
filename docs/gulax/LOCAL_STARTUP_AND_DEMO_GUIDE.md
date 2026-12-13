# Gereji Multi-Industry Local Startup, Architecture & Demo Guide

## 1. Separated Project Architecture

| Service | Directory | Port | Health Check | Responsibility |
|---|---|---|---|---|
| **Gereji Web** | `gereji/gereji-web` | `3000` | `GET http://127.0.0.1:3000/api/health` | Next.js 16 + React 19 UI, Auth.js v5 Ondi OIDC (tokens kept server-side), server proxy routes |
| **Gereji API** | `gereji/gereji-api` | `3003` | `GET http://127.0.0.1:3003/health`, `GET http://127.0.0.1:3003/ready` | Standalone Fastify + Kysely domain API (industries, profiles/RBAC, unified catalogue/commitments, service plans/templates, fundi bookings, digital service cards, reminders, CCTV cameras) |
| **Hudumika Core API** | `apps/api` | `3001` | `GET http://127.0.0.1:3001/health` | Ondi identity, FinOps invoices/GL/deposits/payments, Customers, Notifications, Documents, legacy `/v1/gereji/*` compatibility |
| **Hudumika Web** | `apps/web` | `5173` | `http://localhost:5173` | Platform launcher tile (`LauncherApps.tsx` → `${GEREJI_URL}/auth/ondi?next=/dashboard`) |

---

## 2. Environment Variables

### `gereji/gereji-api/.env`
Copy from `gereji/gereji-api/.env.example`:
- `PORT=3003`
- `DATABASE_URL=postgresql://hudumika_app:hudumika_app_dev@127.0.0.1:5433/clearos`
- `HUDUMIKA_API_URL=http://127.0.0.1:3001`
- `JWT_SECRET=<matches Hudumika API JWT_SECRET>`
- `CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173`

### `gereji/gereji-web/.env.local`
Copy from `gereji/gereji-web/.env.example`:
- `PORT=3000`
- `NEXTAUTH_URL=http://localhost:3000`
- `GEREJI_API_URL=http://127.0.0.1:3003`
- `HUDUMIKA_API_URL=http://127.0.0.1:3001`
- `ONDI_ISSUER=http://127.0.0.1:3001/v1/oauth`
- `ONDI_CLIENT_ID=gereji-web`
- `ONDI_CLIENT_SECRET=<your Ondi client secret>`

---

## 3. Startup & Migration Commands

```powershell
# 1. Run Hudumika Postgres migrations (includes 968 & 969)
npm run db:migrate

# 2. Seed deterministic multi-industry demo workspaces (safe to re-run)
npm --prefix gereji/gereji-api run seed:demo

# 3. Start independently (or together via `npm run dev:gereji`)
npm run dev:api          # Hudumika Core API on :3001
npm run dev:gereji:api   # Gereji Domain API on :3003
npm run dev:gereji:web   # Gereji Web on :3000
npm run dev:web          # Hudumika Web launcher on :5173
```

---

## 4. Demo Workspaces & Personas

| Demo Tenant | Tenant ID | Enabled Industries | Highlights |
|---|---|---|---|
| **Kariakoo Multi-Trade Spares & Marine (Demo)** | `11111111-1111-4111-8111-111111111101` | Cars (default), Motorcycles, Bajaj, Marine, Generators, Compressors, AC, Aviation, Solar & Inverters (custom) | Shared Motorcycle+Bajaj stock, Marine `sale_or_rental` outboard, Aviation certified + quarantined + prohibited units, Generator due by hours, Compressor with stale meter, AC Digital Service Card + captured reminder, Verified M-Pesa & NMB payment destinations |
| **Pwani Isolation Twin (Demo)** | `22222222-2222-4222-8222-222222222202` | Cars (default) | Mirror-named customer & plate (`T 482 DQR`) for strict tenant-isolation verification |

To reset ONLY the demo tenants without affecting real workspaces:
```powershell
npx tsx gereji/gereji-api/src/scripts/seed-multi-industry-demo.ts --reset
```
