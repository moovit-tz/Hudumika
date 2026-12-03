'use client';

import type { OnsiteAgencyProfile } from '@hudumika/types';
import { RouteShell } from '../../lib/route-shell';
import { AgencyDirectory } from '../../../web/src/pages/AgencyDirectory';
import { createNextRouterAdapter } from '../../lib/next-router-adapter';

const adapter = createNextRouterAdapter(['/agency-directory']);

export function DirectoryPage({ profiles }: { profiles?: OnsiteAgencyProfile[] }) {
  return (
    <RouteShell adapter={adapter}>
      <AgencyDirectory initialProfiles={profiles} />
    </RouteShell>
  );
}
