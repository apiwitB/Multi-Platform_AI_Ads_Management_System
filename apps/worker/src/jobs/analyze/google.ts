// analyze.google: sync -> KPI -> candidates -> AI optimization -> validate -> drafts (-> cards via outbox).
// Docs: 03 §2, 05 §2, 06 §3-4. Does NOT import @ads/execute (only the execute job may).
import { and, eq, gte, sql } from 'drizzle-orm';
import { adAccounts, analysisRuns, aiCalls, candidates as candidatesTable, createProposalDraft, dailyMetrics, describeDraftError, loadOrgSettings, outbox, withOrg, type AppDb } from '@ads/db';
import type { GoogleAdsClient } from '@ads/clients';
import { fetchCampaignDaily, fetchKeywordPerf, fetchSearchTermPerf } from '@ads/clients';
import {
  buildGoogleCandidates, estimateAiCostUsd, kpiOf, runStage, validatePicks,
  googleAnalysisJsonSchema, googleAnalysisZod, GOOGLE_ANALYSIS_SCHEMA_NAME, GOOGLE_ANALYSIS_SYSTEM,
  googleManagerJsonSchema, googleManagerZod, GOOGLE_MANAGER_SCHEMA_NAME, GOOGLE_MANAGER_SYSTEM,
  googleOptimizationJsonSchema, googleOptimizationZod, GOOGLE_OPTIMIZATION_SCHEMA_NAME, GOOGLE_OPTIMIZATION_SYSTEM,
  googleSummaryJsonSchema, googleSummaryZod, GOOGLE_SUMMARY_SCHEMA_NAME, GOOGLE_SUMMARY_SYSTEM,
  type CampaignInfo, type Candidate, type DailyRow, type ZodType,
} from '@ads/engine';
import { createHash } from 'node:crypto';
import type { OrgSettings } from '@ads/config';

export interface AnalyzeDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  openai: { apiKey: string; model?: string; baseUrl?: string; fetchImpl?: typeof fetch } | null;
  aiDailyBudgetUsd?: number;
  now?: () => Date;
}

