import { describe, expect, it } from 'vitest';
import {
  adGroupRows, applyFilters, bangkokYesterday, byCostDesc, campaignNames, campaignRows, keywordRows, searchTermRows, tiktokAdGroupRows, tiktokCampaignRows, totalsOf,
  type DailyIn, type EntityIn, type KeywordIn, type TikTokDailyIn,
} from './performance-view.js';

const day = (over: Partial<DailyIn>): DailyIn => ({
  entityExternalId: 'c1', entityName: 'Search A', date: '2026-12-01', status: 'ENABLED', channelType: 'SEARCH',
  cost: '100.00', clicks: 10, impressions: 100, conversions: '2.00', conversionsValue: '0.00', budgetAmount: '500.00', ...over,
});
const kw = (over: Partial<KeywordIn>): KeywordIn => ({
  campaignId: 'c1', adGroupId: 'g1', adGroupName: 'บางแสน', criterionId: 'k1', text: 'พูลวิลล่า บางแสน', matchType: 'PHRASE', status: 'ENABLED',
  clicks: 10, impressions: 100, cost: '50.00', conversions: '1.00', ...over,
});

describe('campaignRows', () => {
  it('sums days per campaign and takes name, status and budget from the latest day', () => {
    const [r] = campaignRows([day({}), day({ date: '2026-12-02', entityName: 'Search A2', status: 'PAUSED', budgetAmount: '600.00', cost: '50.00', conversions: '0.00' })]);
    expect(r).toMatchObject({ name: 'Search A2', status: 'PAUSED', budget: 600, days: 2, cost: 150, clicks: 20, impressions: 200, conversions: 2 });
    expect(r!.cpa).toBe(75);
    expect(r!.ctr).toBeCloseTo(0.1);
    expect(r!.roas).toBe(0);
  });
  it('gives null ratios when the denominator is zero', () => {
    const [r] = campaignRows([day({ cost: '0.00', clicks: 0, impressions: 0, conversions: '0.00' })]);
    expect(r).toMatchObject({ ctr: null, cpc: null, cvr: null, cpa: null, roas: null });
  });
});

describe('keyword and ad group rows', () => {
  const names = campaignNames([day({}), day({ date: '2026-11-01', entityName: 'old name' })]);
  it('uses the latest campaign name', () => {
    expect(names.get('c1')).toBe('Search A');
  });
  it('sums keywords per ad group; enabled if any keyword is enabled', () => {
    const rows = adGroupRows([kw({}), kw({ criterionId: 'k2', status: 'PAUSED', cost: '25.00', conversions: '0.00' })], names);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'บางแสน', campaignName: 'Search A', status: 'ENABLED', cost: 75, conversions: 1, cpa: 75, conversionsValue: null, roas: null });
  });
  it('maps keywords with match type and ad group', () => {
    expect(keywordRows([kw({})], names)[0]).toMatchObject({ name: 'พูลวิลล่า บางแสน', matchType: 'PHRASE', adGroupName: 'บางแสน', cpc: 5 });
  });
});

describe('applyFilters', () => {
  const names = new Map([['c1', 'Search A'], ['c2', 'Brand']]);
  const rows = keywordRows([
    kw({}),
    kw({ criterionId: 'k2', text: 'ฟรี', conversions: '0.00', matchType: 'BROAD' }),
    kw({ criterionId: 'k3', campaignId: 'c2', adGroupId: 'g2', adGroupName: 'Brand group', text: 'baan', status: 'PAUSED', cost: '0.00', conversions: '0.00' }),
  ], names);
  it('filters by campaign, ad group, status and match type', () => {
    expect(applyFilters(rows, { campaignId: 'c2' }).map((r) => r.name)).toEqual(['baan']);
    expect(applyFilters(rows, { adGroupId: 'g1' })).toHaveLength(2);
    expect(applyFilters(rows, { status: 'PAUSED' }).map((r) => r.name)).toEqual(['baan']);
    expect(applyFilters(rows, { matchType: 'BROAD' }).map((r) => r.name)).toEqual(['ฟรี']);
  });
  it('waste = spent with zero conversions (not zero spend)', () => {
    expect(applyFilters(rows, { waste: true }).map((r) => r.name)).toEqual(['ฟรี']);
  });
  it('text search matches name, campaign or ad group, case-insensitive', () => {
    expect(applyFilters(rows, { q: 'BRAND' }).map((r) => r.name)).toEqual(['baan']);
    expect(applyFilters(rows, { q: 'บางแสน' })).toHaveLength(2);
  });
});

