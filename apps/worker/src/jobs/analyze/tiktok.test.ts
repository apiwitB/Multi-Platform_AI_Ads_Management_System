// TikTok analyze through the shared pipeline: sync -> candidates -> 4 AI stages, no proposals yet.
// DB, TikTok and OpenAI are fakes; candidate rules, validation and prompts are the real ones.
import { describe, expect, it, vi } from 'vitest';
import { OrgSettingsSchema } from '@ads/config';
import type { TikTokClient } from '@ads/clients';
import { PlatformError } from '@ads/shared';

const fakeState = vi.hoisted(() => ({ current: undefined as undefined | { module: Record<string, (...a: unknown[]) => unknown> } }));

vi.mock('@ads/db', async (importOriginal) => {
  const call = (name: string) => (...a: unknown[]) => fakeState.current!.module[name]!(...a);
  return {
    ...(await importOriginal<typeof import('@ads/db')>()),
    withOrg: call('withOrg'),
    loadOrgSettings: call('loadOrgSettings'),
    createProposalDraft: call('createProposalDraft'),
  };
});

const { runAnalyzeTikTok } = await import('./tiktok.js');
const { makeFakeDb } = await import('./fake-db.js');
const { bangkokDay } = await import('../shared/dates.js');
const { PROPOSALS_DISABLED_LINE } = await import('./pipeline.js');

const ADVERTISER = '7000000000000000001';
const NOW = new Date('2026-12-11T03:00:00Z');
const daysBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};

// Same data as tools/mock-platforms/src/tiktok.ts (copied: apps must not import tools).
const CAMPAIGNS = [
  { campaign_id: 'c-manual', campaign_name: 'Manual A', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: '0.00', smart: false },
  { campaign_id: 'c-smart', campaign_name: 'Smart+ B', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: '0.00', smart: true },
];
interface FakeAdGroup {
  adgroup_id: string; adgroup_name: string; campaign_id: string; budget: string; budget_auto_adjust_strategy?: string;
  smart: boolean; spend: number; conversions: number; value: number;
  /** Created (and last edited) this many days ago; no report rows before that. Default 60 (edited 30). */
  ageDays?: number;
  /** Rows on or before this day offset use these numbers instead. */
  early?: { until: number; spend: number; conversions: number; value: number };
}
const AD_GROUPS: FakeAdGroup[] = [
  { adgroup_id: 'ag-good', adgroup_name: 'Good group', campaign_id: 'c-manual', budget: '1000.00', smart: false, spend: 200, conversions: 4, value: 1600 },
  { adgroup_id: 'ag-bad', adgroup_name: 'Bad group', campaign_id: 'c-manual', budget: '800.00', smart: false, spend: 300, conversions: 0, value: 0 },
  { adgroup_id: 'ag-scale', adgroup_name: 'Scale group', campaign_id: 'c-smart', budget: '1500.00', budget_auto_adjust_strategy: 'SCALE_BUDGET', smart: true, spend: 200, conversions: 4, value: 1600 },
];
const stamp = (offset: number) => `${bangkokDay(offset, NOW)} 00:00:00`;

function cannedData(path: string, params: Record<string, unknown>, adGroups: FakeAdGroup[]): Record<string, unknown> {
  const smart = path.startsWith('smart_plus/');
  let list: unknown[];
  if (path === 'report/integrated/get/') {
    const days = daysBetween(String(params.start_date), String(params.end_date));
    list = adGroups.flatMap((g) => days.filter((day) => day >= bangkokDay(-(g.ageDays ?? 60), NOW)).map((day) => {
      const m = g.early && day <= bangkokDay(g.early.until, NOW) ? g.early : g;
      return {
        dimensions: { adgroup_id: g.adgroup_id, stat_time_day: `${day} 00:00:00` },
        metrics: {
          spend: m.spend.toFixed(2), impressions: '2000', clicks: '40', conversion: String(m.conversions), total_complete_payment_rate: m.value.toFixed(2),
          campaign_id: g.campaign_id, campaign_name: CAMPAIGNS.find((c) => c.campaign_id === g.campaign_id)!.campaign_name, adgroup_name: g.adgroup_name,
        },
      };
    }));
  } else if (path.endsWith('campaign/get/')) {
    list = CAMPAIGNS.filter((c) => c.smart === smart).map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, operation_status: c.operation_status, budget_mode: c.budget_mode, budget: c.budget, create_time: stamp(-60), modify_time: stamp(-30) }));
  } else {
    const ids = (params.filtering as { campaign_ids?: string[] } | undefined)?.campaign_ids;
    list = adGroups
      .filter((g) => g.smart === smart && (!ids || ids.includes(g.campaign_id)))
      .map((g) => ({
        adgroup_id: g.adgroup_id, adgroup_name: g.adgroup_name, campaign_id: g.campaign_id, operation_status: 'ENABLE', secondary_status: 'ADGROUP_STATUS_DELIVERY_OK',
        budget_mode: 'BUDGET_MODE_DAY', budget: g.budget, ...(g.budget_auto_adjust_strategy ? { budget_auto_adjust_strategy: g.budget_auto_adjust_strategy } : {}),
        create_time: stamp(-(g.ageDays ?? 60)), modify_time: stamp(g.ageDays ? -g.ageDays : -30),
      }));
  }
  return { list, page_info: { page: 1, page_size: 1000, total_number: list.length, total_page: 1 } };
}

