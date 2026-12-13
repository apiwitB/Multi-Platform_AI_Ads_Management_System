// Execute job: the ONLY worker code that imports @ads/execute (iron rule #2).
// Pipeline per docs/design/02 §4. Every branch ends in a terminal state; nothing is retried automatically.
import { and, eq } from 'drizzle-orm';
import { adAccounts, enqueueOutbox, loadOrgSettings, proposals, recordPlatformCall, transition, withOrg, type AppDb, type Proposal } from '@ads/db';
import { readGoogleLive, readTikTokLive, type GoogleAdsClient, type TikTokClient } from '@ads/clients';
import { compareGoogle, compareTikTok, assertAllowed, assertAllowedTikTok } from '@ads/engine';
import { PlatformError, type GoogleChangeType, type GoogleTarget, type TikTokChangeType, type TikTokTarget } from '@ads/shared';
import {
  applyGoogle,
  applyTikTok,
  buildGoogleMutation,
  buildTikTokMutation,
  matchesAfter,
  matchesAfterTikTok,
  MutationBuildError,
  type TikTokWriteConfig,
} from '@ads/execute';

export type ExecuteOutcome =
  | 'applied'
  | 'failed'
  | 'stale'
  | 'skipped_not_approved'
  | 'skipped_claim_lost'
  | 'blocked_kill_switch';

export interface ExecuteDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  /** TikTok read client (GET only). */
  tiktok?: TikTokClient | null;
  /** TikTok writer config (the only POST path). */
  tiktokWrite?: TikTokWriteConfig | null;
  appMode: 'demo' | 'production';
  globalKillSwitch: boolean;
  now?: () => Date;
}

export interface ExecuteJob {
  orgId: string;
  proposalId: string;
}

