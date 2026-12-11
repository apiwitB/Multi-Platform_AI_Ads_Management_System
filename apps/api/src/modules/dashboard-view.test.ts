import { describe, expect, it } from 'vitest';
import { pacingFor, topCampaigns, type CampaignDayRow } from './dashboard-view.js';

const row = (patch: Partial<CampaignDayRow>): CampaignDayRow => ({
  accountId: 'a', currency: 'THB', campaignId: '42', campaignName: 'Search A', date: '2026-12-07',
  cost: 100, conversions: 1, value: 400, budgetAmount: 500, budgetResource: 'b1', budgetShared: false, ...patch,
});

describe('topCampaigns', () => {
  it('sums per campaign, sorts by spend and attaches the latest finding', () => {
    const rows = [row({}), row({ date: '2026-12-06' }), row({ campaignId: '43', campaignName: 'Search B', cost: 500 })];
    const out = topCampaigns(rows, new Map([['42', 'CPA สูงขึ้น']]));
    expect(out.map((c) => [c.campaign_id, c.spend])).toEqual([['43', 500], ['42', 200]]);
    expect(out[1]).toMatchObject({ conversions: 2, cpa: 100, roas: 4, finding: 'CPA สูงขึ้น' });
    expect(out[0]!.finding).toBeNull();
  });
  it('keeps only the limit', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ campaignId: String(i), cost: i }));
    expect(topCampaigns(rows, new Map(), 10)).toHaveLength(10);
  });
  it('rolls ad-group rows (TikTok) up to their parent campaign', () => {
    const rows = [
      row({ campaignId: 'ag-1', campaignName: 'Group 1', parentCampaignId: 'c-1', cost: 100 }),
      row({ campaignId: 'ag-2', campaignName: 'Group 2', parentCampaignId: 'c-1', cost: 50 }),
      row({ campaignId: '42', cost: 120 }),
    ];
    const out = topCampaigns(rows, new Map([['c-1', 'ดี']]));
    expect(out.map((c) => [c.campaign_id, c.campaign_name, c.spend])).toEqual([['c-1', 'c-1', 150], ['42', 'Search A', 120]]);
    expect(out[0]).toMatchObject({ conversions: 2, finding: 'ดี' });
  });
  it('gives no CPA without conversions', () => {
    expect(topCampaigns([row({ conversions: 0 })], new Map())[0]!.cpa).toBeNull();
  });
});

describe('pacingFor', () => {
  // 15:00 Bangkok on 8 Dec: 24 days left including today.
  const now = new Date('2026-12-08T08:00:00Z');
  it('reports not set without a monthly budget', () => {
    expect(pacingFor({ now, monthlyBudget: 0, rows: [row({})] })).toEqual({ status: 'not_set' });
  });
  it('projects the month from spend so far and the latest daily budget', () => {
    const rows = [
      row({ date: '2026-12-01', cost: 700, budgetAmount: 300 }),
      row({ date: '2026-12-07', cost: 0, budgetAmount: 500 }),
      row({ date: '2026-11-30', cost: 999 }),
    ];
    expect(pacingFor({ now, monthlyBudget: 10000, rows })).toEqual({
      status: 'over', monthlyBudget: 10000, monthToDate: 700, dailyBudget: 500, projected: 12700,
    });
  });
  it('counts a shared budget once', () => {
    const rows = [row({ budgetResource: 'b1' }), row({ campaignId: '43', budgetResource: 'b1' })];
    expect(pacingFor({ now, monthlyBudget: 100000, rows })).toMatchObject({ status: 'ok', dailyBudget: 500 });
  });
});
