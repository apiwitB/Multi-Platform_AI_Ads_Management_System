// Shared analyze pipeline: run lifecycle, cycle gate, AI stages, pick validation, drafts, summary.
// Platform specifics (sync, KPI, candidates, prompts, drafts) live in an AnalyzeAdapter (google.ts, later tiktok.ts).
// Docs: 03 §2, 05 §2, 06 §3-4, spec 2026-12-11-tiktok-analyze §1. Does NOT import @ads/execute (only the execute job may).
import { and, eq, gte, sql } from 'drizzle-orm';
import { adAccounts, analysisRuns, aiCalls, candidates as candidatesTable, createProposalDraft, describeDraftError, loadOrgSettings, outbox, withOrg, type AppDb, type DraftInput } from '@ads/db';
import type { GoogleAdsClient, TikTokClient } from '@ads/clients';
import {
  estimateAiCostUsd, runStage, validatePicks,
  type GoogleManagerOutput, type GoogleOptimizationOutput, type ProtectedItem, type ZodType,
} from '@ads/engine';
import { createHash } from 'node:crypto';
import type { OrgSettings } from '@ads/config';
import { withCallLog } from '../shared/call-log.js';
import { bangkokDay } from '../shared/dates.js';
import { aiOutputForStorage } from './ai-output.js';
import { emptyTrace, markDraftFailed, markProposal, mergeDropped, roundTrace, type Trace } from './trace.js';

export type { ProtectedItem };

export interface AnalyzeDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  tiktok?: TikTokClient | null;
  /** Only used to build the url recorded in platform_calls (step 'sync'); falls back to `tiktok:<path>`. */
  tiktokBaseUrl?: string;
  tiktokVersion?: string;
  openai: { apiKey: string; model?: string; baseUrl?: string; fetchImpl?: typeof fetch; freeModels?: string[] } | null;
  aiDailyBudgetUsd?: number;
  appMode?: 'demo' | 'production';
  now?: () => Date;
}

export type AnalyzeOutcome = { runId: string; status: 'completed' | 'skipped' | 'failed'; detail: string; proposals: number };

export interface StageDef<T> { system: string; schemaName: string; jsonSchema: Record<string, unknown>; zod: ZodType<T> }
export interface Window { curFrom: string; curTo: string; prevFrom: string; prevTo: string; syncFrom: string; syncTo: string }
export interface AnalyzeCtx {
  deps: AnalyzeDeps; orgId: string; account: typeof adAccounts.$inferSelect; settings: OrgSettings; window: Window; runId: string;
  /** The run's single clock read (the window is built from it). Adapters use this, never `deps.now` again. */
  now: Date;
}

/** Fixed line added to the chat summary of a run that creates no cards because the platform has no writer yet (spec §1). */
export const PROPOSALS_DISABLED_LINE = 'ยังไม่สร้างการ์ด (TikTok ยังไม่เปิดให้แก้)';

export interface Built<C, F extends Record<string, unknown> = Record<string, unknown>> {
  hasData: boolean;
  /** Spread into the optimization and summary prompts, between `analysis` and `candidates` (Google: `{ campaigns }`). Also handed to `toDrafts` via `built`. */
  facts: F;
  /**
   * Analysis-stage prompt body after `window`. Optional: when absent the pipeline sends `{ ...facts, candidates }`.
   * Google sets it because its analysis prompt uses slimmer campaign/candidate views than the later stages.
   */
  analysisFacts?: Record<string, unknown>;
  findingIds: Set<string>;
  candidates: C[];
  protected: ProtectedItem[];
}

export type Pick = GoogleOptimizationOutput['proposals'][number];
export type Review = GoogleManagerOutput['reviews'][number];

export interface ApprovedPick<C> { candidate: C; reason: string; expectedImpact: string; risk: string; confidence: number; managerReview: Record<string, unknown> }

/**
 * A draft plus an optional label used in the run's error text when the insert fails (defaults to `entityKey`),
 * and the candidate ids it covers (for the decision trace). The pipeline strips both before `createProposalDraft`.
 */
export type AdapterDraft = DraftInput & { errorLabel?: string; candidateKeys?: string[] };

