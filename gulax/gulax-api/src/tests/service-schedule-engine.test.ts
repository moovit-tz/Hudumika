import { describe, it, expect } from 'vitest';
import {
  convertMeter,
  evaluateServiceItem,
  resetCompletedTask,
} from '../lib/service-schedule-engine.js';
import { BUILT_IN_INDUSTRIES } from '../lib/industry-templates.js';

describe('Multi-Industry Templates Catalog', () => {
  it('provides editable starter templates for all 9 required industries', () => {
    const keys = Object.keys(BUILT_IN_INDUSTRIES);
    expect(keys).toEqual(
      expect.arrayContaining([
        'cars',
        'motorcycles',
        'bajaj',
        'marine',
        'generators',
        'aviation',
        'compressors',
        'ac',
        'custom',
      ]),
    );
    for (const def of Object.values(BUILT_IN_INDUSTRIES)) {
      expect(def.tasks.length).toBeGreaterThan(0);
    }
  });
});

describe('Service Schedule Evaluation Engine (Journeys D & E)', () => {
  const now = new Date('2026-12-07T12:00:00Z');

  it('converts km and miles accurately', () => {
    expect(Math.round(convertMeter(100, 'miles', 'km'))).toBe(161);
    expect(Math.round(convertMeter(160.9344, 'km', 'miles'))).toBe(100);
  });

  it('marks generator due by operating hours (actual threshold crossing)', () => {
    const res = evaluateServiceItem(
      {
        task_code: 'GEN_OIL_FILTER',
        title: 'Generator 250hr oil & filter',
        rule_mode: 'whichever_first',
        interval_days: 180,
        interval_meter: 250,
        meter_unit: 'engine_hours',
        lead_days: 14,
        lead_meter: 25,
        last_completed_at: '2026-11-01T00:00:00Z',
        last_completed_meter: 1000,
      },
      {
        current_meter: 1265,
        meter_unit: 'engine_hours',
        last_meter_at: '2026-12-06T00:00:00Z',
        now,
      },
    );
    expect(res.status).toBe('overdue');
    expect(res.due_basis).toBe('actual_threshold');
    expect(res.next_due_meter).toBe(1250);
    expect(res.meter_is_stale).toBe(false);
  });

  it('marks car due by calendar time BEFORE its distance threshold is reached', () => {
    const res = evaluateServiceItem(
      {
        task_code: 'CAR_OIL_FILTER',
        title: 'Engine oil & filter',
        rule_mode: 'whichever_first',
        interval_days: 180,
        interval_meter: 5000,
        meter_unit: 'km',
        lead_days: 14,
        lead_meter: 500,
        last_completed_at: '2026-06-01T00:00:00Z', // > 180 days ago
        last_completed_meter: 40000,
      },
      {
        current_meter: 41200, // only 1,200 km driven (< 5,000 km)
        meter_unit: 'km',
        last_meter_at: '2026-12-05T00:00:00Z',
        now,
      },
    );
    expect(res.status).toBe('overdue');
    expect(res.due_basis).toBe('calendar');
    expect(res.due_reason).toContain('Overdue by');
  });

  it('identifies a stale meter reading and distinguishes usage_estimate from actual_threshold', () => {
    const res = evaluateServiceItem(
      {
        task_code: 'CAR_OIL_FILTER',
        title: 'Engine oil & filter',
        rule_mode: 'whichever_first',
        interval_days: 365,
        interval_meter: 5000,
        meter_unit: 'km',
        lead_days: 14,
        lead_meter: 500,
        last_completed_at: '2026-09-01T00:00:00Z',
        last_completed_meter: 50000,
      },
      {
        current_meter: 51500,
        meter_unit: 'km',
        last_meter_at: '2026-09-15T00:00:00Z', // 83 days old -> stale!
        avg_daily_usage: 50, // 83 * 50 = +4150 km -> est 55650 >= 55000
        now,
      },
    );
    expect(res.meter_is_stale).toBe(true);
    expect(res.days_since_meter).toBeGreaterThan(60);
    expect(res.status).toBe('due');
    expect(res.due_basis).toBe('usage_estimate');
  });

  it('recalculates back to OK after a corrected reading is entered', () => {
    const res = evaluateServiceItem(
      {
        task_code: 'CAR_OIL_FILTER',
        title: 'Engine oil & filter',
        rule_mode: 'whichever_first',
        interval_days: 365,
        interval_meter: 5000,
        meter_unit: 'km',
        lead_days: 14,
        lead_meter: 500,
        last_completed_at: '2026-09-01T00:00:00Z',
        last_completed_meter: 50000,
      },
      {
        current_meter: 52100, // corrected actual reading
        meter_unit: 'km',
        last_meter_at: '2026-12-07T10:00:00Z',
        now,
      },
    );
    expect(res.meter_is_stale).toBe(false);
    expect(res.status).toBe('ok');
  });

  it('preserves deferred and declined tasks visibly even when other tasks are completed', () => {
    const deferred = evaluateServiceItem(
      {
        task_code: 'AC_REFRIG_LEAK',
        title: 'Refrigerant leak test',
        rule_mode: 'calendar_only',
        interval_days: 180,
        interval_meter: null,
        meter_unit: 'engine_hours',
        lead_days: 14,
        lead_meter: 0,
        last_completed_at: '2026-06-01T00:00:00Z',
        last_completed_meter: null,
        current_status: 'deferred',
        deferred_reason: 'Customer asked to check next month',
      },
      { current_meter: null, meter_unit: 'engine_hours', last_meter_at: null, now },
    );
    expect(deferred.status).toBe('deferred');
    expect(deferred.due_reason).toContain('Customer asked to check next month');

    const reset = resetCompletedTask(
      {
        task_code: 'AC_FILTERS_COILS',
        title: 'Filters & coils',
        rule_mode: 'calendar_only',
        interval_days: 90,
        interval_meter: null,
        meter_unit: 'engine_hours',
        lead_days: 10,
        lead_meter: 0,
        last_completed_at: '2026-06-01T00:00:00Z',
        last_completed_meter: null,
      },
      now,
      null,
    );
    expect(reset.current_status).toBe('ok');
    expect(reset.last_completed_at).toEqual(now);
  });
});
