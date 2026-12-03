import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Same Tailwind v4 setup as apps/web/postcss.config.js. `base` points the
// class scanner at apps/web, where the components live; without it Tailwind
// scans apps/next only and generates no utilities for the app's classes.
// optimize: false — Next minifies CSS itself. Tailwind's own production pass
// (lightningcss) unquotes [class*="-tabs "] into [class*=-tabs\ ], which the
// selector parser inside Next's cssnano rejects ("Unexpected ','"), failing
// next build on 19 design-system tab rules.
const here = path.dirname(fileURLToPath(import.meta.url));

export default {
  plugins: {
    '@tailwindcss/postcss': { base: path.resolve(here, '../web'), optimize: false },
  },
};
