import { describe, it, expect } from 'vitest';
import { TRANSITION_FROM, ACTOR_ACTIONS, EDITABLE_STATUSES, bookingActor } from '../routes/bookings.routes.js';

describe('booking lifecycle rules', () => {
  it('never moves a closed booking', () => {
    for (const from of Object.values(TRANSITION_FROM)) {
      for (const closed of ['completed', 'partially_completed', 'cancelled', 'declined']) expect(from).not.toContain(closed);
    }
  });
  it('signs off only work in progress', () => {
    expect(TRANSITION_FROM.complete).toEqual(['in_progress']);
    expect(TRANSITION_FROM.partial_complete).toEqual(['in_progress']);
  });
  it('decides an estimate only once it is sent', () => {
    expect(TRANSITION_FROM.approve_estimate).toEqual(['estimated']);
    expect(TRANSITION_FROM.decline_estimate).toEqual(['estimated']);
  });
  it('lets customers decide, reschedule and cancel, never do the work', () => {
    expect([...ACTOR_ACTIONS.customer].sort()).toEqual(['approve_estimate', 'cancel', 'decline_estimate', 'reschedule']);
    expect(ACTOR_ACTIONS.provider.has('approve_estimate')).toBe(false);
    expect(ACTOR_ACTIONS.provider.has('assign')).toBe(false);
    expect(ACTOR_ACTIONS.staff.size).toBe(Object.keys(TRANSITION_FROM).length);
  });
  it('maps roles to actors', () => {
    expect(bookingActor({ role: 'customer' })).toBe('customer');
    expect(bookingActor({ role: 'FLEET_REP' })).toBe('customer');
    expect(bookingActor({ role: 'INDEPENDENT_FUNDI' })).toBe('provider');
    expect(bookingActor({ role: 'TECHNICIAN' })).toBe('staff');
    expect(bookingActor({ role: 'OWNER' })).toBe('staff');
  });
  it('edits only bookings that have not started', () => {
    expect(EDITABLE_STATUSES).toEqual(['requested', 'assigned', 'accepted', 'rescheduled']);
  });
});
