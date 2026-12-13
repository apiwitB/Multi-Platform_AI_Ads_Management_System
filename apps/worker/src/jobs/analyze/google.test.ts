// Characterization test: pins what runAnalyzeGoogle does today so the pipeline refactor can prove nothing changed.
// DB, Google and OpenAI are fakes; candidate rules, validation and prompts are the real ones.
import { describe, expect, it, vi } from 'vitest';
import { OrgSettingsSchema } from '@ads/config';
import type { GoogleAdsClient } from '@ads/clients';

const fakeState = vi.hoisted(() => ({ current: undefined as undefined | { module: Record<string, (...a: unknown[]) => unknown> } }));

vi.mock('@ads/db', async (importOriginal) => {
  const call = (name: string) => (...a: unknown[]) => fakeState.current!.module[name]!(...a);
  return {
    ...(await importOriginal<typeof import('@ads/db')>()),
    withOrg: call('withOrg'),
    loadOrgSettings: call('loadOrgSettings'),
    createProposalDraft: call('createProposalDraft'),
    recordPlatformCall: async () => undefined,
  };
});

const { runAnalyzeGoogle } = await import('./google.js');
const { makeFakeDb } = await import('./fake-db.js');

const CUSTOMER = '1234567890';
const daysBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};

// Same rows as tools/mock-platforms: campaign 42 at 100 THB/day, ROAS 6, budget 500 THB.
function fakeGoogle(extraTerms: string[] = []): GoogleAdsClient {
  return {
    search: async (_cid: string, query: string) => {
      const m = query.match(/BETWEEN '([^']+)' AND '([^']+)'/);
      if (query.includes('FROM campaign WHERE')) {
        return daysBetween(m![1]!, m![2]!).map((date) => ({
          campaign: { id: '42', name: 'Search A', status: 'ENABLED', advertisingChannelType: 'SEARCH', campaignBudget: `customers/${CUSTOMER}/campaignBudgets/555` },
          campaignBudget: { amountMicros: '500000000', referenceCount: '1', explicitlyShared: false },
          segments: { date },
          metrics: { costMicros: '100000000', clicks: '10', impressions: '100', conversions: 3, conversionsValue: 600 },
        }));
      }
      if (query.includes('FROM keyword_view')) {
        return [
          { campaign: { id: '42' }, adGroup: { id: '7', name: 'G' }, adGroupCriterion: { criterionId: '99', status: 'ENABLED', keyword: { text: 'ราคาถูก', matchType: 'BROAD' } }, metrics: { clicks: '40', costMicros: '1500000000', conversions: 0 } },
          { campaign: { id: '42' }, adGroup: { id: '7', name: 'G' }, adGroupCriterion: { criterionId: '100', status: 'ENABLED', keyword: { text: 'สินค้าดี', matchType: 'PHRASE' } }, metrics: { clicks: '20', costMicros: '200000000', conversions: 2 } },
        ];
      }
      if (query.includes('FROM search_term_view')) {
        return ['ฟรี', ...extraTerms].map((term) => ({ campaign: { id: '42' }, searchTermView: { searchTerm: term, status: 'NONE' }, metrics: { clicks: '40', costMicros: '1500000000', conversions: 0 } }));
      }
      return [];
    },
  } as unknown as GoogleAdsClient;
}

// Canned answers with the same shapes as tools/mock-platforms/src/ai.ts (copied: apps must not import tools).
function answerFor(schemaName: string, input: string): unknown {
  const parsed = JSON.parse(input) as { candidates?: Array<{ candidate_id: string }>; proposals?: Array<{ candidate?: { candidate_id?: string } }> };
  switch (schemaName) {
    case 'google_analysis':
      return { summary: 'สรุปทดสอบ', findings: [{ campaign_id: '42', finding: 'ทดสอบ', evidence: ['ROAS 6'] }] };
    case 'google_optimization':
      return {
        proposals: (parsed.candidates ?? [])
          .filter((c) => ['budget-42-up', 'pause-7~99', 'neg-42-1'].includes(c.candidate_id))
          .map((c) => ({ candidate_id: c.candidate_id, reason: `เหตุผลทดสอบสำหรับ ${c.candidate_id}`, expected_impact: 'ทดสอบ', risk: 'ต่ำ', confidence: 82 })),
      };
    case 'google_manager_review':
      return {
        reviews: (parsed.proposals ?? []).flatMap((p) => (p.candidate?.candidate_id ? [{ candidate_id: p.candidate.candidate_id, verdict: 'approve', confidence: 80, why: 'ทดสอบ', revision_notes: '' }] : [])),
      };
    case 'google_run_summary':
      return { summary: 'สรุปผลการวิเคราะห์ทดสอบ' };
    default:
      throw new Error(`unexpected schema ${schemaName}`);
  }
}