/** Fake read-only client: canned `{ code, data }` per path; a non-zero code throws like the real client. */
function fakeTikTok(opts: { code?: number; adGroups?: FakeAdGroup[] } = {}): TikTokClient & { calls: string[] } {
  const calls: string[] = [];
  const get = async (path: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    calls.push(path);
    const body = opts.code ? { code: opts.code, message: 'Access token is invalid', data: {} } : { code: 0, data: cannedData(path, params, opts.adGroups ?? AD_GROUPS) };
    if (body.code === 40001) throw new PlatformError('AUTH', 'tiktok', 200, body.message!, false);
    return body.data;
  };
  return {
    calls,
    get,
    getAll: async (path, params) => ((await get(path, params)).list as Record<string, unknown>[]) ?? [],
  };
}

// Canned AI answers for the four tiktok_* schemas. `extraPick` is added to the optimization answer as is.
// `summary`: the run-summary text; null = a schema-invalid answer (summary stage fails -> fallback text).
function aiFetch(extraPick?: string, summary: string | null = `สรุป TikTok ทดสอบ\n${PROPOSALS_DISABLED_LINE}`) {
  const answerFor = (schemaName: string, input: string): unknown => {
    const parsed = JSON.parse(input) as { candidates?: Array<{ candidate_id: string }>; proposals?: Array<{ candidate?: { candidate_id?: string } }> };
    const pick = (id: string) => ({ candidate_id: id, reason: `เหตุผลทดสอบสำหรับ ${id}`, expected_impact: 'ทดสอบ', risk: 'ต่ำ', confidence: 80 });
    switch (schemaName) {
      case 'tiktok_analysis':
        return { summary: 'สรุปทดสอบ', findings: [{ target_id: 'ag-good', finding: 'ดี', evidence: ['ROAS 8'] }, { target_id: 'made-up', finding: 'มั่ว', evidence: [] }] };
      case 'tiktok_optimization':
        return { proposals: [...(parsed.candidates ?? []).map((c) => pick(c.candidate_id)), ...(extraPick ? [pick(extraPick)] : [])] };
      case 'tiktok_manager_review':
        return { reviews: (parsed.proposals ?? []).flatMap((p) => (p.candidate?.candidate_id ? [{ candidate_id: p.candidate.candidate_id, verdict: 'approve', confidence: 75, why: 'ทดสอบ', revision_notes: '' }] : [])) };
      case 'tiktok_run_summary':
        return summary === null ? { nope: true } : { summary };
      default:
        throw new Error(`unexpected schema ${schemaName}`);
    }
  };
  const schemas: string[] = [];
  const inputs: Record<string, string> = {};
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { input: string; text: { format: { name: string } } };
    schemas.push(body.text.format.name);
    inputs[body.text.format.name] = body.input;
    return new Response(JSON.stringify({ output_text: JSON.stringify(answerFor(body.text.format.name, body.input)), usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, schemas, inputs };
}

async function run(opts: { tiktok?: ReturnType<typeof fakeTikTok>; isTest?: boolean; appMode?: 'demo' | 'production'; extraPick?: string; summary?: string | null } = {}) {
  const account = { id: 'acc', orgId: 'org', platform: 'tiktok', enabled: true, isTest: opts.isTest ?? true, externalId: ADVERTISER };
  const settings = { ...OrgSettingsSchema.parse({}), enable_tiktok: true };
  const fake = makeFakeDb({ account, settings });
  fakeState.current = fake as unknown as typeof fakeState.current;
  const tiktok = opts.tiktok ?? fakeTikTok();
  const ai = 'summary' in opts ? aiFetch(opts.extraPick, opts.summary) : aiFetch(opts.extraPick);
  const outcome = await runAnalyzeTikTok(
    { db: fake.db, google: null, tiktok, openai: { apiKey: 'test', fetchImpl: ai.fetchImpl }, appMode: opts.appMode ?? 'demo', now: () => NOW },
    { orgId: 'org', adAccountId: 'acc', trigger: 'force' },
  );
  const finalRun = fake.log.updates.filter((u) => u.table === 'analysis_runs').at(-1)!.set as Record<string, unknown>;
  return { outcome, log: fake.log, finalRun, tiktok, ai };
}

describe('runAnalyzeTikTok', () => {
  it('completes with proposals_disabled, stores picks and protected, creates no drafts', async () => {
    const { outcome, log, finalRun, ai } = await run();
    expect(outcome).toEqual({ runId: 'run-1', status: 'completed', detail: 'proposals_disabled', proposals: 0 });
    expect(log.drafts).toHaveLength(0);
    expect(finalRun.status).toBe('completed');
    expect(finalRun.skipReason).toBe('proposals_disabled');
    expect(finalRun.proposalsCreated).toBe(0);
    const picks = (finalRun.picks as Array<{ candidate_id: string; verdict: string }>).map((p) => p.candidate_id);
    expect(picks.length).toBeGreaterThan(0);
    for (const id of picks) expect(['budget-ag-good-up', 'pause-ag-bad']).toContain(id);
    expect(picks.sort()).toEqual(['budget-ag-good-up', 'pause-ag-bad']);
    expect((finalRun.protected as Array<{ target_id: string }>).map((p) => p.target_id)).toContain('ag-scale');
    // Findings about ids we never saw are dropped.
    expect(finalRun.findings).toEqual([{ target_id: 'ag-good', finding: 'ดี', evidence: ['ROAS 8'] }]);
    expect(ai.schemas).toEqual(['tiktok_analysis', 'tiktok_optimization', 'tiktok_manager_review', 'tiktok_run_summary']);
    // Budget step = min(tiktok_budget_step_pct 20, max_budget_change_pct 30, 30) -> 1000 * 1.2.
    const cands = log.inserts.filter((i) => i.table === 'candidates').map((i) => i.values as { candidateKey: string; numbers: { proposed_amount: number } });
    expect(cands.find((c) => c.candidateKey === 'budget-ag-good-up')!.numbers.proposed_amount).toBe(1200);
    const summaryInput = JSON.parse(ai.inputs.tiktok_run_summary!) as Record<string, unknown>;
    expect(summaryInput).toMatchObject({ proposals: 0, proposals_disabled: true });
  });

  it('proposals disabled: approved picks stay approved', async () => {
    const { log, finalRun } = await run();
    const traces = log.updates.filter((u) => u.table === 'candidates').map((u) => u.set as Record<string, unknown>);
    expect(traces.filter((t) => t.outcome === 'approved')).toHaveLength(2);
    expect(traces.some((t) => t.outcome === 'proposal')).toBe(false);
    expect(finalRun.droppedUnknown).toEqual([]);
  });

  const outboxTexts = (log: { inserts: Array<{ table: string; values: unknown }> }) =>
    log.inserts.filter((i) => i.table === 'outbox').map((i) => (i.values as { payload: { text: string } }).payload.text);

  it('summary already carrying the fixed line is sent unchanged (no duplicate)', async () => {
    const { log } = await run();
    expect(outboxTexts(log)).toEqual([`สรุป TikTok ทดสอบ\n${PROPOSALS_DISABLED_LINE}`]);
  });

  it('AI summary without the fixed line -> the line is appended on its own line', async () => {
    const { log, finalRun } = await run({ summary: 'สรุป TikTok ทดสอบ' });
    const [text] = outboxTexts(log);
    expect(text).toBe(`สรุป TikTok ทดสอบ\n${PROPOSALS_DISABLED_LINE}`);
    expect(text!.endsWith(`\n${PROPOSALS_DISABLED_LINE}`)).toBe(true);
    expect(finalRun.summary).toBe(text);
  });

  it('summary AI failure -> fallback text also ends with the fixed line', async () => {
    const { log, outcome } = await run({ summary: null });
    expect(outcome.detail).toBe('proposals_disabled');
    const [text] = outboxTexts(log);
    expect(text!.startsWith('สรุปทดสอบ พบ ')).toBe(true);
    expect(text!.endsWith(`\n${PROPOSALS_DISABLED_LINE}`)).toBe(true);
  });

  it('upserts ad-group rows with entity_level adgroup', async () => {
    const { log } = await run();
    const rows = log.inserts.filter((i) => i.table === 'daily_metrics').map((i) => i.values as Record<string, unknown>);
    // 3 ad groups x D-30..D-1 (30 days: the learning check counts 30-day results).
    expect(rows).toHaveLength(3 * 30);
    const dates = rows.map((r) => String(r.date)).sort();
    expect([dates[0], dates.at(-1)]).toEqual([bangkokDay(-30, NOW), bangkokDay(-1, NOW)]);
    const good = rows.find((r) => r.entityExternalId === 'ag-good' && r.date === bangkokDay(-5, NOW))!;
    expect(good).toMatchObject({
      orgId: 'org', adAccountId: 'acc', platform: 'tiktok', entityLevel: 'adgroup', parentExternalId: 'c-manual', entityName: 'Good group',
      cost: '200.00', clicks: 40, impressions: 2000, conversions: '4.00', conversionsValue: '1600.00',
      budgetAmount: '1000.00', budgetResource: 'ag-good', channelType: 'BUDGET_MODE_DAY', status: 'ENABLE/ADGROUP_STATUS_DELIVERY_OK',
    });
    expect(rows.every((r) => r.entityLevel === 'adgroup' && r.platform === 'tiktok')).toBe(true);
  });

  it('TikTok code 40001 during sync -> failed "sync failed"', async () => {
    const { outcome, finalRun, log } = await run({ tiktok: fakeTikTok({ code: 40001 }) });
    expect(outcome).toMatchObject({ status: 'failed', detail: 'sync_failed', proposals: 0 });
    expect(finalRun.status).toBe('failed');
    expect(String(finalRun.error)).toMatch(/^sync failed: /);
    expect(log.inserts.filter((i) => i.table === 'ai_calls')).toHaveLength(0);
  });

  it('demo + non-test account -> failed with the ready() message and no TikTok call', async () => {
    const tiktok = fakeTikTok();
    const { outcome, finalRun } = await run({ tiktok, isTest: false, appMode: 'demo' });
    expect(outcome).toMatchObject({ status: 'failed', detail: 'demo_not_test_account', proposals: 0 });
    expect(finalRun.error).toBe('demo mode: account is not a test account');
    expect(tiktok.calls).toHaveLength(0);
  });

  it('no TikTok client -> failed with the credentials message', async () => {
    const account = { id: 'acc', orgId: 'org', platform: 'tiktok', enabled: true, isTest: true, externalId: ADVERTISER };
    const fake = makeFakeDb({ account, settings: OrgSettingsSchema.parse({}) });
    fakeState.current = fake as unknown as typeof fakeState.current;
    const outcome = await runAnalyzeTikTok({ db: fake.db, google: null, tiktok: null, openai: null, now: () => NOW }, { orgId: 'org', adAccountId: 'acc', trigger: 'force' });
    expect(outcome).toMatchObject({ status: 'failed', detail: 'tiktok_not_configured' });
    expect((fake.log.updates.at(-1)!.set as { error: string }).error).toBe('TikTok credentials are not configured');
  });

  it('a pick for ag-scale (protected) is rejected and not stored', async () => {
    const { finalRun } = await run({ extraPick: 'budget-ag-scale-up' });
    const picks = (finalRun.picks as Array<{ candidate_id: string }>).map((p) => p.candidate_id);
    expect(picks).not.toContain('budget-ag-scale-up');
    expect(picks.sort()).toEqual(['budget-ag-good-up', 'pause-ag-bad']);
    expect(finalRun.picksRejected).toBe(1);
  });

  it('learning check counts results from the 30-day report, not only the 16-day window', async () => {
    // 20 days old: 4 days x 15 = 60 results on D-20..D-17 (>= tiktok_learning_conversions 50), nothing since.
    // Counting only D-16..D-1 would give 0 results and protect it as "maybe still learning".
    const young: FakeAdGroup = {
      adgroup_id: 'ag-young', adgroup_name: 'Young group', campaign_id: 'c-manual', budget: '500.00', smart: false,
      spend: 0, conversions: 0, value: 0, ageDays: 20, early: { until: -17, spend: 100, conversions: 15, value: 900 },
    };
    const { finalRun } = await run({ tiktok: fakeTikTok({ adGroups: [...AD_GROUPS, young] }) });
    const prot = finalRun.protected as Array<{ target_id: string; reason: string }>;
    expect(prot.find((p) => p.target_id === 'ag-young')).toBeUndefined();
    expect(prot.map((p) => p.target_id)).toContain('ag-scale');
  });

  it('zero candidates -> completed with skip_reason no_candidates', async () => {
    // Only the protected Smart+ ad group has spend: data exists but nothing may be proposed.
    const { outcome, finalRun, ai } = await run({ tiktok: fakeTikTok({ adGroups: AD_GROUPS.filter((g) => g.adgroup_id === 'ag-scale') }) });
    expect(outcome).toEqual({ runId: 'run-1', status: 'completed', detail: 'no_candidates', proposals: 0 });
    expect(finalRun.skipReason).toBe('no_candidates');
    expect(finalRun.candidatesCount).toBe(0);
    expect(ai.schemas).toEqual(['tiktok_analysis', 'tiktok_run_summary']);
  });
});
