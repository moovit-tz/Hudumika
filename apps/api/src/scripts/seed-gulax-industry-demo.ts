/**
 * Sample equipment and jobs for each trade the demo garage works in, so the Service board and every
 * workflow have something to show whichever industry is chosen.
 *
 *   cd apps/api && node --import tsx src/scripts/seed-gulax-industry-demo.ts
 *
 * Walks the real API on this computer as the demo garage's owner; only that one demo workspace is
 * touched. Equipment and jobs are looked up first, so running it again adds nothing.
 */
import 'dotenv/config';
import { createSigner } from 'fast-jwt';
import { sql } from 'kysely';
import { dbPlatform } from '../db/client.js';

const API = process.env.GULAX_DEMO_API ?? 'http://127.0.0.1:3001';
if (process.env.NODE_ENV === 'production' || process.env.HUDUMIKA_ENV === 'production' || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(API)) {
  console.error('REFUSED: demo data is only for a development computer.');
  process.exit(1);
}
const TENANT = '11111111-1111-4111-8111-111111111101', SLUG = 'kariakoo-multi-demo', AMINA = '11111111-1111-4111-8111-100000000001';

const owner = (await sql<any>`select u.id, u.email, u.name, u.role from users u join tenants t on t.id = u.tenant_id
  where t.id = ${TENANT}::uuid and t.slug = ${SLUG} and u.email like 'owner@%-demo.test' limit 1`.execute(dbPlatform)).rows[0];
