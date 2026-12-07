// Last gate before any write (docs/design/02 §4 step 8, 11 iron rule #4). Pure.
// Whitelist of collections and operations. Never allows remove/DELETE.

export const GOOGLE_ALLOWED_COLLECTIONS = ['campaignBudgets', 'adGroupCriteria', 'campaignCriteria'] as const;
export const GOOGLE_ALLOWED_FIELDS: Record<string, readonly string[]> = {
  campaignBudgets: ['amountMicros'],
  adGroupCriteria: ['status', 'cpcBidMicros'],
  campaignCriteria: [],
};
/** Hard ceiling, independent of settings. */
export const HARD_MAX_CHANGE_PCT = 30;
/** Blocked live account (docs/design/11 rule 9). Compared digits-only. */
export const BLOCKED_GOOGLE_CUSTOMER_IDS: readonly string[] = ['8969288097'];

export interface GoogleMutationLike {
  collection: string;
  operations: Array<Record<string, unknown>>;
}

export interface PolicyContext {
  customerId: string;
  isTestAccount: boolean;
  appMode: 'demo' | 'production';
  /** Percent change of a budget or bid, when the mutation changes one. */
  changePct?: number;
}

export type PolicyResult = { ok: true } | { ok: false; rule: string; detail: string };

export function assertAllowed(m: GoogleMutationLike, ctx: PolicyContext): PolicyResult {
  const digits = ctx.customerId.replace(/-/g, '');
  if ((BLOCKED_GOOGLE_CUSTOMER_IDS as readonly string[]).includes(digits))
    return deny('BLOCKED_ACCOUNT', 'live account is blocked for this system');
  if (ctx.appMode === 'demo' && !ctx.isTestAccount)
    return deny('DEMO_LIVE_BLOCKED', 'demo mode may only write to test accounts');

  if (!(GOOGLE_ALLOWED_COLLECTIONS as readonly string[]).includes(m.collection))
    return deny('COLLECTION', `collection not allowed: ${m.collection}`);
  if (m.operations.length === 0) return deny('EMPTY', 'no operations');

  for (const op of m.operations) {
    if (Object.prototype.hasOwnProperty.call(op, 'remove')) return deny('NO_REMOVE', 'remove/DELETE is never allowed; pause instead');
    // Google operation shape: {update: {...}, updateMask: "..."} or {create: {...}}.
    const kind = Object.keys(op).filter((k) => k !== 'updateMask');
    if (kind.length !== 1 || (kind[0] !== 'create' && kind[0] !== 'update'))
      return deny('OPERATION', 'only create or update operations are allowed');
    if (kind[0] === 'update') {
      // Accept snake_case masks (legacy n8n used them) and normalise to camelCase.
      const fields = String(op.updateMask ?? '')
        .split(',')
        .map((f) => f.trim().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()))
        .filter(Boolean);
      const allowed = GOOGLE_ALLOWED_FIELDS[m.collection] ?? [];
      const bad = fields.filter((f) => !allowed.includes(f));
      if (fields.length === 0 || bad.length) return deny('FIELD', `field mask not allowed: ${fields.join(',') || '(none)'}`);
    }
  }

  if (ctx.changePct !== undefined && Math.abs(ctx.changePct) > HARD_MAX_CHANGE_PCT + 0.5)
    return deny('MAX_CHANGE', `change ${ctx.changePct}% exceeds ${HARD_MAX_CHANGE_PCT}%`);

  return { ok: true };
}

const deny = (rule: string, detail: string): PolicyResult => ({ ok: false, rule, detail });
