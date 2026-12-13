import { describe, expect, it } from 'vitest';
import type { TikTokLive } from '@ads/shared';
import { compareTikTok } from './rules/tiktok-compare.js';
import { assertAllowedTikTok } from './policy/assert-allowed-tiktok.js';

const ADV = '7000000000000000001';
const ctx = { advertiserId: ADV, isTestAccount: true, advertiserAllowed: true, appMode: 'demo' as const };
const budgetM = (budget = 600) => ({ path: 'adgroup/update/', body: { advertiser_id: ADV, adgroup_id: '11', budget } });
const statusM = (operation_status: string, ids: unknown[] = ['11']) => ({
  path: 'adgroup/status/update/',
  body: { advertiser_id: ADV, adgroup_ids: ids, operation_status },
});

describe('assertAllowedTikTok', () => {
  it('allows the budget update and both status updates', () => {
    expect(assertAllowedTikTok(budgetM(), { ...ctx, changePct: 20, stepPct: 20, maxChangePct: 30 }).ok).toBe(true);
    expect(assertAllowedTikTok(statusM('DISABLE'), ctx).ok).toBe(true);
    expect(assertAllowedTikTok(statusM('ENABLE'), ctx).ok).toBe(true);
  });
  it('denies Smart+ and unknown paths', () => {
    expect(assertAllowedTikTok({ ...budgetM(), path: 'smart_plus/adgroup/budget/update/' }, ctx)).toMatchObject({ ok: false, rule: 'PATH' });
    expect(assertAllowedTikTok({ ...budgetM(), path: 'campaign/update/' }, ctx)).toMatchObject({ rule: 'PATH' });
  });
  it('denies extra or missing body fields on budget update', () => {
    const m = budgetM();
    expect(assertAllowedTikTok({ ...m, body: { ...m.body, adgroup_name: 'x' } }, ctx)).toMatchObject({ rule: 'FIELD' });
    expect(assertAllowedTikTok({ ...m, body: { advertiser_id: ADV, budget: 5 } }, ctx)).toMatchObject({ rule: 'FIELD' });
  });
  it('denies budget <= 0', () => {
    expect(assertAllowedTikTok(budgetM(0), ctx)).toMatchObject({ rule: 'FIELD' });
  });
  it('denies DELETE', () => {
    expect(assertAllowedTikTok(statusM('DELETE'), ctx)).toMatchObject({ ok: false, rule: 'NO_DELETE' });
  });
  it('denies other statuses and more than one id', () => {
    expect(assertAllowedTikTok(statusM('PAUSE'), ctx)).toMatchObject({ rule: 'FIELD' });
    expect(assertAllowedTikTok(statusM('DISABLE', ['1', '2']), ctx)).toMatchObject({ rule: 'FIELD' });
    expect(assertAllowedTikTok(statusM('DISABLE', []), ctx)).toMatchObject({ rule: 'FIELD' });
  });
  it('denies a mismatched advertiser', () => {
    expect(assertAllowedTikTok(budgetM(), { ...ctx, advertiserId: '999' })).toMatchObject({ rule: 'ADVERTISER' });
  });
  it('demo: non-test account or non-allowlisted advertiser is blocked; production is not', () => {
    expect(assertAllowedTikTok(budgetM(), { ...ctx, isTestAccount: false })).toMatchObject({ rule: 'DEMO_LIVE_BLOCKED' });
    expect(assertAllowedTikTok(budgetM(), { ...ctx, advertiserAllowed: false })).toMatchObject({ rule: 'DEMO_LIVE_BLOCKED' });
    expect(assertAllowedTikTok(budgetM(), { ...ctx, appMode: 'production', isTestAccount: false, advertiserAllowed: false }).ok).toBe(true);
  });
  it('MAX_CHANGE: limit is min(step, max, 30) + 0.5', () => {
    expect(assertAllowedTikTok(budgetM(), { ...ctx, changePct: 35, stepPct: 20, maxChangePct: 30 })).toMatchObject({ rule: 'MAX_CHANGE' });
    expect(assertAllowedTikTok(budgetM(), { ...ctx, changePct: -20.4, stepPct: 20, maxChangePct: 30 }).ok).toBe(true);
    expect(assertAllowedTikTok(budgetM(), { ...ctx, changePct: 16, stepPct: 30, maxChangePct: 15 })).toMatchObject({ rule: 'MAX_CHANGE' });
    expect(assertAllowedTikTok(budgetM(), { ...ctx, changePct: 31, stepPct: 99, maxChangePct: 99 })).toMatchObject({ rule: 'MAX_CHANGE' });
  });
});

