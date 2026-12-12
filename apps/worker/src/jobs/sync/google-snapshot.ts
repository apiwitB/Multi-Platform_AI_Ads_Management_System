// Store Google performance for the web insight page (/insights/performance), per range: last 7 / 30 / 90 days up to yesterday.
// Each (account, range) snapshot is replaced as a whole, so keywords that disappeared do not linger.
// Read-only insight data: nothing here feeds the rules (they use the in-memory sync rows of the analyze window).
import { and, eq } from 'drizzle-orm';
import { fetchCampaignDaily, fetchKeywordPerf, fetchSearchTermPerf, type GoogleAdsClient, type KeywordPerfRow, type SearchTermPerfRow } from '@ads/clients';
import { keywordStats, searchTermStats, withOrg, type AppDb } from '@ads/db';
import { upsertCampaignDaily } from './campaign-daily.js';
import { bangkokDay } from '../shared/dates.js';

export const INSIGHT_RANGES = [7, 30, 90] as const;
export type InsightRange = (typeof INSIGHT_RANGES)[number];
export interface SnapshotWindow { from: string; to: string }

type Tx = Pick<AppDb, 'insert' | 'delete'>;
const CHUNK = 500;

/** Last `days` days up to yesterday (Asia/Bangkok). */
export function rangeWindow(days: number, now: Date): SnapshotWindow {
  return { from: bangkokDay(-days, now), to: bangkokDay(-1, now) };
}

/** One row per ad group + criterion (the API can repeat a keyword across segments): metrics summed. */
export function mergeKeywords(rows: KeywordPerfRow[]): KeywordPerfRow[] {
  const out = new Map<string, KeywordPerfRow>();
  for (const r of rows) {
    if (!r.adGroupId || !r.criterionId) continue;
    const key = `${r.adGroupId}~${r.criterionId}`;
    const prev = out.get(key);
    out.set(key, prev
      ? { ...prev, clicks: prev.clicks + r.clicks, impressions: prev.impressions + r.impressions, cost: prev.cost + r.cost, conversions: prev.conversions + r.conversions }
      : { ...r });
  }
  return [...out.values()];
}

/** One row per campaign + term (the same term shows up per ad group / keyword): metrics summed. */
export function mergeSearchTerms(rows: SearchTermPerfRow[]): SearchTermPerfRow[] {
  const out = new Map<string, SearchTermPerfRow>();
  for (const r of rows) {
    if (!r.campaignId || !r.term) continue;
    const key = `${r.campaignId}~${r.term.toLowerCase()}`;
    const prev = out.get(key);
    out.set(key, prev
      ? { ...prev, clicks: prev.clicks + r.clicks, impressions: prev.impressions + r.impressions, cost: prev.cost + r.cost, conversions: prev.conversions + r.conversions,
          // ADDED/EXCLUDED on any part wins over NONE, so the page shows the term is already handled.
          status: prev.status === 'NONE' || !prev.status ? r.status : prev.status }
      : { ...r });
  }
  return [...out.values()];
}

const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

export async function replaceGoogleSnapshot(
  tx: Tx, orgId: string, adAccountId: string, rangeDays: number, w: SnapshotWindow, kw: KeywordPerfRow[], st: SearchTermPerfRow[],
): Promise<{ keywords: number; searchTerms: number }> {
  const keywords = mergeKeywords(kw);
  const terms = mergeSearchTerms(st);
  // RLS (withOrg) already limits the delete to this org; account + range keep the other snapshots.
  await tx.delete(keywordStats).where(and(eq(keywordStats.adAccountId, adAccountId), eq(keywordStats.rangeDays, rangeDays)));
  await tx.delete(searchTermStats).where(and(eq(searchTermStats.adAccountId, adAccountId), eq(searchTermStats.rangeDays, rangeDays)));
  for (const part of chunks(keywords)) {
    await tx.insert(keywordStats).values(part.map((k) => ({
      orgId, adAccountId, platform: 'google' as const, campaignId: k.campaignId, adGroupId: k.adGroupId, adGroupName: k.adGroupName,
      criterionId: k.criterionId, text: k.text, matchType: k.matchType, status: k.status, clicks: k.clicks, impressions: k.impressions,
      cost: k.cost.toFixed(2), conversions: k.conversions.toFixed(2), rangeDays, windowFrom: w.from, windowTo: w.to,
    })));
  }
  for (const part of chunks(terms)) {
    await tx.insert(searchTermStats).values(part.map((t) => ({
      orgId, adAccountId, platform: 'google' as const, campaignId: t.campaignId, term: t.term, status: t.status, clicks: t.clicks,
      impressions: t.impressions, cost: t.cost.toFixed(2), conversions: t.conversions.toFixed(2), rangeDays, windowFrom: w.from, windowTo: w.to,
    })));
  }
  return { keywords: keywords.length, searchTerms: terms.length };
}

/**
 * Insight sync (read-only GAQL): campaign daily for the last 90 days, then keyword + search-term snapshots
 * for each range. Each range is written in its own transaction, so one failing range keeps the others.
 */
export async function syncGoogleInsights(
  db: AppDb, google: GoogleAdsClient, orgId: string, adAccountId: string, customerId: string, now: Date,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const longest = rangeWindow(Math.max(...INSIGHT_RANGES), now);
  const daily = await fetchCampaignDaily(google, customerId, longest.from, longest.to);
  await withOrg(db, orgId, (tx) => upsertCampaignDaily(tx, orgId, adAccountId, daily));
  out.daily = daily.length;
  for (const days of INSIGHT_RANGES) {
    const w = rangeWindow(days, now);
    try {
      const kw = await fetchKeywordPerf(google, customerId, w.from, w.to);
      const st = await fetchSearchTermPerf(google, customerId, w.from, w.to);
      out[`d${days}`] = await withOrg(db, orgId, (tx) => replaceGoogleSnapshot(tx, orgId, adAccountId, days, w, kw, st));
    } catch (err) {
      out[`d${days}`] = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return out;
}
