import pg from 'pg'; import fs from 'fs'; import path from 'path';
const file = process.argv[2];
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const c = await pool.connect();
const name = path.basename(file);
const done = await c.query('SELECT 1 FROM _migrations WHERE filename=$1', [name]);
if (done.rowCount) { console.log('already applied', name); process.exit(0); }
await c.query('BEGIN');
try { await c.query(fs.readFileSync(file, 'utf8')); await c.query('INSERT INTO _migrations(filename) VALUES ($1)', [name]); await c.query('COMMIT'); console.log('applied', name); }
catch (e) { await c.query('ROLLBACK'); console.error('FAILED', e.message); process.exitCode = 1; }
c.release(); await pool.end();
