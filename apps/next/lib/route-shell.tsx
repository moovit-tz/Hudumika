'use client';

import { useEffect, type ReactNode } from 'react';
import '../../web/src/index.css';
import '../../web/src/styles/design.css';
import { DesignSystemProvider } from '../../web/src/components/DesignSystemProvider';
import { RouterAdapterProvider, type RouterAdapter } from '../../web/src/lib/router';

/**
 * What every page on its own Next route needs around it (phase 2d): the
 * app's global styles, the SuperAdmin design system (accent, density, shape,
 * icon library: mounted at the root of the Vite app, so pages there have it
 * too), and React Router's API backed by next/navigation.
 *
 * The design system is still applied in the browser only, as in the Vite
 * app, so the first paint uses the default tokens. <Icon>s hydrate before the
 * provider sets the icon library on <html>; the update event below (sent
 * after the provider's own effect, since children's effects run first) makes
 * them re-read it.
 */
export function RouteShell({ adapter, children }: { adapter: RouterAdapter; children: ReactNode }) {
  useEffect(() => { window.dispatchEvent(new CustomEvent('hudumika-ds-updated')); }, []);
  return (
    <DesignSystemProvider>
      <RouterAdapterProvider value={adapter}>{children}</RouterAdapterProvider>
    </DesignSystemProvider>
  );
}
