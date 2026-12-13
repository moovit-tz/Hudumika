# Gulax Mobile (`gereji/gereji-mobile`)

Separated Expo / React Native client in the Gulax monorepo alongside `gereji/gereji-web`, `gereji/gereji-api`, and `gereji/packages/contracts`.

## Architecture
- **Identity:** Real Ondi OIDC Authorization Code + PKCE (`S256`) stored in device SecureStore (`src/auth/ondi-pkce.ts`). No local fallback user or demo password bypass.
- **Role & Permission Sync:** Shares `@gulax/contracts` (`resolveGulaxRole`, `hasGulaxPermission`) with Web and API; UI hides unavailable modules while `gereji-api` (:3003) and `apps/api` (:3001) enforce every boundary.
- **Offline Draft Queue:** Stores meter readings, inspection drafts, and progress notes locally with `request_key` idempotency and optimistic `baseVersion` conflict detection (`src/offline/sync-queue.ts`). Financial settlements and authorizations are strictly online-only.

## Commands
```bash
npm run typecheck
npm test
npm start
```
