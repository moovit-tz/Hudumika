import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const r = await c.query(`select c.relname, c.reltuples::bigint est from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and (c.relname ~ $1) order by 1`, [process.argv[2]]);
console.log(r.rows.map(x=>x.relname+'('+x.est+')').join(', '));
await c.end();
