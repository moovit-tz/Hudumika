/**
 * Gereji Multi-Industry Service Schedule Evaluation Engine
 *
 * Pure domain logic supporting:
 * - Calendar time (days), km, miles, engine_hours, hydraulic_hours, flight_hours, cycles
 * - Combined rules (`whichever_first`: e.g. 5,000 km OR 180 days)
 * - Unit conversions (km <-> miles)
 * - Actual threshold crossing vs usage-rate estimate vs calendar
 * - Stale/missing meter detection
 * - Component-independent intervals (e.g. replacement engine starts at 0 without resetting asset odometer)
 * - Selective task completion reset (completing task A never resets task B or clears deferred/declined status)
 */

export type MeterUnit = 'km' | 'miles' | 'engine_hours' | 'hydraulic_hours' | 'flight_hours' | 'cycles';
export type RuleMode = 'calendar_only' | 'meter_only' | 'whichever_first';
export type ScheduleStatus = 'ok' | 'due_soon' | 'due' | 'overdue' | 'deferred' | 'declined';
export type DueBasis = 'actual_threshold' | 'usage_estimate' | 'calendar' | 'none';

const KM_PER_MILE = 1.609344;

export function convertMeter(value: number, fromUnit: MeterUnit, toUnit: MeterUnit): number {
  if (fromUnit === toUnit) return value;
  if (fromUnit === 'km' && toUnit === 'miles') return value / KM_PER_MILE;
  if (fromUnit === 'miles' && toUnit === 'km') return value * KM_PER_MILE;
  throw new Error(`Incompatible meter unit conversion: ${fromUnit} -> ${toUnit}`);
}

export interface ServiceItemInput {
  id?: string;
  task_code: string;
  title: string;
  rule_mode: RuleMode;
  interval_days: number | null;
  interval_meter: number | null;
  meter_unit: MeterUnit;
  lead_days: number;
  lead_meter: number;
  last_completed_at: Date | string | null;
  last_completed_meter: number | null;
  current_status?: ScheduleStatus;
  deferred_reason?: string | null;
  declined_reason?: string | null;
}

export interface AssetMeterContext {
  current_meter: number | null;
  meter_unit: MeterUnit;
  last_meter_at: Date | string | null;
  /** Optional historical daily usage rate (in asset meter_unit/day) for usage estimates */
  avg_daily_usage?: number | null;
  /** Days after which a meter reading is flagged stale (default 60) */
  stale_after_days?: number;
  now?: Date;
}

export interface EvaluatedSchedule {
  status: ScheduleStatus;
  due_basis: DueBasis;
  due_reason: string;
  next_due_at: string | null;
  next_due_meter: number | null;
  estimated_meter_today: number | null;
  meter_is_stale: boolean;
  days_since_meter: number | null;
}

