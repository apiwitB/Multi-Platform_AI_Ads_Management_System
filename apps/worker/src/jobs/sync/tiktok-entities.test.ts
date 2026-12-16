import { describe, expect, it } from 'vitest';
import type { TikTokAdGroup, TikTokCampaign } from '@ads/clients';
import { tiktokEntityRows } from './tiktok-entities.js';

const camp = (o: Partial<TikTokCampaign>): TikTokCampaign => ({
  campaignId: 'c1', campaignName: 'Camp', operationStatus: 'ENABLE', budgetMode: 'BUDGET_MODE_DAY', budget: 500, budgetAutoAdjust: '', isSmartPerformance: false, upgradedSmartPlus: false, ...o,
});
const grp = (o: Partial<TikTokAdGroup>): TikTokAdGroup => ({
  adgroupId: 'g1', adgroupName: 'Group', campaignId: 'c1', operationStatus: 'ENABLE', secondaryStatus: 'ADGROUP_STATUS_DELIVERY_OK', budgetMode: 'BUDGET_MODE_DAY', budget: 300,
  currentBudget: null, budgetAutoAdjust: '', createTime: '', modifyTime: '', isSmartPerformance: false, upgradedSmartPlus: false, ...o,
});

describe('tiktokEntityRows', () => {
  it('maps campaigns and ad groups with parent ids', () => {
    const rows = tiktokEntityRows('o', 'a', [camp({})], [grp({})]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ level: 'campaign', externalId: 'c1', parentExternalId: null, budget: '500.00', status: 'ENABLE' });
    expect(rows[1]).toMatchObject({ level: 'ad_group', externalId: 'g1', parentExternalId: 'c1', budget: '300.00' });
  });
  it('campaign budget is null when INFINITE', () => {
    expect(tiktokEntityRows('o', 'a', [camp({ budgetMode: 'BUDGET_MODE_INFINITE', budget: 0 })], [])[0]!.budget).toBeNull();
  });
  it('ad group budget only for DAY / TOTAL', () => {
    const r = tiktokEntityRows('o', 'a', [], [grp({ budgetMode: 'BUDGET_MODE_TOTAL', budget: 900 }), grp({ adgroupId: 'g2', budgetMode: 'BUDGET_MODE_INFINITE', budget: 0 }), grp({ adgroupId: 'g3', budgetMode: '' })]);
    expect(r.map((x) => x.budget)).toEqual(['900.00', null, null]);
  });
  it('flags smart plus', () => {
    expect(tiktokEntityRows('o', 'a', [camp({ upgradedSmartPlus: true })], [])[0]!.isSmartPlus).toBe(true);
  });
});
