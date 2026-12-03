import { useEffect } from 'react';
import { useBrowserValue } from '../lib/hydration.js';

export function useMediaQuery(query: string): boolean {
  // Server-rendered pages start unmatched and update right after mounting.
  const [matches, setMatches] = useBrowserValue(() => window.matchMedia(query).matches, false);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [query]);

  return matches;
}
