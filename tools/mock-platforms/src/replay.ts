// Read-only replay of a Google Ads export (GAQL REST JSON files) under a FAKE customer id. Dev only.
// Lets sync/analyze run end to end on real-shaped data with no call to Google.
// The export's real customer id is rewritten to REPLAY_CUSTOMER on load, so it never reaches the DB.
// Every mutate for REPLAY_CUSTOMER is refused: this account can never be written, even by mistake.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REPLAY_CUSTOMER = '9990000097';
/**
 * keywords.txt and Search-Terms.txt may be exported two ways:
 * - with `segments.date` (one row per day): any range works, rows are filtered to the query's dates;
 * - as totals over ONE period (no date): only a query over a range of that length gets them (default 30 days),
 *   so no other range is shown with the wrong numbers.
 */
export const REPLAY_PERIOD_DAYS = Number(process.env.MOCK_GOOGLE_REPLAY_PERIOD_DAYS ?? 30);

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const dateRange = (q: string): [string, string] | null => {
  const m = q.match(/BETWEEN '([^']+)' AND '([^']+)'/);
  return m ? [m[1]!, m[2]!] : null;
};
export const spanDays = (q: string): number | null => {
  const r = dateRange(q);
  return r ? Math.round((Date.parse(`${r[1]}T00:00:00Z`) - Date.parse(`${r[0]}T00:00:00Z`)) / 86_400_000) + 1 : null;
};

/** Rows for a ranged query: filter by date when the export has it, else the single-period rule above. */
export function rowsForRange(rows: Row[], q: string): Row[] {
  const r = dateRange(q);
  if (rows.some((x) => x.segments?.date)) {
    if (!r) return [];
    return rows.filter((x) => x.segments?.date >= r[0] && x.segments?.date <= r[1]);
  }
  return spanDays(q) === REPLAY_PERIOD_DAYS ? rows : [];
}
interface Replay { daily: Row[]; campaigns: Row[]; keywords: Row[]; searchTerms: Row[]; negatives: Row[] }

const FILES = {
  daily: '7-30-90days.txt',
  campaigns: 'campaigns.txt',
  keywords: 'keywords.txt',
  searchTerms: 'Search-Terms.txt',
  negatives: 'Negative-keywords-Campaign.txt',
} as const;

function load(dir: string, file: string): Row[] {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  // Rewrite every "customers/<real id>/" to the fake id before parsing.
  const text = readFileSync(path, 'utf8').replace(/customers\/\d{10}\//g, `customers/${REPLAY_CUSTOMER}/`);
  return (JSON.parse(text) as Array<{ results?: Row[] }>).flatMap((b) => b.results ?? []);
}

export function loadReplay(dir: string | undefined): Replay | null {
  if (!dir) return null;
  const r: Replay = {
    daily: load(dir, FILES.daily),
    campaigns: load(dir, FILES.campaigns),
    keywords: load(dir, FILES.keywords),
    searchTerms: load(dir, FILES.searchTerms),
    negatives: load(dir, FILES.negatives),
  };
  console.log(`replay: customer ${REPLAY_CUSTOMER} from ${dir} (daily ${r.daily.length}, campaigns ${r.campaigns.length}, keywords ${r.keywords.length}, search terms ${r.searchTerms.length}, negatives ${r.negatives.length})`);
  return r;
}

const between = (q: string): [string, string] | null => {
  const m = q.match(/BETWEEN '([^']+)' AND '([^']+)'/);
  return m ? [m[1]!, m[2]!] : null;
};
const idIn = (q: string, field: string): string | undefined => q.match(new RegExp(`${field.replace('.', '\\.')} = (\\d+)`))?.[1];

/** Campaign meta (channel, budget) keyed by campaign id, from campaigns.txt. */
function meta(r: Replay): Map<string, Row> {
  return new Map(r.campaigns.map((c) => [String(c.campaign.id), c]));
}
const withBudget = (c: Row): Row => ({
  campaign: { ...c.campaign, campaignBudget: c.campaignBudget?.resourceName },
  campaignBudget: { amountMicros: c.campaignBudget?.amountMicros ?? '0', referenceCount: '1', explicitlyShared: false },
});

/** Answers a searchStream query for REPLAY_CUSTOMER. */
export function replaySearch(r: Replay, q: string): Row[] {
  if (q.includes('FROM customer WHERE segments.date')) {
    const [from, to] = between(q) ?? ['', ''];
    const byDate = new Map<string, number>();
    for (const d of r.daily) {
      const date = String(d.segments.date);
      if (date >= from && date <= to) byDate.set(date, (byDate.get(date) ?? 0) + Number(d.metrics.costMicros ?? 0));
    }
    return [...byDate].map(([date, micros]) => ({ segments: { date }, metrics: { costMicros: String(micros) } }));
  }
  if (q.includes('FROM campaign WHERE segments.date')) {
    const [from, to] = between(q) ?? ['', ''];
    const m = meta(r);
    return r.daily
      .filter((d) => d.segments.date >= from && d.segments.date <= to)
      .map((d) => {
        const c = m.get(String(d.campaign.id));
        const b = c ? withBudget(c) : { campaign: {}, campaignBudget: {} };
        return {
          campaign: { ...d.campaign, advertisingChannelType: c?.campaign.advertisingChannelType ?? 'SEARCH', campaignBudget: b.campaign.campaignBudget },
          campaignBudget: b.campaignBudget,
          segments: d.segments,
          metrics: d.metrics,
        };
      });
  }
  if (q.includes('FROM campaign WHERE campaign.status')) {
    return r.campaigns.filter((c) => c.campaign.status === 'ENABLED').map(withBudget);
  }
  if (q.includes('FROM campaign WHERE campaign.id')) {
    const id = idIn(q, 'campaign.id');
    return r.campaigns.filter((c) => String(c.campaign.id) === id).map(withBudget);
  }
  if (q.includes('FROM keyword_view')) return rowsForRange(r.keywords, q);
  if (q.includes('FROM ad_group_criterion WHERE ad_group.id')) {
    const ag = idIn(q, 'ad_group.id');
    const crit = idIn(q, 'ad_group_criterion.criterion_id');
    const bidding = (cid: string) => meta(r).get(cid)?.campaign.biddingStrategyType ?? '';
    // A date-segmented export repeats each keyword per day: the live read wants one row per criterion.
    const one = new Map<string, Row>();
    for (const k of r.keywords) {
      if (String(k.adGroup.id) !== ag || (crit && String(k.adGroupCriterion.criterionId) !== crit)) continue;
      one.set(String(k.adGroupCriterion.criterionId), k);
    }
    return [...one.values()].map((k) => ({ ...k, campaign: { ...k.campaign, biddingStrategyType: bidding(String(k.campaign.id)) } }));
  }
  // Budget Guard asks for today's terms only; the export has no daily split, so none.
  if (q.includes('FROM search_term_view WHERE segments.date =')) return [];
  if (q.includes('FROM search_term_view')) return rowsForRange(r.searchTerms, q);
  if (q.includes('FROM campaign_criterion')) {
    const id = idIn(q, 'campaign.id');
    return r.negatives.filter((n) => String(n.campaign.id) === id);
  }
  return [];
}