describe('totalsOf', () => {
  it('sums and derives CPA; no conversion value for keyword-level rows', () => {
    const t = totalsOf(searchTermRows([
      { campaignId: 'c1', term: 'a', status: 'NONE', clicks: 4, impressions: 40, cost: '30.00', conversions: '1.00' },
      { campaignId: 'c1', term: 'b', status: 'NONE', clicks: 6, impressions: 60, cost: '30.00', conversions: '2.00' },
    ], new Map()));
    expect(t).toMatchObject({ cost: 60, clicks: 10, impressions: 100, conversions: 3, conversionsValue: null, cpa: 20 });
    expect(t.ctr).toBeCloseTo(0.1);
  });
  it('null CPA without conversions', () => {
    expect(totalsOf([]).cpa).toBeNull();
  });
});

describe('TikTok structure + daily merge', () => {
  const ent = (o: Partial<EntityIn>): EntityIn => ({ level: 'ad_group', externalId: 'g1', parentExternalId: 'c1', name: 'Group 1', status: 'ENABLE', budget: '300.00', ...o });
  const td = (o: Partial<TikTokDailyIn>): TikTokDailyIn => ({
    entityExternalId: 'g1', parentExternalId: 'c1', entityName: 'Group 1', date: '2026-12-01', status: 'ENABLE/ADGROUP_STATUS_DELIVERY_OK',
    cost: '40.00', clicks: 10, impressions: 200, conversions: '2.00', conversionsValue: '80.00', ...o,
  });
  const entities = [
    ent({ level: 'campaign', externalId: 'c1', parentExternalId: null, name: 'Camp 1', budget: '500.00' }),
    ent({}), ent({ externalId: 'g2', name: 'Group 2', budget: null }),
    ent({ level: 'campaign', externalId: 'c2', parentExternalId: null, name: 'Camp 2', budget: null }),
    ent({ externalId: 'g3', parentExternalId: 'c2', name: 'Group 3' }),
  ];
  const daily = [td({}), td({ date: '2026-12-02', cost: '60.00', clicks: 20, conversions: '0.00' }), td({ entityExternalId: 'g2', cost: '10.00', clicks: 5, impressions: 50, conversions: '1.00' })];

  it('aggregates campaign metrics from ad-group daily rows and keeps entities without rows as null', () => {
    const rows = tiktokCampaignRows(entities, daily);
    const c1 = rows.find((r) => r.key === 'c1')!;
    expect(c1).toMatchObject({ name: 'Camp 1', budget: 500, cost: 110, clicks: 35, impressions: 450, conversions: 3, days: 2, status: 'ENABLE' });
    expect(c1.cpa).toBeCloseTo(110 / 3);
    const c2 = rows.find((r) => r.key === 'c2')!;
    expect(c2).toMatchObject({ name: 'Camp 2', budget: null, cost: null, clicks: null, impressions: null, conversions: null, conversionsValue: null, ctr: null, cpa: null, roas: null, days: null });
  });
  it('uses distinct parent ids from daily rows when no campaign is stored', () => {
    const rows = tiktokCampaignRows([], daily);
    expect(rows.map((r) => r.key)).toEqual(['c1']);
    expect(rows[0]).toMatchObject({ name: 'c1', cost: 110 });
  });
  it('ad group rows: own metrics, null when no daily row, campaign name from structure', () => {
    const rows = tiktokAdGroupRows(entities, daily);
    expect(rows.find((r) => r.key === 'g1')).toMatchObject({ cost: 100, campaignId: 'c1', campaignName: 'Camp 1', budget: 300 });
    expect(rows.find((r) => r.key === 'g2')).toMatchObject({ cost: 10, budget: null });
    expect(rows.find((r) => r.key === 'g3')).toMatchObject({ cost: null, clicks: null, cvr: null, campaignName: 'Camp 2' });
  });
  it('keeps daily-only ad groups that are missing from the structure', () => {
    const rows = tiktokAdGroupRows([], [td({ entityExternalId: 'gx', entityName: 'Orphan' })]);
    expect(rows[0]).toMatchObject({ key: 'gx', name: 'Orphan', status: 'ENABLE', campaignId: 'c1' });
  });
  it('filters still work and waste ignores null rows', () => {
    const rows = tiktokAdGroupRows(entities, daily);
    expect(applyFilters(rows, { campaignId: 'c2' }).map((r) => r.key)).toEqual(['g3']);
    expect(applyFilters(rows, { q: 'group 2' }).map((r) => r.key)).toEqual(['g2']);
    expect(applyFilters(rows, { waste: true })).toEqual([]);
  });
  it('sorts null-metric rows last and totals only count real rows', () => {
    const rows = tiktokAdGroupRows(entities, daily).sort(byCostDesc);
    expect(rows.map((r) => r.key)).toEqual(['g1', 'g2', 'g3']);
    expect(totalsOf(rows)).toMatchObject({ cost: 110, clicks: 35, conversions: 3 });
  });
  it('bangkokYesterday uses UTC+7', () => {
    expect(bangkokYesterday(new Date('2026-12-13T18:00:00Z'))).toBe('2026-12-13'); // already 14th in Bangkok
    expect(bangkokYesterday(new Date('2026-12-13T05:00:00Z'))).toBe('2026-12-12');
  });
});
