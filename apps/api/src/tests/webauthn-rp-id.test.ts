// Passkeys across the product hosts: WEBAUTHN_RP_ID lets one passkey work on
// app., custodia., source. … — but only as the app host or a parent of it,
// and only origins under it are accepted in a ceremony.
import { describe, it, expect } from 'vitest';
import { originsUnder, resolveRpID } from '../lib/webauthn-config.js';

const ORIGINS = ['https://app.hudumika.com', 'https://custodia.hudumika.com', 'https://source.hudumika.com', 'https://evil.example', 'https://app.hudumika.com'];

describe('WebAuthn relying party', () => {
  it('defaults to the app host, accepting only that host', () => {
    expect(resolveRpID('app.hudumika.com')).toEqual({ rpID: 'app.hudumika.com', ignored: false });
    expect(originsUnder('app.hudumika.com', ORIGINS)).toEqual(['https://app.hudumika.com']);
  });
  it('uses the shared parent domain when configured, accepting every product host under it', () => {
    expect(resolveRpID('app.hudumika.com', ' Hudumika.com ')).toEqual({ rpID: 'hudumika.com', ignored: false });
    expect(originsUnder('hudumika.com', ORIGINS)).toEqual(['https://app.hudumika.com', 'https://custodia.hudumika.com', 'https://source.hudumika.com']);
  });
  it('never accepts a trusted host outside the RP domain', () => {
    expect(originsUnder('hudumika.com', ORIGINS)).not.toContain('https://evil.example');
  });
  it('ignores an RP ID that is not the app host or a parent of it', () => {
    expect(resolveRpID('app.hudumika.com', 'example.com')).toEqual({ rpID: 'app.hudumika.com', ignored: true });
    // A suffix of the string, not a parent domain.
    expect(resolveRpID('app.hudumika.com', 'pp.hudumika.com')).toEqual({ rpID: 'app.hudumika.com', ignored: true });
  });
  it('accepts every localhost port in development', () => {
    expect(originsUnder('localhost', ['http://localhost:5173', 'http://localhost:5191', 'https://app.hudumika.com'])).toEqual(['http://localhost:5173', 'http://localhost:5191']);
  });
});
