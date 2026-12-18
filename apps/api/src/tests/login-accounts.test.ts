// One email can belong to several workspaces; sign-in asks which once the person is proven.
import { describe, it, expect } from 'vitest';
import { pickLoginAccount } from '../lib/login-accounts.js';

const a = { id: 'a', tenant_id: 't1' };
const b = { id: 'b', tenant_id: 't2' };
const open = new Set(['t1', 't2']);

describe('sign-in: which workspace', () => {
  it('signs straight in with one account', () => {
    expect(pickLoginAccount([a], undefined, open)).toEqual({ kind: 'one', user: a });
  });
  it('asks when the same email opens two workspaces', () => {
    expect(pickLoginAccount([a, b], undefined, open)).toEqual({ kind: 'choose', candidates: [a, b] });
  });
  it('uses the chosen workspace', () => {
    expect(pickLoginAccount([a, b], 't2', open)).toEqual({ kind: 'one', user: b });
  });
  it('refuses a workspace that is not one of theirs', () => {
    expect(pickLoginAccount([a, b], 't9', open)).toEqual({ kind: 'none' });
  });
  it('does not ask when the other workspace is suspended', () => {
    expect(pickLoginAccount([a, b], undefined, new Set(['t1']))).toEqual({ kind: 'one', user: a });
  });
  it('still reaches a suspended workspace when it is the only one, so the suspension message shows', () => {
    expect(pickLoginAccount([b], undefined, new Set(['t1']))).toEqual({ kind: 'one', user: b });
  });
});
