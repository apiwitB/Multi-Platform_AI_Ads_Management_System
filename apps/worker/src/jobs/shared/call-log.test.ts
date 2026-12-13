import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformError } from '@ads/shared';

const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, fail: false }));

vi.mock('@ads/db', () => ({
  recordPlatformCall: async (_db: unknown, row: Record<string, unknown>) => {
    if (state.fail) throw new Error('db down');
    state.rows.push(row);
  },
}));

const { withCallLog } = await import('./call-log.js');

afterEach(() => { state.rows.length = 0; state.fail = false; vi.restoreAllMocks(); });

const base = { db: {} as never, orgId: 'org', runId: 'run-1', platform: 'tiktok' as const };
const describeCall = (m: string, a: unknown[]) => ({ httpMethod: 'GET', url: `https://x/${String(a[0])}`, request: { m, params: a[1] } });

describe('withCallLog', () => {
  it('records an ok sync row with a row count only', async () => {
    const client = withCallLog({ getAll: async () => [{ a: 1 }, { a: 2 }, { a: 3 }] }, { ...base, methods: ['getAll'], describe: describeCall });
    const out = await (client.getAll as (...a: unknown[]) => Promise<unknown[]>)('campaign/get/', { x: 1 });
    expect(out).toHaveLength(3);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      orgId: 'org', runId: 'run-1', platform: 'tiktok', step: 'sync', method: 'GET', url: 'https://x/campaign/get/',
      ok: true, errorCode: null, httpStatus: null, response: { rows: 3 }, request: { m: 'getAll', params: { x: 1 } },
    });
    expect(typeof state.rows[0]!.durationMs).toBe('number');
  });

  it('counts object keys when the result is not an array', async () => {
    const client = withCallLog({ get: async () => ({ list: [], page_info: {} }) }, { ...base, methods: ['get'], describe: describeCall });
    await client.get();
    expect(state.rows[0]!.response).toEqual({ rows: 2 });
  });

  it('records a failure with PlatformError code/status and rethrows the same error', async () => {
    const err = new PlatformError('AUTH', 'tiktok', 401, 'bad token', false);
    const client = withCallLog({ get: async () => { throw err; } }, { ...base, methods: ['get'], describe: describeCall });
    await expect((client.get as (...a: unknown[]) => Promise<unknown>)('p')).rejects.toBe(err);
    expect(state.rows[0]).toMatchObject({ ok: false, errorCode: 'AUTH', httpStatus: 401, step: 'sync', runId: 'run-1' });
  });

  it('a recording failure changes neither the result nor the error', async () => {
    state.fail = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('boom');
    const client = withCallLog({ ok: async () => 'fine', bad: async () => { throw boom; } }, { ...base, methods: ['ok', 'bad'], describe: describeCall });
    await expect(client.ok()).resolves.toBe('fine');
    await expect(client.bad()).rejects.toBe(boom);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('non-listed members pass through unrecorded', async () => {
    const client = withCallLog({ name: 'c', other: async () => 7, get: async () => [] }, { ...base, methods: ['get'], describe: describeCall });
    expect(client.name).toBe('c');
    expect(await client.other()).toBe(7);
    expect(state.rows).toHaveLength(0);
  });

  it('keeps `this` for class instances (wrapped and pass-through methods)', async () => {
    class C {
      private rows = [1, 2];
      async search() { return this.rows; }
      count() { return this.rows.length; }
    }
    const client = withCallLog(new C(), { ...base, platform: 'google', methods: ['search'], describe: (_m, a) => ({ httpMethod: 'POST', url: `g/${String(a[0])}`, request: { query: a[1] } }) });
    expect(await (client.search as (...a: unknown[]) => Promise<number[]>)('1', 'q')).toEqual([1, 2]);
    expect(client.count()).toBe(2);
    expect(state.rows[0]).toMatchObject({ platform: 'google', response: { rows: 2 }, url: 'g/1' });
  });
});
