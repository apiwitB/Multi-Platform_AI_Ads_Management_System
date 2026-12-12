// analyze.google: the Google adapter for the shared analyze pipeline (pipeline.ts).
// sync -> KPI -> candidates here; AI stages, validation and run lifecycle in runAnalyze.
// Docs: 03 §2, 05 §2, 06 §3-4. Does NOT import @ads/execute (only the execute job may).
import { withOrg } from '@ads/db';
import { fetchCampaignDaily, fetchKeywordPerf, fetchSearchTermPerf } from '@ads/clients';
import { upsertCampaignDaily } from '../sync/campaign-daily.js';
import { syncGoogleInsights } from '../sync/google-snapshot.js';
import {
  buildGoogleCandidates, kpiOf,
  googleAnalysisJsonSchema, googleAnalysisZod, GOOGLE_ANALYSIS_SCHEMA_NAME, GOOGLE_ANALYSIS_SYSTEM,
  googleManagerJsonSchema, googleManagerZod, GOOGLE_MANAGER_SCHEMA_NAME, GOOGLE_MANAGER_SYSTEM,
  googleOptimizationJsonSchema, googleOptimizationZod, GOOGLE_OPTIMIZATION_SCHEMA_NAME, GOOGLE_OPTIMIZATION_SYSTEM,
  googleSummaryJsonSchema, googleSummaryZod, GOOGLE_SUMMARY_SCHEMA_NAME, GOOGLE_SUMMARY_SYSTEM,
  type CampaignInfo, type Candidate, type DailyRow,
} from '@ads/engine';
import { runAnalyze, type AdapterDraft, type AnalyzeAdapter, type AnalyzeCtx, type AnalyzeDeps, type AnalyzeOutcome, type ApprovedPick } from './pipeline.js';

export type { AnalyzeDeps, AnalyzeOutcome } from './pipeline.js';

type CampaignDay = Awaited<ReturnType<typeof fetchCampaignDaily>>[number];
interface GoogleSynced {
  campRows: CampaignDay[];
  kwRows: Awaited<ReturnType<typeof fetchKeywordPerf>>;
  stRows: Awaited<ReturnType<typeof fetchSearchTermPerf>>;
}

/** KPI per campaign: current window vs previous window. */
function campaignsOf(ctx: AnalyzeCtx, campRows: CampaignDay[]): CampaignInfo[] {
  const { settings } = ctx;
  const { curFrom, curTo, prevFrom, prevTo } = ctx.window;
  const byCampaign = new Map<string, CampaignDay[]>();
  for (const r of campRows) byCampaign.set(r.campaignId, [...(byCampaign.get(r.campaignId) ?? []), r]);
  const toDaily = (rows: CampaignDay[]): DailyRow[] => rows.map((r) => ({ date: r.date, cost: r.cost, clicks: r.clicks, impressions: r.impressions, conversions: r.conversions, conversionsValue: r.conversionsValue }));
  return [...byCampaign.entries()].map(([id, rows]) => {
    const latest = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
    const cur = rows.filter((r) => r.date >= curFrom && r.date <= curTo);
    const prev = rows.filter((r) => r.date >= prevFrom && r.date <= prevTo);
    const current = kpiOf(toDaily(cur));
    return {
      campaignId: id, campaignName: latest.campaignName, channelType: latest.channelType, status: latest.status,
      budgetAmount: latest.budgetAmount, budgetResource: latest.budgetResource, budgetShared: latest.budgetShared,
      current, previous: kpiOf(toDaily(prev)),
      eligible: current.daysWithData >= settings.min_days && current.conversions >= settings.min_conversions && current.spend > 0,
    };
  });
}

/** Spread into the optimization/summary prompts; toDrafts reads campaign names from it. */
type GoogleFacts = { campaigns: CampaignInfo[] };

