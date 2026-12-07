import { it, expect } from 'vitest';
import { releaseBlockers, type ReleaseInput } from '../lib/anga-release-gate.js';

const auth = { authorisation_ref: 'FX-CS-01', release_types: ['EASA_FORM_1'], ata_chapters: ['32'], valid_from: '2026-01-01', valid_to: '2027-12-31', revoked_at: null };
const base: ReleaseInput = {
  job: { status: 'work_complete', work_type: 'repair', performed_by: 'tech' }, openFindings: 0, signerId: 'certifier', releaseType: 'EASA_FORM_1',
  releaseDate: '2026-12-01', part: { ata_chapter: '32', prohibited: false }, unitCondition: 'RP', authorisations: [auth],
};

it('releases when the work is done, findings closed and the signer is independently authorised for this chapter', () => {
  const r = releaseBlockers(base);
  expect(r.ok).toBe(true); expect(r.authorisation_ref).toBe('FX-CS-01');
});

it('blocks the technician from releasing their own repair, but not their own inspection', () => {
  expect(releaseBlockers({ ...base, signerId: 'tech' }).reasons.join()).toMatch(/cannot also release/);
  expect(releaseBlockers({ ...base, signerId: 'tech', job: { ...base.job, work_type: 'inspection' } }).ok).toBe(true);
});

it('blocks open findings and incomplete work, listing every reason at once', () => {
  const r = releaseBlockers({ ...base, openFindings: 2, job: { ...base.job, status: 'open' } });
  expect(r.ok).toBe(false); expect(r.reasons).toHaveLength(2);
  expect(r.reasons.join(' | ')).toMatch(/not recorded as complete.*2 findings are still open/);
});

it('checks the authorisation: none, expired, revoked, wrong form, wrong chapter', () => {
  expect(releaseBlockers({ ...base, authorisations: [] }).reasons[0]).toMatch(/no certifying authorisation/);
  expect(releaseBlockers({ ...base, authorisations: [{ ...auth, valid_to: '2026-11-30' }] }).reasons[0]).toMatch(/expired/);
  expect(releaseBlockers({ ...base, authorisations: [{ ...auth, revoked_at: '2026-11-01T00:00:00Z' }] }).reasons[0]).toMatch(/revoked/);
  expect(releaseBlockers({ ...base, releaseType: 'FAA_8130_3' }).reasons[0]).toMatch(/does not cover FAA 8130 3/);
  expect(releaseBlockers({ ...base, part: { ata_chapter: '29', prohibited: false } }).reasons[0]).toMatch(/ATA chapter 29/);
  expect(releaseBlockers({ ...base, authorisations: [{ ...auth, ata_chapters: [] }], part: { ata_chapter: '29', prohibited: false } }).ok).toBe(true);
});

it('never releases a prohibited or scrapped part', () => {
  expect(releaseBlockers({ ...base, part: { ata_chapter: '32', prohibited: true } }).ok).toBe(false);
  expect(releaseBlockers({ ...base, unitCondition: 'SCRAP' }).ok).toBe(false);
});
