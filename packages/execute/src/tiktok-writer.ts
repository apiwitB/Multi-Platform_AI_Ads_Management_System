// TikTok writer: the only code that POSTs to TikTok (iron rule #2). @ads/clients stays GET-only.
// Pure builder + an apply that sends exactly one POST. No retries here; the job decides (docs/design/02 §4).
import type { TikTokChangeType, TikTokLive, TikTokTarget } from '@ads/shared';
import { PlatformError } from '@ads/shared';
import type { TikTokMutationLike } from '@ads/engine';
import { MutationBuildError } from './google-writer.js';

export const TIKTOK_WRITE_TYPES: readonly TikTokChangeType[] = ['tiktok_set_adgroup_budget', 'tiktok_pause_adgroup', 'tiktok_enable_adgroup'];

export interface TikTokBuildInput {
  changeType: TikTokChangeType;
  target: TikTokTarget;
  after: Record<string, unknown>;
}

export interface TikTokWriteConfig {
  baseUrl: string;
  version: string;
  accessToken: string;
  allowAdvertiser: (id: string) => boolean;
  fetchImpl?: typeof fetch;
}

const NUM = /^\d+$/;
const needNum = (name: string, v: string | undefined): string => {
  if (!v || !NUM.test(v)) throw new MutationBuildError(`${name} missing or not numeric`);
  return v;
};

/** Pure: turns a proposal into the exact POST. Throws MutationBuildError if the proposal is incomplete. */
export function buildTikTokMutation(input: TikTokBuildInput): TikTokMutationLike {
  const { changeType, target, after } = input;
  const advertiser_id = needNum('advertiserId', target.advertiserId);
  const adgroup_id = needNum('adgroupId', target.adgroupId);
  switch (changeType) {
    case 'tiktok_set_adgroup_budget': {
      const budget = Number(after.budget);
      if (!(budget > 0) || !Number.isFinite(budget)) throw new MutationBuildError('new budget must be > 0');
      return { path: 'adgroup/update/', body: { advertiser_id, adgroup_id, budget } };
    }
    case 'tiktok_pause_adgroup':
      return { path: 'adgroup/status/update/', body: { advertiser_id, adgroup_ids: [adgroup_id], operation_status: 'DISABLE' } };
    case 'tiktok_enable_adgroup':
      return { path: 'adgroup/status/update/', body: { advertiser_id, adgroup_ids: [adgroup_id], operation_status: 'ENABLE' } };
    default:
      throw new MutationBuildError(`unsupported change type ${String(changeType)}`);
  }
}

/**
 * Sends one POST. code===0 is ok; code!=0 is a PlatformError carrying the real HTTP status (a clear rejection).
 * Network errors and unreadable 2xx bodies have status null; HTTP 5xx keeps its status. Never retries.
 */
export async function applyTikTok(
  cfg: TikTokWriteConfig,
  m: TikTokMutationLike,
): Promise<{ ok: true; results: unknown } | { ok: false; error: PlatformError }> {
  const advertiserId = String(m.body.advertiser_id ?? '');
  // Allowlist check stays before any HTTP.
  if (!advertiserId || !cfg.allowAdvertiser(advertiserId)) {
    return {
      ok: false,
      error: new PlatformError('PERMISSION', 'tiktok', null, `advertiser ${advertiserId || '(none)'} is not in TIKTOK_TEST_ADVERTISER_IDS`, false),
    };
  }
  const doFetch = cfg.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${cfg.baseUrl}/${cfg.version}/${m.path}`, {
      method: 'POST',
      headers: { 'Access-Token': cfg.accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(m.body),
    });
  } catch (e) {
    return { ok: false, error: new PlatformError('PLATFORM_REJECTED', 'tiktok', null, e instanceof Error ? e.message : String(e), false) };
  }
  let body: { code?: number; message?: string; data?: unknown };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    const status = res.status >= 400 ? res.status : null;
    return { ok: false, error: new PlatformError('PLATFORM_REJECTED', 'tiktok', status, `non-JSON response (HTTP ${res.status})`, false) };
  }
  const code = typeof body.code === 'number' ? body.code : -1;
  if (code !== 0) {
    const detail = `${code}: ${String(body.message ?? 'TikTok error')}`;
    return { ok: false, error: new PlatformError('PLATFORM_REJECTED', 'tiktok', res.status, detail, false) };
  }
  return { ok: true, results: body.data ?? {} };
}

/** Does the read-back match what the proposal asked for? Decides applied vs UNVERIFIED. */
export function matchesAfterTikTok(changeType: TikTokChangeType, after: Record<string, unknown>, back: TikTokLive): boolean {
  if (!back.exists) return false;
  switch (changeType) {
    case 'tiktok_set_adgroup_budget':
      return back.budget !== undefined && Math.abs(back.budget - Number(after.budget)) < 0.01;
    case 'tiktok_pause_adgroup':
      return back.operationStatus === 'DISABLE';
    case 'tiktok_enable_adgroup':
      return back.operationStatus === 'ENABLE';
    default:
      return false;
  }
}
