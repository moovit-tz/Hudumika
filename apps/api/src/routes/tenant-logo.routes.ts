import type { FastifyInstance } from 'fastify';
import { LOGO_SLOTS, readTenantLogo, type LogoSlot } from '../lib/tenant-logos.js';

/**
 * GET /v1/public/tenant-logo/:tenantId/:slot — a workspace's logo
 * (migration 938). Public, like the logo itself: shown on tenant sites, in
 * emails, on the agency directory and on sign-in pages. URLs carry ?v=<version>,
 * so a changed logo gets a new URL and responses can be cached long.
 */
export async function tenantLogoRoutes(fastify: FastifyInstance) {
  fastify.get('/:tenantId/:slot', async (request, reply) => {
    const { tenantId, slot } = request.params as { tenantId: string; slot: string };
    if (!(LOGO_SLOTS as readonly string[]).includes(slot)) return reply.code(404).send();
    const logo = await readTenantLogo(tenantId, slot as LogoSlot);
    if (!logo) return reply.code(404).send();
    const versioned = (request.query as { v?: string }).v === logo.version;
    reply.header('content-type', logo.mime);
    reply.header('cache-control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    reply.header('etag', `"${logo.version}"`);
    // Uploaded by a workspace admin and served from the API's own origin: an
    // SVG must never run script or load anything if opened directly.
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.send(logo.data);
  });
}
