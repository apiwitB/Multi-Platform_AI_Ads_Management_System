// Performance insight view: group raw synced rows by level, apply filters, derive ratios (pure, unit-tested).
// Every ratio comes from the stored metrics; a ratio with a zero denominator is null, never 0 (iron rule #6).
export const PERFORMANCE_LEVELS = ['campaign', 'ad_group', 'keyword', 'search_term'] as const;
export type PerformanceLevel = (typeof PERFORMANCE_LEVELS)[number];

export interface DailyIn {
  entityExternalId: string; entityName: string; date: string; status: string; channelType: string;
  cost: string; clicks: number; impressions: number; conversions: string; conversionsValue: string; budgetAmount: string;
}
export interface KeywordIn {
  campaignId: string; adGroupId: string; adGroupName: string; criterionId: string; text: string; matchType: string; status: string;
  clicks: number; impressions: number; cost: string; conversions: string;
}
export interface SearchTermIn {
  campaignId: string; term: string; status: string; clicks: number; impressions: number; cost: string; conversions: string;
}

export interface PerformanceFilters {
  campaignId?: string | undefined; adGroupId?: string | undefined; status?: string | undefined; matchType?: string | undefined; q?: string | undefined;
  /** Spent money with zero conversions. */
  waste?: boolean;
}

export interface PerformanceRow {
  key: string; name: string; campaignId: string; campaignName: string; adGroupId: string | null; adGroupName: string | null;
  matchType: string | null; status: string; channelType: string | null; budget: number | null; days: number | null;
  cost: number; clicks: number; impressions: number; conversions: number; conversionsValue: number | null;
  ctr: number | null; cpc: number | null; cvr: number | null; cpa: number | null; roas: number | null;
}

export interface Totals { cost: number; clicks: number; impressions: number; conversions: number; conversionsValue: number | null; cpa: number | null; ctr: number | null }

const num = (v: string | number): number => Number(v) || 0;
const div = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const round2 = (n: number): number => Math.round(n * 100) / 100;

function withRatios(r: Omit<PerformanceRow, 'ctr' | 'cpc' | 'cvr' | 'cpa' | 'roas'>): PerformanceRow {
  return {
    ...r,
    cost: round2(r.cost),
    conversions: round2(r.conversions),
    ctr: div(r.clicks, r.impressions),
    cpc: div(r.cost, r.clicks),
    cvr: div(r.conversions, r.clicks),
    cpa: div(r.cost, r.conversions),
    roas: r.conversionsValue === null ? null : div(r.conversionsValue, r.cost),
  };
}

/** Latest known name per campaign id (from daily rows; any date). */
export function campaignNames(daily: Array<Pick<DailyIn, 'entityExternalId' | 'entityName' | 'date'>>): Map<string, string> {
  const latest = new Map<string, { date: string; name: string }>();
  for (const d of daily) {
    const prev = latest.get(d.entityExternalId);
    if (!prev || d.date >= prev.date) latest.set(d.entityExternalId, { date: d.date, name: d.entityName });
  }
  return new Map([...latest].map(([id, v]) => [id, v.name]));
}

export function campaignRows(daily: DailyIn[]): PerformanceRow[] {
  const by = new Map<string, DailyIn[]>();
  for (const d of daily) by.set(d.entityExternalId, [...(by.get(d.entityExternalId) ?? []), d]);
  return [...by].map(([id, days]) => {
    const last = days.reduce((a, b) => (b.date > a.date ? b : a));
    const sum = (f: (d: DailyIn) => number) => days.reduce((s, d) => s + f(d), 0);
    return withRatios({
      key: id, name: last.entityName || id, campaignId: id, campaignName: last.entityName || id, adGroupId: null, adGroupName: null,
      matchType: null, status: last.status, channelType: last.channelType || null, budget: num(last.budgetAmount), days: days.length,
      cost: sum((d) => num(d.cost)), clicks: sum((d) => d.clicks), impressions: sum((d) => d.impressions),
      conversions: sum((d) => num(d.conversions)), conversionsValue: sum((d) => num(d.conversionsValue)),
    });
  });
}