const live = (o: Partial<TikTokLive> = {}): TikTokLive => ({
  exists: true,
  budget: 500,
  budgetMode: 'BUDGET_MODE_DAY',
  operationStatus: 'ENABLE',
  modifyTime: '2026-12-01 10:00:00',
  isSmartPlus: false,
  enabledSiblings: 1,
  ...o,
});
const budget = (o: Partial<TikTokLive> = {}, before: Record<string, unknown> = { budget: 500 }, to = 600) =>
  compareTikTok({ changeType: 'tiktok_set_adgroup_budget', before, after: { budget: to }, live: live(o), stepPct: 20 });
const reason = (r: ReturnType<typeof compareTikTok>) => (r.ok ? '' : r.reason);

describe('compareTikTok', () => {
  it('budget matching before and within step -> ok', () => {
    expect(budget()).toEqual({ ok: true });
  });
  it('missing ad group -> stale', () => {
    expect(budget({ exists: false }).ok).toBe(false);
  });
  it('Smart+ -> stale SMART_PLUS', () => {
    expect(reason(budget({ isSmartPlus: true }))).toMatch(/SMART_PLUS/);
  });
  it('non-daily budget mode -> stale', () => {
    expect(budget({ budgetMode: 'BUDGET_MODE_TOTAL' }).ok).toBe(false);
  });
  it('live budget differs from before -> stale', () => {
    expect(budget({ budget: 450 }).ok).toBe(false);
    expect(budget({ budget: 500.005 }).ok).toBe(true);
  });
  it('step size is left to the policy gate (compare stays ok)', () => {
    expect(budget({}, { budget: 500 }, 650).ok).toBe(true);
  });
  it('new budget <= 0 -> stale', () => {
    expect(budget({}, { budget: 500 }, 0).ok).toBe(false);
  });
  it('pause: needs live ENABLE', () => {
    const r = compareTikTok({ changeType: 'tiktok_pause_adgroup', before: {}, after: {}, live: live({ operationStatus: 'DISABLE' }), stepPct: 20 });
    expect(r.ok).toBe(false);
  });
  it('pause: last enabled ad group -> LAST_ADGROUP', () => {
    const r = compareTikTok({ changeType: 'tiktok_pause_adgroup', before: {}, after: {}, live: live({ enabledSiblings: 0 }), stepPct: 20 });
    expect(reason(r)).toMatch(/LAST_ADGROUP/);
  });
  it('pause: ok with a sibling', () => {
    expect(compareTikTok({ changeType: 'tiktok_pause_adgroup', before: {}, after: {}, live: live(), stepPct: 20 })).toEqual({ ok: true });
  });
  it('enable: needs live DISABLE', () => {
    const run = (s: string) => compareTikTok({ changeType: 'tiktok_enable_adgroup', before: {}, after: {}, live: live({ operationStatus: s, enabledSiblings: 0 }), stepPct: 20 });
    expect(run('DISABLE')).toEqual({ ok: true });
    expect(run('ENABLE').ok).toBe(false);
  });
  it('edited since the proposal -> EDITED_SINCE; same or older time is fine; no before time skips the check', () => {
    expect(reason(budget({ modifyTime: '2026-12-02 00:00:00' }, { budget: 500, modify_time: '2026-12-01 10:00:00' }))).toMatch(/EDITED_SINCE/);
    expect(budget({}, { budget: 500, modify_time: '2026-12-01 10:00:00' }).ok).toBe(true);
    expect(budget({ modifyTime: '2026-11-30 00:00:00' }, { budget: 500, modify_time: '2026-12-01 10:00:00' }).ok).toBe(true);
    expect(budget({ modifyTime: '2026-12-09 00:00:00' }, { budget: 500 }).ok).toBe(true);
  });
});
