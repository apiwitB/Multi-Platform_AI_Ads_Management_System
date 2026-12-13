// The database is replaced by canned rows; the execute pipeline, policy, compare and writer are the real ones.
// TikTok is a fake fetch: every POST is recorded so "no POST" cases can be asserted.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTikTokClient } from '@ads/clients';
import type { AppDb } from '@ads/db';

const db = vi.hoisted(() => ({
  selects: [] as unknown[][],
  transition: vi.fn(),
  enqueueOutbox: vi.fn(),
  sentUpdates: vi.fn(),
  recorded: [] as Array<Record<string, unknown>>,
  recordFails: false,
  settings: { kill_switch: false, max_budget_change_pct: 30, tiktok_budget_step_pct: 20 } as Record<string, unknown>,
}));

vi.mock('@ads/db', async (importOriginal) => {
  const tx = {
    select: () => ({ from: () => ({ where: async () => db.selects.shift() ?? [] }) }),
    update: () => ({ set: (v: unknown) => ({ where: async () => db.sentUpdates(v) }) }),
  };
  return {
    ...(await importOriginal<typeof import('@ads/db')>()),
    withOrg: async (_db: unknown, _org: string, fn: (t: unknown) => unknown) => fn(tx),
    loadOrgSettings: async () => db.settings,
    transition: db.transition,
    enqueueOutbox: db.enqueueOutbox,
    recordPlatformCall: async (_db: unknown, row: Record<string, unknown>) => {
      if (db.recordFails) throw new Error('db down');
      db.recorded.push(row);
    },
  };
});

const { runExecute } = await import('./run.js');

const ADV = '7000000000000000001';
const adgroups = (rows: Array<Record<string, unknown>>) => rows;
const AG1 = { adgroup_id: '11', campaign_id: '42', operation_status: 'ENABLE', budget: 500, budget_mode: 'BUDGET_MODE_DAY', modify_time: '2026-12-01 10:00:00' };
const AG2 = { adgroup_id: '12', campaign_id: '42', operation_status: 'ENABLE', budget: 300, budget_mode: 'BUDGET_MODE_DAY', modify_time: '2026-12-01 10:00:00' };

/** Fake TikTok: GET adgroup/get/ serves `state`; POST applies the mutation to `state` unless `postReply` overrides. */
function fakeTikTok(state: Array<Record<string, unknown>>, opts: { postReply?: () => Response; postThrows?: boolean; applyOnThrow?: boolean } = {}) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname.replace('/open_api/v1.3/', '');
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push({ path, body });
      const apply = () => {
        const id = path === 'adgroup/update/' ? String(body.adgroup_id) : String((body.adgroup_ids as string[])[0]);
        const row = state.find((r) => r.adgroup_id === id)!;
        if (path === 'adgroup/update/') row.budget = body.budget;
        else row.operation_status = body.operation_status;
      };
      if (opts.postThrows) {
        if (opts.applyOnThrow) apply();
        throw new Error('socket hang up');
      }
      if (opts.postReply) return opts.postReply();
      apply();
      return new Response(JSON.stringify({ code: 0, message: 'OK', data: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: { list: state, page_info: { total_page: 1 } } }), { status: 200 });
  }) as typeof fetch;
  const allowAdvertiser = (id: string) => id === ADV;
  const cfg = { baseUrl: 'https://t.test/open_api', version: 'v1.3', accessToken: 'tok', allowAdvertiser, fetchImpl };
  const tiktok = createTikTokClient({ baseUrl: cfg.baseUrl, version: cfg.version, accessToken: 'tok', allowAdvertiser, fetchImpl });
  return { posts, tiktok, tiktokWrite: cfg };
}

const proposal = (over: Record<string, unknown> = {}) => ({
  id: 'p1', orgId: 'org', adAccountId: 'acc', platform: 'tiktok', status: 'approved',
  changeType: 'tiktok_set_adgroup_budget',
  target: { campaignId: '42', adgroupId: '11' },
  before: { budget: 500, modify_time: '2026-12-01 10:00:00' },
  after: { budget: 600 },
  ...over,
});
const account = (over: Record<string, unknown> = {}) => ({ id: 'acc', platform: 'tiktok', externalId: ADV, isTest: true, ...over });

