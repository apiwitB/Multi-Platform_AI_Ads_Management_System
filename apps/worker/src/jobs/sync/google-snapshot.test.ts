import { describe, expect, it } from 'vitest';
import { mergeKeywords, mergeSearchTerms } from './google-snapshot.js';

const kw = (over: Partial<Parameters<typeof mergeKeywords>[0][number]> = {}) => ({
  campaignId: 'c1', adGroupId: 'g1', adGroupName: 'G', criterionId: 'k1', text: 'พูลวิลล่า', matchType: 'PHRASE', status: 'ENABLED',
  clicks: 1, impressions: 10, cost: 5, conversions: 0, ...over,
});
const st = (over: Partial<Parameters<typeof mergeSearchTerms>[0][number]> = {}) => ({
  campaignId: 'c1', term: 'พูลวิลล่า พัทยา', status: 'NONE', clicks: 2, impressions: 20, cost: 7, conversions: 1, ...over,
});

describe('mergeKeywords', () => {
  it('sums repeats of the same ad group + criterion and keeps others apart', () => {
    const out = mergeKeywords([kw(), kw({ clicks: 3, cost: 2.5, conversions: 1 }), kw({ adGroupId: 'g2' })]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ adGroupId: 'g1', clicks: 4, impressions: 20, cost: 7.5, conversions: 1 });
  });
  it('drops rows without ids', () => {
    expect(mergeKeywords([kw({ criterionId: '' }), kw({ adGroupId: '' })])).toEqual([]);
  });
});

describe('mergeSearchTerms', () => {
  it('sums the same term per campaign, case-insensitively', () => {
    const out = mergeSearchTerms([st(), st({ term: 'Pool Villa' }), st({ term: 'pool villa', clicks: 5 })]);
    expect(out).toHaveLength(2);
    expect(out.find((t) => t.term === 'Pool Villa')).toMatchObject({ clicks: 7, impressions: 40, cost: 14, conversions: 2 });
  });
  it('keeps a handled status (ADDED/EXCLUDED) over NONE', () => {
    expect(mergeSearchTerms([st(), st({ status: 'EXCLUDED' })])[0]!.status).toBe('EXCLUDED');
    expect(mergeSearchTerms([st({ status: 'ADDED' }), st()])[0]!.status).toBe('ADDED');
  });
  it('keeps the same term in different campaigns apart', () => {
    expect(mergeSearchTerms([st(), st({ campaignId: 'c2' })])).toHaveLength(2);
  });
});
