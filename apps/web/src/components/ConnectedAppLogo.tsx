import React from 'react';
import { useBranding } from '../hooks/useBranding.js';
import { Icon } from './Icon.js';
import { LAUNCHER_APPS, LauncherAppSvg } from './LauncherApps.js';

// The OAuth client_id → LAUNCHER_APPS id mapping is `hudumika-<id>` for
// every first-party client except these: HuduFreight's client kept the
// product name ("hudufreight") but the launcher's own id is the older
// "tracking" (see LauncherApps.tsx) — kept as an explicit exception here
// rather than touching either established id, which other code keys off.
const CLIENT_ID_TO_APP_ID: Record<string, string> = { 'hudumika-hudufreight': 'tracking', 'hudumika-gereji': 'gulax' };

/** Real, live-branded app icon (the same LauncherAppSvg every app switcher
 *  in the platform uses) for a first-party Hudumika OAuth client, falling
 *  back to the client's own stored logo_url (genuine third-party apps only
 *  ever have this) and finally a generic icon if neither resolves. */
export function ConnectedAppLogo({ isFirstParty, clientId, logoUrl, size = 40 }: {
  isFirstParty: boolean; clientId: string; logoUrl: string | null; size?: number;
}) {
  const branding = useBranding();
  if (isFirstParty) {
    const appId = CLIENT_ID_TO_APP_ID[clientId] ?? clientId.replace(/^hudumika-/, '');
    const app = LAUNCHER_APPS.find(a => a.id === appId);
    if (app) {
      return <LauncherAppSvg id={app.id} color={branding.getAppColor(app.id, app.color)} logoUrl={branding.getAppLogo(app.id)} size={size} />;
    }
  }
  if (logoUrl) return <img src={logoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />;
  return <Icon name="grid" size={Math.round(size * 0.55)} color="var(--teal)" />;
}