const fetchImpl = (async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as { input: string; text: { format: { name: string } } };
  const answer = answerFor(body.text.format.name, body.input);
  return new Response(JSON.stringify({ output_text: JSON.stringify(answer), usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
}) as unknown as typeof fetch;

describe('runAnalyzeGoogle', () => {
  it('google analyze: same run, candidates, drafts and AI calls as before the refactor', async () => {
    const account = { id: 'acc', orgId: 'org', platform: 'google', enabled: true, isTest: true, externalId: CUSTOMER };
    const settings = { ...OrgSettingsSchema.parse({}), target_roas: 4 };
    const fake = makeFakeDb({ account, settings });
    fakeState.current = fake as unknown as typeof fakeState.current;

    const outcome = await runAnalyzeGoogle(
      { db: fake.db, google: fakeGoogle(), openai: { apiKey: 'test', fetchImpl }, now: () => new Date('2026-12-11T03:00:00Z') },
      { orgId: 'org', adAccountId: 'acc', trigger: 'force' },
    );

    const { log } = fake;
    const aiStages: Record<string, number> = {};
    for (const i of log.inserts.filter((x) => x.table === 'ai_calls')) {
      const stage = (i.values as { stage: string }).stage;
      aiStages[stage] = (aiStages[stage] ?? 0) + 1;
    }
    const finalRun = log.updates.filter((u) => u.table === 'analysis_runs').at(-1)!;
    const finalSet = { ...(finalRun.set as Record<string, unknown>) };
    delete finalSet.finishedAt;

    expect(outcome).toMatchInlineSnapshot(`
      {
        "detail": "ok",
        "proposals": 3,
        "runId": "run-1",
        "status": "completed",
      }
    `);
    expect(log.drafts.map((d) => { const x = d as Record<string, unknown>; return { changeType: x.changeType, entityKey: x.entityKey, before: x.before, after: x.after, changePct: x.changePct }; })).toMatchInlineSnapshot(`
      [
        {
          "after": {
            "amount": 600,
          },
          "before": {
            "amount": 500,
          },
          "changePct": 20,
          "changeType": "set_campaign_budget",
          "entityKey": "budget-42",
        },
        {
          "after": {
            "status": "PAUSED",
          },
          "before": {
            "status": "ENABLED",
          },
          "changePct": null,
          "changeType": "pause_keyword",
          "entityKey": "kw-7~99",
        },
        {
          "after": {
            "negatives": [
              {
                "match_type": "EXACT",
                "text": "ฟรี",
              },
            ],
          },
          "before": {},
          "changePct": undefined,
          "changeType": "add_negative_keywords",
          "entityKey": "neg-42",
        },
      ]
    `);
    expect(aiStages).toMatchInlineSnapshot(`
      {
        "analysis": 1,
        "manager": 1,
        "optimization": 1,
        "summary": 1,
      }
    `);
    expect(log.inserts.filter((x) => x.table === 'outbox').map((x) => (x.values as { payload: unknown }).payload)).toMatchInlineSnapshot(`
      [
        {
          "text": "สรุปผลการวิเคราะห์ทดสอบ",
        },
      ]
    `);
    expect(finalSet).toMatchInlineSnapshot(`
      {
        "aiCostUsd": "0",
        "candidatesCount": 3,
        "droppedUnknown": [],
        "error": null,
        "findings": [
          {
            "campaign_id": "42",
            "evidence": [
              "ROAS 6",
            ],
            "finding": "ทดสอบ",
          },
        ],
        "picksRejected": 0,
        "proposalsCreated": 3,
        "protected": [],
        "status": "completed",
        "summary": "สรุปผลการวิเคราะห์ทดสอบ",
      }
    `);
  });

  // Decision trace: one candidates update per candidate, written before the run is finished.
  type Review = { verdict: string; why: string };
  async function runTrace(opts: { picks?: string[]; reviews?: Record<string, Review>; failDraft?: (d: Record<string, unknown>) => boolean; badOptimization?: boolean; badOptimizationFromCall?: number; badManager?: boolean; extraTerms?: string[]; failCandidateUpdate?: boolean; rounds?: Array<{ picks: string[]; reviews: Record<string, Review> }> } = {}) {
    const account = { id: 'acc', orgId: 'org', platform: 'google', enabled: true, isTest: true, externalId: CUSTOMER };
    const settings = { ...OrgSettingsSchema.parse({}), target_roas: 4 };
    const fake = makeFakeDb({ account, settings, ...(opts.failDraft ? { failDraft: opts.failDraft } : {}), ...(opts.failCandidateUpdate ? { failCandidateUpdate: true } : {}) });
    fakeState.current = fake as unknown as typeof fakeState.current;
    const picks = opts.picks ?? ['budget-42-up', 'pause-7~99', 'neg-42-1'];
    let optCalls = 0;
    let mgrCalls = 0;
    const fetchTrace = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { input: string; text: { format: { name: string } } };
      const name = body.text.format.name;
      let answer: unknown;
      if (name === 'google_optimization') {
        const roundPicks = opts.rounds ? opts.rounds[Math.min(optCalls, opts.rounds.length - 1)]!.picks : picks;
        const failNow = opts.badOptimization || (opts.badOptimizationFromCall !== undefined && optCalls >= opts.badOptimizationFromCall);
        optCalls++;
        answer = failNow
          ? { nope: true }
          : { proposals: roundPicks.map((id) => ({ candidate_id: id, reason: `เหตุผล ${id}`, expected_impact: 'ทดสอบ', risk: 'ต่ำ', confidence: 82 })) };
      } else if (name === 'google_manager_review' && opts.badManager) {
        answer = { nope: true };
      } else if (name === 'google_manager_review') {
        const reviews = opts.rounds ? opts.rounds[Math.min(mgrCalls, opts.rounds.length - 1)]!.reviews : opts.reviews;
        mgrCalls++;
        const parsed = JSON.parse(body.input) as { proposals: Array<{ candidate: { candidate_id: string } }> };
        answer = { reviews: parsed.proposals.map((p) => ({ candidate_id: p.candidate.candidate_id, verdict: reviews?.[p.candidate.candidate_id]?.verdict ?? 'approve', confidence: 80, why: reviews?.[p.candidate.candidate_id]?.why ?? 'ทดสอบ', revision_notes: '' })) };
      } else {
        answer = answerFor(name, body.input);
      }
      return new Response(JSON.stringify({ output_text: JSON.stringify(answer), usage: { input_tokens: 10, output_tokens: 10 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const outcome = await runAnalyzeGoogle(
      { db: fake.db, google: fakeGoogle(opts.extraTerms), openai: { apiKey: 'test', fetchImpl: fetchTrace }, now: () => new Date('2026-12-11T03:00:00Z') },
      { orgId: 'org', adAccountId: 'acc', trigger: 'force' },
    );
    const traces = fake.log.updates.filter((u) => u.table === 'candidates').map((u) => u.set as Record<string, unknown>);
    const runUpdates = fake.log.updates.filter((u) => u.table === 'analysis_runs');
    return { outcome, traces, log: fake.log, finalRun: runUpdates.at(-1)!.set as Record<string, unknown> };
  }

  it('records outcomes on candidates', async () => {
    const { traces, finalRun, log } = await runTrace({ reviews: { 'pause-7~99': { verdict: 'reject', why: 'เสี่ยงเกินไป' } } });
    expect(traces).toHaveLength(log.inserts.filter((i) => i.table === 'candidates').length);
    expect(traces.filter((t) => t.outcome === 'proposal')).toHaveLength(2);
    expect(traces).toContainEqual(expect.objectContaining({ outcome: 'proposal', proposalId: 'p-1' }));
    expect(traces).toContainEqual(expect.objectContaining({ outcome: 'manager_rejected', managerWhy: 'เสี่ยงเกินไป', outcomeReason: 'เสี่ยงเกินไป' }));
    expect(finalRun.droppedUnknown).toEqual([]);
  });

  it('replaces the keyword and search-term snapshot for each insight range (7 / 30 / 90 days up to yesterday)', async () => {
    const { log } = await runTrace({});
    expect(log.deletes).toEqual(['keyword_stats', 'search_term_stats', 'keyword_stats', 'search_term_stats', 'keyword_stats', 'search_term_stats']);
    const kw = log.inserts.filter((i) => i.table === 'keyword_stats').flatMap((i) => i.values as Array<Record<string, unknown>>);
    const st = log.inserts.filter((i) => i.table === 'search_term_stats').flatMap((i) => i.values as Array<Record<string, unknown>>);
    expect([...new Set(kw.map((k) => k.rangeDays))]).toEqual([7, 30, 90]);
    expect([...new Set(st.map((k) => k.rangeDays))]).toEqual([7, 30, 90]);
    const w7 = kw.find((k) => k.rangeDays === 7)!;
    const w90 = kw.find((k) => k.rangeDays === 90)!;
    expect(w7.windowTo).toBe(w90.windowTo);
    expect(String(w90.windowFrom) < String(w7.windowFrom)).toBe(true);
  });

  it('negative group maps all its candidates to one proposal', async () => {
    const { traces } = await runTrace({ picks: ['neg-42-1', 'neg-42-2'], extraTerms: ['ฟรี2'] });
    const proposals = traces.filter((t) => t.outcome === 'proposal');
    expect(proposals).toHaveLength(2);
    expect(proposals[0]!.proposalId).toBe('p-1');
    expect(proposals[1]!.proposalId).toBe('p-1');
  });

  it('draft error leaves candidates approved', async () => {
    const { traces } = await runTrace({ picks: ['budget-42-up', 'pause-7~99'], failDraft: (d) => d.entityKey === 'budget-42' });
    expect(traces).toContainEqual(expect.objectContaining({ outcome: 'approved', outcomeReason: expect.stringContaining('draft rejected') }));
    expect(traces.filter((t) => t.outcome === 'proposal')).toHaveLength(1);
  });

  it('optimization failure still writes the trace for nothing picked', async () => {
    const { traces, finalRun, log } = await runTrace({ badOptimization: true });
    expect(finalRun.status).toBe('failed');
    expect(finalRun.droppedUnknown).toEqual([]);
    expect(traces).toHaveLength(log.inserts.filter((i) => i.table === 'candidates').length);
    for (const t of traces) expect(t.outcome).toBe('not_picked');
  });

  it('manager failure marks valid picks manager_rejected with the error', async () => {
    const { traces, finalRun } = await runTrace({ badManager: true });
    expect(finalRun.status).toBe('failed');
    const rejected = traces.filter((t) => t.outcome === 'manager_rejected');
    expect(rejected).toHaveLength(3);
    for (const t of rejected) {
      expect(String(t.outcomeReason)).toMatch(/^manager failed: /);
      expect(String(t.outcomeReason).length).toBeLessThanOrEqual(200);
      expect(t.aiReason).toEqual(expect.any(String));
    }
  });

  it('trace write failure is logged and the run still completes with proposals', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const { outcome, finalRun } = await runTrace({ failCandidateUpdate: true });
      expect(outcome).toMatchObject({ status: 'completed', proposals: 3 });
      expect(finalRun.status).toBe('completed');
      expect(logSpy.mock.calls.some((c) => String(c[0]).includes('analyze.trace_failed'))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('revise in round 1 then approve in round 2 becomes a proposal; round-1-only approval ends not_picked', async () => {
    const { traces, outcome } = await runTrace({
      rounds: [
        { picks: ['budget-42-up', 'pause-7~99'], reviews: { 'budget-42-up': { verdict: 'revise', why: 'ลดลง' } } },
        { picks: ['budget-42-up'], reviews: {} },
      ],
    });
    expect(outcome.proposals).toBe(1);
    expect(traces.filter((t) => t.outcome === 'proposal')).toHaveLength(1);
    expect(traces.filter((t) => t.outcome === 'approved' || t.outcome === 'manager_revise')).toHaveLength(0);
    expect(traces.filter((t) => t.outcome === 'not_picked')).toHaveLength(traces.length - 1);
  });

  it('later-round optimization failure labels earlier approved picks as run failed', async () => {
    const { traces, finalRun, outcome } = await runTrace({
      badOptimizationFromCall: 1,
      rounds: [{ picks: ['budget-42-up', 'pause-7~99'], reviews: { 'budget-42-up': { verdict: 'revise', why: 'ลดลง' } } }],
    });
    expect(outcome.status).toBe('failed');
    expect(finalRun.status).toBe('failed');
    const approved = traces.filter((t) => t.outcome === 'approved');
    expect(approved).toHaveLength(1);
    expect(String(approved[0]!.outcomeReason)).toMatch(/^run failed: /);
    expect(String(approved[0]!.outcomeReason).length).toBeLessThanOrEqual(200);
    expect(traces.filter((t) => t.outcome === 'proposal')).toHaveLength(0);
  });

  it('createProposalDraft never receives candidateKeys or errorLabel', async () => {
    const { log } = await runTrace();
    for (const d of log.drafts) expect(Object.keys(d as object)).not.toEqual(expect.arrayContaining(['candidateKeys']));
    for (const d of log.drafts) expect(d).not.toHaveProperty('errorLabel');
  });
});
