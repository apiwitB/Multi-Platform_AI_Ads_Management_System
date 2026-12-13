// Pre-write check for TikTok proposals: does the live ad group still match `before`? Pure.
// Any mismatch = STALE (docs/design/02 §4 step 7). Pair of compareGoogle.
import type { TikTokChangeType, TikTokLive } from '@ads/shared';
import type { CompareResult } from './google-compare.js';

export interface CompareTikTokInput {
  changeType: TikTokChangeType;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  live: TikTokLive;
  /** settings.tiktok_budget_step_pct. Kept for symmetry with compareGoogle; the step limit is enforced by the policy gate. */
  stepPct: number;
}

const near = (a: number, b: number, eps = 0.01): boolean => Math.abs(a - b) < eps;
const OK: CompareResult = { ok: true };
const fail = (reason: string): CompareResult => ({ ok: false, reason });

/** TikTok times look like "2026-12-13 10:00:00" (UTC). Falls back to string order when unparseable. */
function isNewer(live: string, seen: string): boolean {
  const p = (s: string) => Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  const a = p(live);
  const b = p(seen);
  if (Number.isNaN(a) || Number.isNaN(b)) return live > seen;
  return a > b;
}

export function compareTikTok(input: CompareTikTokInput): CompareResult {
  const { live, before, after } = input;
  if (!live.exists) return fail('NOT_FOUND: ad group no longer exists in TikTok');
  if (live.isSmartPlus) return fail('SMART_PLUS: Smart+ ad groups are not changed by the system');

  switch (input.changeType) {
    case 'tiktok_set_adgroup_budget': {
      if (live.budgetMode !== 'BUDGET_MODE_DAY') return fail(`BUDGET_MODE: budget mode is ${live.budgetMode ?? 'unknown'}, only BUDGET_MODE_DAY is supported`);
      const from = Number(before.budget);
      const to = Number(after.budget);
      if (!(live.budget !== undefined && near(live.budget, from)))
        return fail(`daily budget is now ${live.budget ?? 'unknown'}, proposal saw ${from}`);
      if (!(to > 0)) return fail('new budget must be > 0');
      // The size of the step is NOT checked here: assertAllowedTikTok denies it as POLICY_DENIED MAX_CHANGE (spec W6).
      break;
    }
    case 'tiktok_pause_adgroup':
      if (live.operationStatus !== 'ENABLE') return fail(`ad group status is ${live.operationStatus ?? 'unknown'}, proposal saw ENABLE`);
      if ((live.enabledSiblings ?? 0) < 1) return fail('LAST_ADGROUP: pausing would leave the campaign with no enabled ad group');
      break;
    case 'tiktok_enable_adgroup':
      if (live.operationStatus !== 'DISABLE') return fail(`ad group status is ${live.operationStatus ?? 'unknown'}, proposal saw DISABLE`);
      break;
    default:
      return fail(`unsupported change type: ${String(input.changeType)}`);
  }

  const seen = before.modify_time;
  if (typeof seen === 'string' && seen !== '' && live.modifyTime && isNewer(live.modifyTime, seen))
    return fail(`EDITED_SINCE: ad group was edited at ${live.modifyTime}, after the proposal saw ${seen}`);
  return OK;
}
