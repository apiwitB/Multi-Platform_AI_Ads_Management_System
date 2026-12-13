// Read-only TikTok Business API client (GET only). Design: docs/design/04-platform-adapters.md §6.
import { PlatformError } from '@ads/shared';

export interface TikTokClientOptions {
  baseUrl: string;
  version: string;
  accessToken: string;
  allowAdvertiser: (id: string) => boolean;
  fetchImpl?: typeof fetch;
  /** Minimum gap between consecutive request starts (ms). Default 0. The sandbox allows 1 req/s per app. */
  minIntervalMs?: number;
  /** Retries on RATE_LIMIT only, backoff 1000 * 2^attempt ms. Default 3. */
  maxRetries?: number;
  /** Test seams. Defaults: setTimeout / Date.now. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface TikTokClient {
  get(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>>;
  getAll(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]>;
}

// TikTok `code` -> ErrorCode. UNVERIFIED against TikTok's error-code page: check it with a real token before relying on it
// (docs/design/04 §6.1 first-real-token checklist). The numeric code is kept in the error detail either way.
const AUTH_CODES = new Set([40001, 40002, 40105]);
const RATE_CODES = new Set([40100, 40133]);
const PAGE_SIZE = 1000;
/** Safety cap for getAll: more pages than this means a paging bug or a runaway account, not real data. */
const MAX_PAGES = 100;

export function createTikTokClient(o: TikTokClientOptions): TikTokClient {
  const doFetch = o.fetchImpl ?? fetch;
  const minIntervalMs = o.minIntervalMs ?? 0;
  const maxRetries = o.maxRetries ?? 3;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;

  // Serialize request starts so they are >= minIntervalMs apart, even for concurrent callers.
  let chain: Promise<void> = Promise.resolve();
  let lastStart: number | null = null;
  function throttle(): Promise<void> {
    if (minIntervalMs <= 0) return Promise.resolve();
    const mine = chain.then(async () => {
      if (lastStart !== null) {
        const wait = lastStart + minIntervalMs - now();
        if (wait > 0) await sleep(wait);
      }
      lastStart = now();
    });
    chain = mine.catch(() => undefined);
    return mine;
  }

  async function get(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const advertiserId = String(params.advertiser_id ?? '');
    // Allowlist check stays before any HTTP / throttle / retry.
    if (!advertiserId || !o.allowAdvertiser(advertiserId)) {
      throw new PlatformError('PERMISSION', 'tiktok', null, `advertiser ${advertiserId || '(none)'} is not in TIKTOK_TEST_ADVERTISER_IDS`, false);
    }
    for (let attempt = 0; ; attempt++) {
      await throttle();
      try {
        return await getOnce(path, params);
      } catch (e) {
        if (!(e instanceof PlatformError) || e.code !== 'RATE_LIMIT' || attempt >= maxRetries) throw e;
        await sleep(1000 * 2 ** attempt);
      }
    }
  }

  async function getOnce(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      qs.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    const url = `${o.baseUrl}/${o.version}/${path}?${qs.toString()}`;
    let res: Response;
    try {
      res = await doFetch(url, { method: 'GET', headers: { 'Access-Token': o.accessToken } });
    } catch (e) {
      throw new PlatformError('READ_FAILED', 'tiktok', null, e instanceof Error ? e.message : String(e), true);
    }
    let body: { code?: number; message?: string; data?: Record<string, unknown> };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new PlatformError('READ_FAILED', 'tiktok', res.status, `non-JSON response (HTTP ${res.status})`, res.status >= 500);
    }
    const code = typeof body.code === 'number' ? body.code : -1;
    if (code !== 0) {
      const detail = `${code}: ${String(body.message ?? 'TikTok error')}`;
      if (AUTH_CODES.has(code)) throw new PlatformError('AUTH', 'tiktok', res.status, detail, false);
      if (RATE_CODES.has(code)) throw new PlatformError('RATE_LIMIT', 'tiktok', res.status, detail, true);
      throw new PlatformError('PLATFORM_REJECTED', 'tiktok', res.status, detail, false);
    }
    return body.data ?? {};
  }

  async function getAll(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let page = 1;
    let totalPage = 1;
    do {
      if (page > MAX_PAGES) throw new PlatformError('PLATFORM_REJECTED', 'tiktok', null, `${path}: page limit exceeded (${MAX_PAGES} pages)`, false);
      const data = await get(path, { ...params, page, page_size: PAGE_SIZE });
      const list = Array.isArray(data.list) ? (data.list as Record<string, unknown>[]) : [];
      if (list.length === 0) break;
      out.push(...list);
      const info = (data.page_info ?? {}) as { total_page?: unknown };
      totalPage = Number(info.total_page) || 1;
      page += 1;
    } while (page <= totalPage);
    return out;
  }

  return { get, getAll };
}

export interface TikTokCampaign {
  campaignId: string;
  campaignName: string;
  operationStatus: string;
  budgetMode: string;
  budget: number;
  budgetAutoAdjust: string;
  isSmartPerformance: boolean;
  upgradedSmartPlus: boolean;
}

export interface TikTokAdGroup {
  adgroupId: string;
  adgroupName: string;
  campaignId: string;
  operationStatus: string;
  secondaryStatus: string;
  budgetMode: string;
  budget: number;
  currentBudget: number | null;
  budgetAutoAdjust: string;
  createTime: string;
  modifyTime: string;
  isSmartPerformance: boolean;
  upgradedSmartPlus: boolean;
}