export async function runExecute(deps: ExecuteDeps, job: ExecuteJob): Promise<ExecuteOutcome> {
  const { db } = deps;
  const log = (event: string, extra: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ event, job: 'execute', proposalId: job.proposalId, ...extra }));

  // 1. Kill switch before claim: block without touching the proposal (it expires on its own).
  if (await killSwitchOn(deps, job.orgId)) {
    log('execute.blocked_kill_switch', { stage: 'before_claim' });
    return 'blocked_kill_switch';
  }

  // 2. Load the proposal and account. Must still be approved.
  const loaded = await withOrg(db, job.orgId, async (tx) => {
    const [p] = await tx.select().from(proposals).where(and(eq(proposals.id, job.proposalId), eq(proposals.orgId, job.orgId)));
    if (!p) return null;
    const [acc] = await tx.select().from(adAccounts).where(eq(adAccounts.id, p.adAccountId));
    return { p, acc: acc ?? null };
  });
  if (!loaded || loaded.p.status !== 'approved') {
    log('execute.skip', { reason: loaded ? `status=${loaded.p.status}` : 'not_found' });
    return 'skipped_not_approved';
  }
  const { p, acc } = loaded;
  if (!acc || (acc.platform !== 'google' && acc.platform !== 'tiktok')) {
    // Google and TikTok execute. Meta stays in pending/approved until its writer exists.
    log('execute.skip', { reason: 'platform_not_supported_yet', platform: p.platform });
    return 'skipped_not_approved';
  }
  const customerId = acc.externalId;
  const isTest = acc.isTest;

  // 3. Claim approved -> executing (atomic). Losing the claim means someone else has it.
  const claimed = await transitionIn(db, job.orgId, p.id, ['approved'], 'executing', { claimedAt: now(deps) }, 'system');
  if (!claimed) {
    log('execute.skip', { reason: 'claim_lost' });
    return 'skipped_claim_lost';
  }

  // 4. Demo guard: only test accounts in demo mode (iron rule #9).
  if (deps.appMode === 'demo' && !isTest) {
    return finish(deps, job, 'failed', 'DEMO_LIVE_BLOCKED', 'demo mode: account is not a test account');
  }

  // 5. Kill switch again after claim.
  if (await killSwitchOn(deps, job.orgId)) {
    return finish(deps, job, 'failed', 'KILL_SWITCH', 'kill switch turned on after claim');
  }

  if (acc.platform === 'tiktok') return runTikTokSteps(deps, job, p, customerId, isTest, log);

  const changeType = p.changeType as GoogleChangeType;
  const target: GoogleTarget = { ...(p.target as Record<string, string>), customerId } as GoogleTarget;
  const before = p.before as Record<string, unknown>;
  const after = p.after as Record<string, unknown>;

  // 6. Read the live value. Failure = do not guess.
  if (!deps.google) return finish(deps, job, 'failed', 'READ_FAILED', 'Google Ads credentials are not configured');
  const google = deps.google;
  const gRead = { method: 'POST', url: `https://googleads.googleapis.com/customers/${customerId}/googleAds:searchStream`, request: { changeType, target } };
  let live;
  try {
    live = await timed(deps, job, 'google', 'read', gRead, () => readGoogleLive(google, changeType, target));
  } catch (err) {
    return finish(deps, job, 'failed', 'READ_FAILED', errText(err));
  }

  // 7. Live value must still match `before`, else stale.
  const settings = await loadOrgSettings(db, job.orgId);
  const cmp = compareGoogle({ changeType, before, after, live, maxChangePct: settings.max_budget_change_pct });
  if (!cmp.ok) return finish(deps, job, 'stale', 'STALE_VALUE', cmp.reason);

  // 8. Build the mutation (writer) and check policy. Anything outside policy = stale, never sent.
  const changePct = pctChange(before, after);
  let mutation;
  try {
    mutation = buildGoogleMutation({ changeType, target, before, after });
  } catch (err) {
    const msg = err instanceof MutationBuildError ? err.message : errText(err);
    return finish(deps, job, 'failed', 'POLICY_DENIED', msg);
  }
  const policy = assertAllowed(mutation, { customerId, isTestAccount: isTest, appMode: deps.appMode, ...(changePct === undefined ? {} : { changePct }) });
  if (!policy.ok) return finish(deps, job, 'stale', 'POLICY_DENIED', `${policy.rule}: ${policy.detail}`);

  // 9. Mark that the send is about to happen. From here a crash must never cause a second send.
  await withOrg(db, job.orgId, (tx) =>
    tx.update(proposals).set({ mutationSentAt: now(deps) }).where(and(eq(proposals.id, p.id), eq(proposals.status, 'executing'))),
  );

  // 10. Send exactly once. Only clear rejections are final; timeouts and 5xx go to read-back.
  const sent = await timedSend(deps, job, 'google', {
    method: 'POST',
    url: `https://googleads.googleapis.com/customers/${customerId}/${mutation.collection}:mutate`,
    request: mutation.body,
  }, () => applyGoogle(google, customerId, mutation));
  if (!sent.ok) {
    const e: PlatformError = sent.error;
    const ambiguous = e.status === null || e.status >= 500;
    if (!ambiguous) return finish(deps, job, 'failed', e.code, e.detail);
    log('execute.ambiguous_send', { status: e.status });
  }

  // 11. Read back and compare with `after`. Only a match counts as applied.
  let back;
  try {
    back = await timed(deps, job, 'google', 'read_back', gRead, () => readGoogleLive(google, changeType, target));
  } catch (err) {
    return finish(deps, job, 'failed', 'UNVERIFIED', `read-back failed: ${errText(err)}`);
  }
  if (!matchesAfter(changeType, after, back)) {
    return finish(deps, job, 'failed', 'UNVERIFIED', 'read-back does not match the proposal');
  }
  return finish(deps, job, 'applied', null, null, { liveAfter: back });
}

