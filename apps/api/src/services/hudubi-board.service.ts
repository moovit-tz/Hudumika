import { sql } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import type { Kysely, Transaction } from 'kysely';
import { computeBlissKpis } from './support-metrics.service.js';
import { computeClearanceTurnaroundHours } from './clearos-metrics.service.js';
import { HUDUBI_METRICS, listWidgets, runHuduBIMetric, type ChartType } from './hudubi-widgets.service.js';
import { METRICS_MGMT_ROLES } from './metrics-registry.service.js';

export type BiWidgetSize = 'S' | 'M' | 'Half' | 'Full' | 'Featured';

export interface BiCatalogItem {
  key: string;
  label: string;
  description: string;
  formula: string;
  domain: 'operations' | 'growth' | 'support';
  icon: string;
  defaultChartType: ChartType;
  supportedChartTypes: ChartType[];
  defaultSize: BiWidgetSize;
  supportsFeatured: boolean;
  unit: 'count' | 'usd' | 'tzs' | 'percent' | 'duration_hours';
  lowerIsBetter?: boolean;
  restricted?: boolean;
}

export interface BiBoardWidget {
  id: string;
  metricKey: string;
  title: string;
  chartType: ChartType;
  size: BiWidgetSize;
  dateFrom?: string;
  dateTo?: string;
}

export interface BiBoardDefinition {
  id: string;
  name: string;
  builtIn: boolean;
  customized: boolean;
  widgets: BiBoardWidget[];
}

export interface BiMetricSnapshot {
  key: string;
  scalar: number;
  formattedKind: BiCatalogItem['unit'];
  deltaText: string;
  /** 'positive' = good news (green), 'negative' = bad news (red), 'neutral' = flat/no baseline */
  sentiment: 'positive' | 'negative' | 'neutral';
  /** 'up' | 'down' | 'flat' arrow direction, decoupled from sentiment per Hudumika MetricCard contract */
  direction: 'up' | 'down' | 'flat';
  sparkline: number[];
  rows: { label: string; value: number }[];
}