export interface TikTokAdGroupDay {
  adgroupId: string;
  adgroupName: string;
  campaignId: string;
  campaignName: string;
  date: string;
  spend: number;
  impressions: number;
  clicks: number;
  results: number;
  value: number;
}

const str = (v: unknown, d = ''): string => (v === undefined || v === null ? d : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Merge legacy + smart_plus rows by id; the smart_plus row wins and is flagged. */
function mergeById<T extends { upgradedSmartPlus: boolean }>(legacy: T[], smart: T[], id: (r: T) => string): T[] {
  const map = new Map<string, T>();
  for (const r of legacy) map.set(id(r), r);
  for (const r of smart) map.set(id(r), { ...r, upgradedSmartPlus: true });
  return [...map.values()];
}

/**
 * Smart+ (upgraded) endpoints are not served on every host: the sandbox answers HTTP 404 with a non-JSON body
 * (docs/superpowers/specs/2026-12-13-tiktok-test-account-plan.md, step 2 result). Treat 404 as "no Smart+ here";
 * every other failure (auth, rate limit, 5xx, code != 0) still propagates. Use ONLY for the smart_plus calls.
 */
async function optionalSmartPlus(fn: () => Promise<Record<string, unknown>[]>): Promise<Record<string, unknown>[]> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PlatformError && e.status === 404) return [];
    throw e;
  }
}

export async function fetchTikTokCampaigns(c: TikTokClient, advertiserId: string): Promise<TikTokCampaign[]> {
  const parse = (r: Record<string, unknown>): TikTokCampaign => ({
    campaignId: str(r.campaign_id),
    campaignName: str(r.campaign_name),
    operationStatus: str(r.operation_status),
    budgetMode: str(r.budget_mode),
    budget: num(r.budget),
    budgetAutoAdjust: str(r.budget_auto_adjust_strategy, 'UNSET') || 'UNSET',
    isSmartPerformance: r.is_smart_performance_campaign === true,
    upgradedSmartPlus: false,
  });
  const params = { advertiser_id: advertiserId };
  const legacy = (await c.getAll('campaign/get/', params)).map(parse);
  const smart = (await optionalSmartPlus(() => c.getAll('smart_plus/campaign/get/', params))).map(parse);
  return mergeById(legacy, smart, (r) => r.campaignId);
}

export async function fetchTikTokAdGroups(c: TikTokClient, advertiserId: string, campaignIds: string[]): Promise<TikTokAdGroup[]> {
  const parse = (r: Record<string, unknown>): TikTokAdGroup => ({
    adgroupId: str(r.adgroup_id),
    adgroupName: str(r.adgroup_name),
    campaignId: str(r.campaign_id),
    operationStatus: str(r.operation_status),
    secondaryStatus: str(r.secondary_status),
    budgetMode: str(r.budget_mode),
    budget: num(r.budget),
    currentBudget: numOrNull(r.current_budget),
    budgetAutoAdjust: str(r.budget_auto_adjust_strategy, 'UNSET') || 'UNSET',
    createTime: str(r.create_time),
    modifyTime: str(r.modify_time),
    isSmartPerformance: r.is_smart_performance_campaign === true,
    upgradedSmartPlus: false,
  });
  const legacy: TikTokAdGroup[] = [];
  const smart: TikTokAdGroup[] = [];
  for (let i = 0; i < campaignIds.length; i += 100) {
    const params = { advertiser_id: advertiserId, filtering: { campaign_ids: campaignIds.slice(i, i + 100) } };
    legacy.push(...(await c.getAll('adgroup/get/', params)).map(parse));
    smart.push(...(await optionalSmartPlus(() => c.getAll('smart_plus/adgroup/get/', params))).map(parse));
  }
  return mergeById(legacy, smart, (r) => r.adgroupId);
}

export async function fetchTikTokAdGroupDaily(
  c: TikTokClient,
  advertiserId: string,
  from: string,
  to: string,
  metrics: { result: string; value: string },
): Promise<TikTokAdGroupDay[]> {
  const wanted = [...new Set(['spend', 'impressions', 'clicks', metrics.result, metrics.value, 'campaign_id', 'campaign_name', 'adgroup_name'])];
  const rows = await c.getAll('report/integrated/get/', {
    advertiser_id: advertiserId,
    report_type: 'BASIC',
    data_level: 'AUCTION_ADGROUP',
    dimensions: ['adgroup_id', 'stat_time_day'],
    metrics: wanted,
    start_date: from,
    end_date: to,
  });
  return rows.map((r) => {
    const d = (r.dimensions ?? {}) as Record<string, unknown>;
    const m = (r.metrics ?? {}) as Record<string, unknown>;
    return {
      adgroupId: str(d.adgroup_id),
      adgroupName: str(m.adgroup_name),
      campaignId: str(m.campaign_id),
      campaignName: str(m.campaign_name),
      date: str(d.stat_time_day).slice(0, 10),
      spend: num(m.spend),
      impressions: num(m.impressions),
      clicks: num(m.clicks),
      results: num(m[metrics.result]),
      value: num(m[metrics.value]),
    };
  });
}
