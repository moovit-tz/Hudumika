import { describe, it, expect } from 'vitest';
import { profileQualifiesFor } from '../routes/bookings.routes.js';

/** The regulated sign-off rule (review 2026-12-12, release blocker 1): no exemptions. */
const NOW = new Date('2026-12-12T00:00:00Z');
const FUTURE = '2027-06-30T00:00:00Z';
const base = {
  profile_type: 'independent_fundi',
  qualifications: ['TCAA-AME-B1'],
  trade_specialties: ['aviation'],
  license_number: 'TCAA-9042',
  license_expires_at: FUTURE,
  verified_at: '2026-12-01T00:00:00Z',
  status: 'active',
};

describe('profileQualifiesFor', () => {
  it('accepts a verified, current licence that applies to the industry', () => {
    expect(profileQualifiesFor(base, 'aviation', [], NOW)).toEqual({ ok: true });
  });

  it('rejects an unverified profile even with a licence number', () => {
    const r = profileQualifiesFor({ ...base, verified_at: null }, 'aviation', [], NOW);
    expect(r.ok).toBe(false);
  });

  it('rejects an expired licence, and one with no recorded expiry', () => {
    expect(profileQualifiesFor({ ...base, license_expires_at: '2026-12-11T23:59:59Z' }, 'aviation', [], NOW).ok).toBe(false);
    expect(profileQualifiesFor({ ...base, license_expires_at: null }, 'aviation', [], NOW).ok).toBe(false);
  });

  it('rejects a profile with no licence number', () => {
    expect(profileQualifiesFor({ ...base, license_number: null }, 'aviation', [], NOW).ok).toBe(false);
  });

  it('rejects a qualification for a different industry', () => {
    const hvac = { ...base, qualifications: ['HVAC-TZ-918'], trade_specialties: ['ac'] };
    const r = profileQualifiesFor(hvac, 'aviation', [], NOW);
    expect(r).toEqual({ ok: false, reason: 'qualification for aviation is not on the profile' });
  });

  it('counts an aviation_quality profile as applicable to aviation', () => {
    const qa = { ...base, profile_type: 'aviation_quality', qualifications: [], trade_specialties: [] };
    expect(profileQualifiesFor(qa, 'aviation', [], NOW)).toEqual({ ok: true });
  });

  it('enforces the asset’s own required qualifications when it lists them', () => {
    expect(profileQualifiesFor(base, 'aviation', ['TCAA-AME-B1'], NOW)).toEqual({ ok: true });
    expect(profileQualifiesFor(base, 'aviation', ['TCAA-AME-B2'], NOW).ok).toBe(false);
  });

  it('matches case- and whitespace-insensitively', () => {
    expect(profileQualifiesFor({ ...base, trade_specialties: ['  Aviation '] }, 'aviation', [], NOW)).toEqual({ ok: true });
  });

  it('rejects inactive profiles', () => {
    expect(profileQualifiesFor({ ...base, status: 'suspended' }, 'aviation', [], NOW).ok).toBe(false);
  });
});