export const googleAdapter: AnalyzeAdapter<Candidate, GoogleSynced, GoogleFacts> = {
  platform: 'google',
  job: 'analyze.google',
  cycleDays: (s) => s.cycle_days,
  maxRevisions: (s) => s.google_manager_max_revisions,
  ready: (ctx) => (ctx.deps.google ? null : { code: 'google_not_configured', message: 'Google Ads credentials are not configured' }),

  // 1-2. Sync: campaign daily (D-16..D-1), keyword + search term (current window); store campaign daily (upsert).
  async sync(ctx) {
    const google = ctx.deps.google!;
    const customerId = ctx.account.externalId;
    const { curFrom, curTo, syncFrom, syncTo } = ctx.window;
    const campRows = await fetchCampaignDaily(google, customerId, syncFrom, syncTo);
    const kwRows = await fetchKeywordPerf(google, customerId, curFrom, curTo);
    const stRows = await fetchSearchTermPerf(google, customerId, curFrom, curTo);
    await withOrg(ctx.deps.db, ctx.orgId, (tx) => upsertCampaignDaily(tx, ctx.orgId, ctx.account.id, campRows));
    // Insight data for the web (/insights/performance: 7 / 30 / 90 days). Best-effort: it never fails the analyze.
    try {
      const n = await syncGoogleInsights(ctx.deps.db, google, ctx.orgId, ctx.account.id, customerId, ctx.now);
      console.log(JSON.stringify({ event: 'sync.snapshot', job: 'analyze.google', adAccountId: ctx.account.id, ...n }));
    } catch (err) {
      console.log(JSON.stringify({ event: 'sync.snapshot_failed', job: 'analyze.google', adAccountId: ctx.account.id, error: err instanceof Error ? err.message : String(err) }));
    }
    return { campRows, kwRows, stRows };
  },

  // 3-4. KPI per campaign, then candidates (pure rules).
  build(ctx, { campRows, kwRows, stRows }) {
    const { settings } = ctx;
    const campaigns = campaignsOf(ctx, campRows);
    const hasData = campaigns.some((c) => c.current.daysWithData > 0);
    const cands = hasData
      ? buildGoogleCandidates(
          campaigns,
          kwRows.map((k) => ({ ...k })),
          stRows,
          {
            targetRoas: settings.target_roas, maxChangePct: settings.max_budget_change_pct,
            kwMinClicks: settings.kw_min_clicks, kwMinCost: settings.kw_min_cost, stMinClicks: settings.st_min_clicks, stMinCost: settings.st_min_cost,
            maxNegatives: settings.max_negatives_per_proposal, maxPausesPerCampaign: settings.kw_max_pauses_per_campaign, brandTerms: settings.brand_terms,
          },
        )
      : [];
    return {
      hasData,
      facts: { campaigns },
      analysisFacts: {
        campaigns: campaigns.map((c) => ({ campaign_id: c.campaignId, name: c.campaignName, status: c.status, current: c.current, previous: c.previous })),
        candidates: cands.map((c) => ({ candidate_id: c.candidate_id, kind: c.kind, campaign_id: c.campaign_id, why: c.why, metrics: c.metrics })),
      },
      findingIds: new Set(campaigns.map((c) => c.campaignId)),
      candidates: cands,
      protected: [],
    };
  },

  stages: {
    analysis: { system: GOOGLE_ANALYSIS_SYSTEM, schemaName: GOOGLE_ANALYSIS_SCHEMA_NAME, jsonSchema: googleAnalysisJsonSchema as unknown as Record<string, unknown>, zod: googleAnalysisZod },
    optimization: { system: GOOGLE_OPTIMIZATION_SYSTEM, schemaName: GOOGLE_OPTIMIZATION_SCHEMA_NAME, jsonSchema: googleOptimizationJsonSchema as unknown as Record<string, unknown>, zod: googleOptimizationZod },
    manager: { system: GOOGLE_MANAGER_SYSTEM, schemaName: GOOGLE_MANAGER_SCHEMA_NAME, jsonSchema: googleManagerJsonSchema as unknown as Record<string, unknown>, zod: googleManagerZod },
    summary: { system: GOOGLE_SUMMARY_SYSTEM, schemaName: GOOGLE_SUMMARY_SCHEMA_NAME, jsonSchema: googleSummaryJsonSchema as unknown as Record<string, unknown>, zod: googleSummaryZod },
  },
  findingKey: 'campaign_id',

  // 6. Drafts. Negatives are grouped into one proposal per campaign, after the single-entity drafts.
  toDrafts(ctx, approved, built) {
    const { settings, orgId } = ctx;
    const accId = ctx.account.id;
    const customerId = ctx.account.externalId;
    const { campaigns } = built.facts;
    const expiresAt = new Date(ctx.now.getTime() + settings.proposal_ttl_hours * 3600_000);
    const negGroups = new Map<string, { campaign: CampaignInfo | undefined; items: Array<{ c: Extract<Candidate, { kind: 'add_negative_keywords' }>; reason: string; impact: string; risk: string; conf: number; managerReview: Record<string, unknown> }> }>();
    const drafts: AdapterDraft[] = [];

    for (const v of approved) {
      const c = v.candidate;
      if (c.kind === 'add_negative_keywords') {
        const g = negGroups.get(c.campaign_id) ?? { campaign: campaigns.find((x) => x.campaignId === c.campaign_id), items: [] };
        g.items.push({ c, reason: v.reason, impact: v.expectedImpact, risk: v.risk, conf: v.confidence, managerReview: v.managerReview });
        negGroups.set(c.campaign_id, g);
        continue;
      }
      drafts.push({ ...singleDraft(c, v, accId, customerId, expiresAt, orgId), managerReview: v.managerReview, errorLabel: c.candidate_id, candidateKeys: [c.candidate_id] });
    }
    for (const [campaignId, g] of negGroups) {
      const negatives = g.items.map((i) => ({ text: i.c.search_term, match_type: settings.negative_match_type }));
      drafts.push({
        orgId, adAccountId: accId, platform: 'google', source: 'ai', changeType: 'add_negative_keywords', entityLevel: 'campaign',
        entityExternalId: campaignId, entityKey: `neg-${campaignId}`, target: { customerId, campaignId },
        targetLabel: `คำเชิงลบ ${negatives.length} คำ · ${g.campaign?.campaignName ?? campaignId}`,
        before: {}, after: { negatives }, reason: g.items.map((i) => i.reason).join(' | '),
        evidence: g.items.map((i) => ({ label: 'คำค้น', value: `${i.c.search_term}: ${i.c.why}` })),
        confidence: Math.min(...g.items.map((i) => i.conf)), managerReview: { reviews: g.items.map((i) => i.managerReview) }, expiresAt,
        errorLabel: `neg-${campaignId}`, candidateKeys: g.items.map((i) => i.c.candidate_id),
      });
    }
    return drafts;
  },
};

