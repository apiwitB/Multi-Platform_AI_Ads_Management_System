// Last gate before any TikTok write (docs/design/02 §4 step 8, 11 iron rule #4). Pure.
// Whitelist of paths and body fields. Never allows DELETE.
import { HARD_MAX_CHANGE_PCT, type PolicyResult } from './assert-allowed.js';

export const TIKTOK_ALLOWED_PATHS = ['adgroup/update/', 'adgroup/status/update/'] as const;
const BUDGET_KEYS = ['advertiser_id', 'adgroup_id', 'budget'];
const STATUS_KEYS = ['advertiser_id', 'adgroup_ids', 'operation_status'];

export interface TikTokMutationLike {
  path: string;
  body: Record<string, unknown>;
}

export interface TikTokPolicyContext {
  advertiserId: string;
  isTestAccount: boolean;
  /** Is the advertiser in TIKTOK_TEST_ADVERTISER_IDS (checked by the caller)? */
  advertiserAllowed: boolean;
  appMode: 'demo' | 'production';
  /** Percent change of the budget, when the mutation changes one. */
  changePct?: number;
  /** settings.tiktok_budget_step_pct */
  stepPct?: number;
  /** settings.max_budget_change_pct */
  maxChangePct?: number;
}

const deny = (rule: string, detail: string): PolicyResult => ({ ok: false, rule, detail });

export function assertAllowedTikTok(m: TikTokMutationLike, ctx: TikTokPolicyContext): PolicyResult {
  if (!(TIKTOK_ALLOWED_PATHS as readonly string[]).includes(m.path)) return deny('PATH', `path not allowed: ${m.path}`);
  if (String(m.body.advertiser_id ?? '') !== ctx.advertiserId) return deny('ADVERTISER', 'body advertiser_id does not match the proposal account');
  if (ctx.appMode === 'demo' && (!ctx.isTestAccount || !ctx.advertiserAllowed))
    return deny('DEMO_LIVE_BLOCKED', 'demo mode may only write to allow-listed test advertisers');

  const keys = Object.keys(m.body);
  if (m.path === 'adgroup/update/') {
    const bad = keys.filter((k) => !BUDGET_KEYS.includes(k));
    if (bad.length || BUDGET_KEYS.some((k) => !keys.includes(k))) return deny('FIELD', `fields not allowed: ${bad.join(',') || '(missing required field)'}`);
    if (!(Number(m.body.budget) > 0)) return deny('FIELD', 'budget must be > 0');
    if (ctx.changePct !== undefined) {
      const limit = Math.min(ctx.stepPct ?? HARD_MAX_CHANGE_PCT, ctx.maxChangePct ?? HARD_MAX_CHANGE_PCT, HARD_MAX_CHANGE_PCT);
      if (Math.abs(ctx.changePct) > limit + 0.5) return deny('MAX_CHANGE', `change ${ctx.changePct}% exceeds ${limit}%`);
    }
  } else {
    const status = m.body.operation_status;
    if (typeof status === 'string' && status.toUpperCase() === 'DELETE') return deny('NO_DELETE', 'DELETE is never allowed; pause instead');
    const bad = keys.filter((k) => !STATUS_KEYS.includes(k));
    if (bad.length || STATUS_KEYS.some((k) => !keys.includes(k))) return deny('FIELD', `fields not allowed: ${bad.join(',') || '(missing required field)'}`);
    if (status !== 'DISABLE' && status !== 'ENABLE') return deny('FIELD', `operation_status not allowed: ${String(status)}`);
    if (!Array.isArray(m.body.adgroup_ids) || m.body.adgroup_ids.length !== 1) return deny('FIELD', 'adgroup_ids must contain exactly one id');
  }
  return { ok: true };
}
