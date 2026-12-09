import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const tabs = process.argv.slice(2);
for (const t of tabs) {
  const r = await c.query(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t]);
  const n = await c.query(`select count(*)::int n from ${t}`).catch(e => ({ rows: [{ n: 'ERR ' + e.message }] }));
  console.log(`\n## ${t} (${n.rows[0].n} rows): ` + r.rows.map(x => x.column_name + ':' + x.data_type.replace('timestamp with time zone','tstz').replace('character varying','varchar')).join(', '));
}
await c.end();
