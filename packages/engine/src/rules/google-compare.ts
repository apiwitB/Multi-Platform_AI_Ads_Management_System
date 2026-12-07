// Pre-write check for Google proposals: does the live value still match `before`?
// Port of legacy/n8n/code/check-current-value.js (pure; oracle for tests).
// Any mismatch = STALE. Never apply on a guess (docs/design/02 §4 step 7).

import type { GoogleChangeType, GoogleLive } from '@ads/shared';

export type CompareResult = { ok: true } | { ok: false; reason: string };

export interface CompareInput {
  changeType: GoogleChangeType;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  live: GoogleLive;
  /** settings.max_budget_change_pct, already capped at 30 by config */
  maxChangePct: number;
}

const near = (a: number, b: number, eps = 0.01): boolean => Math.abs(a - b) < eps;
const pctChange = (from: number, to: number): number => (Math.abs(to - from) / from) * 100;

export function compareGoogle(input: CompareInput): CompareResult {
  const { live, before, after, maxChangePct } = input;
  if (!live.exists) return fail('target no longer exists in Google Ads');

  switch (input.changeType) {
    case 'set_campaign_budget': {
      const from = Number(before.amount);
      const to = Number(after.amount);
      if (!(live.budgetAmount !== undefined && near(live.budgetAmount, from)))
        return fail(`daily budget is now ${live.budgetAmount ?? 'unknown'}, proposal saw ${from}`);
      if ((live.budgetReferenceCount ?? 0) > 1) return fail('budget is shared by several campaigns; not changed by the system');
      if (!(to > 0)) return fail('new budget must be > 0');
      if (!(from > 0) || pctChange(from, to) > maxChangePct + 0.5)
        return fail(`change exceeds ${maxChangePct}% per step`);
      return OK;
    }
    case 'pause_keyword':
    case 'enable_keyword': {
      const want = input.changeType === 'pause_keyword' ? 'ENABLED' : 'PAUSED';
      if (live.keywordStatus !== want)
        return fail(`keyword status is ${live.keywordStatus ?? 'unknown'}, proposal saw ${want}`);
      if (input.changeType === 'pause_keyword' && (live.enabledKeywordsInAdGroup ?? 0) < 2)
        return fail('pausing would leave the ad group with no enabled keyword');
      return OK;
    }
    case 'set_keyword_bid': {
      const from = Number(before.bid);
      const to = Number(after.bid);
      if (live.biddingStrategy !== 'MANUAL_CPC') return fail('campaign is no longer on Manual CPC');
      if (!(live.currentBid !== undefined && near(live.currentBid, from)))
        return fail(`bid is now ${live.currentBid ?? 'unknown'}, proposal saw ${from}`);
      if (!(to > 0) || pctChange(from, to) > maxChangePct + 0.5)
        return fail(`bid change exceeds ${maxChangePct}% per step`);
      return OK;
    }
    case 'add_negative_keywords': {
      const have = new Set(live.existingNegatives ?? []);
      const wanted = (Array.isArray(after.negatives) ? after.negatives : []) as Array<{ text: string; match_type: string }>;
      const missing = wanted.filter((n) => !have.has(`${n.text.toLowerCase()}|${n.match_type}`));
      if (missing.length === 0) return fail('all negatives already exist in the campaign');
      return OK;
    }
    default:
      return fail(`unsupported change type: ${String(input.changeType)}`);
  }
}

const OK: CompareResult = { ok: true };
const fail = (reason: string): CompareResult => ({ ok: false, reason });
