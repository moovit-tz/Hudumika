import 'dotenv/config';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { checkDbHealth } from './db/client.js';
import { registerAuth } from './middleware/auth.js';
import { hudumikaIdentityResolver, type IdentityResolver } from './lib/identity.js';
import { industriesRoutes } from './routes/industries.routes.js';
import { profilesRoutes } from './routes/profiles.routes.js';
import { catalogUnifiedRoutes } from './routes/catalog-unified.routes.js';
import { servicePlansRoutes } from './routes/service-plans.routes.js';
import { bookingsRoutes } from './routes/bookings.routes.js';
import { remindersRoutes } from './routes/reminders.routes.js';
import { camerasRoutes } from './routes/cameras.routes.js';
import { servicesRoutes } from './routes/services.routes.js';

export interface BuildOptions {
  /** Who is calling. Defaults to asking Hudumika (see lib/identity.ts); tests inject their own. */
  resolveIdentity?: IdentityResolver;
}

export async function buildGulaxApi(options: BuildOptions = {}) {
  if (process.env.NODE_ENV === 'production' && !process.env.HUDUMIKA_API_URL && !options.resolveIdentity) {
    throw new Error('HUDUMIKA_API_URL must be set in production: gulax-api resolves every sign-in through Hudumika');
  }
  const server = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  await server.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });
  await server.register(helmet, { contentSecurityPolicy: false });
  // No local signing secret: every sign-in is an Ondi token that Hudumika verifies (lib/identity.ts).
  registerAuth(server, options.resolveIdentity ?? hudumikaIdentityResolver());

  server.setErrorHandler((err: any, _request, reply) => {
    if (err?.name === 'ZodError') {
      return reply.status(400).send({ error: err.issues?.[0]?.message ?? 'Validation failed', details: err.issues });
    }
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    if (status >= 500) server.log.error(err);
    return reply.status(status).send({
      error: status < 500 ? err.message : 'Internal server error',
    });
  });

  // Health & readiness checks (unauthenticated)
  server.get('/health', async () => ({
    service: 'gulax-api',
    status: 'ok',
    port: Number(process.env.PORT ?? 3003),
    timestamp: new Date().toISOString(),
  }));

  server.get('/ready', async (_req, reply) => {
    const dbHealth = await checkDbHealth();
    let hudumikaReachable: boolean | null = null;
    if (process.env.HUDUMIKA_API_URL) {
      try {
        const res = await fetch(`${process.env.HUDUMIKA_API_URL.replace(/\/+$/, '')}/health`, {
          signal: AbortSignal.timeout(2_500),
        });
        hudumikaReachable = res.ok;
      } catch {
        hudumikaReachable = false;
      }
    }
    if (!dbHealth.ok || hudumikaReachable === false) {
      return reply.status(503).send({
        service: 'gulax-api',
        status: 'degraded',
        db: dbHealth,
        hudumikaReachable,
      });
    }
    return { service: 'gulax-api', status: 'ready', db: dbHealth, hudumikaReachable };
  });

  const registerGulaxDomain = async (scoped: FastifyInstance) => {
    // authenticate also enforces the Gulax entitlement: Hudumika refuses /v1/gulax/me (403)
    // for a workspace that isn't entitled, using its full plan/add-on/override rules.
    scoped.addHook('preHandler', server.authenticate);
    await scoped.register(industriesRoutes, { prefix: '/industries' });
    await scoped.register(profilesRoutes, { prefix: '' });
    await scoped.register(catalogUnifiedRoutes, { prefix: '/unified-catalog' });
    await scoped.register(servicePlansRoutes, { prefix: '/service-plans' });
    await scoped.register(bookingsRoutes, { prefix: '' });
    await scoped.register(remindersRoutes, { prefix: '/reminders' });
    await scoped.register(camerasRoutes, { prefix: '/cameras' });
    await scoped.register(servicesRoutes, { prefix: '/services' });
  };

  // Primary + legacy compatibility prefix (GULAX_BUILD_PROMPT §5.0)
  await server.register(registerGulaxDomain, { prefix: '/v1/gulax' });
  // Legacy prefix from before the rename; same routes.
  await server.register(registerGulaxDomain, { prefix: '/v1/gereji' });

  return server;
}

const isMain = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isMain) {
  const port = Number(process.env.PORT ?? 3003);
  const host = process.env.HOST ?? '0.0.0.0';
  buildGulaxApi()
    .then((app) => app.listen({ port, host }))
    .then(() => {
      console.log(`[gulax-api] listening on http://${host}:${port}`);
    })
    .catch((err) => {
      console.error('[gulax-api] startup failed:', err);
      process.exit(1);
    });
}
