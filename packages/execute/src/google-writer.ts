// Google writer: the only code that builds mutate bodies for Google (iron rule #2).
// Pure builder + an apply that sends exactly one mutate. No retries here; the job decides (docs/design/02 §4).
import type { GoogleChangeType, GoogleLive, GoogleTarget } from '@ads/shared';
import { PlatformError } from '@ads/shared';
import type { GoogleAdsClient } from '@ads/clients';
import type { GoogleMutationLike } from '@ads/engine';

export const GOOGLE_WRITE_TYPES: readonly GoogleChangeType[] = [
  'set_campaign_budget',
  'pause_keyword',
  'enable_keyword',
  'set_keyword_bid',
  'add_negative_keywords',
];

export interface BuildInput {
  changeType: GoogleChangeType;
  target: GoogleTarget;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export class MutationBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MutationBuildError';
  }
}

/** Pure: turns a proposal into the exact mutate body. Throws if the proposal is incomplete. */
export function buildGoogleMutation(input: BuildInput): GoogleMutationLike & { body: Record<string, unknown> } {
  const { changeType: type, target: t, after } = input;
  const cid = t.customerId;
  const needNum = (name: string, v: string | undefined): string => {
    if (!v || !/^\d+$/.test(v)) throw new MutationBuildError(`${name} missing or not numeric`);
    return v;
  };

  switch (type) {
    case 'set_campaign_budget': {
      if (!t.budgetResource || !t.budgetResource.startsWith(`customers/${cid}/campaignBudgets/`))
        throw new MutationBuildError('budgetResource missing or in another account');
      const amount = Number(after.amount);
      if (!(amount > 0)) throw new MutationBuildError('new budget must be > 0');
      const operations = [{ update: { resourceName: t.budgetResource, amountMicros: String(Math.round(amount * 1e6)) }, updateMask: 'amount_micros' }];
      return finish('campaignBudgets', operations);
    }
    case 'pause_keyword':
    case 'enable_keyword': {
      const status = type === 'pause_keyword' ? 'PAUSED' : 'ENABLED';
      const rn = `customers/${cid}/adGroupCriteria/${needNum('adGroupId', t.adGroupId)}~${needNum('criterionId', t.criterionId)}`;
      return finish('adGroupCriteria', [{ update: { resourceName: rn, status }, updateMask: 'status' }]);
    }
    case 'set_keyword_bid': {
      const bid = Number(after.bid);
      if (!(bid > 0)) throw new MutationBuildError('new bid must be > 0');
      const rn = `customers/${cid}/adGroupCriteria/${needNum('adGroupId', t.adGroupId)}~${needNum('criterionId', t.criterionId)}`;
      return finish('adGroupCriteria', [{ update: { resourceName: rn, cpcBidMicros: String(Math.round(bid * 1e6)) }, updateMask: 'cpc_bid_micros' }]);
    }
    case 'add_negative_keywords': {
      const campaign = `customers/${cid}/campaigns/${needNum('campaignId', t.campaignId)}`;
      const wanted = (Array.isArray(after.negatives) ? after.negatives : []) as Array<{ text: string; match_type: string }>;
      if (wanted.length === 0) throw new MutationBuildError('no negatives to add');
      const operations = wanted.map((n) => ({
        create: { campaign, negative: true, keyword: { text: n.text, matchType: n.match_type } },
      }));
      return finish('campaignCriteria', operations);
    }
    default:
      throw new MutationBuildError(`unsupported change type ${String(type)}`);
  }
}

function finish(collection: string, operations: Array<Record<string, unknown>>) {
  return {
    collection,
    operations,
    body: { operations, validateOnly: false },
  };
}

/** Sends one mutate. Returns Google's results or a PlatformError. Never retries. */
export async function applyGoogle(
  client: GoogleAdsClient,
  customerId: string,
  m: { collection: string; body: Record<string, unknown> },
): Promise<{ ok: true; results: unknown } | { ok: false; error: PlatformError }> {
  try {
    const results = await client.mutate(customerId, m.collection, m.body);
    return { ok: true, results };
  } catch (err) {
    if (err instanceof PlatformError) return { ok: false, error: err };
    return { ok: false, error: new PlatformError('PLATFORM_REJECTED', 'google', null, String(err), false) };
  }
}

/** Does the read-back match what the proposal asked for? Decides applied vs UNVERIFIED. */
export function matchesAfter(changeType: GoogleChangeType, after: Record<string, unknown>, back: GoogleLive): boolean {
  if (!back.exists) return false;
  switch (changeType) {
    case 'set_campaign_budget':
      return back.budgetAmount !== undefined && Math.abs(back.budgetAmount - Number(after.amount)) < 0.01;
    case 'pause_keyword':
    case 'enable_keyword':
      return back.keywordStatus === after.status;
    case 'set_keyword_bid':
      return back.currentBid !== undefined && Math.abs(back.currentBid - Number(after.bid)) < 0.01;
    case 'add_negative_keywords': {
      const have = new Set(back.existingNegatives ?? []);
      const wanted = (Array.isArray(after.negatives) ? after.negatives : []) as Array<{ text: string; match_type: string }>;
      return wanted.every((n) => have.has(`${n.text.toLowerCase()}|${n.match_type}`));
    }
  }
}
