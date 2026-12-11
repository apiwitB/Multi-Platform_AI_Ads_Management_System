// analyze.tiktok: the TikTok adapter for the shared analyze pipeline (pipeline.ts).
// sync -> KPI -> candidates here; AI stages, validation and run lifecycle in runAnalyze.
// No toDrafts yet: TikTok writing is off, so a run stores its picks and creates no proposals.
// Docs: spec 2026-12-11-tiktok-analyze. Does NOT import @ads/execute (only the execute job may).
import { withOrg } from '@ads/db';
import { fetchTikTokAdGroupDaily, fetchTikTokAdGroups, fetchTikTokCampaigns, type TikTokAdGroup, type TikTokAdGroupDay, type TikTokCampaign } from '@ads/clients';
import {
  buildTikTokCandidates,
  tiktokAnalysisJsonSchema, tiktokAnalysisZod, TIKTOK_ANALYSIS_SCHEMA_NAME, TIKTOK_ANALYSIS_SYSTEM,
  tiktokManagerJsonSchema, tiktokManagerZod, TIKTOK_MANAGER_SCHEMA_NAME, TIKTOK_MANAGER_SYSTEM,
  tiktokOptimizationJsonSchema, tiktokOptimizationZod, TIKTOK_OPTIMIZATION_SCHEMA_NAME, TIKTOK_OPTIMIZATION_SYSTEM,
  tiktokSummaryJsonSchema, tiktokSummaryZod, TIKTOK_SUMMARY_SCHEMA_NAME, TIKTOK_SUMMARY_SYSTEM,
  type TikTokCandidate,
} from '@ads/engine';
import { upsertTikTokDaily } from '../sync/tiktok-daily.js';
import { bangkokDay } from '../shared/dates.js';
import { runAnalyze, type AnalyzeAdapter, type AnalyzeDeps, type AnalyzeOutcome } from './pipeline.js';

export type { AnalyzeDeps, AnalyzeOutcome } from './pipeline.js';

export interface TikTokSynced {
  campaigns: TikTokCampaign[];
  adGroups: TikTokAdGroup[];
  days: TikTokAdGroupDay[];
}

export const tiktokAdapter: AnalyzeAdapter<TikTokCandidate, TikTokSynced> = {
  platform: 'tiktok',
  job: 'analyze.tiktok',
  cycleDays: (s) => s.tiktok_cycle_days,
  maxRevisions: (s) => s.tiktok_manager_max_revisions,
  ready(ctx) {
    if (!ctx.deps.tiktok) return { code: 'tiktok_not_configured', message: 'TikTok credentials are not configured' };
    if (ctx.deps.appMode === 'demo' && !ctx.account.isTest) return { code: 'demo_not_test_account', message: 'demo mode: account is not a test account' };
    return null;
  },

  // 1-2. Sync: campaigns, ad groups, ad-group daily; store ad-group daily (upsert).
  // The report spans D-30..D-1 (not ctx.window.syncFrom = D-16) because the learning check counts 30-day results,
  // as legacy "TikTok Fetch Report 30 Days" did. Same clock as the pipeline's window (ctx.now).
  // 30 days is believed to be TikTok's max span for `stat_time_day` reports: don't widen it without checking the API docs.
  async sync(ctx) {
    const tiktok = ctx.deps.tiktok!;
    const advertiserId = ctx.account.externalId;
    const reportFrom = bangkokDay(-30, ctx.now);
    const { tiktok_result_metric: result, tiktok_value_metric: value } = ctx.settings;
    const campaigns = await fetchTikTokCampaigns(tiktok, advertiserId);
    const adGroups = await fetchTikTokAdGroups(tiktok, advertiserId, campaigns.map((c) => c.campaignId));
    const days = await fetchTikTokAdGroupDaily(tiktok, advertiserId, reportFrom, ctx.window.syncTo, { result, value });
    await withOrg(ctx.deps.db, ctx.orgId, (tx) => upsertTikTokDaily(tx, ctx.orgId, ctx.account.id, days, adGroups));
    return { campaigns, adGroups, days };
  },

  // 3-4. KPI + candidates + protected (pure rules). `today` comes from the same clock the pipeline built the window from.
  build(ctx, { campaigns, adGroups, days }) {
    const s = ctx.settings;
    const { curFrom, curTo, prevFrom, prevTo } = ctx.window;
    const today = bangkokDay(0, ctx.now);
    const built = buildTikTokCandidates(
      { campaigns, adGroups, days, window: { from: curFrom, to: curTo, prevFrom, prevTo }, today },
      {
        targetCpa: s.tiktok_target_cpa, targetRoas: s.target_roas, minResults: s.tiktok_min_results, minAgeDays: s.tiktok_min_age_days,
        learningConversions: s.tiktok_learning_conversions, pauseMinSpend: s.tiktok_pause_min_spend,
        stepPct: Math.min(s.tiktok_budget_step_pct, s.max_budget_change_pct, 30),
      },
    );
    const hasData = days.some((d) => d.date >= curFrom && d.date <= curTo && d.spend > 0);
    const findingIds = new Set<string>([
      ...campaigns.map((c) => c.campaignId), ...adGroups.flatMap((g) => [g.adgroupId, g.campaignId]), ...days.flatMap((d) => [d.adgroupId, d.campaignId]),
    ]);
    findingIds.delete('');
    return {
      hasData,
      facts: {
        target: { target_cpa: s.tiktok_target_cpa, target_roas: s.target_roas },
        account_totals: built.accountTotals, account_totals_prev: built.accountTotalsPrev,
        campaigns_kpi: built.campaignsKpi, adgroups_kpi: built.adgroupsKpi, protected: built.protected,
      },
      findingIds,
      candidates: hasData ? built.candidates : [],
      protected: built.protected,
    };
  },

  stages: {
    analysis: { system: TIKTOK_ANALYSIS_SYSTEM, schemaName: TIKTOK_ANALYSIS_SCHEMA_NAME, jsonSchema: tiktokAnalysisJsonSchema as unknown as Record<string, unknown>, zod: tiktokAnalysisZod },
    optimization: { system: TIKTOK_OPTIMIZATION_SYSTEM, schemaName: TIKTOK_OPTIMIZATION_SCHEMA_NAME, jsonSchema: tiktokOptimizationJsonSchema as unknown as Record<string, unknown>, zod: tiktokOptimizationZod },
    manager: { system: TIKTOK_MANAGER_SYSTEM, schemaName: TIKTOK_MANAGER_SCHEMA_NAME, jsonSchema: tiktokManagerJsonSchema as unknown as Record<string, unknown>, zod: tiktokManagerZod },
    summary: { system: TIKTOK_SUMMARY_SYSTEM, schemaName: TIKTOK_SUMMARY_SCHEMA_NAME, jsonSchema: tiktokSummaryJsonSchema as unknown as Record<string, unknown>, zod: tiktokSummaryZod },
  },
  findingKey: 'target_id',
};

export function runAnalyzeTikTok(deps: AnalyzeDeps, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome> {
  return runAnalyze(deps, tiktokAdapter, args);
}
