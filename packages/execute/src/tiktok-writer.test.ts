import { describe, expect, it, vi } from 'vitest';
import { assertAllowedTikTok } from '@ads/engine';
import { applyTikTok, buildTikTokMutation, matchesAfterTikTok } from './tiktok-writer.js';

const t = { advertiserId: '7000000000000000001', campaignId: '42', adgroupId: '11' };

describe('buildTikTokMutation', () => {
  it('budget: adgroup/update/ with only three keys, passes policy', () => {
    const m = buildTikTokMutation({ changeType: 'tiktok_set_adgroup_budget', target: t, after: { budget: 600 } });
    expect(m).toEqual({ path: 'adgroup/update/', body: { advertiser_id: t.advertiserId, adgroup_id: '11', budget: 600 } });
    expect(assertAllowedTikTok(m, { advertiserId: t.advertiserId, isTestAccount: true, advertiserAllowed: true, appMode: 'demo', changePct: 20, stepPct: 20 }).ok).toBe(true);
  });
  it('pause: DISABLE on a one-element list', () => {
    expect(buildTikTokMutation({ changeType: 'tiktok_pause_adgroup', target: t, after: {} })).toEqual({
      path: 'adgroup/status/update/',
      body: { advertiser_id: t.advertiserId, adgroup_ids: ['11'], operation_status: 'DISABLE' },
    });
  });
  it('enable: ENABLE', () => {
    const m = buildTikTokMutation({ changeType: 'tiktok_enable_adgroup', target: t, after: {} });
    expect(m.body.operation_status).toBe('ENABLE');
  });
  it('refuses incomplete proposals', () => {
    expect(() => buildTikTokMutation({ changeType: 'tiktok_set_adgroup_budget', target: t, after: {} })).toThrow(/budget/);
    expect(() => buildTikTokMutation({ changeType: 'tiktok_set_adgroup_budget', target: t, after: { budget: 0 } })).toThrow(/budget/);
    expect(() => buildTikTokMutation({ changeType: 'tiktok_pause_adgroup', target: { ...t, adgroupId: '' }, after: {} })).toThrow(/adgroupId/);
    expect(() => buildTikTokMutation({ changeType: 'tiktok_pause_adgroup', target: { ...t, adgroupId: '1; x' }, after: {} })).toThrow(/adgroupId/);
    expect(() => buildTikTokMutation({ changeType: 'tiktok_pause_adgroup', target: { ...t, advertiserId: '' }, after: {} })).toThrow(/advertiserId/);
  });
  it('refuses unsupported change types', () => {
    expect(() => buildTikTokMutation({ changeType: 'tiktok_set_campaign_budget' as never, target: t, after: { budget: 5 } })).toThrow(/unsupported/);
  });
});

const m = buildTikTokMutation({ changeType: 'tiktok_set_adgroup_budget', target: t, after: { budget: 600 } });
const cfg = (fetchImpl: typeof fetch, allow = true) => ({
  baseUrl: 'https://t.test/open_api',
  version: 'v1.3',
  accessToken: 'tok',
  allowAdvertiser: () => allow,
  fetchImpl,
});
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('applyTikTok', () => {
  it('code 0: ok, one POST with token header and JSON body', async () => {
    const f = reply({ code: 0, message: 'OK', data: { adgroup_id: '11' } });
    const r = await applyTikTok(cfg(f), m);
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe('https://t.test/open_api/v1.3/adgroup/update/');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Access-Token']).toBe('tok');
    expect(JSON.parse(String(init.body))).toEqual(m.body);
  });
  it('code != 0 with HTTP 200: clear rejection with status 200', async () => {
    const r = await applyTikTok(cfg(reply({ code: 40002, message: 'bad param' })), m);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'PLATFORM_REJECTED', status: 200 });
  });
  it('HTTP 5xx keeps its status (ambiguous for the job)', async () => {
    const r = await applyTikTok(cfg(reply({ code: 50000, message: 'oops' }, 502)), m);
    if (!r.ok) expect(r.error.status).toBe(502);
    expect(r.ok).toBe(false);
  });
  it('network error: status null, single attempt', async () => {
    const f = vi.fn(async () => {
      throw new Error('socket hang up');
    }) as unknown as typeof fetch;
    const r = await applyTikTok(cfg(f), m);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.status).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('allowlist is checked before any fetch', async () => {
    const f = reply({ code: 0 });
    const r = await applyTikTok(cfg(f, false), m);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('PERMISSION');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('matchesAfterTikTok', () => {
  it('budget within a cent', () => {
    expect(matchesAfterTikTok('tiktok_set_adgroup_budget', { budget: 600 }, { exists: true, budget: 600.004 })).toBe(true);
    expect(matchesAfterTikTok('tiktok_set_adgroup_budget', { budget: 600 }, { exists: true, budget: 500 })).toBe(false);
  });
  it('status', () => {
    expect(matchesAfterTikTok('tiktok_pause_adgroup', {}, { exists: true, operationStatus: 'DISABLE' })).toBe(true);
    expect(matchesAfterTikTok('tiktok_pause_adgroup', {}, { exists: true, operationStatus: 'ENABLE' })).toBe(false);
    expect(matchesAfterTikTok('tiktok_enable_adgroup', {}, { exists: true, operationStatus: 'ENABLE' })).toBe(true);
  });
  it('missing entity never matches', () => {
    expect(matchesAfterTikTok('tiktok_enable_adgroup', {}, { exists: false })).toBe(false);
  });
});
