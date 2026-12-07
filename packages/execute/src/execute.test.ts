import { describe, expect, it } from 'vitest';
import { assertAllowed } from '@ads/engine';
import { buildGoogleMutation, matchesAfter } from './google-writer.js';

const t = { customerId: '1234567890', campaignId: '42', adGroupId: '7', criterionId: '99', budgetResource: 'customers/1234567890/campaignBudgets/555' };

describe('buildGoogleMutation', () => {
  it('budget: one update, amount in micros, mask allowed by policy', () => {
    const m = buildGoogleMutation({ changeType: 'set_campaign_budget', target: t, before: { amount: 500 }, after: { amount: 600 } });
    expect(m.operations[0]).toEqual({
      update: { resourceName: 'customers/1234567890/campaignBudgets/555', amountMicros: '600000000' },
      updateMask: 'amount_micros',
    });
    expect(assertAllowed(m, { customerId: t.customerId, isTestAccount: true, appMode: 'demo', changePct: 20 }).ok).toBe(true);
  });
  it('pause: sets PAUSED on the composite resource name', () => {
    const m = buildGoogleMutation({ changeType: 'pause_keyword', target: t, before: { status: 'ENABLED' }, after: { status: 'PAUSED' } });
    expect(m.operations[0]).toEqual({ update: { resourceName: 'customers/1234567890/adGroupCriteria/7~99', status: 'PAUSED' }, updateMask: 'status' });
  });
  it('bid: micros rounding', () => {
    const m = buildGoogleMutation({ changeType: 'set_keyword_bid', target: t, before: { bid: 5 }, after: { bid: 5.75 } });
    expect((m.operations[0] as { update: { cpcBidMicros: string } }).update.cpcBidMicros).toBe('5750000');
  });
  it('negatives: creates only, never remove', () => {
    const m = buildGoogleMutation({
      changeType: 'add_negative_keywords',
      target: t,
      before: {},
      after: { negatives: [{ text: 'ฟรี', match_type: 'EXACT' }] },
    });
    expect(m.collection).toBe('campaignCriteria');
    expect(Object.keys(m.operations[0]!)).toEqual(['create']);
    expect(assertAllowed(m, { customerId: t.customerId, isTestAccount: true, appMode: 'demo' }).ok).toBe(true);
  });
  it('refuses a budget resource that belongs to another account', () => {
    expect(() =>
      buildGoogleMutation({
        changeType: 'set_campaign_budget',
        target: { ...t, budgetResource: 'customers/9999999999/campaignBudgets/1' },
        before: { amount: 1 },
        after: { amount: 2 },
      }),
    ).toThrow(/another account/);
  });
  it('refuses a non-numeric criterion id', () => {
    expect(() =>
      buildGoogleMutation({ changeType: 'enable_keyword', target: { ...t, criterionId: '9; x' }, before: {}, after: { status: 'ENABLED' } }),
    ).toThrow(/criterionId/);
  });
});

describe('matchesAfter', () => {
  it('budget matches within a cent', () => {
    expect(matchesAfter('set_campaign_budget', { amount: 600 }, { exists: true, budgetAmount: 600.004 })).toBe(true);
  });
  it('status mismatch is not applied', () => {
    expect(matchesAfter('pause_keyword', { status: 'PAUSED' }, { exists: true, keywordStatus: 'ENABLED' })).toBe(false);
  });
  it('missing entity never matches', () => {
    expect(matchesAfter('set_keyword_bid', { bid: 5 }, { exists: false })).toBe(false);
  });
});
