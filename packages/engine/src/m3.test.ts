import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { kpiOf, buildGoogleCandidates, validatePicks, runStage, googleOptimizationJsonSchema, googleOptimizationZod, type CampaignInfo, type Candidate, type CandidateRules } from './index.js';

const rules: CandidateRules = { targetRoas: 4, maxChangePct: 30, kwMinClicks: 30, kwMinCost: 1000, stMinClicks: 30, stMinCost: 1000, maxNegatives: 10, maxPausesPerCampaign: 2, brandTerms: ['ซีบรีซ', 'seabreeze'] };
const day = (cost: number, conv = 0, value = 0) => ({ date: '2026-12-01', cost, clicks: 10, impressions: 100, conversions: conv, conversionsValue: value });
const emptyKpi = kpiOf([]);

describe('kpiOf', () => {
  it('computes spend, roas, cpa and days with data', () => {
    const k = kpiOf([day(100, 2, 500), day(0), day(300, 0, 600)]);
    expect(k).toMatchObject({ spend: 400, conversions: 2, value: 1100, roas: 2.75, cpa: 200, daysWithData: 2 });
  });
  it('cpa is null without conversions', () => expect(kpiOf([day(50)]).cpa).toBeNull());
});

const camp = (over: Partial<CampaignInfo> = {}): CampaignInfo => ({
  campaignId: '42', campaignName: 'Search A', channelType: 'SEARCH', status: 'ENABLED', budgetAmount: 500, budgetResource: 'customers/1/campaignBudgets/9',
  budgetShared: false, current: kpiOf([day(1000, 10, 5000)]), previous: emptyKpi, eligible: true, ...over,
});

describe('buildGoogleCandidates', () => {
  it('budget up when ROAS meets target, step capped at 20%', () => {
    const c = buildGoogleCandidates([camp()], [], [], rules);
    expect(c[0]).toMatchObject({ candidate_id: 'budget-42-up', kind: 'set_campaign_budget', before_amount: 500, after_amount: 600, change_pct: 20 });
  });
  it('no budget candidate when not eligible or shared', () => {
    expect(buildGoogleCandidates([camp({ eligible: false })], [], [], rules)).toHaveLength(0);
    expect(buildGoogleCandidates([camp({ budgetShared: true })], [], [], rules)).toHaveLength(0);
  });
  it('budget down when far below target ROAS', () => {
    const bad = camp({ current: kpiOf([day(1000, 1, 500)]) });
    expect(buildGoogleCandidates([bad], [], [], rules)[0]).toMatchObject({ candidate_id: 'budget-42-down', after_amount: 400 });
  });
  it('pauses only no-conversion, non-brand keywords and keeps 2 enabled per ad group', () => {
    const kws = [
      { campaignId: '42', adGroupId: 'g1', adGroupName: 'G', criterionId: 'k1', text: 'ราคาถูก', matchType: 'BROAD', status: 'ENABLED', clicks: 50, cost: 2000, conversions: 0 },
      { campaignId: '42', adGroupId: 'g1', adGroupName: 'G', criterionId: 'k2', text: 'ซีบรีซ รีวิว', matchType: 'BROAD', status: 'ENABLED', clicks: 50, cost: 2000, conversions: 0 },
      { campaignId: '42', adGroupId: 'g1', adGroupName: 'G', criterionId: 'k3', text: 'ดีมาก', matchType: 'EXACT', status: 'ENABLED', clicks: 50, cost: 2000, conversions: 3 },
    ];
    const pauses = buildGoogleCandidates([camp()], kws, [], rules).filter((c) => c.kind === 'pause_keyword');
    expect(pauses.map((p) => (p as { criterion_id: string }).criterion_id)).toEqual(['k1']);
  });
  it('negatives skip already-added terms and brand; capped per campaign', () => {
    const terms = [
      { campaignId: '42', term: 'ฟรี', status: 'NONE', clicks: 40, cost: 1500, conversions: 0 },
      { campaignId: '42', term: 'ฟรี ดาวน์โหลด', status: 'ADDED', clicks: 40, cost: 1500, conversions: 0 },
      { campaignId: '42', term: 'seabreeze รีวิว', status: 'NONE', clicks: 40, cost: 1500, conversions: 0 },
    ];
    const negs = buildGoogleCandidates([camp()], [], terms, rules).filter((c) => c.kind === 'add_negative_keywords');
    expect(negs).toHaveLength(1);
    expect((negs[0] as { search_term: string }).search_term).toBe('ฟรี');
  });
});

describe('validatePicks', () => {
  const cands: Candidate[] = buildGoogleCandidates([camp()], [], [], rules);
  const pick = (id: string) => ({ candidate_id: id, reason: 'r', expected_impact: 'i', risk: 'k', confidence: 80 });
  it('keeps known ids, drops invented and duplicate ids', () => {
    const r = validatePicks([pick('budget-42-up'), pick('budget-42-up'), pick('made-up-1')], cands);
    expect(r.valid).toHaveLength(1);
    expect(r.rejected.map((x) => x.reason)).toEqual(['duplicate pick', 'candidate_id not in candidate list']);
  });
});

describe('runStage', () => {
  const okBody = (text: string) => new Response(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
  const args = (fetchImpl: typeof fetch, maxAttempts = 2) => ({
    stage: 'optimization', model: 'm', system: 's', user: 'u', schemaName: googleOptimizationJsonSchema && 'google_optimization',
    jsonSchema: googleOptimizationJsonSchema as unknown as Record<string, unknown>, zod: googleOptimizationZod, apiKey: 'k', fetchImpl, maxAttempts,
  });
  it('parses a valid strict-schema answer', async () => {
    const fetchImpl = (async () => okBody(JSON.stringify({ proposals: [] }))) as typeof fetch;
    const r = await runStage(args(fetchImpl));
    expect(r.ok && r.data).toEqual({ proposals: [] });
  });
  it('retries once after schema failure, then fails closed', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return okBody(JSON.stringify({ proposals: [{ candidate_id: 'x' }] }));
    }) as typeof fetch;
    const r = await runStage(args(fetchImpl));
    expect(r.ok).toBe(false);
    expect(calls).toBe(2);
  });
  it('sends the strict json_schema format', async () => {
    let body: { text?: { format?: { strict?: boolean; type?: string } } } = {};
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return okBody('{"proposals":[]}');
    }) as typeof fetch;
    await runStage(args(fetchImpl));
    expect(body.text?.format).toMatchObject({ type: 'json_schema', strict: true });
  });
  it('zod schema rejects confidence out of range', () => {
    expect(googleOptimizationZod.safeParse({ proposals: [{ candidate_id: 'a', reason: 'r', expected_impact: '', risk: '', confidence: 101 }] }).success).toBe(false);
    void z;
  });
});
