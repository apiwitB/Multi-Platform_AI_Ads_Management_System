// Intentional changes from legacy (spec 2026-12-11-tiktok-analyze §4) and edge cases. Parity with legacy is in tiktok-oracle.test.ts.
import { describe, expect, it } from 'vitest';
import {
  buildTikTokCandidates,
  type TikTokAdGroupDayInput,
  type TikTokAdGroupInput,
  type TikTokCampaignInput,
  type TikTokRules,
} from './tiktok-candidates.js';

const WINDOW = { from: '2026-12-02', to: '2026-12-08', prevFrom: '2026-11-25', prevTo: '2026-12-01' };
const rules: TikTokRules = { targetCpa: 200, targetRoas: 3, minResults: 10, minAgeDays: 7, learningConversions: 50, pauseMinSpend: 500, stepPct: 20 };

const camp = (p: Partial<TikTokCampaignInput> = {}): TikTokCampaignInput => ({
  campaignId: 'c1', campaignName: 'C1', operationStatus: 'ENABLE', budgetMode: 'BUDGET_MODE_INFINITE', budget: 0,
  budgetAutoAdjust: 'UNSET', isSmartPerformance: false, upgradedSmartPlus: false, ...p,
});
const group = (id: string, p: Partial<TikTokAdGroupInput> = {}): TikTokAdGroupInput => ({
  adgroupId: id, adgroupName: 'AG ' + id, campaignId: 'c1', operationStatus: 'ENABLE', secondaryStatus: 'ADGROUP_STATUS_DELIVERY_OK',
  budgetMode: 'BUDGET_MODE_DAY', budget: 1000, currentBudget: null, budgetAutoAdjust: 'UNSET',
  createTime: '2026-10-01 00:00:00', modifyTime: '2026-11-01 00:00:00', isSmartPerformance: false, upgradedSmartPlus: false, ...p,
});
const GOOD = { spend: 100, results: 2, value: 420 }; // 7 days: CPA 50, ROAS 4.2, 14 results
const ZERO = { spend: 90, results: 0, value: 0 }; // 7 days: 630 spend, no results
const days = (id: string, d: { spend: number; results: number; value: number }, campaignId = 'c1'): TikTokAdGroupDayInput[] =>
  ['02', '03', '04', '05', '06', '07', '08'].map((dd) => ({
    adgroupId: id, adgroupName: 'AG ' + id, campaignId, campaignName: 'C1', date: '2026-12-' + dd,
    spend: d.spend, impressions: 1000, clicks: 20, results: d.results, value: d.value,
  }));
const run = (campaigns: TikTokCampaignInput[], adGroups: TikTokAdGroupInput[], rows: TikTokAdGroupDayInput[], r: TikTokRules = rules) =>
  buildTikTokCandidates({ campaigns, adGroups, days: rows, window: WINDOW, today: '2026-12-11' }, r);
const ids = (out: ReturnType<typeof run>) => out.candidates.map((c) => c.candidate_id).sort();

