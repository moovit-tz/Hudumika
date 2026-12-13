import { describe, it, expect } from 'vitest';
import { toMobilePassport } from '../api/passport-map.js';

/** Review 2026-12-12: the mobile passport read camelCase fields from a snake_case API row. */
const hudumikaRow = {
  id: '6f0c1c2e-0000-4000-8000-000000000001',
  permanent_code: 'AST-00042',
  asset_class: 'generator',
  industry_key: 'generators',
  name: 'Cummins 250 kVA standby',
  meter_type: 'engine_hours',
  current_meter: '1840.50',
  registration_or_hull: null,
  serial_or_vin: 'CUM-88213',
  status: 'off_road',
  updated_at: '2026-12-10T09:00:00Z',
};

describe('toMobilePassport', () => {
  it('maps the snake_case asset row, keeping the asset’s real meter unit', () => {
    const p = toMobilePassport(hudumikaRow);
    expect(p.meterType).toBe('engine_hours');
    expect(p.currentMeter).toBe(1840.5);
    expect(p.permanentCode).toBe('AST-00042');
    expect(p.assetClass).toBe('generator');
    expect(p.serial).toBe('CUM-88213');
    expect(p.lifecycleStatus).toBe('maintenance_hold');
  });

  it('keeps flight hours and cycles (never coerced to km)', () => {
    expect(toMobilePassport({ ...hudumikaRow, meter_type: 'flight_hours' }).meterType).toBe('flight_hours');
    expect(toMobilePassport({ ...hudumikaRow, meter_type: 'cycles' }).meterType).toBe('cycles');
  });

  it('leaves a missing or unknown meter type as null instead of defaulting to km', () => {
    expect(toMobilePassport({ ...hudumikaRow, meter_type: undefined }).meterType).toBeNull();
    expect(toMobilePassport({ ...hudumikaRow, meter_type: 'furlongs' }).meterType).toBeNull();
  });

  it('does not invent a trust level the API did not send', () => {
    expect(toMobilePassport(hudumikaRow).highestTrustLevel).toBeNull();
    expect(toMobilePassport({ ...hudumikaRow, highest_trust_level: 'V2' }).highestTrustLevel).toBe('V2');
  });

  it('also accepts an already-canonical camelCase object', () => {
    const p = toMobilePassport({ id: 'x', permanentCode: 'AST-1', meterType: 'cycles', currentMeter: 12 });
    expect(p.meterType).toBe('cycles');
    expect(p.currentMeter).toBe(12);
  });
});
