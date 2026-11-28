import { useBranding } from './useBranding.js';

/**
 * The tracker app's name as the tenant sees it in the sidebar ("Safetracker"
 * after a rename), so every breadcrumb root matches it instead of each page
 * hardcoding its own spelling. Same source and fallback as AppSidebar.
 */
export function useCargoAppName(): string {
  return useBranding().getAppName('cargotracker', 'Cargo Tracking & Demurrage');
}
