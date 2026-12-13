FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/next/package.json apps/next/package.json
COPY packages/types/package.json packages/types/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/api-client/package.json packages/api-client/package.json
RUN npm ci --no-audit --no-fund
COPY . .
# The web app ships as Next.js (apps/next renders apps/web/src); the Vite
# bundle is no longer built for production (docs/NEXT_MIGRATION.md).
ENV NEXT_TELEMETRY_DISABLED=1
# Where the Gulax tile sends people (apps/web/src/lib/gulax-app.ts). Empty = the
# older in-Hudumika Gulax pages. Inlined at build time, so it is a build argument.
ARG NEXT_PUBLIC_GULAX_URL=""
ENV NEXT_PUBLIC_GULAX_URL=$NEXT_PUBLIC_GULAX_URL
RUN npm run build -w packages/types && npm run build -w packages/ui && npm run build -w apps/api && npm run build -w apps/next

FROM build AS production-dependencies
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p apps/api/node_modules

FROM node:24-bookworm-slim AS api
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libfontconfig1 fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=production-dependencies /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/packages/types/package.json ./packages/types/package.json
COPY --from=build /app/packages/types/dist ./packages/types/dist
COPY --from=build /app/deploy/contabo ./deploy/contabo
RUN mkdir -p /app/apps/api/uploads && chown -R node:node /app/apps/api/uploads
USER node
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["node", "--conditions=production", "dist/index.js"]

# Next.js standalone server (output: 'standalone', traced from the repo root).
FROM node:24-bookworm-slim AS next
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/next/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/next/.next/static ./apps/next/.next/static
COPY --from=build --chown=node:node /app/apps/next/public ./apps/next/public
USER node
EXPOSE 3000
CMD ["node", "apps/next/server.js"]

# Gulax domain API (gulax/gulax-api, port 3003). Opt-in: compose profile "gulax".
FROM node:24-bookworm-slim AS gulax-api-build
WORKDIR /app
COPY --from=build /app/packages/types ./packages/types
COPY gulax/packages/contracts ./gulax/packages/contracts
COPY gulax/gulax-api/package.json ./gulax/gulax-api/package.json
WORKDIR /app/gulax/gulax-api
RUN npm install --no-audit --no-fund
COPY gulax/gulax-api/ ./
RUN npm run build

FROM node:24-bookworm-slim AS gulax-api
WORKDIR /app/gulax/gulax-api
ENV NODE_ENV=production PORT=3003 HOST=0.0.0.0
COPY --from=gulax-api-build /app/packages/types /app/packages/types
COPY --from=gulax-api-build /app/gulax/packages/contracts /app/gulax/packages/contracts
COPY --from=gulax-api-build /app/gulax/gulax-api/package.json ./package.json
COPY --from=gulax-api-build /app/gulax/gulax-api/node_modules ./node_modules
COPY --from=gulax-api-build /app/gulax/gulax-api/dist ./dist
USER node
EXPOSE 3003
CMD ["node", "dist/index.js"]

# Gulax web (gulax/gulax-web): its own Next.js 16 app with its own lockfile, outside
# the root npm workspaces. Calls Hudumika API (:3001) + Gulax domain API (:3003).
# Opt-in: compose profile "gulax".
FROM node:24-bookworm-slim AS gulax-build
WORKDIR /app/gulax-web
COPY gulax/gulax-web/package.json gulax/gulax-web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY gulax/packages/contracts /app/packages/contracts
COPY gulax/gulax-web/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-bookworm-slim AS gulax
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=gulax-build --chown=node:node /app/gulax-web/.next/standalone ./
COPY --from=gulax-build --chown=node:node /app/gulax-web/.next/static ./.next/static
COPY --from=gulax-build --chown=node:node /app/gulax-web/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# Gateway: nginx + certbot (deploy/contabo/nginx). Routes the API paths to the
# api container and everything else to next, on every configured host.
FROM nginx:1.27-alpine AS web
RUN apk add --no-cache certbot && rm -f /etc/nginx/conf.d/default.conf
COPY deploy/contabo/nginx/ /etc/nginx/hudumika/
ENTRYPOINT ["sh", "/etc/nginx/hudumika/gateway-entrypoint.sh"]

FROM postgres:16-bookworm AS backup
RUN apt-get update && apt-get install -y --no-install-recommends restic ca-certificates && rm -rf /var/lib/apt/lists/*
COPY deploy/contabo/backup-container.sh /usr/local/bin/hudumika-backup
COPY deploy/contabo/restore-check.sh /usr/local/bin/hudumika-restore-check
ENTRYPOINT ["bash", "/usr/local/bin/hudumika-backup"]