if (!owner) throw new Error('The demo garage is missing. Run seed-multi-business-ecosystem.ts first.');
if (owner.role === 'SUPER_ADMIN') throw new Error('Refusing to act as a platform admin.');
const token = createSigner({ key: process.env.JWT_SECRET!, expiresIn: 3_600_000 })({ sub: owner.id, tenant_id: TENANT, role: owner.role, email: owner.email, name: owner.name });

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API}/v1/gulax${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

type Job = { fault: string; meter: number; stage?: string[]; lines: [string, string, number, number][] };
type Unit = { code: string; industry: string; cls: string; name: string; make?: string; model?: string; reg?: string; serial?: string; site?: string; meterType: string; meter: number; specs?: Record<string, unknown>; own?: boolean; job?: Job };

const UNITS: Unit[] = [
  { code: 'AST-AC-001', industry: 'ac', cls: 'other', name: 'Daikin 24k BTU Inverter Split AC (Demo)', meterType: 'engine_hours', meter: 620,
    job: { fault: 'Not cooling after lunch, water dripping indoors', meter: 640, stage: ['diagnosing', 'in_progress'], lines: [['labour', 'Clean coils and clear the drain', 1, 60000], ['part', 'R32 refrigerant top-up (kg)', 0.8, 45000]] } },
  { code: 'AST-AC-002', industry: 'ac', cls: 'other', name: 'Server room cassette (Demo)', make: 'LG', model: 'ATNW36', serial: 'LG-CAS-88213', site: 'Mlimani City, 3rd floor server room', meterType: 'engine_hours', meter: 5120,
    specs: { unit_type: 'Cassette', capacity_btu: 36000, refrigerant: 'R410A', inverter: 'Yes', power_supply: 'Three phase' },
    job: { fault: 'Quarterly service: filters, coils and gas pressure', meter: 5120, lines: [['labour', 'Quarterly cassette service', 1, 120000]] } },
  { code: 'AST-GEN-001', industry: 'generators', cls: 'generator', name: 'Perkins 60kVA Standby Generator (Demo)', meterType: 'engine_hours', meter: 1270,
    job: { fault: "Doesn't start on mains failure", meter: 1282, stage: ['diagnosing'], lines: [['labour', 'Test transfer switch and starting circuit', 2, 45000]] } },
  { code: 'AST-MAR-001', industry: 'marine', cls: 'marine', name: 'Yamaha 40HP Fishing Skiff Outboard (Demo)', meterType: 'engine_hours', meter: 96,
    job: { fault: '100-hour service, replace impeller', meter: 99, lines: [['part', 'Water pump impeller kit', 1, 85000], ['labour', '100-hour outboard service', 1, 90000]] } },
  { code: 'AST-CMP-001', industry: 'compressors', cls: 'other', name: 'Atlas Copco GA15 Compressor (Stale Meter Demo)', meterType: 'engine_hours', meter: 1840,
    job: { fault: 'Slow to build pressure', meter: 1852, lines: [['part', 'Intake filter and separator', 1, 210000]] } },
  { code: 'AST-AIR-001', industry: 'aviation', cls: 'aircraft', name: '5H-DEM Caravan (Demo)', make: 'Cessna', model: '208B Grand Caravan', reg: '5H-DEM', serial: '208B-DEMO', site: 'JNIA, Hangar 2', meterType: 'flight_hours', meter: 4310,
    specs: { engine_type: 'Turboprop', engine_count: 1, mtow_kg: 3995, operator: 'Amina Juma Fleet (Demo)' }, job: { fault: '100-hour inspection', meter: 4310, lines: [['labour', '100-hour inspection', 1, 1850000]] } },
  { code: 'AST-MOT-001', industry: 'motorcycles', cls: 'motorcycle', name: 'Delivery Boxer (Demo)', make: 'Bajaj', model: 'Boxer BM 150', reg: 'MC 104 DEM', meterType: 'km', meter: 18250, specs: { engine_cc: 150 },
    job: { fault: 'Chain noise and weak rear brake', meter: 18250, lines: [['part', 'Chain and sprocket set', 1, 48000]] } },
  { code: 'AST-BAJ-001', industry: 'bajaj', cls: 'motorcycle', name: 'Ubungo Bajaj 4 (Demo)', make: 'Bajaj', model: 'RE 4S', reg: 'MC 221 DEM', meterType: 'km', meter: 42100, specs: { fuel: 'Petrol' } },
  { code: 'AST-SOL-001', industry: 'solar_inverters', cls: 'other', name: 'Rooftop inverter (Demo)', make: 'Growatt', model: 'SPF 5000', serial: 'GRW-5000-DEMO', site: 'Kariakoo office roof', meterType: 'engine_hours', meter: 8800, own: true },
];

/**
 * The type of work and place of each sample job (gulax-web lib/industry-work.ts), so the job card
 * shows that trade's own steps: an aircon serviced on site, an aircraft released to service.
 */
const WORK: Record<string, [kind: string, place: 'site' | 'workshop']> = {
  'Not cooling after lunch, water dripping indoors': ['repair', 'site'],
  'Quarterly service: filters, coils and gas pressure': ['service', 'site'],
  "Doesn't start on mains failure": ['callout', 'site'],
  '100-hour service, replace impeller': ['service', 'workshop'],
  'Slow to build pressure': ['repair', 'site'],
  '100-hour inspection': ['service', 'workshop'],
  'Chain noise and weak rear brake': ['repair', 'workshop'],
};
/** More jobs, one per kind of work worth seeing, on units above. */
const MORE_JOBS: { code: string; kind: string; place: 'site' | 'workshop'; job: Job }[] = [
  { code: 'AST-AIR-001', kind: 'repair', place: 'workshop', job: { fault: 'Left brake soft, reported after landing (tech log 0412)', meter: 4316, stage: ['diagnosing'], lines: [['labour', 'Bleed and inspect left brake', 2, 180000]] } },
  { code: 'AST-GEN-001', kind: 'loadtest', place: 'site', job: { fault: 'Yearly load-bank test before the rains', meter: 1290, lines: [['labour', 'Resistive load-bank test, 2 hours at 80%', 1, 320000]] } },
  { code: 'AST-BAJ-001', kind: 'body', place: 'workshop', job: { fault: 'Canopy torn and floor rusted through', meter: 42150, lines: [['labour', 'Canopy fitment and floor weld', 1, 85000]] } },
  { code: 'AST-SOL-001', kind: 'repair', place: 'site', job: { fault: 'Inverter shows battery fault 04, shop without power at night', meter: 8810, stage: ['diagnosing'], lines: [['labour', 'Battery and inverter diagnostic', 1, 145000]] } },
];

async function setWork(jobId: string, kind: string, place: string) {
  const { job } = await call('GET', `/job-cards/${jobId}`);
  const raw = job?.inspection;
  const inspection = (typeof raw === 'string' ? JSON.parse(raw || '{}') : raw) ?? {};
  if (inspection.workflow?.kind) return;
  await call('PATCH', `/job-cards/${jobId}`, { inspection: { ...inspection, workflow: { ...(inspection.workflow ?? {}), kind, place } } });
}

const enabled = new Set((await sql<any>`select industry_key from gulax_workspace_industries where tenant_id = ${TENANT}::uuid and is_enabled`.execute(dbPlatform)).rows.map(r => r.industry_key));
const assets = (await call('GET', '/assets')).assets as any[];
const jobs = (await call('GET', '/job-cards?limit=500')).jobCards as any[];
for (const u of UNITS) {
  if (!enabled.has(u.industry)) { console.log(`  --  ${u.code}: ${u.industry} is off in the demo garage`); continue; }
  let id = assets.find(a => a.permanent_code === u.code)?.id as string | undefined;
  if (!id) {
    id = (await call('POST', '/assets', { asset_class: u.cls, industry_key: u.industry, name: u.name, permanent_code: u.code, make: u.make, model: u.model, specs: u.specs,
      registration_or_hull: u.reg, serial_or_vin: u.serial, station_name: u.site, owner_customer_id: u.own ? undefined : AMINA, meter_type: u.meterType, acquired_meter: u.meter })).asset.id;
  }
  for (const { job: j, kind, place } of [
    ...(u.job ? [{ job: u.job, kind: WORK[u.job.fault]?.[0] ?? 'repair', place: WORK[u.job.fault]?.[1] ?? 'workshop' }] : []),
    ...MORE_JOBS.filter(m => m.code === u.code),
  ]) {
    let jobId = jobs.find(x => x.reported_fault === j.fault)?.id as string | undefined;
    if (!jobId) {
      const job = await call('POST', '/job-cards', { asset_id: id, customer_id: AMINA, reported_fault: j.fault, mileage_in: j.meter, inspection: { workflow: { kind, place } } });
      jobId = job.id as string;
      for (const [type, description, quantity, unit_price] of j.lines) await call('POST', `/job-cards/${jobId}/lines`, { type, description, quantity, unit_price });
      for (const status of j.stage ?? []) await call('PATCH', `/job-cards/${jobId}/status`, { status });
    }
    // Jobs made before types of work existed get theirs.
    await setWork(jobId, kind, place);
  }
  console.log(`  ok  ${u.code} ${u.name}`);
}
process.exit(0);
