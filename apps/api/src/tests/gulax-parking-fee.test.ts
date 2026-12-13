import { describe, it, expect } from 'vitest';
import { computeParkingCharge, cutoffsPassed, type Tariff } from '../lib/gereji-parking-fee.js';

const tariff: Tariff = { grace_minutes: 15, hourly_rate: 1000, daily_cap: 10000, overnight_fee: 5000, overnight_cutoff: '22:00', lost_ticket_fee: 20000, charge_during_service: false, currency: 'TZS' };
const tz = 'Africa/Dar_es_Salaam'; // UTC+3
const at = (iso: string) => new Date(iso);

describe('gereji parking fee', () => {
  it('is free within grace', () => {
    const c = computeParkingCharge({ intervals: [{ start: at('2026-12-06T07:00:00Z'), end: at('2026-12-06T07:14:00Z'), spaceType: 'parking' }], tariff, now: at('2026-12-06T08:00:00Z'), tz });
    expect(c.total).toBe(0);
  });
  it('charges started hours after grace', () => {
    // 2 h 20 min parked → 2 h 05 after grace → 3 started hours
    const c = computeParkingCharge({ intervals: [{ start: at('2026-12-06T07:00:00Z'), end: at('2026-12-06T09:20:00Z'), spaceType: 'parking' }], tariff, now: at('2026-12-06T10:00:00Z'), tz });
    expect(c.billed_hours).toBe(3);
    expect(c.total).toBe(3000);
  });
  it('does not charge time in workshop, inspection or wash', () => {
    const c = computeParkingCharge({ intervals: [
      { start: at('2026-12-06T06:00:00Z'), end: at('2026-12-06T07:00:00Z'), spaceType: 'parking' },
      { start: at('2026-12-06T07:00:00Z'), end: at('2026-12-06T12:00:00Z'), spaceType: 'workshop_bay' },
      { start: at('2026-12-06T12:00:00Z'), end: at('2026-12-06T12:45:00Z'), spaceType: 'wash_lane' },
    ], tariff, now: at('2026-12-06T13:00:00Z'), tz });
    expect(c.chargeable_minutes).toBe(60);
    expect(c.total).toBe(1000); // 45 min after grace → 1 h
  });
  it('caps each 24-hour block and adds overnight fees', () => {
    // 10:00 local day 1 → 10:00 local day 3 = 48 h, 2 cutoffs (22:00 local)
    const c = computeParkingCharge({ intervals: [{ start: at('2026-12-06T07:00:00Z'), end: at('2026-12-08T07:00:00Z'), spaceType: 'parking' }], tariff, now: at('2026-12-09T00:00:00Z'), tz });
    expect(c.nights).toBe(2);
    expect(c.hourly_total).toBe(20000); // 24 h → 10,000 cap, then 23 h 45 → 10,000 cap
    expect(c.total).toBe(30000);
  });
  it('counts local cutoffs, not UTC midnights', () => {
    expect(cutoffsPassed(at('2026-12-06T18:00:00Z'), at('2026-12-06T20:00:00Z'), '22:00', tz)).toBe(1); // 21:00→23:00 local
    expect(cutoffsPassed(at('2026-12-06T15:00:00Z'), at('2026-12-06T18:00:00Z'), '22:00', tz)).toBe(0); // 18:00→21:00 local
  });
  it('adds a lost-ticket fee and zeroes on a waiver', () => {
    const base = { intervals: [{ start: at('2026-12-06T07:00:00Z'), end: at('2026-12-06T08:00:00Z'), spaceType: 'parking' }], tariff, now: at('2026-12-06T09:00:00Z'), tz };
    expect(computeParkingCharge({ ...base, lostTicket: true }).total).toBe(21000);
    expect(computeParkingCharge({ ...base, lostTicket: true, waived: true }).total).toBe(0);
  });
  it('an open interval runs to now', () => {
    const c = computeParkingCharge({ intervals: [{ start: at('2026-12-06T07:00:00Z'), end: null, spaceType: 'parking' }], tariff, now: at('2026-12-06T09:00:00Z'), tz });
    expect(c.chargeable_minutes).toBe(120);
  });
});
