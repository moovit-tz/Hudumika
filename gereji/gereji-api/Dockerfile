FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY gulax/gulax-api/package.json ./gulax/gulax-api/package.json
COPY packages/types/package.json ./packages/types/package.json
COPY packages/types ./packages/types
RUN cd gulax/gulax-api && npm install --omit=dev

FROM base AS builder
COPY gulax/gulax-api ./gulax/gulax-api
COPY packages/types ./packages/types
RUN cd gulax/gulax-api && npm install && npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3003
ENV HOST=0.0.0.0
COPY --from=deps /app/gulax/gulax-api/node_modules ./gulax/gulax-api/node_modules
COPY --from=builder /app/gulax/gulax-api/dist ./gulax/gulax-api/dist
COPY --from=builder /app/gulax/gulax-api/package.json ./gulax/gulax-api/package.json
WORKDIR /app/gulax/gulax-api
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3003/health || exit 1
CMD ["node", "dist/index.js"]
