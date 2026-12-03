// A grant's maxAmountTzs cap turns "the agent may just do it" into "a human
// must approve it" — and only ever in that direction.
import { describe, it, expect, vi } from 'vitest';
import { exceedsToolLimit, refusedByToolLimit, decideToolCall, runAgentLoop } from '../services/agent-runtime.service.js';
import { allowedFromGrants } from '../services/agent-grants.service.js';

describe('grant mode (migration 933)', () => {
  const past = new Date(Date.now() - 60_000);
  it('unrestricted ignores rows entirely', () => {
    expect(allowedFromGrants('unrestricted', [])).toBeNull();
    expect(allowedFromGrants('unrestricted', [{ tool_id: 'a', expires_at: null }])).toBeNull();
  });
  it('restricted with zero rows means no tools — never a fall back to unrestricted', () => {
    const s = allowedFromGrants('restricted', []);
    expect(s).not.toBeNull();
    expect(s!.size).toBe(0);
  });
  it('restricted with only expired grants means no tools', () => {
    expect(allowedFromGrants('restricted', [{ tool_id: 'a', expires_at: past }])!.size).toBe(0);
  });
  it('restricted keeps unexpired grants', () => {
    expect([...allowedFromGrants('restricted', [{ tool_id: 'a', expires_at: null }, { tool_id: 'b', expires_at: past }])!]).toEqual(['a']);
  });
});

describe('hard refusal limit', () => {
  const both = { 'finance.record_expense': { maxAmountTzs: 500_000, refuseAboveTzs: 2_000_000 } };
  it('allow under both, approval between, deny above the hard limit', () => {
    expect(decideToolCall('finance.record_expense', 'never', { amountTzs: 100 }, both, 'STAFF')).toBe('allow');
    expect(decideToolCall('finance.record_expense', 'never', { amountTzs: 900_000 }, both, 'TENANT_ADMIN')).toBe('require_approval');
    expect(decideToolCall('finance.record_expense', 'never', { amountTzs: 2_000_001 }, both, 'TENANT_ADMIN')).toBe('deny');
  });
  it('an unreadable amount is refused when a hard limit exists', () => {
    expect(refusedByToolLimit('finance.record_expense', {}, both)).toBe(true);
    expect(decideToolCall('finance.record_expense', 'always', {}, both, 'TENANT_ADMIN')).toBe('deny');
  });
  it('deny beats an always-approve policy; no hard limit keeps old behaviour', () => {
    expect(decideToolCall('finance.record_expense', 'always', { amountTzs: 3_000_000 }, both, 'STAFF')).toBe('deny');
    expect(decideToolCall('finance.record_expense', 'always', { amountTzs: 3_000_000 }, {}, 'STAFF')).toBe('require_approval');
  });
});

const limits = { 'finance.record_expense': { maxAmountTzs: 500_000 } };

describe('exceedsToolLimit', () => {
  it('is false at or under the cap, true over it', () => {
    expect(exceedsToolLimit('finance.record_expense', { amountTzs: 500_000 }, limits)).toBe(false);
    expect(exceedsToolLimit('finance.record_expense', { amountTzs: 1000 }, limits)).toBe(false);
    expect(exceedsToolLimit('finance.record_expense', { amountTzs: 500_001 }, limits)).toBe(true);
  });
  it('treats an unreadable amount as over the cap rather than waving it through', () => {
    expect(exceedsToolLimit('finance.record_expense', {}, limits)).toBe(true);
    expect(exceedsToolLimit('finance.record_expense', { amountTzs: 'lots' }, limits)).toBe(true);
    expect(exceedsToolLimit('finance.record_expense', null, limits)).toBe(true);
  });
  it('ignores tools with no cap', () => {
    expect(exceedsToolLimit('crm.add_note', { amountTzs: 9e9 }, limits)).toBe(false);
    expect(exceedsToolLimit('finance.record_expense', { amountTzs: 9e9 }, {})).toBe(false);
  });
});

describe('cap in the agent loop', () => {
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const call = (amountTzs: number) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'finance__record_expense', input: { shipmentId: '00000000-0000-0000-0000-000000000000', category: 'X', label: 'x', amountTzs } }], usage: { input_tokens: 1, output_tokens: 1 } });

  it('holds an over-cap expense for approval even for a TENANT_ADMIN who is normally trusted', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((async () => reply(call(900_000))) as any);
    const res = await runAgentLoop('t', 'u', 'k', 'claude-haiku-4-5-20251001', 'anthropic', 'TENANT_ADMIN', [{ role: 'user', content: 'x' }], undefined, '', null, limits);
    spy.mockRestore();
    expect(res.status).toBe('awaiting_approval');
    expect(res.pendingApproval?.toolId).toBe('finance.record_expense');
  });

  it('refuses an over-hard-limit call without asking for approval, then lets the model answer', async () => {
    let n = 0;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((async () => {
      n += 1;
      return n === 1 ? reply(call(5_000_000)) : reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'A person must record that.' }], usage: { input_tokens: 1, output_tokens: 1 } });
    }) as any);
    const res = await runAgentLoop('t', 'u', 'k', 'claude-haiku-4-5-20251001', 'anthropic', 'TENANT_ADMIN', [{ role: 'user', content: 'x' }], undefined, '', null,
      { 'finance.record_expense': { maxAmountTzs: 500_000, refuseAboveTzs: 1_000_000 } });
    spy.mockRestore();
    expect(res.status).toBe('completed');
    expect(res.pendingApproval).toBeUndefined();
    const refused = res.steps.find(s => s.stepType === 'tool_result');
    expect(refused?.status).toBe('error');
    expect(String(refused?.error)).toMatch(/^Refused/);
  });

  it('applies to OpenAI-compatible providers too', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((async () => reply({
      choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'finance__record_expense', arguments: JSON.stringify({ shipmentId: '00000000-0000-0000-0000-000000000000', category: 'X', label: 'x', amountTzs: 900_000 }) } }] } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    })) as any);
    const res = await runAgentLoop('t', 'u', 'k', 'llama-3.3-70b-versatile', 'groq', 'TENANT_ADMIN', [{ role: 'user', content: 'x' }], undefined, '', null, limits);
    spy.mockRestore();
    expect(res.status).toBe('awaiting_approval');
  });
});
