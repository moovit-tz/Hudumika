import { getContainerDetails } from '../../components/container/containerData.js';
import type { ContainerDetails } from '../../components/container/containerTypes.js';

/**
 * The survey card shows only what SEAL actually recorded for this container
 * visit. Anything SEAL never captured (CSC plate dates, max gross rating,
 * manufacturer) is left empty so the card says "Not recorded" / "—" rather
 * than inventing a value an operator might rely on at interchange.
 */

// seal_containers.container_size CHECK values → ISO 6346 size-type code + label.
// Dimensions are the ISO 668 nominal external sizes for that type, not a survey of this box.
export const SEAL_SIZE_ISO: Record<string, { iso: string; label: string; length_m: number; height_m: number }> = {
  '20GP': { iso: '22G1', label: 'Dry - 20 feet Container', length_m: 6.058, height_m: 2.591 },
  '40GP': { iso: '42G1', label: 'Dry - 40 feet Container', length_m: 12.192, height_m: 2.591 },
  '40HC': { iso: '45G1', label: 'High Cube - 40 feet Container', length_m: 12.192, height_m: 2.896 },
  '45HC': { iso: 'L5G1', label: 'High Cube - 45 feet Container', length_m: 13.716, height_m: 2.896 },
  '20RF': { iso: '22R1', label: 'Reefer - 20 feet Container', length_m: 6.058, height_m: 2.591 },
  '40RF': { iso: '45R1', label: 'Reefer High Cube - 40 feet Container', length_m: 12.192, height_m: 2.896 },
};

export interface SealSurveyInput {
  container_number: string;
  container_size: string;
  seal_number: string | null;
  tare_weight_kg: string | null;
  gate_in_at: string | null;
  gate_out_at: string | null;
  devanned_at: string | null;
}

function num(v: string | null): number {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Laden until tallied (devanned); empty after; no depot entry before gate-in or after gate-out. */
export function sealDepotState(c: SealSurveyInput): 'Laden' | 'Empty' | null {
  if (!c.gate_in_at || c.gate_out_at) return null;
  return c.devanned_at ? 'Empty' : 'Laden';
}

export function buildSealSurveyDetails(c: SealSurveyInput, depotName: string): ContainerDetails {
  const size = SEAL_SIZE_ISO[c.container_size];
  const state = sealDepotState(c);
  return getContainerDetails(c.container_number, {
    size_type: size?.label ?? 'Not recorded',
    iso_code: size?.iso ?? '',
    tare_weight_kg: num(c.tare_weight_kg),
    ...(size ? { dimensions: { length_m: size.length_m, width_m: 2.438, height_m: size.height_m } } : {}),
    current_depot: state
      ? {
          name: depotName,
          code: '',
          date: new Date(c.gate_in_at as string).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
          state,
        }
      : { name: '', code: '', date: '', state: '' as never },
    compliance: { csc_cert_date: '', csc_expiry_date: '', acep_ccep: '', customs_seal_no: c.seal_number || '' },
  });
}
