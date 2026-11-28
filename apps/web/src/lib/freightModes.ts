/** Freight booking modes shared by rate cards, carrier contracts and bookings. */
export const FREIGHT_MODES = [
  { value: 'FCL_20', label: 'FCL — 20ft' },
  { value: 'FCL_40', label: 'FCL — 40ft' },
  { value: 'FCL_40HC', label: 'FCL — 40ft HC' },
  { value: 'LCL', label: 'LCL (per CBM)' },
  { value: 'AIR', label: 'Air (per kg)' },
  { value: 'ROAD', label: 'Road' },
];

/** Carrier transport modes. */
export const CARRIER_MODES = [
  { value: 'OCEAN', label: 'Ocean' },
  { value: 'AIR', label: 'Air' },
  { value: 'ROAD', label: 'Road' },
  { value: 'RAIL', label: 'Rail' },
];

const ACRONYMS = new Set(['FCL', 'LCL', 'HC', 'RORO', 'OOG', 'CBM', 'ULD']);

/**
 * Readable label for a stored mode code. Known codes use their list label;
 * anything older or imported ("SEA_FCL") is spelled out rather than shown raw.
 */
export function freightModeLabel(code: string | null | undefined, list: { value: string; label: string }[] = [...FREIGHT_MODES, ...CARRIER_MODES]): string {
  if (!code) return '—';
  const known = list.find(m => m.value === code);
  if (known) return known.label;
  return code.split(/[_\s-]+/).filter(Boolean).map((w, i) => {
    const up = w.toUpperCase();
    if (ACRONYMS.has(up) || /^\d/.test(w)) return up;
    return i === 0 ? up[0] + w.slice(1).toLowerCase() : w.toLowerCase();
  }).join(' ');
}