export function runAnalyzeGoogle(deps: AnalyzeDeps, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome> {
  return runAnalyze(deps, googleAdapter, args);
}

function singleDraft(
  c: Exclude<Candidate, { kind: 'add_negative_keywords' }>,
  v: Pick<ApprovedPick<Candidate>, 'reason' | 'expectedImpact' | 'risk' | 'confidence'>,
  adAccountId: string,
  customerId: string,
  expiresAt: Date,
  orgId: string,
) {
  const common = { orgId, adAccountId, platform: 'google' as const, source: 'ai' as const, reason: v.reason, confidence: v.confidence, expiresAt, evidence: [{ label: 'คาดหวัง', value: v.expectedImpact }, { label: 'ความเสี่ยง', value: v.risk }] };
  if (c.kind === 'set_campaign_budget') {
    return {
      ...common, changeType: 'set_campaign_budget', entityLevel: 'campaign', entityExternalId: c.campaign_id, entityKey: `budget-${c.campaign_id}`,
      target: { customerId, campaignId: c.campaign_id, budgetResource: c.budget_resource }, targetLabel: `งบรายวัน "${c.campaign_name}"`,
      before: { amount: c.before_amount }, after: { amount: c.after_amount }, changePct: c.change_pct,
    };
  }
  return {
    ...common, changeType: 'pause_keyword', entityLevel: 'keyword', entityExternalId: c.criterion_id, entityKey: `kw-${c.ad_group_id}~${c.criterion_id}`,
    target: { customerId, campaignId: c.campaign_id, adGroupId: c.ad_group_id, criterionId: c.criterion_id },
    targetLabel: `คีย์เวิร์ด "${c.keyword_text}" [${c.match_type}] · ${c.ad_group_name}`,
    before: { status: 'ENABLED' }, after: { status: 'PAUSED' }, changePct: null,
  };
}