/** Steps 6-11 for TikTok (ad group level): same shape as Google, one POST, read-back decides applied. */
async function runTikTokSteps(
  deps: ExecuteDeps,
  job: ExecuteJob,
  p: Proposal,
  advertiserId: string,
  isTest: boolean,
  log: (event: string, extra?: Record<string, unknown>) => void,
): Promise<ExecuteOutcome> {
  const { db } = deps;
  const changeType = p.changeType as TikTokChangeType;
  const rawTarget = p.target as Record<string, string>;
  const target: TikTokTarget = { advertiserId, campaignId: rawTarget.campaignId ?? '', adgroupId: rawTarget.adgroupId ?? '' };
  const before = p.before as Record<string, unknown>;
  const after = p.after as Record<string, unknown>;

  // 6. Read the live value. Failure = do not guess.
  if (!deps.tiktok || !deps.tiktokWrite) return finish(deps, job, 'failed', 'READ_FAILED', 'TikTok credentials are not configured');
  const reader = deps.tiktok;
  const writer = deps.tiktokWrite;
  const tRead = { method: 'GET', url: `${writer.baseUrl}/${writer.version}/adgroup/get/`, request: { changeType, target } };
  let live;
  try {
    live = await timed(deps, job, 'tiktok', 'read', tRead, () => readTikTokLive(reader, target));
  } catch (err) {
    return finish(deps, job, 'failed', 'READ_FAILED', errText(err));
  }

  // 7. Live value must still match `before`, else stale.
  const settings = await loadOrgSettings(db, job.orgId);
  const stepPct = settings.tiktok_budget_step_pct;
  const cmp = compareTikTok({ changeType, before, after, live, stepPct });
  if (!cmp.ok) return finish(deps, job, 'stale', 'STALE_VALUE', cmp.reason);

  // 8. Build the mutation (writer) and check policy. Anything outside policy never gets sent.
  let mutation;
  try {
    mutation = buildTikTokMutation({ changeType, target, after });
  } catch (err) {
    const msg = err instanceof MutationBuildError ? err.message : errText(err);
    return finish(deps, job, 'failed', 'POLICY_DENIED', msg);
  }
  const from = Number(before.budget);
  const changePct = changeType === 'tiktok_set_adgroup_budget' && from > 0 ? ((Number(after.budget) - from) / from) * 100 : undefined;
  const policy = assertAllowedTikTok(mutation, {
    advertiserId,
    isTestAccount: isTest,
    advertiserAllowed: writer.allowAdvertiser(advertiserId),
    appMode: deps.appMode,
    stepPct,
    maxChangePct: settings.max_budget_change_pct,
    ...(changePct === undefined ? {} : { changePct }),
  });
  if (!policy.ok) return finish(deps, job, 'stale', 'POLICY_DENIED', `${policy.rule}: ${policy.detail}`);

  // 9. Mark that the send is about to happen. From here a crash must never cause a second send.
  await withOrg(db, job.orgId, (tx) =>
    tx.update(proposals).set({ mutationSentAt: now(deps) }).where(and(eq(proposals.id, p.id), eq(proposals.status, 'executing'))),
  );

  // 10. Send exactly once. Only clear rejections are final; network errors and 5xx go to read-back.
  const sent = await timedSend(deps, job, 'tiktok', {
    method: 'POST',
    url: `${writer.baseUrl}/${writer.version}/${mutation.path}`,
    request: mutation.body,
  }, () => applyTikTok(writer, mutation));
  if (!sent.ok) {
    const e: PlatformError = sent.error;
    const ambiguous = e.code !== 'PERMISSION' && (e.status === null || e.status >= 500);
    if (!ambiguous) return finish(deps, job, 'failed', e.code, e.detail);
    log('execute.ambiguous_send', { status: e.status });
  }

  // 11. Read back and compare with `after`. Only a match counts as applied.
  let back;
  try {
    back = await timed(deps, job, 'tiktok', 'read_back', tRead, () => readTikTokLive(reader, target));
  } catch (err) {
    return finish(deps, job, 'failed', 'UNVERIFIED', `read-back failed: ${errText(err)}`);
  }
  if (!matchesAfterTikTok(changeType, after, back)) {
    return finish(deps, job, 'failed', 'UNVERIFIED', 'read-back does not match the proposal');
  }
  return finish(deps, job, 'applied', null, null, { liveAfter: back });
}

// ---- helpers -------------------------------------------------------------

interface CallDesc {
  method: string;
  url: string;
  request: unknown;
}

/** Best-effort evidence row (platform_calls). Never throws and never changes the execute outcome. */
async function recordCall(
  deps: ExecuteDeps,
  job: ExecuteJob,
  platform: 'google' | 'tiktok',
  step: 'read' | 'mutate' | 'read_back',
  d: CallDesc,
  r: { response?: unknown; httpStatus?: number | null; ok: boolean; errorCode?: string | null; durationMs: number },
): Promise<void> {
  try {
    await recordPlatformCall(deps.db, {
      orgId: job.orgId,
      proposalId: job.proposalId,
      platform,
      step,
      method: d.method,
      url: d.url,
      request: d.request,
      ...r,
    });
  } catch (err) {
    console.error(JSON.stringify({ event: 'execute.platform_call_log_failed', proposalId: job.proposalId, step, error: errText(err).slice(0, 200) }));
  }
}

