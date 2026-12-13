import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Hudumika on Next.js — phase 1 ("lift as-is", docs/NEXT_MIGRATION.md).
 *
 * The app's source stays in apps/web/src and is imported from there, so the
 * Vite app and this one render the same code while routes move over app by
 * app. In production nginx sends the API paths to the Fastify container and
 * everything else here; in development the rewrites below do the same.
 */
const repoRoot = path.resolve(__dirname, '../..');
const API = process.env.HUDUMIKA_API_ORIGIN || 'http://127.0.0.1:3001';

// Paths the Fastify API owns on every host (same list as the nginx config).
const API_PATHS = [
  '/v1/:path*', '/auth/:path*', '/ws', '/ws/:path*', '/mcp', '/iclock', '/iclock/:path*', '/health',
  '/jwks.json', '/.well-known/openid-configuration', '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/:path*', '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/:path*',
];

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: repoRoot,
  reactStrictMode: true,
  poweredByHeader: false,
  // Metadata goes into the first HTML for every client, not only for bots.
  // Streamed, the <title> landed after the app had set its own page title and
  // replaced it (docs/NEXT_MIGRATION.md, "Page titles").
  htmlLimitedBots: /.*/,
  // Next writes an AGENTS.md into the app folder by default; the repo has its own.
  agentRules: false,
  // The dev-mode badge sits on top of the sidebar's plan button.
  devIndicators: false,
  transpilePackages: ['@hudumika/types', '@hudumika/ui'],
  // Webpack, not Turbopack: apps/web imports TypeScript files with ".js"
  // specifiers (TS ESM style) in ~1,200 files, and Next 16 only honours
  // experimental.extensionAlias under webpack (lib/turbopack-warning.js).
  experimental: {
    extensionAlias: { '.js': ['.ts', '.tsx', '.js'], '.mjs': ['.mts', '.mjs'] },
  },
  webpack(cfg) {
    cfg.resolve.alias = {
      ...(cfg.resolve.alias || {}),
      '@': path.join(repoRoot, 'apps/web/src'),
      // Always the source, never packages/types/dist: a production build
      // would otherwise pick the package's "production" export (dist/), and a
      // stale dist silently drops newer exports (seen: the SEAL facility module).
      '@hudumika/types$': path.join(repoRoot, 'packages/types/src/index.ts'),
    };
    // Vite's "?url" import (the pdf.js worker): emit the file, import its URL.
    cfg.module.rules.unshift({ resourceQuery: /^\?url$/, type: 'asset/resource' });
    return cfg;
  },
  // The products' new names as URLs; routes keep their internal paths for now.
  async redirects() {
    return [
      { source: '/custodia', destination: '/complyos', permanent: false },
      { source: '/custodia/:path*', destination: '/complyos/:path*', permanent: false },
      { source: '/source', destination: '/lens', permanent: false },
      { source: '/source/:path*', destination: '/lens/:path*', permanent: false },
      // Gulax was Gereji: old links and bookmarks.
      { source: '/gereji', destination: '/gulax', permanent: false },
      { source: '/gereji/:path*', destination: '/gulax/:path*', permanent: false },
      // App.tsx's signed-in redirect; the ClearOS route would otherwise take it.
      { source: '/clearos/trade-wizard', destination: '/clearos/compliance/advanced', permanent: false },
    ];
  },
  async rewrites() {
    // beforeFiles: the catch-all page would otherwise claim /v1/… first.
    return { beforeFiles: API_PATHS.map(source => ({ source, destination: `${API}${source}` })), afterFiles: [], fallback: [] };
  },
};

export default config;
