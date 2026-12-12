// Google sync reads (docs/design/04 §3): campaign daily metrics, keyword and search-term performance.
// Plain data out; the worker maps it to engine types. Ids are validated before they reach GAQL.
import type { GoogleAdsClient } from './google-ads.js';
import { assertCid } from './google-ads.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const range = (from: string, to: string): string => {
  if (!DATE.test(from) || !DATE.test(to)) throw new Error('dates must be YYYY-MM-DD');
  return `segments.date BETWEEN '${from}' AND '${to}'`;
};
/** Safe deep read: returns undefined on any missing step. */
const at = (o: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
const n = (v: unknown): number => Number(v ?? 0) || 0;
const micros = (v: unknown): number => n(v) / 1e6;

export interface CampaignDayRow {
  campaignId: string;
  campaignName: string;
  channelType: string;
  status: string;
  budgetAmount: number;
  budgetResource: string;
  budgetShared: boolean;
  date: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionsValue: number;
}

export async function fetchCampaignDaily(client: GoogleAdsClient, customerId: string, from: string, to: string): Promise<CampaignDayRow[]> {
  const rows = (await client.search(
    assertCid(customerId),
    'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ' +
      'campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.reference_count, campaign_budget.explicitly_shared, ' +
      `segments.date, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value ` +
      `FROM campaign WHERE ${range(from, to)} AND campaign.status != 'REMOVED'`,
  )) as unknown[];
  return rows.map((r) => ({
    campaignId: String(at(r, 'campaign', 'id') ?? ''),
    campaignName: String(at(r, 'campaign', 'name') ?? ''),
    channelType: String(at(r, 'campaign', 'advertisingChannelType') ?? ''),
    status: String(at(r, 'campaign', 'status') ?? ''),
    budgetAmount: micros(at(r, 'campaignBudget', 'amountMicros')),
    budgetResource: String(at(r, 'campaign', 'campaignBudget') ?? ''),
    budgetShared: n(at(r, 'campaignBudget', 'referenceCount')) > 1 || at(r, 'campaignBudget', 'explicitlyShared') === true,
    date: String(at(r, 'segments', 'date') ?? ''),
    cost: micros(at(r, 'metrics', 'costMicros')),
    clicks: n(at(r, 'metrics', 'clicks')),
    impressions: n(at(r, 'metrics', 'impressions')),
    conversions: n(at(r, 'metrics', 'conversions')),
    conversionsValue: n(at(r, 'metrics', 'conversionsValue')),
  }));
}

export interface KeywordPerfRow {
  campaignId: string;
  adGroupId: string;
  adGroupName: string;
  criterionId: string;
  text: string;
  matchType: string;
  status: string;
  clicks: number;
  impressions: number;
  cost: number;
  conversions: number;
}

export async function fetchKeywordPerf(client: GoogleAdsClient, customerId: string, from: string, to: string): Promise<KeywordPerfRow[]> {
  const rows = (await client.search(
    assertCid(customerId),
    'SELECT campaign.id, ad_group.id, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ' +
      'ad_group_criterion.keyword.match_type, ad_group_criterion.status, metrics.clicks, metrics.impressions, metrics.cost_micros, metrics.conversions ' +
      `FROM keyword_view WHERE ${range(from, to)} AND ad_group_criterion.status != 'REMOVED'`,
  )) as unknown[];
  return rows.map((r) => ({
    campaignId: String(at(r, 'campaign', 'id') ?? ''),
    adGroupId: String(at(r, 'adGroup', 'id') ?? ''),
    adGroupName: String(at(r, 'adGroup', 'name') ?? ''),
    criterionId: String(at(r, 'adGroupCriterion', 'criterionId') ?? ''),
    text: String(at(r, 'adGroupCriterion', 'keyword', 'text') ?? ''),
    matchType: String(at(r, 'adGroupCriterion', 'keyword', 'matchType') ?? ''),
    status: String(at(r, 'adGroupCriterion', 'status') ?? ''),
    clicks: n(at(r, 'metrics', 'clicks')),
    impressions: n(at(r, 'metrics', 'impressions')),
    cost: micros(at(r, 'metrics', 'costMicros')),
    conversions: n(at(r, 'metrics', 'conversions')),
  }));
}

export interface SearchTermPerfRow {
  campaignId: string;
  term: string;
  status: string;
  clicks: number;
  impressions: number;
  cost: number;
  conversions: number;
}

export async function fetchSearchTermPerf(client: GoogleAdsClient, customerId: string, from: string, to: string): Promise<SearchTermPerfRow[]> {
  const rows = (await client.search(
    assertCid(customerId),
    'SELECT campaign.id, search_term_view.search_term, search_term_view.status, metrics.clicks, metrics.impressions, metrics.cost_micros, metrics.conversions ' +
      `FROM search_term_view WHERE ${range(from, to)}`,
  )) as unknown[];
  return rows.map((r) => ({
    campaignId: String(at(r, 'campaign', 'id') ?? ''),
    term: String(at(r, 'searchTermView', 'searchTerm') ?? '').trim(),
    status: String(at(r, 'searchTermView', 'status') ?? ''),
    clicks: n(at(r, 'metrics', 'clicks')),
    impressions: n(at(r, 'metrics', 'impressions')),
    cost: micros(at(r, 'metrics', 'costMicros')),
    conversions: n(at(r, 'metrics', 'conversions')),
  })).filter((r) => r.term !== '');
}
