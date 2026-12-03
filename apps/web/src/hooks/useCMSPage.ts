import { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../lib/api.js';
import type { CmsPage } from '@hudumika/types';

/**
 * Fetches a published Hudumika platform page (Privacy, Terms, ...) by slug — public, no auth.
 *
 * `initial` is the page the Next server already loaded for this slug (phase
 * 2d, apps/next/app/(platform-pages)): the first render shows it and the
 * first fetch is skipped. Without it the hook loads as before.
 */
export function useCMSPage(slug: string, initial?: CmsPage | null) {
  const [page, setPage]       = useState<CmsPage | null>(initial ?? null);
  const [loading, setLoading] = useState(!initial);
  const [error, setError]     = useState<string | null>(null);
  const seeded = useRef(!!initial);

  useEffect(() => {
    if (seeded.current) { seeded.current = false; return; }
    setLoading(true);
    apiFetch(`/v1/cms/platform-pages/${slug}`)
      .then(result => { setPage(result); setError(null); })
      .catch((e: any) => setError(e.message))
      .finally(() => setLoading(false));
  }, [slug]);

  return { page, loading, error };
}
