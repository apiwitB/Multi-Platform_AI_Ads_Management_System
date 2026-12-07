// analyze.google: sync -> KPI -> candidates -> AI optimization -> validate -> drafts (-> cards via outbox).
// Docs: 03 §2, 05 §2, 06 §3-4. Does NOT import @ads/execute (only the execute job may).
import { and, eq, gte, sql } from 'drizzle-orm';
import { adAccounts, analysisRuns, aiCalls, candidates as candidatesTable, createProposalDraft, dailyMetrics, loadOrgSettings, withOrg, type AppDb } from '@ads/db';
import type { GoogleAdsClient } from '@ads/clients';
import { fetchCampaignDaily, fetchKeywordPerf, fetchSearchTermPerf } from '@ads/clients';
import {
  buildGoogleCandidates, kpiOf, runStage, validatePicks, googleOptimizationJsonSchema, googleOptimizationZod,
  GOOGLE_OPTIMIZATION_SCHEMA_NAME, GOOGLE_OPTIMIZATION_SYSTEM, type CampaignInfo, type Candidate, type DailyRow,
} from '@ads/engine';
import { createHash } from 'node:crypto';

export interface AnalyzeDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  openai: { apiKey: string; model: string; baseUrl?: string; fetchImpl?: typeof fetch } | null;
  now?: () => Date;
}

export type AnalyzeOutcome = { runId: string; status: 'completed' | 'skipped' | 'failed'; detail: string; proposals: number };

/** YYYY-MM-DD in Asia/Bangkok, offset in days from today (negative = past). */
export function bangkokDay(offset: number, now: Date = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export async function runAnalyzeGoogle(deps: AnalyzeDeps, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome> {
  const now = deps.now?.() ?? new Date();
  const curFrom = bangkokDay(-9, now), curTo = bangkokDay(-3, now);
  const prevFrom = bangkokDay(-16, now), prevTo = bangkokDay(-10, now);
  const syncFrom = prevFrom, syncTo = bangkokDay(-1, now);
  const log = (event: string, extra: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ event, job: 'analyze.google', adAccountId: args.adAccountId, ...extra }));

  const [acc] = await deps.db.select().from(adAccounts).where(eq(adAccounts.id, args.adAccountId));
  if (!acc || acc.platform !== 'google' || !acc.enabled) throw new Error('account is not an enabled Google account');

  const run = await withOrg(deps.db, args.orgId, async (tx) => {
    const [r] = await tx
      .insert(analysisRuns)
      .values({ orgId: args.orgId, adAccountId: acc.id, platform: 'google', trigger: args.trigger, windowFrom: curFrom, windowTo: curTo })
      .returning();
    return r!;
  });
  const finish = (status: 'completed' | 'skipped' | 'failed', patch: Partial<typeof analysisRuns.$inferInsert>) =>
    withOrg(deps.db, args.orgId, (tx) => tx.update(analysisRuns).set({ status, finishedAt: sql`now()`, ...patch }).where(eq(analysisRuns.id, run.id)));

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
  await withOrg(deps.db, args.orgId, async (tx) => {
    for (const c of cands) await tx.insert(candidatesTable).values({ orgId: args.orgId, runId: run.id, candidateKey: c.candidate_id, kind: c.kind, numbers: c as unknown as Record<string, unknown>, why: c.why });
  });
  if (cands.length === 0) {
    await finish('completed', { candidatesCount: 0, skipReason: 'no_candidates' });
    return { runId: run.id, status: 'completed', detail: 'no_candidates', proposals: 0 };
  }

  // 5. AI optimization: picks candidate_ids only.
  if (!deps.openai) {
    await finish('failed', { candidatesCount: cands.length, error: 'OPENAI_API_KEY is not configured' });
    return { runId: run.id, status: 'failed', detail: 'openai_not_configured', proposals: 0 };
  }
  const userText = JSON.stringify({
    campaigns: campaigns.map((c) => ({ campaign_id: c.campaignId, name: c.campaignName, status: c.status, budget: c.budgetAmount, budget_eligible: c.eligible, current: c.current, previous_7_days: c.previous })),
    candidates: cands,
  });
  const ai = await runStage({
    stage: 'optimization', model: deps.openai.model, system: GOOGLE_OPTIMIZATION_SYSTEM, user: userText,
    schemaName: GOOGLE_OPTIMIZATION_SCHEMA_NAME, jsonSchema: googleOptimizationJsonSchema as unknown as Record<string, unknown>,
    zod: googleOptimizationZod, apiKey: deps.openai.apiKey, ...(deps.openai.baseUrl ? { baseUrl: deps.openai.baseUrl } : {}), ...(deps.openai.fetchImpl ? { fetchImpl: deps.openai.fetchImpl } : {}),
  });
  await withOrg(deps.db, args.orgId, (tx) =>
    tx.insert(aiCalls).values({
      orgId: args.orgId, runId: run.id, stage: 'optimization', model: deps.openai!.model,
      promptHash: createHash('sha256').update(GOOGLE_OPTIMIZATION_SYSTEM + userText.slice(0, 0)).digest('hex'),
      attempts: ai.attempts, schemaOk: ai.ok, error: ai.ok ? null : ai.error, inputTokens: ai.usage.inputTokens, outputTokens: ai.usage.outputTokens,
    }),
  );
  if (!ai.ok) {
    await finish('failed', { candidatesCount: cands.length, error: `AI optimization failed: ${ai.error}`.slice(0, 500) });
    return { runId: run.id, status: 'failed', detail: 'ai_failed', proposals: 0 };
  }

  // 6. Validate picks, then create drafts. Negatives are grouped into one proposal per campaign.
  const { valid, rejected } = validatePicks(ai.data.proposals, cands);
  const expiresAt = new Date((deps.now?.() ?? new Date()).getTime() + settings.proposal_ttl_hours * 3600_000);
  const negGroups = new Map<string, { campaign: CampaignInfo | undefined; items: Array<{ c: Extract<Candidate, { kind: 'add_negative_keywords' }>; reason: string; impact: string; risk: string; conf: number }> }>();
  let created = 0;
  const errors: string[] = [];

  for (const v of valid) {
    const c = v.candidate;
    if (c.kind === 'add_negative_keywords') {
      const g = negGroups.get(c.campaign_id) ?? { campaign: campaigns.find((x) => x.campaignId === c.campaign_id), items: [] };
      g.items.push({ c, reason: v.reason, impact: v.expectedImpact, risk: v.risk, conf: v.confidence });
      negGroups.set(c.campaign_id, g);
      continue;
    }
    const draft = singleDraft(c, v, acc.id, customerId, expiresAt, args.orgId);
    try {
      await createProposalDraft(deps.db, draft);
      created++;
    } catch (err) {
      errors.push(`${c.candidate_id}: ${String(err).slice(0, 120)}`);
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
        confidence: Math.min(...g.items.map((i) => i.conf)), expiresAt,
      });
      created++;
    } catch (err) {
      errors.push(`neg-${campaignId}: ${String(err).slice(0, 120)}`);
    }
  }

  await finish('completed', { candidatesCount: cands.length, proposalsCreated: created, picksRejected: rejected.length, error: errors.length ? errors.join('; ').slice(0, 500) : null });
  log('analyze.done', { candidates: cands.length, proposals: created, rejected: rejected.length, errors: errors.length });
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

