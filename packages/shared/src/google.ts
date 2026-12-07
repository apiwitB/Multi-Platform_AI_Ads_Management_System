// Google Ads shared types: change types, the live state the rules compare against, and the target ids.

export type GoogleChangeType =
  | 'set_campaign_budget'
  | 'pause_keyword'
  | 'enable_keyword'
  | 'set_keyword_bid'
  | 'add_negative_keywords';

export interface GoogleLive {
  exists: boolean;
  /** set_campaign_budget */
  budgetAmount?: number;
  budgetReferenceCount?: number;
  /** pause/enable_keyword: status of the keyword itself, and how many keywords are ENABLED in its ad group */
  keywordStatus?: string;
  enabledKeywordsInAdGroup?: number;
  /** set_keyword_bid */
  biddingStrategy?: string;
  currentBid?: number;
  /** add_negative_keywords: existing campaign negatives as "text|MATCH" (lower-case text) */
  existingNegatives?: string[];
}

/** Ids a Google proposal needs to read and write its entity. Numeric strings only. */
export interface GoogleTarget {
  customerId: string;
  campaignId?: string;
  adGroupId?: string;
  criterionId?: string;
  /** customers/{cid}/campaignBudgets/{id}, for set_campaign_budget */
  budgetResource?: string;
}
