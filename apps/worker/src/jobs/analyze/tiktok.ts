// analyze.tiktok: the TikTok adapter for the shared analyze pipeline (pipeline.ts).
// sync -> KPI -> candidates here; AI stages, validation and run lifecycle in runAnalyze.
// toDrafts: approved picks become proposals (ad-group budget, ad-group pause). Campaign-budget picks are logged and skipped (the writer cannot execute them yet).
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
import { replaceTikTokEntities } from '../sync/tiktok-entities.js';
import { bangkokDay } from '../shared/dates.js';
import { runAnalyze, type AdapterDraft, type AnalyzeAdapter, type AnalyzeDeps, type AnalyzeOutcome } from './pipeline.js';

export type { AnalyzeDeps, AnalyzeOutcome } from './pipeline.js';

export interface TikTokSynced {
  campaigns: TikTokCampaign[];
  adGroups: TikTokAdGroup[];
  days: TikTokAdGroupDay[];
}

/** Spread into the optimization/summary prompts; toDrafts reads each ad group's `modify_time` from it (the writer's EDITED_SINCE check). */
export type TikTokFacts = { adgroups: Array<{ adgroup_id: string; modify_time: string }> };

export const tiktokAdapter: AnalyzeAdapter<TikTokCandidate, TikTokSynced, TikTokFacts> = {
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
    await withOrg(ctx.deps.db, ctx.orgId, async (tx) => {
      await upsertTikTokDaily(tx, ctx.orgId, ctx.account.id, days, adGroups);
      await replaceTikTokEntities(tx, ctx.orgId, ctx.account.id, campaigns, adGroups);
    });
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
        adgroups: adGroups.map((g) => ({ adgroup_id: g.adgroupId, modify_time: g.modifyTime })),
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

  // 6. Drafts. One proposal per approved ad-group pick. Numbers come only from the candidate (iron rule 5).
  toDrafts(ctx, approved, built) {
    const { settings, orgId } = ctx;
    const accId = ctx.account.id;
    const expiresAt = new Date(ctx.now.getTime() + settings.proposal_ttl_hours * 3600_000);
    const modifyTimes = new Map(built.facts.adgroups.map((g) => [g.adgroup_id, g.modify_time]));
    const drafts: AdapterDraft[] = [];
    for (const v of approved) {
      const c = v.candidate;
      if (c.kind === 'tiktok_set_campaign_budget') {
        // The writer cannot execute campaign budgets yet, so no card. Not silent: the pipeline has no "skipped" slot for a pick
        // (its trace stays 'approved'), so record a structured log event instead.
        console.log(JSON.stringify({
          event: 'analyze.pick_skipped', job: 'analyze.tiktok', adAccountId: accId, candidateId: c.candidate_id, kind: c.kind,
          reason: 'campaign budget writes not supported yet',
        }));
        continue;
      }
      const modifyTime = modifyTimes.get(c.target_id);
      const seen = modifyTime ? { modify_time: modifyTime } : {};
      const common = {
        orgId, adAccountId: accId, platform: 'tiktok' as const, source: 'ai' as const, entityLevel: 'ad_group', entityExternalId: c.target_id,
        target: { campaignId: c.campaign_id, adgroupId: c.target_id }, targetLabel: `${c.campaign_name} / ${c.target_name}`,
        reason: v.reason, confidence: v.confidence, expiresAt, managerReview: v.managerReview,
        evidence: [...c.evidence, { label: 'คาดหวัง', value: v.expectedImpact }, { label: 'ความเสี่ยง', value: v.risk }],
        errorLabel: c.candidate_id, candidateKeys: [c.candidate_id],
      };
      if (c.kind === 'tiktok_set_adgroup_budget') {
        drafts.push({
          ...common, changeType: 'tiktok_set_adgroup_budget', entityKey: `tt-ag-${c.target_id}`,
          before: { budget: c.before_amount, ...seen }, after: { budget: c.proposed_amount }, changePct: c.change_pct,
        });
      } else {
        drafts.push({
          ...common, changeType: 'tiktok_pause_adgroup', entityKey: `tt-ag-${c.target_id}`,
          before: { status: 'ENABLE', ...seen }, after: { status: 'DISABLE' }, changePct: null,
        });
      }
    }
    return drafts;
  },
};

export function runAnalyzeTikTok(deps: AnalyzeDeps, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome> {
  return runAnalyze(deps, tiktokAdapter, args);
}
