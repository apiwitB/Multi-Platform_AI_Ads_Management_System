// Read side for Google proposals: GAQL per change type, parsed to GoogleLive (docs/design/02 §6).
// Port of legacy/n8n/code/build-read-request.js + check-current-value.js (parsing part).
import { PlatformError, type GoogleChangeType, type GoogleLive, type GoogleTarget } from '@ads/shared';
import type { GoogleAdsClient } from './google-ads.js';
import { assertCid } from './google-ads.js';

const NUM = /^\d+$/;
const need = (name: string, v: string | undefined): string => {
  if (!v || !NUM.test(v)) throw new Error(`${name} must be numeric, got ${v ?? 'missing'}`);
  return v;
};

export function readQueryFor(changeType: GoogleChangeType, t: GoogleTarget): string {
  switch (changeType) {
    case 'set_campaign_budget':
      return (
        'SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.reference_count ' +
        `FROM campaign WHERE campaign.id = ${need('campaignId', t.campaignId)}`
      );
    case 'pause_keyword':
    case 'enable_keyword':
      return (
        'SELECT ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.keyword.text ' +
        `FROM ad_group_criterion WHERE ad_group.id = ${need('adGroupId', t.adGroupId)} ` +
        "AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'"
      );
    case 'set_keyword_bid':
      return (
        'SELECT campaign.bidding_strategy_type, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.effective_cpc_bid_micros ' +
        `FROM ad_group_criterion WHERE ad_group.id = ${need('adGroupId', t.adGroupId)} ` +
        `AND ad_group_criterion.criterion_id = ${need('criterionId', t.criterionId)}`
      );
    case 'add_negative_keywords':
      return (
        'SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type ' +
        `FROM campaign_criterion WHERE campaign.id = ${need('campaignId', t.campaignId)} ` +
        "AND campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD'"
      );
    default:
      throw new Error(`unsupported change type: ${String(changeType)}`);
  }
}

interface Row {
  campaign?: { id?: string; campaignBudget?: string; biddingStrategyType?: string };
  campaignBudget?: { amountMicros?: string; referenceCount?: string };
  adGroup?: { id?: string };
  adGroupCriterion?: { criterionId?: string; status?: string; effectiveCpcBidMicros?: string; keyword?: { text?: string } };
  campaignCriterion?: { criterionId?: string; keyword?: { text?: string; matchType?: string } };
}

/** Reads the live state needed by compareGoogle / verifyAfter for one proposal target. */
export async function readGoogleLive(
  client: GoogleAdsClient,
  changeType: GoogleChangeType,
  t: GoogleTarget,
): Promise<GoogleLive> {
  const cid = assertCid(t.customerId);
  const rows = (await client.search(cid, readQueryFor(changeType, t))) as Row[];

  switch (changeType) {
    case 'set_campaign_budget': {
      const row = rows[0];
      if (!row) return { exists: false };
      return {
        exists: true,
        budgetAmount: Number(row.campaignBudget?.amountMicros ?? 0) / 1e6,
        budgetReferenceCount: Number(row.campaignBudget?.referenceCount ?? 0),
      };
    }
    case 'pause_keyword':
    case 'enable_keyword': {
      const row = rows.find((r) => String(r.adGroupCriterion?.criterionId) === t.criterionId);
      const enabled = rows.filter((r) => r.adGroupCriterion?.status === 'ENABLED').length;
      if (!row) return { exists: false, enabledKeywordsInAdGroup: enabled };
      return { exists: true, keywordStatus: row.adGroupCriterion?.status ?? '', enabledKeywordsInAdGroup: enabled };
    }
    case 'set_keyword_bid': {
      const row = rows[0];
      if (!row) return { exists: false };
      return {
        exists: true,
        biddingStrategy: row.campaign?.biddingStrategyType ?? '',
        currentBid: Number(row.adGroupCriterion?.effectiveCpcBidMicros ?? 0) / 1e6,
      };
    }
    case 'add_negative_keywords': {
      const existingNegatives = rows.map(
        (r) => `${String(r.campaignCriterion?.keyword?.text ?? '').toLowerCase()}|${String(r.campaignCriterion?.keyword?.matchType ?? '').toUpperCase()}`,
      );
      return { exists: true, existingNegatives };
    }
  }
}

/** Wrap a read error so the worker can map it to READ_FAILED without losing the cause. */
export function asReadError(err: unknown): PlatformError {
  if (err instanceof PlatformError) return err;
  return new PlatformError('READ_FAILED', 'google', null, err instanceof Error ? err.message : String(err), false);
}
