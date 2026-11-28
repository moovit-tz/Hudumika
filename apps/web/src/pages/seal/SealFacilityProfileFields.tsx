import { useEffect, useMemo, useState } from 'react';
import {
  SEAL_FACILITY_TYPES, SEAL_FACILITY_TYPE_INFO, SEAL_FACILITY_FUNCTIONS, SEAL_FACILITY_FUNCTION_INFO,
  SEAL_FACILITY_LIMIT_DEFAULTS, sealFacilityInfo, sealFacilityFunctionProblem,
  type SealFacilityFunction, type SealFacilityType,
} from '@hudumika/types';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem, SelectGroup, SelectLabel } from '../../components/ui/select.js';
import { Checkbox } from '../../components/ui/checkbox.js';
import { Combobox } from '../../components/ui/combobox.js';
import { Input } from '../../components/ui/input.js';
import { apiFetch } from '../../lib/api.js';

/** The facility profile as the API stores it (migration 928). */
export interface FacilityProfile {
  warehouseType: SealFacilityType;
  functions: SealFacilityFunction[];
  custodyScope: 'common_user' | 'own_goods';
  keeperOwnerId: string | null;
  warehousingPeriodDays: number;
  rewarehousePeriodDays: number;
  temporaryStorageDays: number;
  approvedCapacityTeu: number | null;
}

export function defaultFacilityProfile(type: SealFacilityType = 'standard_warehouse'): FacilityProfile {
  const info = SEAL_FACILITY_TYPE_INFO[type];
  return {
    warehouseType: type, functions: [...info.defaults], custodyScope: info.custody, keeperOwnerId: null,
    warehousingPeriodDays: SEAL_FACILITY_LIMIT_DEFAULTS.warehousingPeriodDays,
    rewarehousePeriodDays: SEAL_FACILITY_LIMIT_DEFAULTS.rewarehousePeriodDays,
    temporaryStorageDays: SEAL_FACILITY_LIMIT_DEFAULTS.temporaryStorageDays,
    approvedCapacityTeu: null,
  };
}

/** Builds the profile from a seal_compartments row. */
export function facilityProfileFromRow(row: Record<string, any>): FacilityProfile {
  const type = (SEAL_FACILITY_TYPES as readonly string[]).includes(row.warehouse_type) ? row.warehouse_type as SealFacilityType : 'standard_warehouse';
  const base = defaultFacilityProfile(type);
  return {
    ...base,
    functions: Array.isArray(row.functions) && row.functions.length ? row.functions : base.functions,
    custodyScope: row.custody_scope ?? base.custodyScope,
    keeperOwnerId: row.keeper_owner_id ?? null,
    warehousingPeriodDays: row.warehousing_period_days ?? base.warehousingPeriodDays,
    rewarehousePeriodDays: row.rewarehouse_period_days ?? base.rewarehousePeriodDays,
    temporaryStorageDays: row.temporary_storage_days ?? base.temporaryStorageDays,
    approvedCapacityTeu: row.approved_capacity_teu ?? null,
  };
}

export function facilityProfileProblem(p: FacilityProfile): string | null {
  const problem = sealFacilityFunctionProblem(p.warehouseType, p.functions);
  if (problem) return problem;
  if (p.custodyScope === 'own_goods' && !p.keeperOwnerId) return 'Choose the warehouse keeper whose goods this facility holds.';
  return null;
}

const GROUPS = ['Bonded warehouses', 'Customs container facilities', 'Container yards', 'General warehouses and yards'] as const;
const CONTAINER_FUNCTIONS: SealFacilityFunction[] = ['laden_containers', 'empty_containers', 'destuffing', 'stuffing'];

