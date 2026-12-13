/**
 * Build-time settings, readable under both bundlers while the web app runs on
 * Vite (apps/web) and on Next.js (apps/next, docs/NEXT_MIGRATION.md).
 *
 * Vite exposes `import.meta.env.VITE_*`; Next.js inlines
 * `process.env.NEXT_PUBLIC_*` — but only when written out in full, so every
 * setting is listed here by name. Under Vite the `process` branch never runs
 * (there is no `process` in the browser); under Next `import.meta.env` is
 * undefined and the `process` branch is the one inlined.
 */
const vite = (import.meta as unknown as { env?: Record<string, any> }).env;

const trimmed = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export const ENV = {
  /** Development build (Vite dev server or `next dev`). */
  DEV: vite ? !!vite.DEV : process.env.NODE_ENV !== 'production',
  API_URL: trimmed(vite ? vite.VITE_API_URL : process.env.NEXT_PUBLIC_API_URL),
  TUMA_PORTAL_URL: trimmed(vite ? vite.VITE_TUMA_PORTAL_URL : process.env.NEXT_PUBLIC_TUMA_PORTAL_URL),
  LEXCORE_URL: trimmed(vite ? vite.VITE_LEXCORE_URL : process.env.NEXT_PUBLIC_LEXCORE_URL),
  NGAO_URL: trimmed(vite ? vite.VITE_NGAO_URL : process.env.NEXT_PUBLIC_NGAO_URL),
  STRIDE_URL: trimmed(vite ? vite.VITE_STRIDE_URL : process.env.NEXT_PUBLIC_STRIDE_URL),
  GEREJI_URL: trimmed(vite ? (vite.VITE_GULAX_URL ?? vite.VITE_GEREJI_URL) : (process.env.NEXT_PUBLIC_GULAX_URL ?? process.env.NEXT_PUBLIC_GEREJI_URL)),
  MAPBOX_TOKEN: trimmed(vite ? vite.VITE_MAPBOX_TOKEN : process.env.NEXT_PUBLIC_MAPBOX_TOKEN),
};