const finalState = () => {
  const call = db.transition.mock.calls.map((c) => c[1] as { from: string[]; to: string; patch: Record<string, unknown> }).find((a) => a.from[0] === 'executing');
  return call ? { to: call.to, code: call.patch.errorCode } : null;
};

const run = (f: ReturnType<typeof fakeTikTok>, over: Record<string, unknown> = {}) =>
  runExecute({ db: {} as AppDb, google: null, tiktok: f.tiktok, tiktokWrite: f.tiktokWrite, appMode: 'demo', globalKillSwitch: false, ...over } as never, { orgId: 'org', proposalId: 'p1' });

beforeEach(() => {
  vi.clearAllMocks();
  db.recorded = [];
  db.recordFails = false;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  db.settings = { kill_switch: false, max_budget_change_pct: 30, tiktok_budget_step_pct: 20 };
  db.transition.mockImplementation(async (_tx: unknown, a: { id: string }) => ({ id: a.id }));
});
const seed = (p = proposal(), a = account()) => {
  db.selects = [[p], [a]];
};

describe('runExecute (TikTok)', () => {
  it('budget +20% is applied: one POST, read-back matches, mutation_sent_at stamped', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('applied');
    expect(f.posts).toEqual([{ path: 'adgroup/update/', body: { advertiser_id: ADV, adgroup_id: '11', budget: 600 } }]);
    expect(db.sentUpdates).toHaveBeenCalledTimes(1);
    expect(finalState()).toMatchObject({ to: 'applied' });
  });

  it('pause with an enabled sibling is applied', async () => {
    seed(proposal({ changeType: 'tiktok_pause_adgroup', before: {}, after: {} }));
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('applied');
    expect(f.posts[0]).toMatchObject({ path: 'adgroup/status/update/', body: { operation_status: 'DISABLE', adgroup_ids: ['11'] } });
  });

  it('stale: live budget differs from before -> no POST', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1, budget: 450 }, { ...AG2 }]));
    expect(await run(f)).toBe('stale');
    expect(f.posts).toHaveLength(0);
    expect(finalState()).toMatchObject({ to: 'stale', code: 'STALE_VALUE' });
  });

  it('LAST_ADGROUP: pausing the only enabled ad group -> stale, no POST', async () => {
    seed(proposal({ changeType: 'tiktok_pause_adgroup', before: {}, after: {} }));
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2, operation_status: 'DISABLE' }]));
    expect(await run(f)).toBe('stale');
    expect(f.posts).toHaveLength(0);
  });

  it('+35% is denied by policy (MAX_CHANGE), no POST', async () => {
    seed(proposal({ after: { budget: 675 } }));
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('stale');
    expect(f.posts).toHaveLength(0);
    expect(finalState()).toMatchObject({ code: 'POLICY_DENIED' });
  });

  it('kill switch (global): blocked before claim, no POST, no transition', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f, { globalKillSwitch: true })).toBe('blocked_kill_switch');
    expect(f.posts).toHaveLength(0);
    expect(db.transition).not.toHaveBeenCalled();
  });

  it('kill switch (org): blocked before claim', async () => {
    db.settings = { ...db.settings, kill_switch: true };
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }]));
    expect(await run(f)).toBe('blocked_kill_switch');
    expect(f.posts).toHaveLength(0);
  });

  it('demo + non-test account: failed DEMO_LIVE_BLOCKED, no POST', async () => {
    seed(proposal(), account({ isTest: false }));
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('failed');
    expect(f.posts).toHaveLength(0);
    expect(finalState()).toMatchObject({ code: 'DEMO_LIVE_BLOCKED' });
  });

  it('advertiser outside the allowlist in demo: denied before any POST', async () => {
    seed(proposal(), account({ externalId: '7999999999999999999' }));
    const f = fakeTikTok(adgroups([{ ...AG1 }]));
    expect(await run(f)).not.toBe('applied');
    expect(f.posts).toHaveLength(0);
  });

  it('missing TikTok credentials: failed READ_FAILED', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }]));
    expect(await run(f, { tiktok: null, tiktokWrite: null })).toBe('failed');
    expect(finalState()).toMatchObject({ code: 'READ_FAILED' });
  });

  it('ambiguous send (network error) that did land: read-back says applied, exactly one POST', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]), { postThrows: true, applyOnThrow: true });
    expect(await run(f)).toBe('applied');
    expect(f.posts).toHaveLength(1);
  });

  it('ambiguous send that did not land: UNVERIFIED, still one POST', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]), { postThrows: true });
    expect(await run(f)).toBe('failed');
    expect(f.posts).toHaveLength(1);
    expect(finalState()).toMatchObject({ code: 'UNVERIFIED' });
  });

  it('clear rejection (code != 0, HTTP 200): failed PLATFORM_REJECTED, no read-back needed', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]), { postReply: () => new Response(JSON.stringify({ code: 40002, message: 'bad' }), { status: 200 }) });
    expect(await run(f)).toBe('failed');
    expect(finalState()).toMatchObject({ code: 'PLATFORM_REJECTED' });
  });
});

