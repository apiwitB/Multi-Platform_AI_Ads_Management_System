// KPI per campaign for a window (docs/design/06 §1). Pure. Money in THB (major units).

export interface DailyRow {
  date: string; // YYYY-MM-DD
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionsValue: number;
}

export interface Kpi {
  spend: number;
  clicks: number;
  impressions: number;
  conversions: number;
  value: number;
  ctr: number; // percent
  cpc: number | null;
  cpa: number | null;
  roas: number;
  daysWithData: number;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function kpiOf(rows: DailyRow[]): Kpi {
  let spend = 0, clicks = 0, impressions = 0, conversions = 0, value = 0, days = 0;
  for (const r of rows) {
    spend += r.cost;
    clicks += r.clicks;
    impressions += r.impressions;
    conversions += r.conversions;
    value += r.conversionsValue;
    if (r.cost > 0) days++;
  }
  return {
    spend: r2(spend),
    clicks,
    impressions,
    conversions: r2(conversions),
    value: r2(value),
    ctr: impressions ? r2((clicks / impressions) * 100) : 0,
    cpc: clicks ? r2(spend / clicks) : null,
    cpa: conversions > 0 ? r2(spend / conversions) : null,
    roas: spend > 0 ? r2(value / spend) : 0,
    daysWithData: days,
  };
}

/** Inclusive date window check, dates as YYYY-MM-DD strings. */
export const inWindow = (d: string, from: string, to: string): boolean => d >= from && d <= to;
