/**
 * Provenance status from evidence: pure (tests: tests/gereji-provenance.test.ts).
 *
 *   suspect               any suspect report, or any verifying check that failed
 *   remanufactured        a passed remanufacture certificate
 *   approved_alternative  a passed alternative-part approval
 *   verified_genuine      a passed independent verification: a manufacturer portal check, a lab
 *                         test, or a manufacturer certificate confirmed by someone other than its
 *                         issuer — always by a named verifier
 *   supplier_declared     the supplier says it is genuine, and nobody has verified it
 *   unverified            nothing better
 *
 * An identifier scan or a physical inspection never verifies on its own: a scan only proves a
 * label can be read, and labels can be copied. They are recorded as supporting evidence.
 */

export type ProvenanceKind = 'supplier_declaration' | 'manufacturer_certificate' | 'manufacturer_portal_check' | 'lab_test' | 'physical_inspection'
  | 'identifier_scan' | 'remanufacture_certificate' | 'alternative_approval' | 'suspect_report';
export type ProvenanceStatus = 'verified_genuine' | 'supplier_declared' | 'approved_alternative' | 'remanufactured' | 'unverified' | 'suspect';

export interface Evidence {
  kind: ProvenanceKind;
  result: 'pass' | 'fail' | 'inconclusive';
  issuer?: string | null;
  verifier_name?: string | null;
  verifier_id?: string | null;
  checked_on: string;
}

const VERIFYING: ProvenanceKind[] = ['manufacturer_portal_check', 'lab_test', 'manufacturer_certificate'];

export const PROVENANCE_LABEL: Record<ProvenanceStatus, string> = {
  verified_genuine: 'Verified genuine', supplier_declared: 'Supplier-declared', approved_alternative: 'Approved alternative',
  remanufactured: 'Remanufactured', unverified: 'Unverified', suspect: 'Suspect',
};

const norm = (s?: string | null) => (s ?? '').trim().toLowerCase();

/** True when this piece of evidence independently verifies the part. */
export function verifies(e: Evidence): boolean {
  if (e.result !== 'pass' || !VERIFYING.includes(e.kind)) return false;
  const verifier = norm(e.verifier_name) || (e.verifier_id ? `user:${e.verifier_id}` : '');
  if (!verifier) return false;                                        // someone must stand behind it
  if (e.kind === 'manufacturer_certificate' && verifier === norm(e.issuer)) return false;   // can't self-verify
  return true;
}

export function provenanceStatus(evidence: Evidence[]): { status: ProvenanceStatus; because: string } {
  if (evidence.some(e => e.kind === 'suspect_report' && e.result !== 'inconclusive')) return { status: 'suspect', because: 'A suspect report is on file' };
  const failed = evidence.find(e => VERIFYING.includes(e.kind) && e.result === 'fail');
  if (failed) return { status: 'suspect', because: `A ${failed.kind.replace(/_/g, ' ')} failed on ${failed.checked_on}` };
  if (evidence.some(e => e.kind === 'remanufacture_certificate' && e.result === 'pass')) return { status: 'remanufactured', because: 'A remanufacture certificate is on file' };
  if (evidence.some(e => e.kind === 'alternative_approval' && e.result === 'pass')) return { status: 'approved_alternative', because: 'Approved as an alternative part' };
  const v = evidence.find(verifies);
  if (v) return { status: 'verified_genuine', because: `${v.kind.replace(/_/g, ' ')} passed on ${v.checked_on}, verified by ${v.verifier_name ?? 'a staff member'}` };
  if (evidence.some(e => e.kind === 'supplier_declaration' && e.result === 'pass')) {
    const scanned = evidence.some(e => e.kind === 'identifier_scan');
    return { status: 'supplier_declared', because: scanned ? 'The supplier declares it genuine; a scan matched the label, which does not prove authenticity' : 'The supplier declares it genuine; nobody has verified it' };
  }
  return { status: 'unverified', because: evidence.some(e => e.kind === 'identifier_scan') ? 'Only a scan is on file, which does not prove authenticity' : 'No provenance evidence' };
}