/** Run a live read, record it, and rethrow the original error so the caller's handling is unchanged. */
async function timed<T>(
  deps: ExecuteDeps,
  job: ExecuteJob,
  platform: 'google' | 'tiktok',
  step: 'read' | 'read_back',
  d: CallDesc,
  fn: () => Promise<T>,
): Promise<T> {
  const t0 = Date.now();
  try {
    const value = await fn();
    await recordCall(deps, job, platform, step, d, { response: value, ok: true, durationMs: Date.now() - t0 });
    return value;
  } catch (err) {
    const pe = err instanceof PlatformError ? err : null;
    await recordCall(deps, job, platform, step, d, {
      response: { error: errText(err) },
      httpStatus: pe?.status ?? null,
      ok: false,
      errorCode: pe?.code ?? 'ERROR',
      durationMs: Date.now() - t0,
    });
    throw err;
  }
}

/** Run the single send, record it as step=mutate, return the writer result untouched. */
async function timedSend<T extends { ok: true; results: unknown } | { ok: false; error: PlatformError }>(
  deps: ExecuteDeps,
  job: ExecuteJob,
  platform: 'google' | 'tiktok',
  d: CallDesc,
  fn: () => Promise<T>,
): Promise<T> {
  const t0 = Date.now();
  const sent = await fn();
  await recordCall(deps, job, platform, 'mutate', d, {
    response: sent.ok ? sent.results : { code: sent.error.code, detail: sent.error.detail },
    httpStatus: sent.ok ? 200 : sent.error.status,
    ok: sent.ok,
    errorCode: sent.ok ? null : sent.error.code,
    durationMs: Date.now() - t0,
  });
  return sent;
}

async function killSwitchOn(deps: ExecuteDeps, orgId: string): Promise<boolean> {
  if (deps.globalKillSwitch) return true;
  const s = await loadOrgSettings(deps.db, orgId);
  return s.kill_switch;
}

async function transitionIn(
  db: AppDb,
  orgId: string,
  id: string,
  from: Proposal['status'][],
  to: Proposal['status'],
  patch: Partial<typeof proposals.$inferInsert>,
  actor: 'system',
): Promise<Proposal | null> {
  return withOrg(db, orgId, (tx) => transition(tx, { orgId, id, from, to, actor: { type: actor }, patch }));
}

/** Terminal write: state change + card update in one transaction. */
async function finish(
  deps: ExecuteDeps,
  job: ExecuteJob,
  to: 'applied' | 'failed' | 'stale',
  code: string | null,
  detail: string | null,
  extra: { liveAfter?: unknown } = {},
): Promise<ExecuteOutcome> {
  const patch: Partial<typeof proposals.$inferInsert> = {
    executedAt: now(deps),
    errorCode: code,
    error: detail,
    ...(extra.liveAfter === undefined ? {} : { result: { live_after: extra.liveAfter } }),
  };
  await withOrg(deps.db, job.orgId, async (tx) => {
    const row = await transition(tx, {
      orgId: job.orgId,
      id: job.proposalId,
      from: ['executing'],
      to,
      actor: { type: 'system' },
      patch,
      ...(detail ? { note: `${code ?? ''}: ${detail}`.slice(0, 500) } : {}),
    });
    if (row) {
      await enqueueOutbox(tx, {
        orgId: job.orgId,
        kind: 'card.update',
        proposalId: job.proposalId,
        payload: { external_id: job.proposalId, status: to, message: resultMessage(to, code, detail) },
      });
    }
  });
  console.log(JSON.stringify({ event: 'execute.finished', proposalId: job.proposalId, to, code, detail: detail?.slice(0, 200) ?? null }));
  return to;
}

function resultMessage(to: string, code: string | null, detail: string | null): string {
  if (to === 'applied') return 'ปรับโฆษณาแล้ว และตรวจค่าจริงยืนยันแล้ว';
  if (to === 'stale') return `ไม่ได้ปรับ: ค่าจริงเปลี่ยนไปแล้ว (${code ?? ''}) ${detail ?? ''}`.trim();
  return `ปรับไม่สำเร็จ (${code ?? 'ERROR'}) ${detail ?? ''}`.trim();
}

function pctChange(before: Record<string, unknown>, after: Record<string, unknown>): number | undefined {
  const pairs: Array<[unknown, unknown]> = [
    [before.amount, after.amount],
    [before.bid, after.bid],
  ];
  for (const [b, a] of pairs) {
    const from = Number(b);
    if (b !== undefined && from > 0 && a !== undefined) return ((Number(a) - from) / from) * 100;
  }
  return undefined;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function now(deps: ExecuteDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