export function adGroupRows(kws: KeywordIn[], names: Map<string, string>): PerformanceRow[] {
  const by = new Map<string, KeywordIn[]>();
  for (const k of kws) by.set(k.adGroupId, [...(by.get(k.adGroupId) ?? []), k]);
  return [...by].map(([id, ks]) => {
    const first = ks[0]!;
    const sum = (f: (k: KeywordIn) => number) => ks.reduce((s, k) => s + f(k), 0);
    const anyEnabled = ks.some((k) => k.status === 'ENABLED');
    return withRatios({
      key: id, name: first.adGroupName || id, campaignId: first.campaignId, campaignName: names.get(first.campaignId) ?? first.campaignId,
      adGroupId: id, adGroupName: first.adGroupName || id, matchType: null,
      // Ad group status is not synced; "has an enabled keyword" is the honest proxy.
      status: anyEnabled ? 'ENABLED' : 'PAUSED', channelType: null, budget: null, days: null,
      cost: sum((k) => num(k.cost)), clicks: sum((k) => k.clicks), impressions: sum((k) => k.impressions),
      conversions: sum((k) => num(k.conversions)), conversionsValue: null,
    });
  });
}

export function keywordRows(kws: KeywordIn[], names: Map<string, string>): PerformanceRow[] {
  return kws.map((k) => withRatios({
    key: `${k.adGroupId}~${k.criterionId}`, name: k.text, campaignId: k.campaignId, campaignName: names.get(k.campaignId) ?? k.campaignId,
    adGroupId: k.adGroupId, adGroupName: k.adGroupName || k.adGroupId, matchType: k.matchType || null, status: k.status,
    channelType: null, budget: null, days: null,
    cost: num(k.cost), clicks: k.clicks, impressions: k.impressions, conversions: num(k.conversions), conversionsValue: null,
  }));
}

export function searchTermRows(sts: SearchTermIn[], names: Map<string, string>): PerformanceRow[] {
  return sts.map((t) => withRatios({
    key: `${t.campaignId}~${t.term}`, name: t.term, campaignId: t.campaignId, campaignName: names.get(t.campaignId) ?? t.campaignId,
    adGroupId: null, adGroupName: null, matchType: null, status: t.status, channelType: null, budget: null, days: null,
    cost: num(t.cost), clicks: t.clicks, impressions: t.impressions, conversions: num(t.conversions), conversionsValue: null,
  }));
}

export function applyFilters(rows: PerformanceRow[], f: PerformanceFilters): PerformanceRow[] {
  const q = f.q?.trim().toLowerCase();
  return rows.filter((r) =>
    (!f.campaignId || r.campaignId === f.campaignId)
    && (!f.adGroupId || r.adGroupId === f.adGroupId)
    && (!f.status || r.status === f.status)
    && (!f.matchType || r.matchType === f.matchType)
    && (!q || r.name.toLowerCase().includes(q) || r.campaignName.toLowerCase().includes(q) || (r.adGroupName ?? '').toLowerCase().includes(q))
    && (!f.waste || (r.cost > 0 && r.conversions === 0)));
}

export function totalsOf(rows: PerformanceRow[]): Totals {
  const cost = round2(rows.reduce((s, r) => s + r.cost, 0));
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  const conversions = round2(rows.reduce((s, r) => s + r.conversions, 0));
  const hasValue = rows.some((r) => r.conversionsValue !== null);
  const conversionsValue = hasValue ? round2(rows.reduce((s, r) => s + (r.conversionsValue ?? 0), 0)) : null;
  return { cost, clicks, impressions, conversions, conversionsValue, cpa: div(cost, conversions), ctr: div(clicks, impressions) };
}

/** Sorted by cost (highest first) so the money is on top by default. */
export const byCostDesc = (a: PerformanceRow, b: PerformanceRow): number => b.cost - a.cost;
