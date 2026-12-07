// Rule-based candidates for Google (docs/design/06 §4). Pure. The AI may only pick from this list.
// Every number in a candidate comes from code. Ported from legacy/n8n/code/build-keyword-candidates.js
// and the budget rule in the design (step = min(max_budget_change_pct, 20)).
import type { Kpi } from './kpi.js';

export interface CampaignInfo {
  campaignId: string;
  campaignName: string;
  channelType: string;
  status: string;
  budgetAmount: number;
  budgetResource: string;
  budgetShared: boolean;
  current: Kpi;
  previous: Kpi;
  eligible: boolean; // budget_eligible: days, conversions, spend
}

export interface KeywordRow {
  campaignId: string;
  adGroupId: string;
  adGroupName: string;
  criterionId: string;
  text: string;
  matchType: string;
  status: string;
  clicks: number;
  cost: number;
  conversions: number;
}

export interface SearchTermRow {
  campaignId: string;
  term: string;
  status: string; // ADDED / EXCLUDED / NONE ...
  clicks: number;
  cost: number;
  conversions: number;
}

export interface CandidateRules {
  targetRoas: number;
  maxChangePct: number; // settings.max_budget_change_pct (<= 30)
  kwMinClicks: number;
  kwMinCost: number;
  stMinClicks: number;
  stMinCost: number;
  maxNegatives: number;
  maxPausesPerCampaign: number;
  brandTerms: string[];
}

export type Candidate =
  | {
      candidate_id: string;
      kind: 'set_campaign_budget';
      campaign_id: string;
      campaign_name: string;
      budget_resource: string;
      before_amount: number;
      after_amount: number;
      change_pct: number;
      metrics: { spend: number; conversions: number; roas: number; days_with_data: number };
      why: string;
    }
  | {
      candidate_id: string;
      kind: 'pause_keyword';
      campaign_id: string;
      campaign_name: string;
      ad_group_id: string;
      ad_group_name: string;
      criterion_id: string;
      keyword_text: string;
      match_type: string;
      metrics: { clicks: number; cost: number; conversions: number };
      why: string;
    }
  | {
      candidate_id: string;
      kind: 'add_negative_keywords';
      campaign_id: string;
      campaign_name: string;
      search_term: string;
      metrics: { clicks: number; cost: number; conversions: number };
      why: string;
    };

export function buildGoogleCandidates(
  campaigns: CampaignInfo[],
  keywords: KeywordRow[],
  terms: SearchTermRow[],
  r: CandidateRules,
): Candidate[] {
  const out: Candidate[] = [];
  const isBrand = (t: string): boolean => {
    const x = t.toLowerCase();
    return r.brandTerms.some((b) => x.includes(b.toLowerCase()));
  };
  const step = Math.min(r.maxChangePct, 20);

  // 1. Budget: only eligible, enabled, not shared budgets. Grow when ROAS meets target, cut when far below.
  for (const c of campaigns) {
    if (!c.eligible || c.status !== 'ENABLED' || c.budgetShared || c.budgetAmount <= 0) continue;
    const roas = c.current.roas;
    const up = c.current.conversions > 0 && roas >= r.targetRoas;
    const down = roas < r.targetRoas * 0.5 && c.current.spend > 0;
    if (!up && !down) continue;
    const dir = up ? 1 : -1;
    const after = Math.max(1, Math.round(c.budgetAmount * (1 + (dir * step) / 100)));
    if (after === Math.round(c.budgetAmount)) continue;
    out.push({
      candidate_id: `budget-${c.campaignId}-${up ? 'up' : 'down'}`,
      kind: 'set_campaign_budget',
      campaign_id: c.campaignId,
      campaign_name: c.campaignName,
      budget_resource: c.budgetResource,
      before_amount: c.budgetAmount,
      after_amount: after,
      change_pct: Math.round(((after - c.budgetAmount) / c.budgetAmount) * 1000) / 10,
      metrics: { spend: c.current.spend, conversions: c.current.conversions, roas, days_with_data: c.current.daysWithData },
      why: up ? `ROAS ${roas} เท่า ถึงเป้า ${r.targetRoas} เท่า` : `ROAS ${roas} เท่า ต่ำกว่าเป้า ${r.targetRoas} เท่ามาก`,
    });
  }

  // 2. Keywords to pause: enough clicks and cost, no conversions, not brand. Keep >= 2 enabled per ad group.
  const enabledPerGroup = new Map<string, number>();
  for (const k of keywords) if (k.status === 'ENABLED') enabledPerGroup.set(k.adGroupId, (enabledPerGroup.get(k.adGroupId) ?? 0) + 1);
  const pausesPerCampaign = new Map<string, number>();
  const pool = keywords
    .filter((k) => k.status === 'ENABLED' && k.clicks >= r.kwMinClicks && k.cost >= r.kwMinCost && k.conversions === 0 && !isBrand(k.text))
    .sort((a, b) => b.cost - a.cost);
  for (const k of pool) {
    const used = pausesPerCampaign.get(k.campaignId) ?? 0;
    if (used >= r.maxPausesPerCampaign) continue;
    const left = enabledPerGroup.get(k.adGroupId) ?? 0;
    if (left < 2) continue; // never empty an ad group
    enabledPerGroup.set(k.adGroupId, left - 1);
    pausesPerCampaign.set(k.campaignId, used + 1);
    out.push({
      candidate_id: `pause-${k.adGroupId}~${k.criterionId}`,
      kind: 'pause_keyword',
      campaign_id: k.campaignId,
      campaign_name: campaignName(campaigns, k.campaignId),
      ad_group_id: k.adGroupId,
      ad_group_name: k.adGroupName,
      criterion_id: k.criterionId,
      keyword_text: k.text,
      match_type: k.matchType,
      metrics: { clicks: k.clicks, cost: k.cost, conversions: k.conversions },
      why: `คลิก ${k.clicks} ครั้ง ค่าใช้จ่าย ${k.cost} บาท ไม่มี conversion`,
    });
  }

  // 3. Search terms to exclude: not already added or excluded, enough clicks and cost, no conversions, not brand.
  const keywordTexts = new Set(keywords.map((k) => k.text.toLowerCase()));
  const negPerCampaign = new Map<string, number>();
  const sorted = terms.filter((t) => t.clicks >= r.stMinClicks && t.cost >= r.stMinCost && t.conversions === 0).sort((a, b) => b.cost - a.cost);
  for (const t of sorted) {
    if (['ADDED', 'EXCLUDED', 'ADDED_EXCLUDED'].includes(t.status)) continue;
    if (isBrand(t.term) || keywordTexts.has(t.term.toLowerCase())) continue;
    const used = negPerCampaign.get(t.campaignId) ?? 0;
    if (used >= r.maxNegatives) continue;
    negPerCampaign.set(t.campaignId, used + 1);
    out.push({
      candidate_id: `neg-${t.campaignId}-${used + 1}`,
      kind: 'add_negative_keywords',
      campaign_id: t.campaignId,
      campaign_name: campaignName(campaigns, t.campaignId),
      search_term: t.term,
      metrics: { clicks: t.clicks, cost: t.cost, conversions: t.conversions },
      why: `คลิก ${t.clicks} ครั้ง ค่าใช้จ่าย ${t.cost} บาท ไม่มี conversion`,
    });
  }
  return out;
}

function campaignName(campaigns: CampaignInfo[], id: string): string {
  return campaigns.find((c) => c.campaignId === id)?.campaignName ?? '';
}
