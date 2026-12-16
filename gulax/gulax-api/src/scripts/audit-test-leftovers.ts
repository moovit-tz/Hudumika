import { sql } from 'kysely';
import { db, pool } from '../db/client.js';

const hrTenants = await sql<{ id: string; slug: string; name: string; created_at: string }>`
  SELECT id, slug, name, created_at::text
  FROM tenants
  WHERE name LIKE 'HR Test Tenant%'
  ORDER BY created_at DESC
`.execute(db);

const ecoListings = await sql<{ id: string; seller_tenant_id: string; seller_name: string; title: string }>`
  SELECT id, seller_tenant_id, seller_name, title
  FROM gulax_marketplace_listings
  WHERE seller_name = 'Eco Test Merchant'
`.execute(db);

console.log({
  leftoverHrTestTenants: hrTenants.rows.length,
  sampleHrTestTenants: hrTenants.rows.slice(0, 5),
  leftoverEcoTestMerchantListings: ecoListings.rows.length,
  ecoListings: ecoListings.rows,
});

await pool.end();
