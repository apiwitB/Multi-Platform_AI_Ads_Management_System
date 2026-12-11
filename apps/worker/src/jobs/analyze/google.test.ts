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
function fakeGoogle(): GoogleAdsClient {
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
        return [{ campaign: { id: '42' }, searchTermView: { searchTerm: 'ฟรี', status: 'NONE' }, metrics: { clicks: '40', costMicros: '1500000000', conversions: 0 } }];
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
});
