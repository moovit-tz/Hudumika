import { useState, useEffect } from 'react';
import { apiFetch } from '../lib/api.js';
import {
  getSealCapabilities,
  getTenantSealCapabilities,
  type SealCapabilities,
} from '../lib/sealCapabilities.js';
import { useSealCompartmentId } from './useSealCompartment.js';

interface FacilityRow {
  id: string;
  warehouse_type: string;
  functions?: string[] | null;
}

const DEFAULT: SealCapabilities = {
  customs: false,
  guarantees: false,
  examinations: false,
  dangerousGoods: true,
  productLink: true,
  integrations: false,
  containers: false,
  emptyDepot: false,
  destuffing: false,
  goods: true,
};

/**
 * Fetches all compartments once and derives which SEAL capabilities are
 * active for the currently selected facility (or across all facilities when
 * "All facilities" is selected), ANDed with the plan-level `seal_advanced`
 * entitlement flag.
 *
 * - `seal` (base plan): standard inventory surface — Items, Stock Levels,
 *   Stock Counts, Lots, Transfers, Warehouses. No customs overlay.
 * - `seal_advanced`: adds bonded warehouse, ICD, CFS, ex-warehouse entries,
 *   guarantees, examinations, and the full customs-status progression.
 */
export function useSealCapabilities(): SealCapabilities {
  const [compartmentId] = useSealCompartmentId();
  const [facilities, setFacilities] = useState<FacilityRow[] | null>(null);
  const [sealAdvanced, setSealAdvanced] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const refresh = () => setVersion(v => v + 1);
    window.addEventListener('seal-warehouses-updated', refresh);
    return () => window.removeEventListener('seal-warehouses-updated', refresh);
  }, []);

  useEffect(() => {
    Promise.all([
      apiFetch('/v1/seal/compartments').catch(() => [] as FacilityRow[]),
      apiFetch('/v1/entitlements').catch(() => ({ features: {} as Record<string, boolean> })),
    ]).then(([rows, ent]) => {
      setFacilities(Array.isArray(rows) ? (rows as FacilityRow[]) : []);
      setSealAdvanced((ent as { features: Record<string, boolean> })?.features?.['seal_advanced'] === true);
    });
  }, [version]);

  if (!facilities || facilities.length === 0) {
    return DEFAULT;
  }

  const selected = compartmentId ? facilities.find(f => f.id === compartmentId) : undefined;
  const base = selected ? getSealCapabilities(selected) : getTenantSealCapabilities(facilities);

  return {
    ...base,
    customs: base.customs && sealAdvanced,
    guarantees: base.guarantees && sealAdvanced,
    examinations: base.examinations && sealAdvanced,
  };
}