export interface AnalyzeAdapter<C extends { candidate_id: string; kind: string; why: string }, S, F extends Record<string, unknown> = Record<string, unknown>> {
  platform: 'google' | 'tiktok';
  job: string;
  cycleDays(s: OrgSettings): number;
  maxRevisions(s: OrgSettings): number;
  /** null = ready; otherwise `code` is the outcome detail and `message` the run's error text (e.g. missing credentials). */
  ready(ctx: AnalyzeCtx): { code: string; message: string } | null;
  /** Fetch + store daily metrics. A throw ends the run as `sync_failed`. */
  sync(ctx: AnalyzeCtx): Promise<S>;
  /** Pure after sync: KPI, candidates, protected items. */
  build(ctx: AnalyzeCtx, synced: S): Built<C, F>;
  stages: {
    analysis: StageDef<{ summary: string; findings: Array<Record<string, unknown>> }>;
    optimization: StageDef<{ proposals: Pick[] }>;
    manager: StageDef<{ reviews: Review[] }>;
    summary: StageDef<{ summary: string }>;
  };
  /** Field of an analysis finding that must be in `Built.findingIds` ('campaign_id' for Google, 'target_id' for TikTok). */
  findingKey: string;
  /** Absent = stop before proposals (run completes with skipReason 'proposals_disabled'). */
  toDrafts?(ctx: AnalyzeCtx, approved: ApprovedPick<C>[], built: Built<C, F>): AdapterDraft[];
}

async function callAi<T>(
  deps: AnalyzeDeps,
  args: { orgId: string; runId: string; settings: OrgSettings; stage: string; model: string; user: string; def: StageDef<T> },
) {
  const { system, schemaName, jsonSchema, zod } = args.def;
  const model = args.stage === 'optimization' && deps.openai?.model ? deps.openai.model : args.model;
  const cost = estimateAiCostUsd(model, 0, 0, deps.openai?.freeModels);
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
        stage: args.stage, model, system, user: args.user, schemaName, jsonSchema, zod,
        apiKey: deps.openai.apiKey, ...(deps.openai.baseUrl ? { baseUrl: deps.openai.baseUrl } : {}), ...(deps.openai.fetchImpl ? { fetchImpl: deps.openai.fetchImpl } : {}),
      });
  const costUsd = estimateAiCostUsd(model, result.usage.inputTokens, result.usage.outputTokens, deps.openai?.freeModels);
  await withOrg(deps.db, args.orgId, (tx) => tx.insert(aiCalls).values({
    orgId: args.orgId, runId: args.runId, stage: args.stage, model,
    promptHash: createHash('sha256').update(system + args.user).digest('hex'),
    attempts: result.attempts, schemaOk: result.ok, error: result.ok ? null : result.error,
    inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
    costUsd: costUsd === null ? null : costUsd.toFixed(6),
    output: aiOutputForStorage(result),
  }));
  return result;
}

