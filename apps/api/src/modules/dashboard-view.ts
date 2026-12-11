// Pure helpers for the dashboard: top campaigns and month pacing. Pacing uses the Budget Guard rule so both agree.
import { guardDecide, type GuardBudget } from '@ads/engine';

export interface CampaignDayRow {
  accountId: string;
  currency: string;
  campaignId: string;
  campaignName: string;
  date: string;
  cost: number;
  conversions: number;
  value: number;
  budgetAmount: number;
  budgetResource: string;
  budgetShared: boolean;
  /** Set for sub-campaign rows (TikTok ad groups): topCampaigns rolls them up to this campaign. */
  parentCampaignId?: string;
}

export interface CampaignView {
  account_id: string;
  campaign_id: string;
  campaign_name: string;
  currency: string;
  spend: number;
  conversions: number;
  value: number;
  cpa: number | null;
  roas: number;
  finding: string | null;
}

export function topCampaigns(rows: CampaignDayRow[], findings: Map<string, string>, limit = 10): CampaignView[] {
  const byCampaign = new Map<string, CampaignView>();
  for (const r of rows) {
    // Ad-group rows count toward their campaign. daily_metrics holds no campaign name for them, so the id stands in.
    const id = r.parentCampaignId ?? r.campaignId;
    const key = `${r.accountId}:${id}`;
    const c = byCampaign.get(key) ?? {
      account_id: r.accountId, campaign_id: id, campaign_name: r.parentCampaignId ?? r.campaignName, currency: r.currency,
      spend: 0, conversions: 0, value: 0, cpa: null, roas: 0, finding: findings.get(id) ?? null,
    };
    c.spend += r.cost;
    c.conversions += r.conversions;
    c.value += r.value;
    byCampaign.set(key, c);
  }
  return [...byCampaign.values()]
    .map((c) => ({ ...c, cpa: c.conversions > 0 ? c.spend / c.conversions : null, roas: c.spend > 0 ? c.value / c.spend : 0 }))
    .sort((a, b) => b.spend - a.spend)
    .slice(0, limit);
}

export type PacingView =
  | { status: 'not_set' }
  | { status: 'ok' | 'over' | 'full'; monthlyBudget: number; monthToDate: number; dailyBudget: number; projected: number };

const bangkokDay = (now: Date): string => new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

/** `rows`: one account's campaign days. The daily budget is each campaign's latest row, shared budgets counted once. */
export function pacingFor(input: { now: Date; monthlyBudget: number; rows: CampaignDayRow[] }): PacingView {
  if (input.monthlyBudget <= 0) return { status: 'not_set' };
  const today = bangkokDay(input.now);
  const monthStart = `${today.slice(0, 8)}01`;
  let before = 0;
  let todaySpend = 0;
  const latest = new Map<string, CampaignDayRow>();
  for (const r of input.rows) {
    if (r.date >= monthStart && r.date < today) before += r.cost;
    if (r.date === today) todaySpend += r.cost;
    const seen = latest.get(r.campaignId);
    if (!seen || r.date > seen.date) latest.set(r.campaignId, r);
  }
  const budgets = new Map<string, GuardBudget>();
  for (const r of latest.values()) {
    if (!budgets.has(r.budgetResource)) {
      budgets.set(r.budgetResource, { resource: r.budgetResource, campaignId: r.campaignId, campaignName: r.campaignName, amount: r.budgetAmount, referenceCount: r.budgetShared ? 2 : 1, campaignCount: 1 });
    }
  }
  const d = guardDecide({ now: input.now, monthlyBudget: input.monthlyBudget, spentBeforeToday: before, spentToday: todaySpend, budgets: [...budgets.values()], maxChangePct: 30, fastPct: 50 });
  const status = d.status === 'not_set' ? 'ok' : d.status;
  const dailyBudget = [...budgets.values()].reduce((s, b) => s + b.amount, 0);
  return { status, monthlyBudget: input.monthlyBudget, monthToDate: before + todaySpend, dailyBudget, projected: d.projected };
}
