/// <reference lib="dom" />
// The page.evaluate() callbacks below run in the browser, not in Node.
import { it, expect } from 'vitest';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, grantStandaloneProduct } from './helpers.js';

// Separate browser profile and disposable identity: never alter a person's
// existing desktop session or disable its idle lock to run acceptance checks.
it('renders NexusHR at desktop and mobile widths and applies its date filters', async () => {
  const baseUrl = process.env.NEXUSHR_BROWSER_URL || 'http://localhost:5173';
  const tenant = await createTestTenant();
  const browser = await chromium.launch({ headless: true });
  try {
    await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', '=', tenant.tenantId).execute();
    const account = await dbPlatform.selectFrom('users').selectAll().where('tenant_id', '=', tenant.tenantId).where('id', '=', tenant.userId).executeTakeFirstOrThrow();
    const { password_hash: _password, ...user } = account;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Africa/Dar_es_Salaam' });
    await context.addCookies([
      { name: 'hudumika_access', value: tenant.token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
      { name: 'hudumika_csrf', value: 'disposable-browser-test-csrf', domain: 'localhost', path: '/', sameSite: 'Lax' },
    ]);
    await context.addInitScript(data => (globalThis as any).localStorage.setItem('hudumika_user', JSON.stringify(data)), user);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const first = page.waitForResponse(r => r.url().includes('/clock-in/reconciliation?') && r.status() === 200, { timeout: 45000 });
    await page.goto(`${baseUrl}/nexushr/clock-in`, { waitUntil: 'domcontentloaded' });
    await first;
    await page.getByText('Time reconciliation', { exact: true }).waitFor();
    await page.getByRole('combobox').filter({ hasText: 'This week' }).click();
    const changed = page.waitForResponse(r => r.url().includes('/clock-in/weekly?') && r.status() === 200);
    await page.getByRole('option', { name: 'Last week' }).click();
    const result = await (await changed).json();
    expect((Date.parse(result.toDate) - Date.parse(result.fromDate)) / 86400000 + 1).toBe(7);
    const directory = resolve(process.cwd(), '../../docs/audits');
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ path: resolve(directory, 'nexushr-clock-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('combobox').filter({ hasText: 'Last week' }).click();
    const monthResponse = page.waitForResponse(r => r.url().includes('/clock-in/weekly?') && r.status() === 200);
    await page.getByRole('option', { name: 'This Month' }).click();
    const month = await (await monthResponse).json();
    expect(month.fromDate.slice(-2)).toBe('01');
    const overflow = await page.evaluate(() => ({ width: (globalThis as any).innerWidth, document: (globalThis as any).document.documentElement.scrollWidth }));
    expect(overflow.document).toBeLessThanOrEqual(overflow.width + 1);
    await page.getByRole('button', { name: 'Entry log', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(directory, 'nexushr-clock-mobile.png'), fullPage: true });
    expect(errors).toEqual([]);
    await context.close();
  } finally { await browser.close(); await tenant.cleanup(); }
}, 120000);

it('switches from a task to an assigned shipment in an authenticated browser', async () => {
  const baseUrl = process.env.NEXUSHR_BROWSER_URL || 'http://localhost:5173';
  const tenant = await createTestTenant();
  const browser = await chromium.launch({ headless: true });
  try {
    await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', '=', tenant.tenantId).execute();
    await grantStandaloneProduct(tenant.tenantId, 'clearos');
    const fixtures = await withTenant(tenant.tenantId, async trx => {
      const task = await trx.insertInto('hr_tasks').values({ tenant_id: tenant.tenantId, name: `Browser task ${Date.now()}`, is_billable: true }).returning('id').executeTakeFirstOrThrow();
      const customer = await trx.insertInto('customers').values({ tenant_id: tenant.tenantId, name: 'Browser switch fixture' } as any).returning('id').executeTakeFirstOrThrow();
      const shipment = await trx.insertInto('shipment_cases').values({ tenant_id: tenant.tenantId, customer_id: customer.id, ref_number: `BROWSER-${Date.now()}`, type: 'SEA_FCL', goods_desc: 'Authenticated switch fixture', containers: '[]', vessel: 'Test', origin_port: 'Dar es Salaam', dest_port: 'Dodoma', assigned_to: tenant.userId }).returning('id').executeTakeFirstOrThrow();
      return { taskId: task.id, taskName: `Browser task ${Date.now()}`, shipmentId: shipment.id };
    });
    // Return a stable, visible task label for the picker.
    const task = await withTenant(tenant.tenantId, trx => trx.selectFrom('hr_tasks').select(['id', 'name']).where('tenant_id', '=', tenant.tenantId).where('id', '=', fixtures.taskId).executeTakeFirstOrThrow());
    const account = await dbPlatform.selectFrom('users').selectAll().where('tenant_id', '=', tenant.tenantId).where('id', '=', tenant.userId).executeTakeFirstOrThrow();
    const { password_hash: _password, ...user } = account;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Africa/Dar_es_Salaam' });
    await context.addCookies([
      { name: 'hudumika_access', value: tenant.token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
      { name: 'hudumika_csrf', value: 'disposable-browser-test-csrf', domain: 'localhost', path: '/', sameSite: 'Lax' },
    ]);
    await context.addInitScript(data => (globalThis as any).localStorage.setItem('hudumika_user', JSON.stringify(data)), user);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${baseUrl}/nexushr/clock-in`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Clock In' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('button', { name: /^Workspace Tasks/ }).click();
    await dialog.getByRole('button', { name: new RegExp(task.name) }).click();
    const started = page.waitForResponse(r => r.url().includes('/time/start') && r.status() === 200);
    await dialog.getByRole('button', { name: 'Check In' }).click();
    const first = await (await started).json();
    expect(first).toMatchObject({ work_item_app_id: 'nexushr', work_item_type: 'task', work_item_id: task.id, is_billable: true });

    await page.getByRole('button', { name: 'Click to switch task or check out' }).click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: /^ClearOS/ }).click();
    await dialog.getByRole('button', { name: new RegExp(`BROWSER-`) }).click();
    const switched = page.waitForResponse(r => r.url().includes('/time/start') && r.status() === 200);
    await dialog.getByRole('button', { name: 'Switch Work Item' }).click();
    const second = await (await switched).json();
    expect(second).toMatchObject({ work_item_app_id: 'clearos', work_item_type: 'shipment', work_item_id: fixtures.shipmentId, is_billable: false });
    expect(errors).toEqual([]);
    await context.close();
  } finally { await browser.close(); await tenant.cleanup(); }
}, 120000);
