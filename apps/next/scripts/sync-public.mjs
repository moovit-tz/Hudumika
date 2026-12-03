// apps/web/public is the one source of static files; Next serves ./public, so
// copy it here before dev and build (the copy is gitignored).
import { cpSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '..');
const src = path.resolve(app, '../web/public');
const dest = path.join(app, 'public');
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true, force: true });
console.log(`public synced from ${path.relative(process.cwd(), src)}`);
