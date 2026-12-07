/**
 * ANGA release to service: pure (tests: tests/anga-release-gate.test.ts).
 *
 * A component job may be released (an authorised release certificate issued, the unit made
 * serviceable) only when ALL of these hold; otherwise every failing reason is returned:
 *   1. the work is recorded as complete;
 *   2. no finding is still open;
 *   3. the signer holds a current, unrevoked certifying authorisation on the release date that
 *      covers this release type and, when the authorisation is limited to ATA chapters, the
 *      part's chapter;
 *   4. on a repair, overhaul or modification, the signer is not the person who did the work
 *      (independent release);
 *   5. the unit is not a prohibited part, and is not scrapped.
 * There is no override: a blocked release is fixed by fixing the cause.
 */

export type ReleaseType = 'EASA_FORM_1' | 'FAA_8130_3' | 'UK_CAA_FORM_1' | 'TCCA_FORM_ONE' | 'CASA_FORM_1' | 'ANAC_F100';
export interface Authorisation { authorisation_ref: string; release_types: string[]; ata_chapters: string[]; valid_from: string; valid_to: string; revoked_at: string | Date | null }
export interface ReleaseInput {
  job: { status: string; work_type: string; performed_by: string | null };
  openFindings: number;
  signerId: string;
  releaseType: ReleaseType;
  releaseDate: string;            // YYYY-MM-DD
  part: { ata_chapter: string | null; prohibited: boolean };
  unitCondition: string;
  authorisations: Authorisation[];
}

const INDEPENDENT: string[] = ['repair', 'overhaul', 'modification'];

export function releaseBlockers(i: ReleaseInput): { ok: boolean; reasons: string[]; authorisation_ref: string | null } {
  const reasons: string[] = [];
  if (i.job.status !== 'work_complete') reasons.push(i.job.status === 'released' ? 'This job has already been released' : 'The work is not recorded as complete');
  if (i.openFindings > 0) reasons.push(`${i.openFindings} finding${i.openFindings === 1 ? ' is' : 's are'} still open`);
  if (i.part.prohibited) reasons.push('This part is prohibited and can never be released to service');
  if (i.unitCondition === 'SCRAP') reasons.push('The unit is scrapped');
  if (INDEPENDENT.includes(i.job.work_type) && i.job.performed_by && i.job.performed_by === i.signerId) {
    reasons.push('The person who did the work cannot also release it; another certifying engineer must sign');
  }
  const chapter = (i.part.ata_chapter ?? '').trim();
  const current = i.authorisations.filter(a => !a.revoked_at && a.valid_from <= i.releaseDate && a.valid_to >= i.releaseDate);
  const covering = current.filter(a => a.release_types.includes(i.releaseType) && (a.ata_chapters.length === 0 || (chapter !== '' && a.ata_chapters.includes(chapter))));
  if (covering.length === 0) {
    if (i.authorisations.length === 0) reasons.push('You hold no certifying authorisation');
    else if (current.length === 0) reasons.push('Your certifying authorisation is expired, not yet valid or revoked');
    else if (!current.some(a => a.release_types.includes(i.releaseType))) reasons.push(`Your authorisation does not cover ${i.releaseType.replace(/_/g, ' ')}`);
    else reasons.push(chapter ? `Your authorisation does not cover ATA chapter ${chapter}` : 'Your authorisation is limited to ATA chapters and this part has none recorded');
  }
  return { ok: reasons.length === 0, reasons, authorisation_ref: covering[0]?.authorisation_ref ?? null };
}
