import { it, expect } from 'vitest';
import { provenanceStatus, verifies, type Evidence } from '../lib/gereji-provenance.js';

const e = (kind: Evidence['kind'], result: Evidence['result'] = 'pass', extra: Partial<Evidence> = {}): Evidence => ({ kind, result, checked_on: '2027-01-10', ...extra });

it('nothing on file, or only a scan, is unverified — a scan never proves authenticity', () => {
  expect(provenanceStatus([]).status).toBe('unverified');
  const scan = provenanceStatus([e('identifier_scan')]);
  expect(scan.status).toBe('unverified'); expect(scan.because).toMatch(/does not prove/);
});

it('a supplier declaration, even with a scan and an inspection, is only supplier-declared', () => {
  expect(provenanceStatus([e('supplier_declaration', 'pass', { issuer: 'FX Spares' }), e('identifier_scan'), e('physical_inspection', 'pass', { verifier_name: 'Asha' })]).status).toBe('supplier_declared');
});

it('independent verification makes it verified genuine; a certificate cannot verify itself', () => {
  expect(provenanceStatus([e('supplier_declaration'), e('manufacturer_portal_check', 'pass', { verifier_name: 'Asha' })]).status).toBe('verified_genuine');
  expect(verifies(e('manufacturer_certificate', 'pass', { issuer: 'Bosch', verifier_name: 'bosch' }))).toBe(false);
  expect(verifies(e('manufacturer_certificate', 'pass', { issuer: 'Bosch', verifier_name: 'Asha' }))).toBe(true);
  expect(verifies(e('lab_test', 'pass'))).toBe(false);                 // nobody named
  expect(verifies(e('lab_test', 'inconclusive', { verifier_name: 'Lab' }))).toBe(false);
});

it('a failed check or a suspect report makes it suspect, whatever else is on file', () => {
  expect(provenanceStatus([e('manufacturer_portal_check', 'pass', { verifier_name: 'Asha' }), e('lab_test', 'fail', { verifier_name: 'Lab' })]).status).toBe('suspect');
  expect(provenanceStatus([e('supplier_declaration'), e('suspect_report')]).status).toBe('suspect');
  expect(provenanceStatus([e('supplier_declaration'), e('suspect_report', 'inconclusive')]).status).toBe('supplier_declared');
});

it('remanufactured and approved alternatives are told apart from genuine', () => {
  expect(provenanceStatus([e('remanufacture_certificate')]).status).toBe('remanufactured');
  expect(provenanceStatus([e('alternative_approval')]).status).toBe('approved_alternative');
});
