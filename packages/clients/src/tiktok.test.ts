import { describe, expect, it } from 'vitest';
import { PlatformError } from '@ads/shared';
import {
  createTikTokClient,
  fetchTikTokAdGroupDaily,
  fetchTikTokAdGroups,
  fetchTikTokCampaigns,
} from './tiktok.js';
import { readTikTokLive } from './tiktok-read.js';

type Handler = (url: URL, init: RequestInit) => unknown;

function fake(handler: Handler) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push({ url: u, init: init ?? {} });
    return new Response(JSON.stringify(handler(u, init ?? {})), { status: 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const ok = (list: unknown[], page = 1, totalPage = 1) => ({
  code: 0,
  message: 'OK',
  data: { list, page_info: { page, page_size: 1000, total_number: list.length, total_page: totalPage } },
});

const mk = (fetchImpl: typeof fetch, allow: (id: string) => boolean = () => true) =>
  createTikTokClient({
    baseUrl: 'https://t.test/open_api',
    version: 'v1.3',
    accessToken: 'tok',
    allowAdvertiser: allow,
    fetchImpl,
  });

describe('TikTok client', () => {
  it('refuses an advertiser outside the allowlist without calling fetch', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    const c = mk(fetchImpl, () => false);
    await expect(c.get('campaign/get/', { advertiser_id: '999' })).rejects.toThrow(/not in TIKTOK_TEST_ADVERTISER_IDS/);
    expect(calls.length).toBe(0);
  });

  it('sends Access-Token header and JSON-encoded filtering', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    await mk(fetchImpl).get('adgroup/get/', { advertiser_id: '1', filtering: { campaign_ids: ['a'] } });
    const call = calls[0]!;
    expect(call.url.toString().startsWith('https://t.test/open_api/v1.3/adgroup/get/?')).toBe(true);
    expect((call.init.headers as Record<string, string>)['Access-Token']).toBe('tok');
    expect(call.url.searchParams.get('filtering')).toBe('{"campaign_ids":["a"]}');
    expect(call.url.searchParams.get('advertiser_id')).toBe('1');
    expect(call.init.method ?? 'GET').toBe('GET');
  });

  it('code 40001 throws PlatformError AUTH', async () => {
    const { fetchImpl } = fake(() => ({ code: 40001, message: 'bad token' }));
    const err = await mk(fetchImpl).get('x/', { advertiser_id: '1' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlatformError);
    expect((err as PlatformError).code).toBe('AUTH');
    expect((err as PlatformError).retriable).toBe(false);
    expect((err as PlatformError).detail).toBe('40001: bad token');
  });

  it('code 40100 throws RATE_LIMIT', async () => {
    const { fetchImpl } = fake(() => ({ code: 40100, message: 'slow down' }));
    // maxRetries: 0 -> only checks the code mapping (retry behaviour is covered in 'TikTok rate limiting').
    const c = createTikTokClient({ baseUrl: 'https://t.test/open_api', version: 'v1.3', accessToken: 'tok', allowAdvertiser: () => true, fetchImpl, maxRetries: 0 });
    const err = (await c.get('x/', { advertiser_id: '1' }).catch((e: unknown) => e)) as PlatformError;
    expect(err.code).toBe('RATE_LIMIT');
    expect(err.retriable).toBe(true);
  });

  it('other codes throw PLATFORM_REJECTED', async () => {
    const { fetchImpl } = fake(() => ({ code: 40002 + 1000, message: 'nope' }));
    const err = (await mk(fetchImpl).get('x/', { advertiser_id: '1' }).catch((e: unknown) => e)) as PlatformError;
    expect(err.code).toBe('PLATFORM_REJECTED');
    expect(err.detail).toBe('41002: nope');
  });

  it('walks pages until total_page', async () => {
    const { calls, fetchImpl } = fake((u) => {
      const p = Number(u.searchParams.get('page'));
      return ok([{ n: p }], p, 3);
    });
    const rows = await mk(fetchImpl).getAll('campaign/get/', { advertiser_id: '1' });
    expect(calls.length).toBe(3);
    expect(rows).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(calls[0]!.url.searchParams.get('page_size')).toBe('1000');
  });

  it('stops at an empty page even when total_page says more', async () => {
    const { calls, fetchImpl } = fake((u) => {
      const p = Number(u.searchParams.get('page'));
      return ok(p === 1 ? [{ n: 1 }] : [], p, 5);
    });
    const rows = await mk(fetchImpl).getAll('campaign/get/', { advertiser_id: '1' });
    expect(calls.length).toBe(2);
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('throws PLATFORM_REJECTED past 100 pages', async () => {
    const { calls, fetchImpl } = fake((u) => {
      const p = Number(u.searchParams.get('page'));
      return ok([{ n: p }], p, 500);
    });
    const err = (await mk(fetchImpl).getAll('campaign/get/', { advertiser_id: '1' }).catch((e: unknown) => e)) as PlatformError;
    expect(err).toBeInstanceOf(PlatformError);
    expect(err.code).toBe('PLATFORM_REJECTED');
    expect(err.detail).toMatch(/page limit exceeded/);
    expect(calls.length).toBe(100);
  });
});

describe('TikTok fetchers', () => {
  it('merges legacy and smart_plus campaigns, de-duplicated, smart_plus wins', async () => {
    const { fetchImpl } = fake((u) => {
      if (u.pathname.endsWith('/smart_plus/campaign/get/')) {
        return ok([{ campaign_id: '2', campaign_name: 'SP2', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_DAY', budget: '50' }]);
      }
      return ok([
        { campaign_id: '1', campaign_name: 'L1', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_DAY', budget: '10' },
        { campaign_id: '2', campaign_name: 'L2', operation_status: 'DISABLE', budget_mode: 'BUDGET_MODE_DAY', budget: '20' },
      ]);
    });
    const out = await fetchTikTokCampaigns(mk(fetchImpl), '1');
    expect(out.map((c) => c.campaignId).sort()).toEqual(['1', '2']);
    const c2 = out.find((c) => c.campaignId === '2')!;
    expect(c2.campaignName).toBe('SP2');
    expect(c2.upgradedSmartPlus).toBe(true);
    expect(out.find((c) => c.campaignId === '1')!.upgradedSmartPlus).toBe(false);
  });

  it('parses string budgets and defaults budgetAutoAdjust to UNSET', async () => {
    const { fetchImpl } = fake((u) => {
      if (u.pathname.includes('smart_plus')) return ok([]);
      return ok([
        {
          adgroup_id: 'g1', adgroup_name: 'G', campaign_id: 'c1', operation_status: 'ENABLE', secondary_status: 'ADGROUP_STATUS_DELIVERY_OK',
          budget_mode: 'BUDGET_MODE_DAY', budget: '1000.00', current_budget: '1200.50', create_time: '2026-01-01 00:00:00', modify_time: '2026-01-02 00:00:00',
          is_smart_performance_campaign: false,
        },
      ]);
    });
    const [g] = await fetchTikTokAdGroups(mk(fetchImpl), '1', ['c1']);
    expect(g!.budget).toBe(1000);
    expect(g!.currentBudget).toBe(1200.5);
    expect(g!.budgetAutoAdjust).toBe('UNSET');
    expect(g!.upgradedSmartPlus).toBe(false);
  });

  it('chunks campaign ids by 100 and returns [] for none', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    expect(await fetchTikTokAdGroups(mk(fetchImpl), '1', [])).toEqual([]);
    expect(calls.length).toBe(0);
    await fetchTikTokAdGroups(mk(fetchImpl), '1', Array.from({ length: 150 }, (_, i) => String(i)));
    // 2 chunks x (legacy + smart_plus)
    expect(calls.length).toBe(4);
  });

  it('report rows map result/value metrics by the configured names', async () => {
    const { calls, fetchImpl } = fake(() =>
      ok([
        {
          dimensions: { adgroup_id: 'g1', stat_time_day: '2026-12-10 00:00:00' },
          metrics: { spend: '12.5', impressions: '1000', clicks: '40', complete_payment: '3', total_complete_payment_rate: '300.5', campaign_id: 'c1', campaign_name: 'C', adgroup_name: 'G' },
        },
      ]),
    );
    const out = await fetchTikTokAdGroupDaily(mk(fetchImpl), '1', '2026-12-10', '2026-12-10', {
      result: 'complete_payment',
      value: 'total_complete_payment_rate',
    });
    expect(out).toEqual([
      { adgroupId: 'g1', adgroupName: 'G', campaignId: 'c1', campaignName: 'C', date: '2026-12-10', spend: 12.5, impressions: 1000, clicks: 40, results: 3, value: 300.5 },
    ]);
    const q = calls[0]!.url.searchParams;
    expect(calls[0]!.url.pathname).toBe('/open_api/v1.3/report/integrated/get/');
    expect(q.get('data_level')).toBe('AUCTION_ADGROUP');
    expect(JSON.parse(q.get('dimensions')!)).toEqual(['adgroup_id', 'stat_time_day']);
    expect(JSON.parse(q.get('metrics')!)).toContain('complete_payment');
  });
});

// fetch fake that can answer with an arbitrary HTTP status and raw body.
function fakeRaw(handler: (url: URL) => { status: number; body: string }) {
  const calls: URL[] = [];
  const fetchImpl = (async (url: string | URL) => {
    const u = new URL(String(url));
    calls.push(u);
    const r = handler(u);
    return new Response(r.body, { status: r.status });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const legacyCampaign = { campaign_id: '1', campaign_name: 'L1', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_DAY', budget: '10' };

describe('TikTok smart_plus availability (docs/superpowers/specs/2026-12-13-tiktok-test-account-plan.md step 2)', () => {
  it('smart_plus HTTP 404 (non-JSON) -> legacy campaigns still returned', async () => {
    const { fetchImpl } = fakeRaw((u) =>
      u.pathname.includes('smart_plus') ? { status: 404, body: 'Not Found' } : { status: 200, body: JSON.stringify(ok([legacyCampaign])) },
    );
    const out = await fetchTikTokCampaigns(mk(fetchImpl), '1');
    expect(out.map((c) => c.campaignId)).toEqual(['1']);
    expect(out[0]!.upgradedSmartPlus).toBe(false);
  });

  it('smart_plus HTTP 404 -> legacy ad groups still returned', async () => {
    const { fetchImpl } = fakeRaw((u) =>
      u.pathname.includes('smart_plus')
        ? { status: 404, body: 'Not Found' }
        : { status: 200, body: JSON.stringify(ok([{ adgroup_id: 'g1', adgroup_name: 'G', campaign_id: 'c1' }])) },
    );
    const out = await fetchTikTokAdGroups(mk(fetchImpl), '1', ['c1']);
    expect(out.map((g) => g.adgroupId)).toEqual(['g1']);
  });

  it('smart_plus HTTP 500 still throws', async () => {
    const { fetchImpl } = fakeRaw((u) =>
      u.pathname.includes('smart_plus') ? { status: 500, body: 'oops' } : { status: 200, body: JSON.stringify(ok([legacyCampaign])) },
    );
    const err = (await fetchTikTokCampaigns(mk(fetchImpl), '1').catch((e: unknown) => e)) as PlatformError;
    expect(err).toBeInstanceOf(PlatformError);
    expect(err.status).toBe(500);
  });

  it('smart_plus code 40001 still throws AUTH', async () => {
    const { fetchImpl } = fakeRaw((u) =>
      u.pathname.includes('smart_plus')
        ? { status: 200, body: JSON.stringify({ code: 40001, message: 'bad token' }) }
        : { status: 200, body: JSON.stringify(ok([legacyCampaign])) },
    );
    const err = (await fetchTikTokCampaigns(mk(fetchImpl), '1').catch((e: unknown) => e)) as PlatformError;
    expect(err.code).toBe('AUTH');
  });

  it('a 404 on the legacy endpoint is NOT swallowed', async () => {
    const { fetchImpl } = fakeRaw(() => ({ status: 404, body: 'Not Found' }));
    const err = (await fetchTikTokCampaigns(mk(fetchImpl), '1').catch((e: unknown) => e)) as PlatformError;
    expect(err.status).toBe(404);
  });
});

describe('TikTok rate limiting', () => {
  const rate = { code: 40100, message: 'QPS limit' };
  function mkRl(
    fetchImpl: typeof fetch,
    extra: { minIntervalMs?: number; maxRetries?: number; allow?: (id: string) => boolean } = {},
  ) {
    let t = 0;
    const sleeps: number[] = [];
    const client = createTikTokClient({
      baseUrl: 'https://t.test/open_api',
      version: 'v1.3',
      accessToken: 'tok',
      allowAdvertiser: extra.allow ?? (() => true),
      fetchImpl,
      ...(extra.minIntervalMs !== undefined ? { minIntervalMs: extra.minIntervalMs } : {}),
      ...(extra.maxRetries !== undefined ? { maxRetries: extra.maxRetries } : {}),
      sleep: async (ms: number) => {
        sleeps.push(ms);
        t += ms;
      },
      now: () => t,
    });
    return { client, sleeps };
  }

  it('40100 twice then success -> returns data, sleeps 1000 then 2000', async () => {
    let n = 0;
    const { calls, fetchImpl } = fake(() => (++n <= 2 ? rate : ok([{ a: 1 }])));
    const { client, sleeps } = mkRl(fetchImpl);
    const data = await client.get('x/', { advertiser_id: '1' });
    expect(data.list).toEqual([{ a: 1 }]);
    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('40100 forever -> RATE_LIMIT after 1 + 3 calls, backoff 1/2/4 s', async () => {
    const { calls, fetchImpl } = fake(() => rate);
    const { client, sleeps } = mkRl(fetchImpl);
    const err = (await client.get('x/', { advertiser_id: '1' }).catch((e: unknown) => e)) as PlatformError;
    expect(err).toBeInstanceOf(PlatformError);
    expect(err.code).toBe('RATE_LIMIT');
    expect(calls.length).toBe(4);
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });

  it('AUTH 40105 is not retried', async () => {
    const { calls, fetchImpl } = fake(() => ({ code: 40105, message: 'expired' }));
    const { client, sleeps } = mkRl(fetchImpl);
    const err = (await client.get('x/', { advertiser_id: '1' }).catch((e: unknown) => e)) as PlatformError;
    expect(err.code).toBe('AUTH');
    expect(calls.length).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('minIntervalMs 1100: second back-to-back get waits ~1100', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    const { client, sleeps } = mkRl(fetchImpl, { minIntervalMs: 1100 });
    await client.get('x/', { advertiser_id: '1' });
    expect(sleeps).toEqual([]);
    await client.get('x/', { advertiser_id: '1' });
    expect(sleeps).toEqual([1100]);
    expect(calls.length).toBe(2);
  });

  it('concurrent gets are serialized by minIntervalMs', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    const { client, sleeps } = mkRl(fetchImpl, { minIntervalMs: 1100 });
    await Promise.all([1, 2, 3].map(() => client.get('x/', { advertiser_id: '1' })));
    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([1100, 1100]);
  });

  it('disallowed advertiser -> PERMISSION, no fetch, no sleep, no retry', async () => {
    const { calls, fetchImpl } = fake(() => ok([]));
    const { client, sleeps } = mkRl(fetchImpl, { minIntervalMs: 1100, allow: () => false });
    const err = (await client.get('x/', { advertiser_id: '9' }).catch((e: unknown) => e)) as PlatformError;
    expect(err.code).toBe('PERMISSION');
    expect(calls.length).toBe(0);
    expect(sleeps).toEqual([]);
  });
});

describe('readTikTokLive', () => {
  const rows = [
    { adgroup_id: '11', operation_status: 'ENABLE', budget: 500, budget_mode: 'BUDGET_MODE_DAY', modify_time: '2026-12-01 10:00:00' },
    { adgroup_id: '12', operation_status: 'ENABLE', budget: 100 },
    { adgroup_id: '13', operation_status: 'DISABLE', budget: 100 },
  ];
  it('one GET filtered by campaign; finds the ad group and counts enabled siblings', async () => {
    const f = fake(() => ok(rows));
    const live = await readTikTokLive(mk(f.fetchImpl), { advertiserId: '7000000000000000001', campaignId: '42', adgroupId: '11' });
    expect(live).toEqual({
      exists: true, budget: 500, budgetMode: 'BUDGET_MODE_DAY', operationStatus: 'ENABLE',
      modifyTime: '2026-12-01 10:00:00', isSmartPlus: false, enabledSiblings: 1,
    });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.init.method).toBe('GET');
    expect(JSON.parse(f.calls[0]!.url.searchParams.get('filtering')!)).toEqual({ campaign_ids: ['42'] });
  });
  it('not found -> exists false', async () => {
    const f = fake(() => ok(rows));
    expect(await readTikTokLive(mk(f.fetchImpl), { advertiserId: '7000000000000000001', campaignId: '42', adgroupId: '99' })).toEqual({ exists: false });
  });
});