export const BI_WIDGET_CATALOG: BiCatalogItem[] = [
  // ── Support & Service Desk (matches Basalt BI Board Support preset) ──
  {
    key: 'support_open_tickets',
    label: 'Open tickets',
    description: 'Support tickets currently open or in progress across this workspace.',
    formula: 'COUNT(support_tickets WHERE status IN (\'OPEN\', \'IN_PROGRESS\')) scoped to tenant.',
    domain: 'support',
    icon: 'ticket',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'count',
    lowerIsBetter: true,
  },
  {
    key: 'support_first_reply',
    label: 'First reply time',
    description: 'Average time from ticket creation to the first agent response over the last 30 days.',
    formula: 'AVG(first_reply_time_seconds) / 3600 across replied support_tickets in the last 30 days.',
    domain: 'support',
    icon: 'clock',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'duration_hours',
    lowerIsBetter: true,
  },
  {
    key: 'support_sla_compliance',
    label: 'SLA compliance',
    description: 'Share of SLA-tracked tickets resolved or remaining within deadline.',
    formula: 'Tickets within sla_deadline / total tickets with sla_deadline (30d).',
    domain: 'support',
    icon: 'shield',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'percent',
  },
  {
    key: 'support_tickets_by_status',
    label: 'Ticket queue by status',
    description: 'Breakdown of workspace support tickets across Open, In Progress, Resolved, and Closed.',
    formula: 'COUNT(support_tickets) GROUP BY status.',
    domain: 'support',
    icon: 'headphones',
    defaultChartType: 'bar',
    supportedChartTypes: ['bar', 'table'],
    defaultSize: 'Full',
    supportsFeatured: false,
    unit: 'count',
  },

  // ── Growth & Financial ──
  {
    key: 'customers_count',
    label: 'Active accounts',
    description: 'Customer organisations registered in CRM and logistics operations.',
    formula: 'COUNT(customers) scoped to this workspace, with 8-week onboarding trend.',
    domain: 'growth',
    icon: 'building',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'count',
  },
  {
    key: 'revenue_tzs',
    label: 'Invoiced revenue',
    description: 'Total sales invoices issued (tax-inclusive) in TZS.',
    formula: 'SUM(sales_invoices.tra_total_incl) scoped to this workspace.',
    domain: 'growth',
    icon: 'dollarSign',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'tzs',
    restricted: true,
  },
  {
    key: 'consignment_value_usd',
    label: 'Consignment CIF value',
    description: 'Cumulative CIF value (USD) across tracked customs & freight cases.',
    formula: 'SUM(shipment_cases.cif_value_usd) scoped to this workspace.',
    domain: 'growth',
    icon: 'package',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'M',
    supportsFeatured: true,
    unit: 'usd',
  },
  {
    key: 'expenses_tzs',
    label: 'Recorded expenses',
    description: 'Combined operational and finance expenses recorded in TZS.',
    formula: 'SUM(expenses.amount_tzs) + SUM(finance_expenses.amount) scoped to tenant.',
    domain: 'growth',
    icon: 'trendingDown',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'S',
    supportsFeatured: false,
    unit: 'tzs',
    lowerIsBetter: true,
    restricted: true,
  },
  {
    key: 'top_customers',
    label: 'Top customers by volume',
    description: 'Leading customer accounts ranked by shipment case volume.',
    formula: 'shipment_cases JOIN customers, COUNT(*) GROUP BY customer (top 8).',
    domain: 'growth',
    icon: 'users',
    defaultChartType: 'table',
    supportedChartTypes: ['table', 'bar'],
    defaultSize: 'Full',
    supportsFeatured: false,
    unit: 'count',
  },
  {
    key: 'customers_by_segment',
    label: 'Accounts by segment',
    description: 'Distribution of CRM customers across business categories.',
    formula: 'COUNT(customers) GROUP BY category.',
    domain: 'growth',
    icon: 'pieChart',
    defaultChartType: 'bar',
    supportedChartTypes: ['bar', 'table'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'count',
  },
  {
    key: 'cif_by_mode',
    label: 'CIF value by mode',
    description: 'Consignment CIF value (USD) split by transport mode.',
    formula: 'SUM(shipment_cases.cif_value_usd) GROUP BY transport type.',
    domain: 'growth',
    icon: 'ship',
    defaultChartType: 'bar',
    supportedChartTypes: ['bar', 'table'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'usd',
  },

  // ── Operations & Weekly Review ──
  {
    key: 'active_cases',
    label: 'Shipment cases',
    description: 'Total customs clearance and freight cases managed in this workspace.',
    formula: 'COUNT(shipment_cases) with weekly intake sparkline and 7-day delta.',
    domain: 'operations',
    icon: 'truck',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'S',
    supportsFeatured: true,
    unit: 'count',
  },
  {
    key: 'declarations_count',
    label: 'Customs declarations',
    description: 'TANSAD / customs declarations lodged across all clearance cases.',
    formula: 'COUNT(declarations) scoped to this workspace.',
    domain: 'operations',
    icon: 'fileText',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'S',
    supportsFeatured: true,
    unit: 'count',
  },
  {
    key: 'clearance_turnaround',
    label: 'Clearance turnaround',
    description: 'Average hours from case opening to release/delivery over the last 30 days.',
    formula: 'AVG(EXTRACT(EPOCH FROM updated_at - created_at) / 3600) on released/delivered cases.',
    domain: 'operations',
    icon: 'timer',
    defaultChartType: 'number',
    supportedChartTypes: ['number'],
    defaultSize: 'S',
    supportsFeatured: true,
    unit: 'duration_hours',
    lowerIsBetter: true,
  },
  {
    key: 'monthly_volume',
    label: 'Monthly shipment volume',
    description: 'Six-month trend of new shipment cases opened per calendar month.',
    formula: 'COUNT(shipment_cases) GROUP BY to_char(created_at, \'YYYY-MM\') (last 6 months).',
    domain: 'operations',
    icon: 'chartArea',
    defaultChartType: 'line',
    supportedChartTypes: ['line', 'bar', 'table'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'count',
  },
  {
    key: 'shipment_pipeline',
    label: 'Clearance pipeline',
    description: 'Active shipment cases grouped by current clearance stage.',
    formula: 'COUNT(shipment_cases) GROUP BY stage.',
    domain: 'operations',
    icon: 'layers',
    defaultChartType: 'bar',
    supportedChartTypes: ['bar', 'table'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'count',
  },
  {
    key: 'shipments_by_mode',
    label: 'Shipments by mode',
    description: 'Case volume across Sea FCL, Sea LCL, Air, Road, and Rail.',
    formula: 'COUNT(shipment_cases) GROUP BY transport type.',
    domain: 'operations',
    icon: 'container',
    defaultChartType: 'bar',
    supportedChartTypes: ['bar', 'table'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'count',
  },
  {
    key: 'top_origin_ports',
    label: 'Top origin ports',
    description: 'Leading ports of loading ranked by shipment count.',
    formula: 'COUNT(shipment_cases) GROUP BY origin_port (top 8).',
    domain: 'operations',
    icon: 'anchor',
    defaultChartType: 'table',
    supportedChartTypes: ['table', 'bar'],
    defaultSize: 'Half',
    supportsFeatured: false,
    unit: 'count',
  },
];

const DEFAULT_BOARDS: Omit<BiBoardDefinition, 'customized'>[] = [
  {
    id: 'weekly',
    name: 'Weekly review',
    builtIn: true,
    widgets: [
      { id: 'wk-1', metricKey: 'active_cases', title: 'Shipment cases', chartType: 'number', size: 'S' },
      { id: 'wk-2', metricKey: 'consignment_value_usd', title: 'Consignment CIF value', chartType: 'number', size: 'S' },
      { id: 'wk-3', metricKey: 'revenue_tzs', title: 'Invoiced revenue', chartType: 'number', size: 'S' },
      { id: 'wk-4', metricKey: 'declarations_count', title: 'Customs declarations', chartType: 'number', size: 'S' },
      { id: 'wk-5', metricKey: 'monthly_volume', title: 'Monthly shipment volume', chartType: 'line', size: 'Half' },
      { id: 'wk-6', metricKey: 'shipment_pipeline', title: 'Clearance pipeline', chartType: 'bar', size: 'Half' },
      { id: 'wk-7', metricKey: 'shipments_by_mode', title: 'Shipments by mode', chartType: 'bar', size: 'Half' },
      { id: 'wk-8', metricKey: 'top_origin_ports', title: 'Top origin ports', chartType: 'table', size: 'Half' },
    ],
  },
  {
    id: 'growth',
    name: 'Growth',
    builtIn: true,
    widgets: [
      { id: 'gr-1', metricKey: 'customers_count', title: 'Active accounts', chartType: 'number', size: 'M' },
      { id: 'gr-2', metricKey: 'revenue_tzs', title: 'Invoiced revenue', chartType: 'number', size: 'M' },
      { id: 'gr-3', metricKey: 'consignment_value_usd', title: 'Consignment CIF value', chartType: 'number', size: 'M' },
      { id: 'gr-4', metricKey: 'top_customers', title: 'Top customers by volume', chartType: 'table', size: 'Full' },
    ],
  },
  {
    id: 'support',
    name: 'Support',
    builtIn: true,
    widgets: [
      { id: 'sp-1', metricKey: 'support_open_tickets', title: 'Open tickets', chartType: 'number', size: 'M' },
      { id: 'sp-2', metricKey: 'support_first_reply', title: 'First reply time', chartType: 'number', size: 'M' },
      { id: 'sp-3', metricKey: 'customers_count', title: 'Active accounts', chartType: 'number', size: 'M' },
      { id: 'sp-4', metricKey: 'support_tickets_by_status', title: 'Ticket queue by status', chartType: 'bar', size: 'Full' },
    ],
  },
];

type DbConn = Kysely<Database> | Transaction<Database>;

async function weeklyBuckets(
  trx: DbConn,
  tenantId: string,
  table: string,
  aggExpr: ReturnType<typeof sql>,
  weeks = 8,
): Promise<number[]> {
  try {
    const res = await sql<{ wk: number; v: number }>`
      WITH series AS (
        SELECT generate_series(0, ${weeks - 1}) AS idx
      )
      SELECT s.idx AS wk,
             COALESCE((
               SELECT ${aggExpr}
               FROM ${sql.table(table)}
               WHERE tenant_id = ${tenantId}
                 AND created_at >= date_trunc('week', NOW()) - ((${weeks - 1} - s.idx) * INTERVAL '1 week')
                 AND created_at <  date_trunc('week', NOW()) - ((${weeks - 2} - s.idx) * INTERVAL '1 week')
             ), 0)::float AS v
      FROM series s
      ORDER BY s.idx ASC
    `.execute(trx);
    return res.rows.map(r => Number(r.v ?? 0));
  } catch {
    return Array(weeks).fill(0);
  }
}

function buildDelta(
  currentWindow: number,
  priorWindow: number,
  lowerIsBetter: boolean,
  periodLabel: string,
  unit: BiCatalogItem['unit'],
): Pick<BiMetricSnapshot, 'deltaText' | 'sentiment' | 'direction'> {
  if (currentWindow === 0 && priorWindow === 0) {
    return { deltaText: `No change ${periodLabel}`, sentiment: 'neutral', direction: 'flat' };
  }
  const diff = currentWindow - priorWindow;
  if (Math.abs(diff) < 0.001) {
    return { deltaText: `Unchanged ${periodLabel}`, sentiment: 'neutral', direction: 'flat' };
  }

  const direction: 'up' | 'down' = diff > 0 ? 'up' : 'down';
  const favorable = lowerIsBetter ? diff < 0 : diff > 0;
  const sentiment: 'positive' | 'negative' = favorable ? 'positive' : 'negative';

  if (unit === 'duration_hours') {
    const mins = Math.round(Math.abs(diff) * 60);
    const word = diff < 0 ? 'faster' : 'slower';
    const label = mins >= 60 ? `${(mins / 60).toFixed(1)} h ${word}` : `${mins} min ${word}`;
    return { deltaText: `${label} ${periodLabel}`, sentiment, direction };
  }

  if (priorWindow > 0 && unit !== 'count') {
    const pct = ((diff / priorWindow) * 100).toFixed(1);
    const sign = diff > 0 ? '+' : '';
    return { deltaText: `${sign}${pct}% ${periodLabel}`, sentiment, direction };
  }

  const sign = diff > 0 ? '+' : '−';
  return {
    deltaText: `${sign}${Math.abs(Math.round(diff)).toLocaleString()} ${periodLabel}`,
    sentiment,
    direction,
  };
}

async function computeSnapshotForMetric(
  trx: DbConn,
  tenantId: string,
  item: BiCatalogItem,
  dateFrom?: string,
  dateTo?: string,
): Promise<BiMetricSnapshot> {
  const lowerIsBetter = Boolean(item.lowerIsBetter);

  // 1. Support metrics backed by support_tickets / computeBlissKpis
  if (item.key === 'support_open_tickets') {
    let openNow = 0;
    try {
      const r = await sql<{ n: number }>`
        SELECT count(*)::int AS n
        FROM support_tickets
        WHERE tenant_id = ${tenantId}
          AND status IN ('OPEN', 'IN_PROGRESS')
      `.execute(trx);
      openNow = Number(r.rows[0]?.n ?? 0);
    } catch { openNow = 0; }

    const spark = await weeklyBuckets(trx, tenantId, 'support_tickets', sql`count(*)::int`, 8);
    const curWk = spark[spark.length - 1] ?? 0;
    const prevWk = spark[spark.length - 2] ?? 0;
    const delta = buildDelta(curWk, prevWk, true, 'on last week', 'count');
    return {
      key: item.key,
      scalar: openNow,
      formattedKind: item.unit,
      ...delta,
      sparkline: spark,
      rows: [{ label: item.label, value: openNow }],
    };
  }

  if (item.key === 'support_first_reply') {
    let curReply = 0;
    let prevReply = 0;
    let spark: number[] = Array(8).fill(0);
    try {
      const kpis30 = await computeBlissKpis(trx, tenantId, 30);
      const kpis60 = await computeBlissKpis(trx, tenantId, 60);
      curReply = kpis30.firstReply;
      prevReply = kpis60.firstReply > 0 ? kpis60.firstReply : curReply;
      spark = await weeklyBuckets(
        trx,
        tenantId,
        'support_tickets',
        sql`COALESCE(AVG(first_reply_time_seconds) / 3600.0, 0)`,
        8,
      );
    } catch { /* empty support table */ }
    const delta = buildDelta(curReply, prevReply, true, 'vs prior 30d', 'duration_hours');
    return {
      key: item.key,
      scalar: curReply,
      formattedKind: item.unit,
      ...delta,
      sparkline: spark,
      rows: [{ label: item.label, value: curReply }],
    };
  }

  if (item.key === 'support_sla_compliance') {
    let sla30 = 100;
    let sla60 = 100;
    try {
      const k30 = await computeBlissKpis(trx, tenantId, 30);
      const k60 = await computeBlissKpis(trx, tenantId, 60);
      sla30 = k30.sla;
      sla60 = k60.sla;
    } catch { /* fallback */ }
    const delta = buildDelta(sla30, sla60, false, 'vs prior 30d', 'percent');
    return {
      key: item.key,
      scalar: sla30,
      formattedKind: item.unit,
      ...delta,
      sparkline: [sla60, sla60, sla30, sla30, sla30, sla30, sla30, sla30],
      rows: [{ label: item.label, value: sla30 }],
    };
  }

  if (item.key === 'support_tickets_by_status') {
    let rows: { label: string; value: number }[] = [];
    try {
      const r = await sql<{ status: string; n: number }>`
        SELECT COALESCE(status, 'OPEN') AS status, count(*)::int AS n
        FROM support_tickets
        WHERE tenant_id = ${tenantId}
        GROUP BY 1
        ORDER BY n DESC
      `.execute(trx);
      const labels: Record<string, string> = {
        OPEN: 'Open',
        IN_PROGRESS: 'In progress',
        RESOLVED: 'Resolved',
        CLOSED: 'Closed',
      };
      rows = r.rows.map(x => ({ label: labels[x.status] ?? x.status, value: Number(x.n) }));
    } catch { rows = []; }
    const total = rows.reduce((s, r) => s + r.value, 0);
    return {
      key: item.key,
      scalar: total,
      formattedKind: 'count',
      deltaText: `${total.toLocaleString()} total tickets`,
      sentiment: 'neutral',
      direction: 'flat',
      sparkline: [],
      rows,
    };
  }

  // 2. Clearance turnaround hours
  if (item.key === 'clearance_turnaround') {
    const cur = await computeClearanceTurnaroundHours(tenantId, 30).catch(() => 0);
    const prev = await computeClearanceTurnaroundHours(tenantId, 60).catch(() => cur);
    const delta = buildDelta(cur, prev, true, 'vs prior 30d', 'duration_hours');
    return {
      key: item.key,
      scalar: cur,
      formattedKind: 'duration_hours',
      ...delta,
      sparkline: [prev, prev, cur, cur, cur, cur, cur, cur],
      rows: [{ label: item.label, value: cur }],
    };
  }

  // 3. Metrics backed by HUDUBI_METRICS (runHuduBIMetric)
  if (HUDUBI_METRICS.some(m => m.key === item.key)) {
    const result = await runHuduBIMetric(tenantId, item.key, { date_from: dateFrom, date_to: dateTo });
    const scalar = result.rows[0]?.value ?? 0;

    // Sparkline + delta for scalar operational/growth KPIs
    const sparkTableMap: Record<string, { table: string; expr: ReturnType<typeof sql> }> = {
      active_cases: { table: 'shipment_cases', expr: sql`count(*)::int` },
      customers_count: { table: 'customers', expr: sql`count(*)::int` },
      declarations_count: { table: 'declarations', expr: sql`count(*)::int` },
      consignment_value_usd: { table: 'shipment_cases', expr: sql`COALESCE(SUM(cif_value_usd), 0)` },
      revenue_tzs: { table: 'sales_invoices', expr: sql`COALESCE(SUM(tra_total_incl), 0)` },
      expenses_tzs: { table: 'expenses', expr: sql`COALESCE(SUM(amount_tzs), 0)` },
    };

    const sparkCfg = sparkTableMap[item.key];
    if (sparkCfg) {
      const spark = await weeklyBuckets(trx, tenantId, sparkCfg.table, sparkCfg.expr, 8);
      const recent4 = spark.slice(4).reduce((s, v) => s + v, 0);
      const prior4 = spark.slice(0, 4).reduce((s, v) => s + v, 0);
      const delta = buildDelta(recent4, prior4, lowerIsBetter, 'vs prior 4 wks', item.unit);
      return {
        key: item.key,
        scalar,
        formattedKind: item.unit,
        ...delta,
        sparkline: spark,
        rows: result.rows,
      };
    }

    const total = result.rows.reduce((s, r) => s + r.value, 0);
    return {
      key: item.key,
      scalar: total,
      formattedKind: item.unit,
      deltaText: `${result.rows.length} categories`,
      sentiment: 'neutral',
      direction: 'flat',
      sparkline: result.rows.map(r => r.value),
      rows: result.rows,
    };
  }

  return {
    key: item.key,
    scalar: 0,
    formattedKind: item.unit,
    deltaText: 'No data',
    sentiment: 'neutral',
    direction: 'flat',
    sparkline: [],
    rows: [],
  };
}

function filterAllowedWidgets(widgets: BiBoardWidget[], canSeeRestricted: boolean): BiBoardWidget[] {
  return widgets.filter(w => {
    const def = BI_WIDGET_CATALOG.find(c => c.key === w.metricKey);
    if (!def) return false;
    if (def.restricted && !canSeeRestricted) return false;
    return true;
  });
}

function parseTenantSettings(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) ?? {}; } catch { return {}; }
  }
  return typeof raw === 'object' ? (raw as Record<string, any>) : {};
}

export async function loadTenantBiBoards(tenantId: string, userRole: string) {
  const canSeeRestricted = METRICS_MGMT_ROLES.includes(userRole);
  const visibleCatalog = BI_WIDGET_CATALOG.filter(c => !c.restricted || canSeeRestricted);

  const savedMap = await withTenant(tenantId, async trx => {
    const row = await trx
      .selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    const settings = parseTenantSettings(row?.settings);
    return (settings.hudubi_bi_boards as Record<string, { name?: string; widgets: BiBoardWidget[] }>) ?? {};
  });

  const boards: BiBoardDefinition[] = DEFAULT_BOARDS.map(def => {
    const saved = savedMap[def.id];
    const rawWidgets = saved?.widgets ?? def.widgets;
    return {
      id: def.id,
      name: saved?.name?.trim() || def.name,
      builtIn: true,
      customized: Boolean(saved),
      widgets: filterAllowedWidgets(rawWidgets, canSeeRestricted),
    };
  });

  // Include any user-created custom boards saved in tenant_settings
  for (const [boardId, saved] of Object.entries(savedMap)) {
    if (DEFAULT_BOARDS.some(b => b.id === boardId)) continue;
    if (!saved || !Array.isArray(saved.widgets)) continue;
    boards.push({
      id: boardId,
      name: saved.name?.trim() || 'Custom board',
      builtIn: false,
      customized: true,
      widgets: filterAllowedWidgets(saved.widgets, canSeeRestricted),
    });
  }

  // Also surface legacy hudubi_widget_definitions rows if the tenant created any before BI Board
  if (!savedMap.saved_widgets) {
    const legacy = await listWidgets(tenantId).catch(() => []);
    if (legacy.length > 0) {
      const legacyWidgets: BiBoardWidget[] = legacy.map((w: any) => ({
        id: w.id,
        metricKey: w.metric_key,
        title: w.name,
        chartType: w.chart_type as ChartType,
        size: w.chart_type === 'number' ? 'M' : 'Half',
      }));
      const filteredLegacy = filterAllowedWidgets(legacyWidgets, canSeeRestricted);
      if (filteredLegacy.length > 0) {
        boards.push({
          id: 'saved_widgets',
          name: 'Saved widgets',
          builtIn: false,
          customized: false,
          widgets: filteredLegacy,
        });
      }
    }
  }

  // Collect distinct metric keys referenced across all boards and compute snapshots in one tenant session
  const neededKeys = new Set<string>();
  for (const b of boards) {
    for (const w of b.widgets) neededKeys.add(w.metricKey);
  }

  const snapshots: Record<string, BiMetricSnapshot> = {};
  await withTenant(tenantId, async trx => {
    for (const key of neededKeys) {
      const item = visibleCatalog.find(c => c.key === key);
      if (!item) continue;
      snapshots[key] = await computeSnapshotForMetric(trx, tenantId, item);
    }
  });

  return {
    catalog: visibleCatalog,
    boards,
    snapshots,
  };
}

export async function previewBiMetric(
  tenantId: string,
  userRole: string,
  metricKey: string,
  dateFrom?: string,
  dateTo?: string,
): Promise<BiMetricSnapshot> {
  const canSeeRestricted = METRICS_MGMT_ROLES.includes(userRole);
  const item = BI_WIDGET_CATALOG.find(c => c.key === metricKey);
  if (!item) throw new Error('Unknown metric');
  if (item.restricted && !canSeeRestricted) {
    throw Object.assign(new Error('This metric is restricted to management roles'), { statusCode: 403 });
  }
  return withTenant(tenantId, trx => computeSnapshotForMetric(trx, tenantId, item, dateFrom, dateTo));
}

export async function saveTenantBiBoard(
  tenantId: string,
  userRole: string,
  boardId: string,
  payload: { name?: string; widgets: BiBoardWidget[] },
) {
  const canSeeRestricted = METRICS_MGMT_ROLES.includes(userRole);
  const sanitizedWidgets = filterAllowedWidgets(payload.widgets, canSeeRestricted);

  await withTenant(tenantId, async trx => {
    const existing = await trx
      .selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();

    const currentSettings = parseTenantSettings(existing?.settings);
    const currentBoards = { ...(currentSettings.hudubi_bi_boards ?? {}) };
    const defaultBoard = DEFAULT_BOARDS.find(b => b.id === boardId);

    currentBoards[boardId] = {
      name: payload.name?.trim() || defaultBoard?.name || 'Custom board',
      widgets: sanitizedWidgets,
      updatedAt: new Date().toISOString(),
    };

    const nextSettings = JSON.stringify({
      ...currentSettings,
      hudubi_bi_boards: currentBoards,
    });

    if (existing) {
      await sql`
        UPDATE tenant_settings
        SET settings = ${nextSettings}::jsonb, updated_at = NOW()
        WHERE tenant_id = ${tenantId}
      `.execute(trx);
    } else {
      await trx
        .insertInto('tenant_settings')
        .values({
          tenant_id: tenantId,
          settings: JSON.parse(nextSettings),
        } as any)
        .execute();
    }
  });

  return loadTenantBiBoards(tenantId, userRole);
}

export async function resetTenantBiBoard(tenantId: string, userRole: string, boardId: string) {
  await withTenant(tenantId, async trx => {
    const existing = await trx
      .selectFrom('tenant_settings')
      .select('settings')
      .where('tenant_id', '=', tenantId)
      .executeTakeFirst();
    if (!existing) return;

    const currentSettings = parseTenantSettings(existing.settings);
    const currentBoards = { ...(currentSettings.hudubi_bi_boards ?? {}) };
    delete currentBoards[boardId];

    const nextSettings = JSON.stringify({
      ...currentSettings,
      hudubi_bi_boards: currentBoards,
    });

    await sql`
      UPDATE tenant_settings
      SET settings = ${nextSettings}::jsonb, updated_at = NOW()
      WHERE tenant_id = ${tenantId}
    `.execute(trx);
  });

  return loadTenantBiBoards(tenantId, userRole);
}
