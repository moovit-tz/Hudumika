FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY gereji/gereji-api/package.json ./gereji/gereji-api/package.json
COPY packages/types/package.json ./packages/types/package.json
COPY packages/types ./packages/types
RUN cd gereji/gereji-api && npm install --omit=dev

FROM base AS builder
COPY gereji/gereji-api ./gereji/gereji-api
COPY packages/types ./packages/types
RUN cd gereji/gereji-api && npm install && npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3003
ENV HOST=0.0.0.0
COPY --from=deps /app/gereji/gereji-api/node_modules ./gereji/gereji-api/node_modules
COPY --from=builder /app/gereji/gereji-api/dist ./gereji/gereji-api/dist
COPY --from=builder /app/gereji/gereji-api/package.json ./gereji/gereji-api/package.json
WORKDIR /app/gereji/gereji-api
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3003/health || exit 1
CMD ["node", "dist/index.js"]
