// Shared TikTok fixture: raw TikTok API JSON (snake_case, report metrics as strings) as the legacy n8n node
// reads it, plus a converter to the structured input of buildTikTokCandidates (same shapes as @ads/clients).
// Only legacy-compatible cases live here (no Upgraded Smart+, no budget_auto_adjust); see tiktok-candidates.test.ts.
import type { TikTokAdGroupDayInput, TikTokAdGroupInput, TikTokCampaignInput, TikTokRules } from '../tiktok-candidates.js';

export const TODAY = '2026-12-11'; // Bangkok
export const WINDOW = { from: '2026-12-02', to: '2026-12-08', prevFrom: '2026-11-25', prevTo: '2026-12-01' };

export const LEGACY_CFG = {
  tiktok_result_metric: 'complete_payment',
  tiktok_value_metric: 'total_complete_payment_rate',
  tiktok_advertiser_id: '7000000000000000001',
  tiktok_cycle_days: 7,
  trigger_source: 'analysis.force',
  tiktok_min_age_days: 7,
  tiktok_learning_conversions: 50,
  tiktok_budget_step_pct: 20,
  max_budget_change_pct: 30,
  tiktok_target_cpa: 200,
  target_roas: 3,
  tiktok_min_results: 10,
  tiktok_pause_min_spend: 500,
};
export type LegacyCfg = typeof LEGACY_CFG;

export interface RawCampaign {
  campaign_id: string;
  campaign_name: string;
  operation_status: string;
  budget_mode: string;
  budget: number;
  is_smart_performance_campaign: boolean;
}
export interface RawAdGroup {
  adgroup_id: string;
  adgroup_name: string;
  campaign_id: string;
  operation_status: string;
  secondary_status: string;
  budget_mode: string;
  budget: number;
  create_time: string;
  modify_time: string;
  is_smart_performance_campaign: boolean;
}
export interface RawReportRow {
  dimensions: { adgroup_id: string; stat_time_day: string };
  metrics: Record<string, string>;
}

const OLD = '2026-10-01 02:00:00';
const OLD_EDIT = '2026-11-01 05:00:00';
const camp = (id: string, name: string, budgetMode: string, budget: number, extra: Partial<RawCampaign> = {}): RawCampaign => ({
  campaign_id: id, campaign_name: name, operation_status: 'ENABLE', budget_mode: budgetMode, budget, is_smart_performance_campaign: false, ...extra,
});
const group = (id: string, campaignId: string, budgetMode: string, budget: number, extra: Partial<RawAdGroup> = {}): RawAdGroup => ({
  adgroup_id: id, adgroup_name: 'AG ' + id, campaign_id: campaignId, operation_status: 'ENABLE', secondary_status: 'ADGROUP_STATUS_DELIVERY_OK',
  budget_mode: budgetMode, budget, create_time: OLD, modify_time: OLD_EDIT, is_smart_performance_campaign: false, ...extra,
});

export const RAW_CAMPAIGNS: RawCampaign[] = [
  camp('c1', 'Always-on A', 'BUDGET_MODE_INFINITE', 0),
  camp('c2', 'Single group B', 'BUDGET_MODE_INFINITE', 0),
  camp('c3', 'Fresh C', 'BUDGET_MODE_DAY', 2000),
  camp('c4', 'CBO D', 'BUDGET_MODE_DAY', 3000),
  camp('c5', 'Switched off E', 'BUDGET_MODE_DAY', 1000, { operation_status: 'DISABLE' }),
  camp('c6', 'Smart+ legacy F', 'BUDGET_MODE_DAY', 1500, { is_smart_performance_campaign: true }),
];

export const RAW_ADGROUPS: RawAdGroup[] = [
  group('ag-good', 'c1', 'BUDGET_MODE_DAY', 1000),
  group('ag-bad', 'c1', 'BUDGET_MODE_DAY', 500),
  group('ag-zero', 'c1', 'BUDGET_MODE_DAY', 300),
  group('ag-off', 'c1', 'BUDGET_MODE_DAY', 300, { secondary_status: 'ADGROUP_STATUS_NOT_DELIVER' }),
  group('ag-last', 'c2', 'BUDGET_MODE_DAY', 400),
  group('ag-paused', 'c2', 'BUDGET_MODE_DAY', 400, { operation_status: 'DISABLE' }),
  group('ag-young', 'c3', 'BUDGET_MODE_INFINITE', 0, { create_time: '2026-12-08 10:00:00', modify_time: '2026-12-08 10:00:00' }),
  group('ag-edited', 'c3', 'BUDGET_MODE_INFINITE', 0, { modify_time: '2026-12-05 03:00:00' }),
  group('ag-learning', 'c3', 'BUDGET_MODE_INFINITE', 0, { create_time: '2026-11-21 00:00:00', modify_time: '2026-11-21 00:00:00' }),
  group('ag-cbo-1', 'c4', 'BUDGET_MODE_INFINITE', 0),
  group('ag-cbo-2', 'c4', 'BUDGET_MODE_INFINITE', 0),
  group('ag-in-off-camp', 'c5', 'BUDGET_MODE_DAY', 500),
  group('ag-smart', 'c6', 'BUDGET_MODE_INFINITE', 0, { is_smart_performance_campaign: true }),
];