function toDate(v: Date | string | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function evaluateServiceItem(
  item: ServiceItemInput,
  ctx: AssetMeterContext,
): EvaluatedSchedule {
  const now = ctx.now ?? new Date();
  const staleThreshold = ctx.stale_after_days ?? 60;
  const lastMeterDate = toDate(ctx.last_meter_at);
  const daysSinceMeter = lastMeterDate
    ? Math.max(0, Math.floor((now.getTime() - lastMeterDate.getTime()) / 86_400_000))
    : null;
  const meterIsStale =
    item.rule_mode !== 'calendar_only' &&
    (ctx.current_meter === null || daysSinceMeter === null || daysSinceMeter > staleThreshold);

  const lastDoneAt = toDate(item.last_completed_at);
  const nextDueAtDate =
    item.interval_days && item.rule_mode !== 'meter_only' && lastDoneAt
      ? new Date(lastDoneAt.getTime() + item.interval_days * 86_400_000)
      : null;

  const baseMeter = item.last_completed_meter ?? 0;
  const nextDueMeter =
    item.interval_meter !== null && item.interval_meter > 0 && item.rule_mode !== 'calendar_only'
      ? Math.round((baseMeter + item.interval_meter) * 100) / 100
      : null;

  // Preserve explicit deferred / declined visibility while still computing next thresholds
  if (item.current_status === 'deferred' || item.current_status === 'declined') {
    return {
      status: item.current_status,
      due_basis: 'none',
      due_reason:
        item.current_status === 'deferred'
          ? `Deferred: ${item.deferred_reason || 'Scheduled for follow-up'}`
          : `Declined by customer: ${item.declined_reason || 'Customer declined recommended work'}`,
      next_due_at: nextDueAtDate ? nextDueAtDate.toISOString() : null,
      next_due_meter: nextDueMeter,
      estimated_meter_today: null,
      meter_is_stale: meterIsStale,
      days_since_meter: daysSinceMeter,
    };
  }

  let currentInItemUnit: number | null = null;
  if (ctx.current_meter !== null && item.rule_mode !== 'calendar_only') {
    if (ctx.meter_unit === item.meter_unit || (['km', 'miles'].includes(ctx.meter_unit) && ['km', 'miles'].includes(item.meter_unit))) {
      currentInItemUnit = convertMeter(ctx.current_meter, ctx.meter_unit, item.meter_unit);
    }
  }

  // Estimate meter today if reading is stale and we have an average daily usage rate
  let estimatedMeterToday: number | null = null;
  if (
    currentInItemUnit !== null &&
    daysSinceMeter !== null &&
    daysSinceMeter > 0 &&
    ctx.avg_daily_usage &&
    ctx.avg_daily_usage > 0
  ) {
    const rateInItemUnit =
      ctx.meter_unit === item.meter_unit
        ? ctx.avg_daily_usage
        : convertMeter(ctx.avg_daily_usage, ctx.meter_unit, item.meter_unit);
    estimatedMeterToday = Math.round((currentInItemUnit + daysSinceMeter * rateInItemUnit) * 100) / 100;
  }

  const rank: Record<ScheduleStatus, number> = {
    ok: 0,
    due_soon: 1,
    due: 2,
    overdue: 3,
    deferred: 1,
    declined: 1,
  };

  let bestStatus: ScheduleStatus = 'ok';
  let bestBasis: DueBasis = 'none';
  let bestReason = 'Within service interval';

  const consider = (s: ScheduleStatus, basis: DueBasis, reason: string) => {
    if (rank[s] > rank[bestStatus]) {
      bestStatus = s;
      bestBasis = basis;
      bestReason = reason;
    }
  };

  // 1. Evaluate actual meter threshold
  if (nextDueMeter !== null && currentInItemUnit !== null) {
    const remaining = Math.round((nextDueMeter - currentInItemUnit) * 100) / 100;
    if (remaining < 0) {
      consider(
        'overdue',
        'actual_threshold',
        `Overdue by ${Math.abs(remaining)} ${item.meter_unit} (actual ${Math.round(currentInItemUnit)} vs due ${nextDueMeter} ${item.meter_unit})`,
      );
    } else if (remaining === 0) {
      consider(
        'due',
        'actual_threshold',
        `Due now at ${nextDueMeter} ${item.meter_unit} (actual reading reached threshold)`,
      );
    } else if (remaining <= item.lead_meter) {
      consider(
        'due_soon',
        'actual_threshold',
        `Due in ${remaining} ${item.meter_unit} (threshold ${nextDueMeter} ${item.meter_unit})`,
      );
    }
  }

  // 2. Evaluate usage-based estimate if actual reading hasn't crossed yet
  if (nextDueMeter !== null && estimatedMeterToday !== null && bestStatus === 'ok') {
    const estRemaining = Math.round((nextDueMeter - estimatedMeterToday) * 100) / 100;
    if (estRemaining <= 0) {
      consider(
        'due',
        'usage_estimate',
        `Estimated due based on usage (~${Math.round(estimatedMeterToday)} ${item.meter_unit} est. vs ${nextDueMeter} ${item.meter_unit}; last reading ${daysSinceMeter}d ago)`,
      );
    } else if (estRemaining <= item.lead_meter) {
      consider(
        'due_soon',
        'usage_estimate',
        `Estimated due soon (~${estRemaining} ${item.meter_unit} remaining based on usage rate)`,
      );
    }
  }

  // 3. Evaluate calendar threshold
  if (nextDueAtDate !== null) {
    const daysRemaining = Math.ceil((nextDueAtDate.getTime() - now.getTime()) / 86_400_000);
    if (daysRemaining < 0) {
      consider(
        'overdue',
        'calendar',
        `Overdue by ${Math.abs(daysRemaining)} day(s) (due ${nextDueAtDate.toISOString().slice(0, 10)})`,
      );
    } else if (daysRemaining === 0) {
      consider('due', 'calendar', `Due today (${nextDueAtDate.toISOString().slice(0, 10)})`);
    } else if (daysRemaining <= item.lead_days) {
      consider(
        'due_soon',
        'calendar',
        `Due in ${daysRemaining} day(s) by calendar (${nextDueAtDate.toISOString().slice(0, 10)})`,
      );
    }
  }

  if (bestStatus === 'ok' && meterIsStale) {
    bestReason =
      daysSinceMeter === null
        ? 'No meter reading recorded yet — submit a reading to track usage'
        : `Meter reading is stale (${daysSinceMeter} days old) — confirm current reading`;
  }

  return {
    status: bestStatus,
    due_basis: bestBasis,
    due_reason: bestReason,
    next_due_at: nextDueAtDate ? nextDueAtDate.toISOString() : null,
    next_due_meter: nextDueMeter,
    estimated_meter_today: estimatedMeterToday,
    meter_is_stale: meterIsStale,
    days_since_meter: daysSinceMeter,
  };
}

/**
 * Computes new state for a single completed task while leaving all other tasks untouched.
 */
export function resetCompletedTask(
  item: ServiceItemInput,
  completedAt: Date,
  completedMeter: number | null,
): Pick<ServiceItemInput, 'last_completed_at' | 'last_completed_meter' | 'current_status' | 'deferred_reason' | 'declined_reason'> {
  return {
    last_completed_at: completedAt,
    last_completed_meter: completedMeter,
    current_status: 'ok',
    deferred_reason: null,
    declined_reason: null,
  };
}
