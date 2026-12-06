// Only item-creating requests count against a plan's monthly cap: sign-in and
// background plumbing never do, or a busy tab fills the meter by itself.
import { describe, it, expect } from 'vitest';
import { isMeteredPath } from '../lib/usage.js';

describe('usage metering', () => {
  it('does not count sign-in, presence, avatars or security setup', () => {
    for (const path of [
      '/v1/presence/heartbeat', '/v1/identity/avatars/present', '/v1/security/2fa/setup',
      '/v1/ondi/oauth/authorize/approve', '/v1/ondi/auth/passkey/login/verify', '/v1/ondi/saml/idp/sso',
      '/auth/login',
    ]) expect(isMeteredPath(path), path).toBe(false);
  });
  it('still counts records people create, including Ondi directory changes', () => {
    for (const path of ['/v1/invoices', '/v1/customers', '/v1/ondi/users', '/v1/shipments/:id/documents'])
      expect(isMeteredPath(path), path).toBe(true);
  });
});