describe('buildTikTokCandidates: intentional changes from legacy', () => {
  it('Upgraded Smart+ ad group is judged like manual', () => {
    const smart = { isSmartPerformance: true, upgradedSmartPlus: true };
    const out = run([camp({ ...smart, budgetMode: 'BUDGET_MODE_DAY', budget: 2000 })], [group('g', smart)], days('g', GOOD));
    expect(out.protected).toEqual([]);
    expect(ids(out)).toEqual(['budget-g-up', 'cbudget-c1-up']);
    expect(out.candidates.find((c) => c.candidate_id === 'budget-g-up')).toMatchObject({
      kind: 'tiktok_set_adgroup_budget', before_amount: 1000, proposed_amount: 1200, change_pct: 20,
    });
  });

  it('budget_auto_adjust SCALE_BUDGET is protected with reason containing "TikTok ปรับงบเองอยู่"', () => {
    const out = run([camp()], [group('g', { budgetAutoAdjust: 'SCALE_BUDGET' })], days('g', GOOD));
    expect(out.candidates).toEqual([]);
    expect(out.protected).toHaveLength(1);
    expect(out.protected[0]).toMatchObject({ level: 'adgroup', target_id: 'g' });
    expect(out.protected[0]?.reason).toContain('TikTok ปรับงบเองอยู่');
    expect(out.protected[0]?.reason).toContain('SCALE_BUDGET');
  });

  it('campaign with budget_auto_adjust is protected at campaign level', () => {
    const out = run([camp({ budgetMode: 'BUDGET_MODE_DAY', budget: 2000, budgetAutoAdjust: 'SCALE_BUDGET' })],
      [group('g', { budgetMode: 'BUDGET_MODE_INFINITE', budget: 0 })], days('g', GOOD));
    expect(out.candidates).toEqual([]);
    expect(out.protected).toEqual([expect.objectContaining({ level: 'campaign', target_id: 'c1', reason: expect.stringContaining('TikTok ปรับงบเองอยู่') })]);
  });

  it('empty budget_auto_adjust counts as UNSET', () => {
    const out = run([camp()], [group('g', { budgetAutoAdjust: '' })], days('g', GOOD));
    expect(ids(out)).toEqual(['budget-g-up']);
  });

  it('BUDGET_MODE_DYNAMIC_DAILY_BUDGET gets no budget candidate but can still be paused', () => {
    const dyn = { budgetMode: 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET', budget: 1000 };
    const out = run([camp({ ...dyn })], [group('g', dyn), group('z', dyn)], [...days('g', GOOD), ...days('z', ZERO)]);
    expect(ids(out)).toEqual(['pause-z']);
    expect(out.protected).toEqual([]);
  });

  it('legacy Smart+ (is_smart_performance_campaign, not upgraded) stays protected', () => {
    const smart = { isSmartPerformance: true, upgradedSmartPlus: false };
    const out = run([camp({ ...smart, budgetMode: 'BUDGET_MODE_DAY', budget: 2000 })], [group('g', smart)], days('g', GOOD));
    expect(out.candidates).toEqual([]);
    expect(out.protected).toEqual([
      { level: 'adgroup', target_id: 'g', target_name: 'AG g', campaign_name: 'C1', reason: 'เป็นแคมเปญ Smart+ ให้ TikTok คุมเอง' },
    ]);
  });
});

describe('buildTikTokCandidates: edge cases', () => {
  it('ad group with no report rows has zero KPI and no candidate', () => {
    const out = run([camp()], [group('g'), group('h')], days('h', { spend: 10, results: 0, value: 0 }));
    expect(out.candidates).toEqual([]);
    expect(out.protected).toEqual([]);
    const g = (out.adgroupsKpi as Array<{ adgroup_id: string; current: unknown }>).find((a) => a.adgroup_id === 'g');
    expect(g?.current).toEqual({ spend: 0, impressions: 0, clicks: 0, results: 0, value: 0, cpa: null, roas: 0, ctr_pct: 0, days_with_spend: 0 });
  });

  it('pause needs spend > 0: tiktok_pause_min_spend 0 does not pause an idle ad group', () => {
    const out = run([camp()], [group('busy'), group('idle'), group('other')], [...days('busy', ZERO), ...days('other', GOOD)], { ...rules, pauseMinSpend: 0 });
    expect(ids(out)).toContain('pause-busy');
    expect(ids(out)).not.toContain('pause-idle');
  });

  it('budget 0 (CBO ad group) gives no ad group budget candidate', () => {
    const out = run([camp()], [group('g', { budget: 0 })], days('g', GOOD));
    expect(out.candidates).toEqual([]);
  });

  it('step never exceeds 30 even if stepPct is 50', () => {
    const out = run([camp()], [group('g')], days('g', GOOD), { ...rules, stepPct: 50 });
    expect(out.candidates[0]).toMatchObject({ candidate_id: 'budget-g-up', before_amount: 1000, proposed_amount: 1300, change_pct: 30 });
  });

  it('bad ad group gets a budget cut with the legacy Thai reason', () => {
    const out = run([camp()], [group('g')], days('g', { spend: 110, results: 0.15, value: 10 }));
    expect(out.candidates[0]).toMatchObject({ candidate_id: 'budget-g-down', proposed_amount: 800, change_pct: -20, why: 'ผลแย่กว่าCPA เป้า ฿200 มาก' });
  });
});
