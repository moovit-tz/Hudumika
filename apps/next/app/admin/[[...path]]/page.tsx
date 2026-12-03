import { redirect } from 'next/navigation';
import { consolePathForLegacyAdmin } from '@hudumika/types';

/**
 * /admin/* is retired: every SuperAdmin page lives in the staff console. Old
 * links and bookmarks are redirected on the server to the matching console
 * page (the same mapping as apps/web/src/shells/SuperAdminShell.tsx).
 */
type Props = {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ params, searchParams }: Props) {
  const { path = [] } = await params;
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) qs.append(k, x);
  const search = qs.toString() ? `?${qs}` : '';
  redirect(consolePathForLegacyAdmin('/' + ['admin', ...path].join('/'), search) ?? '/console');
}