const dayList = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
type Day = { spend: number; impressions?: number; clicks?: number; results?: number; value?: number };
const rows = (adgroupId: string, from: string, to: string, f: (date: string, i: number) => Day): RawReportRow[] => {
  const g = RAW_ADGROUPS.find((x) => x.adgroup_id === adgroupId);
  if (!g) throw new Error('unknown ad group ' + adgroupId);
  const c = RAW_CAMPAIGNS.find((x) => x.campaign_id === g.campaign_id);
  return dayList(from, to).map((date, i) => {
    const d = f(date, i);
    return {
      dimensions: { adgroup_id: adgroupId, stat_time_day: date + ' 00:00:00' },
      metrics: {
        campaign_id: g.campaign_id, campaign_name: c?.campaign_name ?? '', adgroup_name: g.adgroup_name,
        spend: d.spend.toFixed(2), impressions: String(d.impressions ?? d.spend * 40), clicks: String(d.clicks ?? Math.round(d.spend / 5)),
        reach: '0', frequency: '0', [LEGACY_CFG.tiktok_result_metric]: String(d.results ?? 0), [LEGACY_CFG.tiktok_value_metric]: (d.value ?? 0).toFixed(2),
      },
    };
  });
};
const CUR = [WINDOW.from, WINDOW.to] as const, PREV = [WINDOW.prevFrom, WINDOW.prevTo] as const;

export const RAW_REPORT: RawReportRow[] = [
  // good: CPA ~50 and ROAS ~4.2 with 14 results -> budget up (both CPA and ROAS mode)
  ...rows('ag-good', ...CUR, () => ({ spend: 100.25, results: 2, value: 420 })),
  ...rows('ag-good', ...PREV, () => ({ spend: 80, results: 1, value: 200 })),
  ...rows('ag-good', '2026-11-12', '2026-11-24', () => ({ spend: 70, results: 3, value: 150 })), // outside both windows
  // bad: 1 result for 770 -> budget down
  ...rows('ag-bad', ...CUR, (_d, i) => ({ spend: 110, results: i === 0 ? 1 : 0, value: i === 0 ? 50 : 0 })),
  ...rows('ag-bad', ...PREV, () => ({ spend: 60, results: 1, value: 100 })),
  // zero results, big spend, has live siblings -> pause
  ...rows('ag-zero', ...CUR, () => ({ spend: 90 })),
  // zero results but the only live group of c2 -> protected
  ...rows('ag-last', ...CUR, () => ({ spend: 80 })),
  ...rows('ag-paused', ...CUR, () => ({ spend: 0 })),
  ...rows('ag-off', ...CUR, () => ({ spend: 5 })),
  // c3: young / edited / learning -> all protected, so the campaign budget is protected too
  ...rows('ag-young', '2026-12-08', WINDOW.to, () => ({ spend: 200, results: 5, value: 900 })),
  ...rows('ag-edited', ...CUR, () => ({ spend: 120, results: 4, value: 600 })),
  ...rows('ag-learning', '2026-11-21', WINDOW.to, () => ({ spend: 50, results: 1, value: 160 })),
  // c4: CBO, both groups good -> campaign budget up only
  ...rows('ag-cbo-1', ...CUR, () => ({ spend: 150, results: 3, value: 600 })),
  ...rows('ag-cbo-2', ...CUR, () => ({ spend: 150, results: 3, value: 600 })),
  ...rows('ag-cbo-1', ...PREV, () => ({ spend: 140, results: 2, value: 500 })),
  ...rows('ag-in-off-camp', ...CUR, () => ({ spend: 300 })),
  ...rows('ag-smart', ...CUR, () => ({ spend: 300, results: 10, value: 2000 })),
];

// ---- converter to the structured input (mirrors packages/clients/src/tiktok.ts mapping) ----

export const toCampaign = (c: RawCampaign): TikTokCampaignInput => ({
  campaignId: String(c.campaign_id), campaignName: c.campaign_name, operationStatus: c.operation_status, budgetMode: c.budget_mode,
  budget: Number(c.budget), budgetAutoAdjust: 'UNSET', isSmartPerformance: c.is_smart_performance_campaign === true, upgradedSmartPlus: false,
});
export const toAdGroup = (g: RawAdGroup): TikTokAdGroupInput => ({
  adgroupId: String(g.adgroup_id), adgroupName: g.adgroup_name, campaignId: String(g.campaign_id), operationStatus: g.operation_status,
  secondaryStatus: g.secondary_status, budgetMode: g.budget_mode, budget: Number(g.budget), currentBudget: null, budgetAutoAdjust: 'UNSET',
  createTime: g.create_time, modifyTime: g.modify_time, isSmartPerformance: g.is_smart_performance_campaign === true, upgradedSmartPlus: false,
});
export const toDay = (r: RawReportRow, cfg: LegacyCfg = LEGACY_CFG): TikTokAdGroupDayInput => ({
  adgroupId: r.dimensions.adgroup_id, adgroupName: r.metrics.adgroup_name ?? '', campaignId: r.metrics.campaign_id ?? '', campaignName: r.metrics.campaign_name ?? '',
  date: r.dimensions.stat_time_day.slice(0, 10), spend: Number(r.metrics.spend), impressions: Number(r.metrics.impressions), clicks: Number(r.metrics.clicks),
  results: Number(r.metrics[cfg.tiktok_result_metric] ?? 0), value: Number(r.metrics[cfg.tiktok_value_metric] ?? 0),
});
export const rulesFrom = (cfg: LegacyCfg): TikTokRules => ({
  targetCpa: cfg.tiktok_target_cpa, targetRoas: cfg.target_roas, minResults: cfg.tiktok_min_results, minAgeDays: cfg.tiktok_min_age_days,
  learningConversions: cfg.tiktok_learning_conversions, pauseMinSpend: cfg.tiktok_pause_min_spend,
  stepPct: Math.min(cfg.tiktok_budget_step_pct, cfg.max_budget_change_pct, 30),
});
export const structuredInput = () => ({
  campaigns: RAW_CAMPAIGNS.map(toCampaign), adGroups: RAW_ADGROUPS.map(toAdGroup), days: RAW_REPORT.map((r) => toDay(r)), window: WINDOW, today: TODAY,
});
