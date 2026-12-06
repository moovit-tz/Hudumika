import assert from 'node:assert/strict';
type Fn = () => unknown | Promise<unknown>;
const tests: { name: string; fn: Fn }[] = []; const befores: Fn[] = []; const afters: Fn[] = [];
export const describe = (_n: string, fn: () => void) => fn();
export const it = (name: string, fn: Fn) => { tests.push({ name, fn }); };
export const beforeAll = (fn: Fn) => { befores.push(fn); };
export const afterAll = (fn: Fn) => { afters.push(fn); };
export const vi = {} as any;
const AC = Symbol('arrayContaining');
function matches(actual: any, exp: any): boolean {
  if (exp && exp[AC]) return Array.isArray(actual) && exp.items.every((e: any) => actual.some((a: any) => matches(a, e)));
  if (exp && typeof exp === 'object' && !Array.isArray(exp)) return actual && typeof actual === 'object' && Object.keys(exp).every(k => matches(actual[k], exp[k]));
  try { assert.deepStrictEqual(actual, exp); return true; } catch { return false; }
}
function make(actual: any, msg: string | undefined, negate: boolean) {
  const check = (ok: boolean, what: string) => { if (ok === negate) throw new assert.AssertionError({ message: msg ?? `expected ${JSON.stringify(actual)} ${negate ? 'not ' : ''}${what}` }); };
  return {
    toBe: (e: any) => check(Object.is(actual, e), `to be ${JSON.stringify(e)}`),
    toBeNull: () => check(actual === null, 'to be null'),
    toEqual: (e: any) => check(matches(actual, e), `to equal ${JSON.stringify(e)}`),
    toBeUndefined: () => check(actual === undefined, 'to be undefined'),
    toHaveLength: (n: number) => check(actual?.length === n, `to have length ${n}`),
    toContain: (e: any) => check(actual?.includes?.(e), `to contain ${JSON.stringify(e)}`),
    toMatchObject: (e: any) => check(matches(actual, e), `to match ${JSON.stringify(e)}`),
  };
}
export function expect(actual: any, msg?: string) {
  return {
    ...make(actual, msg, false),
    not: make(actual, msg, true),
    rejects: {
      toMatchObject: async (e: any) => {
        let err: any = null; try { await actual; } catch (x) { err = x; }
        if (!err) throw new assert.AssertionError({ message: 'expected a rejection' });
        make(err, msg, false).toMatchObject(e);
      },
    },
  };
}
expect.arrayContaining = (items: any[]) => ({ [AC]: true, items });
export async function run() {
  let fail = 0;
  for (const b of befores) await b();
  for (const t of tests) { try { await t.fn(); console.log('PASS', t.name); } catch (e) { fail++; console.log('FAIL', t.name, e); } }
  for (const a of afters) await a();
  console.log(`${tests.length - fail}/${tests.length} passed`); process.exit(fail ? 1 : 0);
}