/** One update per candidate with its decision trace. Called before every `finish` once candidates exist. Best-effort: a failure is logged and never blocks `finish`. */
async function writeTrace(ctx: AnalyzeCtx, trace: Trace, log: (event: string, extra?: Record<string, unknown>) => void): Promise<void> {
  try {
    await withOrg(ctx.deps.db, ctx.orgId, async (tx) => {
      for (const [candidateKey, entry] of trace.entries) {
        await tx.update(candidatesTable).set(entry).where(and(eq(candidatesTable.runId, ctx.runId), eq(candidatesTable.candidateKey, candidateKey)));
      }
    });
  } catch (err) {
    log('analyze.trace_failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

async function summarizeRun(
  ctx: AnalyzeCtx,
  def: StageDef<{ summary: string }>,
  input: { analysis: { summary: string; findings: unknown[] }; candidates: unknown[]; proposals: number } & Record<string, unknown>,
): Promise<string> {
  const { deps, orgId, runId, settings } = ctx;
  const result = await callAi(deps, { orgId, runId, settings, stage: 'summary', model: settings.ai_models.summary, user: JSON.stringify(input), def });
  let summary = result.ok
    ? result.data.summary
    : `${input.analysis.summary} พบ ${input.candidates.length} candidates และสร้างข้อเสนอ ${input.proposals} รายการ`;
  // Spec §1: the prompt asks for this line; code guarantees it for both the AI text and the fallback.
  if (input.proposals_disabled === true && !summary.includes(PROPOSALS_DISABLED_LINE)) summary = `${summary}\n${PROPOSALS_DISABLED_LINE}`;
  await withOrg(deps.db, orgId, async (tx) => {
    await tx.insert(outbox).values({ orgId, kind: 'message', payload: { text: summary } });
  });
  return summary;
}

function toPickRecord<C extends { candidate_id: string }>(p: ApprovedPick<C>): Record<string, unknown> {
  return {
    candidate_id: p.candidate.candidate_id, reason: p.reason, expected_impact: p.expectedImpact, risk: p.risk, confidence: p.confidence,
    verdict: p.managerReview.verdict, why: p.managerReview.why,
  };
}

export async function runAnalyze<C extends { candidate_id: string; kind: string; why: string }, S, F extends Record<string, unknown> = Record<string, unknown>>(
  deps: AnalyzeDeps,
  adapter: AnalyzeAdapter<C, S, F>,
  args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' },
): Promise<AnalyzeOutcome> {
  const now = deps.now?.() ?? new Date();
  const curFrom = bangkokDay(-9, now), curTo = bangkokDay(-3, now);
  const prevFrom = bangkokDay(-16, now), prevTo = bangkokDay(-10, now);
  const window: Window = { curFrom, curTo, prevFrom, prevTo, syncFrom: prevFrom, syncTo: bangkokDay(-1, now) };
  const log = (event: string, extra: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ event, job: adapter.job, adAccountId: args.adAccountId, ...extra }));

  const [acc] = await deps.db.select().from(adAccounts).where(and(eq(adAccounts.id, args.adAccountId), eq(adAccounts.orgId, args.orgId)));
  if (!acc || acc.platform !== adapter.platform || !acc.enabled) throw new Error(`account is not an enabled ${adapter.platform === 'google' ? 'Google' : 'TikTok'} account`);

  const run = await withOrg(deps.db, args.orgId, async (tx) => {
    const [r] = await tx
      .insert(analysisRuns)
      .values({ orgId: args.orgId, adAccountId: acc.id, platform: adapter.platform, trigger: args.trigger, windowFrom: curFrom, windowTo: curTo })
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

  // Cycle gate: one analysis per cycle unless forced (docs/design/03 §3).
  const settings = await loadOrgSettings(deps.db, args.orgId);
  if (args.trigger !== 'force') {
    const recent = await withOrg(deps.db, args.orgId, (tx) =>
      tx
        .select({ id: analysisRuns.id })
        .from(analysisRuns)
        .where(and(eq(analysisRuns.adAccountId, acc.id), eq(analysisRuns.status, 'completed'), gte(analysisRuns.startedAt, sql`now() - make_interval(days => ${adapter.cycleDays(settings) - 1})`)))
        .limit(1),
    );
    if (recent.length > 0 && args.trigger === 'schedule') {
      await finish('skipped', { skipReason: 'not_due' });
      return { runId: run.id, status: 'skipped', detail: 'not_due', proposals: 0 };
    }
  }

  // Every platform read of this run is recorded in platform_calls (step 'sync', run_id). Analyze never mutates, so only reads are wrapped.
  const logOpts = { db: deps.db, orgId: args.orgId, runId: run.id };
  const tiktokUrl = (path: unknown) => (deps.tiktokBaseUrl && deps.tiktokVersion ? `${deps.tiktokBaseUrl.replace(/\/+$/, '')}/${deps.tiktokVersion}/${String(path)}` : `tiktok:${String(path)}`);
  const loggedDeps: AnalyzeDeps = {
    ...deps,
    google: deps.google
      ? withCallLog(deps.google, { ...logOpts, platform: 'google', methods: ['search'], describe: (_m, a) => ({ httpMethod: 'POST', url: `https://googleads.googleapis.com/customers/${String(a[0])}/googleAds:searchStream`, request: { query: a[1] } }) })
      : null,
    tiktok: deps.tiktok
      ? withCallLog(deps.tiktok, { ...logOpts, platform: 'tiktok', methods: ['get', 'getAll'], describe: (_m, a) => ({ httpMethod: 'GET', url: tiktokUrl(a[0]), request: { path: a[0], params: a[1] } }) })
      : null,
  };
  const ctx: AnalyzeCtx = { deps: loggedDeps, orgId: args.orgId, account: acc, settings, window, runId: run.id, now };
  const notReady = adapter.ready(ctx);
  if (notReady !== null) {
    await finish('failed', { error: notReady.message });
    return { runId: run.id, status: 'failed', detail: notReady.code, proposals: 0 };
  }

  // 1-2. Sync + store daily metrics (adapter).
  let synced: S;
  try {
    synced = await adapter.sync(ctx);
  } catch (err) {
    await finish('failed', { error: `sync failed: ${String(err)}`.slice(0, 500) });
    return { runId: run.id, status: 'failed', detail: 'sync_failed', proposals: 0 };
  }

  // 3-4. KPI + candidates (adapter, pure).
  const built = adapter.build(ctx, synced);
  const cands = built.candidates;
  const prot = built.protected;
  if (!built.hasData) {
    await finish('skipped', { skipReason: 'not_enough_data', protected: prot });
    return { runId: run.id, status: 'skipped', detail: 'not_enough_data', proposals: 0 };
  }

  const analysisText = JSON.stringify({
    window: { from: curFrom, to: curTo, previous_from: prevFrom, previous_to: prevTo },
    ...(built.analysisFacts ?? { ...built.facts, candidates: cands }),
  });
  const analysisResult = await callAi(deps, {
    orgId: args.orgId, runId: run.id, settings, stage: 'analysis', model: settings.ai_models.analysis, user: analysisText, def: adapter.stages.analysis,
  });
  if (!analysisResult.ok) {
    await finish('failed', { candidatesCount: cands.length, protected: prot, error: `AI analysis failed: ${analysisResult.error}`.slice(0, 500) });
    return { runId: run.id, status: 'failed', detail: 'analysis_failed', proposals: 0 };
  }
  const analysis = { ...analysisResult.data, findings: analysisResult.data.findings.filter((f) => built.findingIds.has(f[adapter.findingKey] as string)) };
  await withOrg(deps.db, args.orgId, async (tx) => {
    for (const c of cands) await tx.insert(candidatesTable).values({ orgId: args.orgId, runId: run.id, candidateKey: c.candidate_id, kind: c.kind, numbers: c as unknown as Record<string, unknown>, why: c.why });
  });
  const disabled = adapter.toDrafts ? {} : { proposals_disabled: true };
  let committed = emptyTrace(cands.map((c) => c.candidate_id));
  if (cands.length === 0) {
    await writeTrace(ctx, committed, log);
    const summary = await summarizeRun(ctx, adapter.stages.summary, { analysis, ...built.facts, candidates: [], proposals: 0, ...disabled });
    await finish('completed', { candidatesCount: 0, skipReason: 'no_candidates', summary, findings: analysis.findings, protected: prot, droppedUnknown: committed.droppedUnknown });
    return { runId: run.id, status: 'completed', detail: 'no_candidates', proposals: 0 };
  }

  // 5. Analysis -> Optimization -> Manager. The model may only select code-built candidates.
  let optimizationInput: Pick[] = [];
  let rejectedCount = 0;
  let approved: ApprovedPick<C>[] = [];
  let revisionNotes = '';
  const maxRevisions = adapter.maxRevisions(settings);
  for (let revision = 0; revision <= maxRevisions; revision++) {
    const optimizationText = JSON.stringify({ analysis, ...built.facts, candidates: cands, revision_notes: revisionNotes });
    const optimized = await callAi(deps, {
      orgId: args.orgId, runId: run.id, settings, stage: 'optimization', model: settings.ai_models.optimization, user: optimizationText, def: adapter.stages.optimization,
    });
    if (!optimized.ok) {
      // Picks approved in an earlier round were never turned into proposals: say so instead of showing a bare "approved".
      for (const e of committed.entries.values()) {
        if (e.outcome === 'approved') e.outcomeReason = `run failed: ${optimized.error}`.slice(0, 200);
      }
      await writeTrace(ctx, committed, log);
      await finish('failed', { candidatesCount: cands.length, findings: analysis.findings, protected: prot, droppedUnknown: committed.droppedUnknown, error: `AI optimization failed: ${optimized.error}`.slice(0, 500) });
      return { runId: run.id, status: 'failed', detail: 'ai_failed', proposals: 0 };
    }
    optimizationInput = optimized.data.proposals;
    const validated = validatePicks(optimizationInput, cands);
    rejectedCount += validated.rejected.length;
    if (validated.valid.length === 0) {
      committed = mergeDropped(committed, validated.rejected);
      break;
    }

    const managerText = JSON.stringify({ analysis, proposals: validated.valid.map((p) => ({ ...p, candidate: p.candidate })) });
    const manager = await callAi(deps, {
      orgId: args.orgId, runId: run.id, settings, stage: 'manager', model: settings.ai_models.manager, user: managerText, def: adapter.stages.manager,
    });
    if (!manager.ok) {
      committed = roundTrace(emptyTrace(cands.map((c) => c.candidate_id)), validated.rejected, validated.valid, undefined);
      for (const p of validated.valid) {
        const e = committed.entries.get(p.candidate.candidate_id);
        if (e) { e.outcome = 'manager_rejected'; e.outcomeReason = `manager failed: ${manager.error}`.slice(0, 200); }
      }
      await writeTrace(ctx, committed, log);
      await finish('failed', { candidatesCount: cands.length, picksRejected: rejectedCount, findings: analysis.findings, protected: prot, droppedUnknown: committed.droppedUnknown, error: `AI manager failed: ${manager.error}`.slice(0, 500) });
      return { runId: run.id, status: 'failed', detail: 'manager_failed', proposals: 0 };
    }
    // Each round's trace is built fresh: `approved` below holds only this round's picks.
    committed = roundTrace(emptyTrace(cands.map((c) => c.candidate_id)), validated.rejected, validated.valid, manager.data.reviews);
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
    if (!revise.length || revision >= maxRevisions) break;
    revisionNotes = revise.map((p) => `${p.candidate.candidate_id}: ${byId.get(p.candidate.candidate_id)?.revision_notes ?? ''}`).join('\n');
  }

  // 6a. No writer for this platform yet: keep the approved picks on the run, create nothing.
  if (!adapter.toDrafts) {
    await writeTrace(ctx, committed, log);
    const summary = await summarizeRun(ctx, adapter.stages.summary, { analysis, ...built.facts, candidates: cands, proposals: 0, ...disabled });
    await finish('completed', {
      candidatesCount: cands.length, proposalsCreated: 0, picksRejected: rejectedCount, summary, findings: analysis.findings,
      skipReason: 'proposals_disabled', picks: approved.map(toPickRecord), protected: prot, droppedUnknown: committed.droppedUnknown, error: null,
    });
    log('analyze.done', { candidates: cands.length, proposals: 0, rejected: rejectedCount, picks: approved.length, proposalsDisabled: true });
    return { runId: run.id, status: 'completed', detail: 'proposals_disabled', proposals: 0 };
  }

  // 6b. Create drafts (adapter decides grouping and shape).
  let created = 0;
  const errors: string[] = [];
  for (const { errorLabel, candidateKeys, ...draft } of adapter.toDrafts(ctx, approved, built)) {
    try {
      const row = await createProposalDraft(deps.db, { ...draft, runId: ctx.runId });
      markProposal(committed, candidateKeys ?? [], row?.id ?? null);
      created++;
    } catch (err) {
      const message = describeDraftError(err);
      markDraftFailed(committed, candidateKeys ?? [], message);
      errors.push(`${errorLabel ?? draft.entityKey}: ${message}`);
    }
  }
  await writeTrace(ctx, committed, log);

  const summary = await summarizeRun(ctx, adapter.stages.summary, { analysis, ...built.facts, candidates: cands, proposals: created });
  await finish('completed', { candidatesCount: cands.length, proposalsCreated: created, picksRejected: rejectedCount, summary, findings: analysis.findings, protected: prot, droppedUnknown: committed.droppedUnknown, error: errors.length ? errors.join('; ').slice(0, 500) : null });
  log('analyze.done', { candidates: cands.length, proposals: created, rejected: rejectedCount, errors: errors.length });
  return { runId: run.id, status: 'completed', detail: 'ok', proposals: created };
}