async function callAi<T>(
  deps: AnalyzeDeps,
  args: { orgId: string; runId: string; settings: OrgSettings; stage: string; model: string; system: string; user: string; schemaName: string; jsonSchema: Record<string, unknown>; zod: ZodType<T> },
) {
  const model = args.stage === 'optimization' && deps.openai?.model ? deps.openai.model : args.model;
  const cost = estimateAiCostUsd(model, 0, 0);
  const today = new Date(`${bangkokDay(0, deps.now?.() ?? new Date())}T00:00:00+07:00`);
  const spentRows = await withOrg(deps.db, args.orgId, (tx) => tx
    .select({ spent: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
    .from(aiCalls)
    .where(gte(aiCalls.createdAt, today)));
  const spent = Number(spentRows[0]?.spent ?? 0);
  const pricingKnown = cost !== null;
  const budget = Math.min(args.settings.ai_daily_budget_usd, deps.aiDailyBudgetUsd ?? Number.POSITIVE_INFINITY);
  const overBudget = spent >= budget;
  const result = !deps.openai || !pricingKnown || overBudget
    ? { ok: false as const, error: !deps.openai ? 'OPENAI_API_KEY is not configured' : !pricingKnown ? 'AI model has no configured price' : 'AI_BUDGET_EXCEEDED', attempts: 0, usage: { inputTokens: 0, outputTokens: 0 } }
    : await runStage({
        stage: args.stage, model, system: args.system, user: args.user, schemaName: args.schemaName, jsonSchema: args.jsonSchema, zod: args.zod,
        apiKey: deps.openai.apiKey, ...(deps.openai.baseUrl ? { baseUrl: deps.openai.baseUrl } : {}), ...(deps.openai.fetchImpl ? { fetchImpl: deps.openai.fetchImpl } : {}),
      });
  const costUsd = estimateAiCostUsd(model, result.usage.inputTokens, result.usage.outputTokens);
  await withOrg(deps.db, args.orgId, (tx) => tx.insert(aiCalls).values({
    orgId: args.orgId, runId: args.runId, stage: args.stage, model,
    promptHash: createHash('sha256').update(args.system + args.user).digest('hex'),
    attempts: result.attempts, schemaOk: result.ok, error: result.ok ? null : result.error,
    inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
    costUsd: costUsd === null ? null : costUsd.toFixed(6),
  }));
  return result;
}

export type AnalyzeOutcome = { runId: string; status: 'completed' | 'skipped' | 'failed'; detail: string; proposals: number };

/** YYYY-MM-DD in Asia/Bangkok, offset in days from today (negative = past). */
export function bangkokDay(offset: number, now: Date = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function summarizeRun(
  deps: AnalyzeDeps,
  orgId: string,
  runId: string,
  settings: OrgSettings,
  input: { analysis: { summary: string; findings: unknown[] }; campaigns: CampaignInfo[]; candidates: Candidate[]; proposals: number },
): Promise<string> {
  const result = await callAi(deps, {
    orgId, runId, settings, stage: 'summary', model: settings.ai_models.summary,
    system: GOOGLE_SUMMARY_SYSTEM, user: JSON.stringify(input), schemaName: GOOGLE_SUMMARY_SCHEMA_NAME,
    jsonSchema: googleSummaryJsonSchema as unknown as Record<string, unknown>, zod: googleSummaryZod,
  });
  const summary = result.ok
    ? result.data.summary
    : `${input.analysis.summary} พบ ${input.candidates.length} candidates และสร้างข้อเสนอ ${input.proposals} รายการ`;
  await withOrg(deps.db, orgId, async (tx) => {
    await tx.insert(outbox).values({ orgId, kind: 'message', payload: { text: summary } });
  });
  return summary;
}

export async function runAnalyzeGoogle(deps: AnalyzeDeps, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome> {
  const now = deps.now?.() ?? new Date();
  const curFrom = bangkokDay(-9, now), curTo = bangkokDay(-3, now);
  const prevFrom = bangkokDay(-16, now), prevTo = bangkokDay(-10, now);
  const syncFrom = prevFrom, syncTo = bangkokDay(-1, now);
  const log = (event: string, extra: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ event, job: 'analyze.google', adAccountId: args.adAccountId, ...extra }));

  const [acc] = await deps.db.select().from(adAccounts).where(and(eq(adAccounts.id, args.adAccountId), eq(adAccounts.orgId, args.orgId)));
  if (!acc || acc.platform !== 'google' || !acc.enabled) throw new Error('account is not an enabled Google account');

  const run = await withOrg(deps.db, args.orgId, async (tx) => {
    const [r] = await tx
      .insert(analysisRuns)
      .values({ orgId: args.orgId, adAccountId: acc.id, platform: 'google', trigger: args.trigger, windowFrom: curFrom, windowTo: curTo })
      .returning();
    return r!;
  });
  const finish = async (status: 'completed' | 'skipped' | 'failed', patch: Partial<typeof analysisRuns.$inferInsert>) => {
    const [cost] = await withOrg(deps.db, args.orgId, (tx) => tx
      .select({ total: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
      .from(aiCalls)
      .where(eq(aiCalls.runId, run.id)));
    return withOrg(deps.db, args.orgId, (tx) => tx.update(analysisRuns)
      .set({ status, finishedAt: sql`now()`, aiCostUsd: cost?.total ?? '0', ...patch })
      .where(eq(analysisRuns.id, run.id)));
  };

  // Cycle gate: one analysis per cycle_days unless forced (docs/design/03 §3).
  const settings = await loadOrgSettings(deps.db, args.orgId);
  if (args.trigger !== 'force') {
    const recent = await withOrg(deps.db, args.orgId, (tx) =>
      tx
        .select({ id: analysisRuns.id })
        .from(analysisRuns)
        .where(and(eq(analysisRuns.adAccountId, acc.id), eq(analysisRuns.status, 'completed'), gte(analysisRuns.startedAt, sql`now() - make_interval(days => ${settings.cycle_days - 1})`)))
        .limit(1),
    );
    if (recent.length > 0 && args.trigger === 'schedule') {
      await finish('skipped', { skipReason: 'not_due' });
      return { runId: run.id, status: 'skipped', detail: 'not_due', proposals: 0 };
    }
  }

  if (!deps.google) {
    await finish('failed', { error: 'Google Ads credentials are not configured' });
    return { runId: run.id, status: 'failed', detail: 'google_not_configured', proposals: 0 };
  }
  const customerId = acc.externalId;

  // 1. Sync: campaign daily (D-16..D-1), keyword + search term (current window).
  let campRows, kwRows, stRows;
  try {
    campRows = await fetchCampaignDaily(deps.google, customerId, syncFrom, syncTo);
    kwRows = await fetchKeywordPerf(deps.google, customerId, curFrom, curTo);
    stRows = await fetchSearchTermPerf(deps.google, customerId, curFrom, curTo);
  } catch (err) {
    await finish('failed', { error: `sync failed: ${String(err)}`.slice(0, 500) });
    return { runId: run.id, status: 'failed', detail: 'sync_failed', proposals: 0 };
  }

  // 2. Store campaign daily metrics (upsert).
  await withOrg(deps.db, args.orgId, async (tx) => {
    for (const r of campRows) {
      await tx
        .insert(dailyMetrics)
        .values({
          orgId: args.orgId, adAccountId: acc.id, platform: 'google', entityExternalId: r.campaignId, entityName: r.campaignName, date: r.date,
          cost: r.cost.toFixed(2), clicks: r.clicks, impressions: r.impressions, conversions: r.conversions.toFixed(2), conversionsValue: r.conversionsValue.toFixed(2),
          budgetAmount: r.budgetAmount.toFixed(2), budgetResource: r.budgetResource, budgetShared: r.budgetShared, channelType: r.channelType, status: r.status,
        })
        .onConflictDoUpdate({
          target: [dailyMetrics.orgId, dailyMetrics.adAccountId, dailyMetrics.entityExternalId, dailyMetrics.date],
          set: { cost: r.cost.toFixed(2), clicks: r.clicks, impressions: r.impressions, conversions: r.conversions.toFixed(2), conversionsValue: r.conversionsValue.toFixed(2), budgetAmount: r.budgetAmount.toFixed(2), status: r.status, syncedAt: sql`now()` },
        });
    }
  });

  // 3. KPI per campaign.
  const byCampaign = new Map<string, typeof campRows>();
  for (const r of campRows) byCampaign.set(r.campaignId, [...(byCampaign.get(r.campaignId) ?? []), r]);
  const toDaily = (rows: typeof campRows): DailyRow[] => rows.map((r) => ({ date: r.date, cost: r.cost, clicks: r.clicks, impressions: r.impressions, conversions: r.conversions, conversionsValue: r.conversionsValue }));
  const campaigns: CampaignInfo[] = [...byCampaign.entries()].map(([id, rows]) => {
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
  if (!campaigns.some((c) => c.current.daysWithData > 0)) {
    await finish('skipped', { skipReason: 'not_enough_data' });
    return { runId: run.id, status: 'skipped', detail: 'not_enough_data', proposals: 0 };
  }

  // 4. Candidates (pure rules).
  const cands = buildGoogleCandidates(
    campaigns,
    kwRows.map((k) => ({ ...k })),
    stRows,
    {
      targetRoas: settings.target_roas, maxChangePct: settings.max_budget_change_pct,
      kwMinClicks: settings.kw_min_clicks, kwMinCost: settings.kw_min_cost, stMinClicks: settings.st_min_clicks, stMinCost: settings.st_min_cost,
      maxNegatives: settings.max_negatives_per_proposal, maxPausesPerCampaign: settings.kw_max_pauses_per_campaign, brandTerms: settings.brand_terms,
    },
  );
  const analysisText = JSON.stringify({
    window: { from: curFrom, to: curTo, previous_from: prevFrom, previous_to: prevTo },
    campaigns: campaigns.map((c) => ({ campaign_id: c.campaignId, name: c.campaignName, status: c.status, current: c.current, previous: c.previous })),
    candidates: cands.map((c) => ({ candidate_id: c.candidate_id, kind: c.kind, campaign_id: c.campaign_id, why: c.why, metrics: c.metrics })),
  });
  const analysisResult = await callAi(deps, {
    orgId: args.orgId, runId: run.id, settings, stage: 'analysis', model: settings.ai_models.analysis,
    system: GOOGLE_ANALYSIS_SYSTEM, user: analysisText, schemaName: GOOGLE_ANALYSIS_SCHEMA_NAME,
    jsonSchema: googleAnalysisJsonSchema as unknown as Record<string, unknown>, zod: googleAnalysisZod,
  });
  if (!analysisResult.ok) {
    await finish('failed', { candidatesCount: cands.length, error: `AI analysis failed: ${analysisResult.error}`.slice(0, 500) });
    return { runId: run.id, status: 'failed', detail: 'analysis_failed', proposals: 0 };
  }
  const campaignIds = new Set(campaigns.map((c) => c.campaignId));
  const analysis = { ...analysisResult.data, findings: analysisResult.data.findings.filter((f) => campaignIds.has(f.campaign_id)) };
  await withOrg(deps.db, args.orgId, async (tx) => {
    for (const c of cands) await tx.insert(candidatesTable).values({ orgId: args.orgId, runId: run.id, candidateKey: c.candidate_id, kind: c.kind, numbers: c as unknown as Record<string, unknown>, why: c.why });
  });
  if (cands.length === 0) {
    const summary = await summarizeRun(deps, args.orgId, run.id, settings, { analysis, campaigns, candidates: [], proposals: 0 });
    await finish('completed', { candidatesCount: 0, skipReason: 'no_candidates', summary, findings: analysis.findings });
    return { runId: run.id, status: 'completed', detail: 'no_candidates', proposals: 0 };
  }

  // 5. Analysis -> Optimization -> Manager. The model may only select code-built candidates.
  let optimizationInput: Array<{ candidate_id: string; reason: string; expected_impact: string; risk: string; confidence: number }> = [];
  let rejectedCount = 0;
  let approved: Array<{ candidate: Candidate; reason: string; expectedImpact: string; risk: string; confidence: number; managerReview: Record<string, unknown> }> = [];
  let revisionNotes = '';
  for (let revision = 0; revision <= settings.google_manager_max_revisions; revision++) {
    const optimizationText = JSON.stringify({ analysis, campaigns, candidates: cands, revision_notes: revisionNotes });
    const optimized = await callAi(deps, {
      orgId: args.orgId, runId: run.id, settings, stage: 'optimization', model: settings.ai_models.optimization,
      system: GOOGLE_OPTIMIZATION_SYSTEM, user: optimizationText, schemaName: GOOGLE_OPTIMIZATION_SCHEMA_NAME,
      jsonSchema: googleOptimizationJsonSchema as unknown as Record<string, unknown>, zod: googleOptimizationZod,
    });
    if (!optimized.ok) {
      await finish('failed', { candidatesCount: cands.length, findings: analysis.findings, error: `AI optimization failed: ${optimized.error}`.slice(0, 500) });
      return { runId: run.id, status: 'failed', detail: 'ai_failed', proposals: 0 };
    }
    optimizationInput = optimized.data.proposals;
    const validated = validatePicks(optimizationInput, cands);
    rejectedCount += validated.rejected.length;
    if (validated.valid.length === 0) break;

    const managerText = JSON.stringify({ analysis, proposals: validated.valid.map((p) => ({ ...p, candidate: p.candidate })) });
    const manager = await callAi(deps, {
      orgId: args.orgId, runId: run.id, settings, stage: 'manager', model: settings.ai_models.manager,
      system: GOOGLE_MANAGER_SYSTEM, user: managerText, schemaName: GOOGLE_MANAGER_SCHEMA_NAME,
      jsonSchema: googleManagerJsonSchema as unknown as Record<string, unknown>, zod: googleManagerZod,
    });
    if (!manager.ok) {
      await finish('failed', { candidatesCount: cands.length, picksRejected: rejectedCount, findings: analysis.findings, error: `AI manager failed: ${manager.error}`.slice(0, 500) });
      return { runId: run.id, status: 'failed', detail: 'manager_failed', proposals: 0 };
    }
    const reviewCounts = new Map<string, number>();
    for (const review of manager.data.reviews) reviewCounts.set(review.candidate_id, (reviewCounts.get(review.candidate_id) ?? 0) + 1);
    const byId = new Map(manager.data.reviews.filter((r) => reviewCounts.get(r.candidate_id) === 1).map((r) => [r.candidate_id, r]));
    const revise = validated.valid.filter((p) => byId.get(p.candidate.candidate_id)?.verdict === 'revise');
    approved = validated.valid.flatMap((p) => {
      const review = byId.get(p.candidate.candidate_id);
      if (!review || review.verdict !== 'approve') return [];
      return [{ ...p, confidence: Math.min(p.confidence, review.confidence), managerReview: { verdict: review.verdict, confidence: review.confidence, why: review.why } }];
    });
    rejectedCount += validated.valid.length - approved.length;
    if (!revise.length || revision >= settings.google_manager_max_revisions) break;
    revisionNotes = revise.map((p) => `${p.candidate.candidate_id}: ${byId.get(p.candidate.candidate_id)?.revision_notes ?? ''}`).join('\n');
  }

  // 6. Validate picks, then create drafts. Negatives are grouped into one proposal per campaign.
  const expiresAt = new Date((deps.now?.() ?? new Date()).getTime() + settings.proposal_ttl_hours * 3600_000);
  const negGroups = new Map<string, { campaign: CampaignInfo | undefined; items: Array<{ c: Extract<Candidate, { kind: 'add_negative_keywords' }>; reason: string; impact: string; risk: string; conf: number; managerReview: Record<string, unknown> }> }>();
  let created = 0;
  const errors: string[] = [];

  for (const v of approved) {
    const c = v.candidate;
    if (c.kind === 'add_negative_keywords') {
      const g = negGroups.get(c.campaign_id) ?? { campaign: campaigns.find((x) => x.campaignId === c.campaign_id), items: [] };
      g.items.push({ c, reason: v.reason, impact: v.expectedImpact, risk: v.risk, conf: v.confidence, managerReview: v.managerReview });
      negGroups.set(c.campaign_id, g);
      continue;
    }
    const draft = { ...singleDraft(c, v, acc.id, customerId, expiresAt, args.orgId), managerReview: v.managerReview };
    try {
      await createProposalDraft(deps.db, draft);
      created++;
    } catch (err) {
      errors.push(`${c.candidate_id}: ${describeDraftError(err)}`);
    }
  }
  for (const [campaignId, g] of negGroups) {
    const negatives = g.items.map((i) => ({ text: i.c.search_term, match_type: settings.negative_match_type }));
    try {
      await createProposalDraft(deps.db, {
        orgId: args.orgId, adAccountId: acc.id, platform: 'google', source: 'ai', changeType: 'add_negative_keywords', entityLevel: 'campaign',
        entityExternalId: campaignId, entityKey: `neg-${campaignId}`, target: { customerId, campaignId },
        targetLabel: `คำเชิงลบ ${negatives.length} คำ · ${g.campaign?.campaignName ?? campaignId}`,
        before: {}, after: { negatives }, reason: g.items.map((i) => i.reason).join(' | '),
        evidence: g.items.map((i) => ({ label: 'คำค้น', value: `${i.c.search_term}: ${i.c.why}` })),
        confidence: Math.min(...g.items.map((i) => i.conf)), managerReview: { reviews: g.items.map((i) => i.managerReview) }, expiresAt,
      });
      created++;
    } catch (err) {
      errors.push(`neg-${campaignId}: ${describeDraftError(err)}`);
    }
  }

  const summary = await summarizeRun(deps, args.orgId, run.id, settings, { analysis, campaigns, candidates: cands, proposals: created });
  await finish('completed', { candidatesCount: cands.length, proposalsCreated: created, picksRejected: rejectedCount, summary, findings: analysis.findings, error: errors.length ? errors.join('; ').slice(0, 500) : null });
  log('analyze.done', { candidates: cands.length, proposals: created, rejected: rejectedCount, errors: errors.length });
  return { runId: run.id, status: 'completed', detail: 'ok', proposals: created };
}

function singleDraft(
  c: Exclude<Candidate, { kind: 'add_negative_keywords' }>,
  v: { reason: string; expectedImpact: string; risk: string; confidence: number },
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

