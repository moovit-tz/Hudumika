// The consent screen lets people untick data permissions; sign-in ones always stay.
import { describe, it, expect } from 'vitest';
import { grantedScopes } from '../lib/ondi-oauth-access.js';

describe('Ondi consent: granted scopes', () => {
  const asked = ['openid', 'profile', 'email', 'customers.read', 'customers.write', 'invoices.read'];

  it('grants everything asked for when the screen sends no choice', () => {
    expect(grantedScopes(asked)).toEqual(asked);
  });
  it('grants only the ticked data permissions, plus sign-in', () => {
    expect(grantedScopes(asked, ['invoices.read'])).toEqual(['openid', 'profile', 'email', 'invoices.read']);
  });
  it('signs in with nothing else when every box is unticked', () => {
    expect(grantedScopes(asked, [])).toEqual(['openid', 'profile', 'email']);
  });
  it('never grants a code the app did not ask for', () => {
    expect(grantedScopes(['openid', 'customers.read'], ['customers.read', 'finance.write'])).toEqual(['openid', 'customers.read']);
  });
});