export function SealFacilityProfileFields({ value, onChange }: { value: FacilityProfile; onChange: (next: FacilityProfile) => void }) {
  const info = sealFacilityInfo(value.warehouseType);
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);
  const needsKeeper = value.custodyScope === 'own_goods';
  useEffect(() => {
    if (!needsKeeper || customers.length) return;
    apiFetch<any>('/v1/customers').then(r => setCustomers(Array.isArray(r) ? r : r?.data ?? r?.customers ?? [])).catch(() => setCustomers([]));
  }, [needsKeeper, customers.length]);

  const problem = facilityProfileProblem(value);
  const has = (f: SealFacilityFunction) => value.functions.includes(f);
  const allowed = useMemo(() => SEAL_FACILITY_FUNCTIONS.filter(f => {
    if (info.forbidden?.includes(f)) return false;
    if (!info.customsControlled && ['bonded_storage', 'temporary_storage', 'customs_examination'].includes(f)) return false;
    return true;
  }), [info]);

  const setType = (t: string) => {
    const type = t as SealFacilityType;
    const next = SEAL_FACILITY_TYPE_INFO[type];
    onChange({ ...value, warehouseType: type, functions: [...next.defaults], custodyScope: next.custody });
  };
  const toggle = (f: SealFacilityFunction, on: boolean) =>
    onChange({ ...value, functions: on ? [...new Set([...value.functions, f])] : value.functions.filter(x => x !== f) });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));

  return (
    <div className="seal-profile">
      <div className="seal-profile-row">
        <div className="seal-profile-field">
          <label className="seal-field-label" htmlFor="seal-facility-type">Facility type</label>
          <Select value={value.warehouseType} onValueChange={setType}>
            <SelectTrigger id="seal-facility-type" className="w-full" aria-label="Facility type"><SelectValue /></SelectTrigger>
            <SelectContent>
              {GROUPS.map(g => (
                <SelectGroup key={g}>
                  <SelectLabel>{g}</SelectLabel>
                  {SEAL_FACILITY_TYPES.filter(t => SEAL_FACILITY_TYPE_INFO[t].group === g).map(t => (
                    <SelectItem key={t} value={t}>{SEAL_FACILITY_TYPE_INFO[t].label}</SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <p className="seal-profile-hint">{info.hint}</p>
        </div>
        <div className="seal-profile-field">
          <span className="seal-field-label">Customs</span>
          <p className="seal-profile-fact">{info.customsControlled ? 'Under customs control' : 'Not customs-controlled: duty-paid or local goods only'}</p>
          <p className="seal-profile-hint">Usually licensed by: {info.licences.join(' + ')}</p>
        </div>
      </div>

      <fieldset className="seal-profile-functions">
        <legend className="seal-field-label">What this facility does</legend>
        <div className="seal-profile-grid">
          {allowed.map(f => (
            <label key={f} className="seal-profile-check">
              <Checkbox checked={has(f)} onCheckedChange={c => toggle(f, c === true)} aria-label={SEAL_FACILITY_FUNCTION_INFO[f].label} />
              <span>
                <strong>{SEAL_FACILITY_FUNCTION_INFO[f].label}</strong>
                <small>{SEAL_FACILITY_FUNCTION_INFO[f].hint}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="seal-profile-row">
        <div className="seal-profile-field">
          <label className="seal-field-label" htmlFor="seal-custody">Whose goods</label>
          <Select value={value.custodyScope} onValueChange={v => onChange({ ...value, custodyScope: v as FacilityProfile['custodyScope'] })}>
            <SelectTrigger id="seal-custody" className="w-full" aria-label="Whose goods"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="common_user">Any customer (common user)</SelectItem>
              <SelectItem value="own_goods">Only the keeper’s own goods</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {needsKeeper && (
          <div className="seal-profile-field">
            <span className="seal-field-label" id="seal-keeper-label">Warehouse keeper</span>
            <Combobox aria-labelledby="seal-keeper-label" options={customers.map(c => ({ value: c.id, label: c.name }))}
              value={value.keeperOwnerId ?? ''} onChange={v => onChange({ ...value, keeperOwnerId: v || null })}
              placeholder="Search customers…" emptyText="No matching customers." />
          </div>
        )}
      </div>

      <div className="seal-profile-row">
        {has('bonded_storage') && (<>
          <div className="seal-profile-field">
            <label className="seal-field-label" htmlFor="seal-wh-days">Warehousing period (days)</label>
            <Input id="seal-wh-days" type="number" min={1} value={value.warehousingPeriodDays} onChange={e => onChange({ ...value, warehousingPeriodDays: num(e.target.value) })} />
          </div>
          <div className="seal-profile-field">
            <label className="seal-field-label" htmlFor="seal-rewh-days">Re-warehousing (days)</label>
            <Input id="seal-rewh-days" type="number" min={0} value={value.rewarehousePeriodDays} onChange={e => onChange({ ...value, rewarehousePeriodDays: num(e.target.value) })} />
          </div>
        </>)}
        {(has('temporary_storage') || has('laden_containers')) && info.customsControlled && (
          <div className="seal-profile-field">
            <label className="seal-field-label" htmlFor="seal-tmp-days">Uncleared cargo limit (days)</label>
            <Input id="seal-tmp-days" type="number" min={1} value={value.temporaryStorageDays} onChange={e => onChange({ ...value, temporaryStorageDays: num(e.target.value) })} />
          </div>
        )}
        {CONTAINER_FUNCTIONS.some(has) && (
          <div className="seal-profile-field">
            <label className="seal-field-label" htmlFor="seal-cap-teu">Approved capacity (TEU)</label>
            <Input id="seal-cap-teu" type="number" min={1} placeholder="No limit" value={value.approvedCapacityTeu ?? ''}
              onChange={e => onChange({ ...value, approvedCapacityTeu: e.target.value ? Math.max(1, num(e.target.value)) : null })} />
          </div>
        )}
      </div>
      {has('bonded_storage') && <p className="seal-profile-hint">EACCMA s.57: goods may stay 6 months, plus one 3-month re-warehousing with written permission. After that customs auctions them.</p>}
      {problem && <p className="seal-profile-problem" role="alert">{problem}</p>}
    </div>
  );
}

export function facilityProfilePayload(p: FacilityProfile) {
  return {
    warehouseType: p.warehouseType, functions: p.functions, custodyScope: p.custodyScope, keeperOwnerId: p.keeperOwnerId,
    warehousingPeriodDays: p.warehousingPeriodDays || SEAL_FACILITY_LIMIT_DEFAULTS.warehousingPeriodDays,
    rewarehousePeriodDays: p.rewarehousePeriodDays, temporaryStorageDays: p.temporaryStorageDays || SEAL_FACILITY_LIMIT_DEFAULTS.temporaryStorageDays,
    approvedCapacityTeu: p.approvedCapacityTeu,
  };
}