describe('platform_calls evidence', () => {
  const steps = () => db.recorded.map((r) => r.step);

  it('TikTok applied: read, mutate, read_back rows, all ok, no token anywhere', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('applied');
    expect(steps()).toEqual(['read', 'mutate', 'read_back']);
    expect(db.recorded.every((r) => r.ok === true && r.platform === 'tiktok' && r.proposalId === 'p1')).toBe(true);
    expect(db.recorded[1]).toMatchObject({ method: 'POST', url: 'https://t.test/open_api/v1.3/adgroup/update/', httpStatus: 200 });
    expect(db.recorded[0]).toMatchObject({ method: 'GET', url: 'https://t.test/open_api/v1.3/adgroup/get/' });
    expect(JSON.stringify(db.recorded)).not.toContain('"tok"');
  });

  it('TikTok stale: only the read row', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1, budget: 450 }, { ...AG2 }]));
    expect(await run(f)).toBe('stale');
    expect(steps()).toEqual(['read']);
  });

  it('kill switch: no rows', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }]));
    expect(await run(f, { globalKillSwitch: true })).toBe('blocked_kill_switch');
    expect(db.recorded).toHaveLength(0);
  });

  it('rejected send: mutate row is ok=false with the status and code', async () => {
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]), { postReply: () => new Response(JSON.stringify({ code: 40002, message: 'bad' }), { status: 200 }) });
    expect(await run(f)).toBe('failed');
    expect(db.recorded[1]).toMatchObject({ step: 'mutate', ok: false, errorCode: 'PLATFORM_REJECTED', httpStatus: 200 });
  });

  it('a recording failure changes nothing: still applied, still exactly one POST', async () => {
    db.recordFails = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    seed();
    const f = fakeTikTok(adgroups([{ ...AG1 }, { ...AG2 }]));
    expect(await run(f)).toBe('applied');
    expect(f.posts).toHaveLength(1);
  });

  it('Google applied: read, mutate, read_back rows', async () => {
    let micros = '100000000';
    const google = {
      search: async () => [{ campaign: { id: '5' }, campaignBudget: { amountMicros: micros, referenceCount: '1' } }],
      mutate: async () => {
        micros = '120000000';
        return { results: [] };
      },
    };
    seed(
      proposal({
        platform: 'google',
        changeType: 'set_campaign_budget',
        target: { campaignId: '5', budgetResource: 'customers/1234567890/campaignBudgets/9' },
        before: { amount: 100 },
        after: { amount: 120 },
      }),
      account({ platform: 'google', externalId: '1234567890' }),
    );
    const out = await runExecute({ db: {} as AppDb, google, appMode: 'demo', globalKillSwitch: false } as never, { orgId: 'org', proposalId: 'p1' });
    expect(out).toBe('applied');
    expect(steps()).toEqual(['read', 'mutate', 'read_back']);
    expect(db.recorded[1]).toMatchObject({ platform: 'google', method: 'POST', url: 'https://googleads.googleapis.com/customers/1234567890/campaignBudgets:mutate', ok: true });
  });
});
