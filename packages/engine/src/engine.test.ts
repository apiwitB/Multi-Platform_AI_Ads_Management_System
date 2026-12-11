import { describe, expect, it } from 'vitest';
import type { GoogleLive } from '@ads/shared';
import { compareGoogle } from './rules/google-compare.js';
import { estimateAiCostUsd } from './ai/cost.js';
import { assertAllowed } from './policy/assert-allowed.js';

const live = (over: Partial<GoogleLive> = {}): GoogleLive => ({ exists: true, ...over });
const budget = (cur: number, to: number, o: Partial<GoogleLive> = {}) =>
  compareGoogle({
    changeType: 'set_campaign_budget',
    before: { amount: cur },
    after: { amount: to },
    live: live({ budgetAmount: cur, budgetReferenceCount: 1, ...o }),
    maxChangePct: 30,
  });

describe('compareGoogle', () => {
  it('budget: matches before and within 30% -> ok', () => {
    expect(budget(500, 600)).toEqual({ ok: true });
  });
  it('budget: live changed since proposal -> stale', () => {
    const r = budget(500, 600, { budgetAmount: 450 });
    expect(r.ok).toBe(false);
  });
  it('budget: shared budget -> refused', () => {
    expect(budget(500, 600, { budgetReferenceCount: 2 }).ok).toBe(false);
  });
  it('budget: more than 30% -> refused', () => {
    expect(budget(500, 700).ok).toBe(false);
  });
  it('pause keyword: refuses to leave ad group empty', () => {
    const r = compareGoogle({
      changeType: 'pause_keyword',
      before: { status: 'ENABLED' },
      after: { status: 'PAUSED' },
      live: live({ keywordStatus: 'ENABLED', enabledKeywordsInAdGroup: 1 }),
      maxChangePct: 30,
    });
    expect(r.ok).toBe(false);
  });
  it('bid: only on MANUAL_CPC', () => {
    const r = compareGoogle({
      changeType: 'set_keyword_bid',
      before: { bid: 5 },
      after: { bid: 5.5 },
      live: live({ biddingStrategy: 'TARGET_CPA', currentBid: 5 }),
      maxChangePct: 30,
    });
    expect(r.ok).toBe(false);
  });
  it('negatives: all already present -> refused', () => {
    const r = compareGoogle({
      changeType: 'add_negative_keywords',
      before: {},
      after: { negatives: [{ text: 'ฟรี', match_type: 'EXACT' }] },
      live: live({ existingNegatives: ['ฟรี|EXACT'] }),
      maxChangePct: 30,
    });
    expect(r.ok).toBe(false);
  });
});

const mut = (collection: string, operations: Array<Record<string, unknown>>) => ({ collection, operations });
const ctx = { customerId: '1234567890', isTestAccount: true, appMode: 'demo' as const };

describe('assertAllowed', () => {
  it('allows a budget update with an allowed mask', () => {
    const r = assertAllowed(
      mut('campaignBudgets', [{ update: { resourceName: 'x', amountMicros: '600000000' }, updateMask: 'amount_micros' }]),
      { ...ctx, changePct: 20 },
    );
    expect(r.ok).toBe(true);
  });
  it('never allows remove', () => {
    const r = assertAllowed(mut('adGroupCriteria', [{ remove: 'customers/1/adGroupCriteria/2~3' }]), ctx);
    expect(r).toMatchObject({ ok: false, rule: 'NO_REMOVE' });
  });
  it('rejects collections outside the whitelist', () => {
    expect(assertAllowed(mut('customers', [{ update: {}, updateMask: 'status' }]), ctx)).toMatchObject({ rule: 'COLLECTION' });
  });
  it('rejects fields outside the mask whitelist (e.g. billing)', () => {
    const r = assertAllowed(mut('campaignBudgets', [{ update: {}, updateMask: 'name' }]), ctx);
    expect(r).toMatchObject({ ok: false, rule: 'FIELD' });
  });
  it('blocks the live account even in production', () => {
    const r = assertAllowed(mut('adGroupCriteria', [{ update: {}, updateMask: 'status' }]), {
      customerId: '896-928-8097',
      isTestAccount: false,
      appMode: 'production',
    });
    expect(r).toMatchObject({ ok: false, rule: 'BLOCKED_ACCOUNT' });
  });
  it('demo mode refuses non-test accounts', () => {
    const r = assertAllowed(mut('adGroupCriteria', [{ update: {}, updateMask: 'status' }]), { ...ctx, isTestAccount: false });
    expect(r).toMatchObject({ ok: false, rule: 'DEMO_LIVE_BLOCKED' });
  });
  it('refuses changes above 30%', () => {
    const r = assertAllowed(mut('campaignBudgets', [{ update: {}, updateMask: 'amount_micros' }]), { ...ctx, changePct: 45 });
    expect(r).toMatchObject({ ok: false, rule: 'MAX_CHANGE' });
  });
});

describe('estimateAiCostUsd free models', () => {
  it('prices listed free models at 0', () => {
    expect(estimateAiCostUsd('qwen2.5:3b', 1000, 1000, ['qwen2.5:3b'])).toBe(0);
  });
  it('leaves unlisted unknown models unpriced', () => {
    expect(estimateAiCostUsd('qwen2.5:3b', 1, 1)).toBeNull();
  });
});
