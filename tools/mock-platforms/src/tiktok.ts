// TikTok Business API stand-in: GET reads plus two ad-group write routes (adgroup/update/, adgroup/status/update/). Dev and tests only.
// Ids are numeric like real TikTok ids (the writer rejects non-numeric ids).
// Writes change in-memory state per process (budget, operation_status, modify_time) and GET adgroup/get/ reflects it; resetTikTok() clears it.
// Data is relative to the Bangkok calendar (D-16..D-1). Smart+ rows come only from smart_plus/* endpoints.
import type { IncomingHttpHeaders } from 'node:http';
import { bangkokDay, daysBetween } from './dates.js';

export const MOCK_ADVERTISER = '7000000000000000001';
const PREFIX = '/open_api/v1.3/';

interface Campaign { campaign_id: string; campaign_name: string; operation_status: string; budget_mode: string; budget: string; smart: boolean }
interface AdGroup {
  adgroup_id: string; adgroup_name: string; campaign_id: string; budget: string; budget_auto_adjust_strategy?: string;
  smart: boolean; spend: number; conversions: number; value: number;
}

const CAMPAIGNS: Campaign[] = [
  { campaign_id: '1800000000000001', campaign_name: 'Manual A', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: '0.00', smart: false },
  { campaign_id: '1800000000000002', campaign_name: 'Smart+ B', operation_status: 'ENABLE', budget_mode: 'BUDGET_MODE_INFINITE', budget: '0.00', smart: true },
];
const AD_GROUPS: AdGroup[] = [
  { adgroup_id: '1800000000000011', adgroup_name: 'Good group', campaign_id: '1800000000000001', budget: '1000.00', smart: false, spend: 200, conversions: 4, value: 1600 },
  { adgroup_id: '1800000000000012', adgroup_name: 'Bad group', campaign_id: '1800000000000001', budget: '800.00', smart: false, spend: 300, conversions: 0, value: 0 },
  { adgroup_id: '1800000000000013', adgroup_name: 'Scale group', campaign_id: '1800000000000002', budget: '1500.00', budget_auto_adjust_strategy: 'SCALE_BUDGET', smart: true, spend: 200, conversions: 4, value: 1600 },
];

/** What a write changed, per ad group (overrides the seed rows above). */
const changed = new Map<string, { budget?: string; operation_status?: string; modify_time?: string }>();
export function resetTikTok(): void {
  changed.clear();
}
const utcNow = (): string => new Date().toISOString().slice(0, 19).replace('T', ' ');

const stamp = (offsetDays: number): string => `${bangkokDay(offsetDays)} 00:00:00`;
const reply = (status: number, code: number, message: string, data: unknown = {}) => ({ status, body: { code, message, data } });

function paged(list: unknown[], q: URLSearchParams) {
  const page = Math.max(1, Number(q.get('page')) || 1);
  const size = Math.max(1, Number(q.get('page_size')) || 10);
  return reply(200, 0, 'OK', {
    list: list.slice((page - 1) * size, page * size),
    page_info: { page, page_size: size, total_number: list.length, total_page: Math.max(1, Math.ceil(list.length / size)) },
  });
}

function campaignIdFilter(q: URLSearchParams): string[] | null {
  const raw = q.get('filtering');
  if (!raw) return null;
  try {
    const ids = (JSON.parse(raw) as { campaign_ids?: unknown }).campaign_ids;
    return Array.isArray(ids) ? ids.map(String) : null;
  } catch {
    return null;
  }
}

const campaignRow = (c: Campaign) => ({
  campaign_id: c.campaign_id, campaign_name: c.campaign_name, operation_status: c.operation_status, budget_mode: c.budget_mode, budget: c.budget,
  create_time: stamp(-60), modify_time: stamp(-30),
});
const adGroupRow = (g: AdGroup) => {
  const w = changed.get(g.adgroup_id);
  return {
    adgroup_id: g.adgroup_id, adgroup_name: g.adgroup_name, campaign_id: g.campaign_id, operation_status: w?.operation_status ?? 'ENABLE',
    secondary_status: 'ADGROUP_STATUS_DELIVERY_OK',
    budget_mode: 'BUDGET_MODE_DAY', budget: w?.budget ?? g.budget, ...(g.budget_auto_adjust_strategy ? { budget_auto_adjust_strategy: g.budget_auto_adjust_strategy } : {}),
    create_time: stamp(-60), modify_time: w?.modify_time ?? stamp(-30),
  };
};

function reportRows(q: URLSearchParams) {
  const first = bangkokDay(-16);
  const last = bangkokDay(-1);
  const from = q.get('start_date') ?? first;
  const to = q.get('end_date') ?? last;
  const rows: unknown[] = [];
  for (const g of AD_GROUPS) {
    const name = CAMPAIGNS.find((c) => c.campaign_id === g.campaign_id)!.campaign_name;
    for (const day of daysBetween(first, last)) {
      if (day < from || day > to) continue;
      rows.push({
        dimensions: { adgroup_id: g.adgroup_id, stat_time_day: `${day} 00:00:00` },
        metrics: {
          spend: g.spend.toFixed(2), impressions: '2000', clicks: '40', conversion: String(g.conversions),
          total_complete_payment_rate: g.value.toFixed(2), campaign_id: g.campaign_id, campaign_name: name, adgroup_name: g.adgroup_name,
        },
      });
    }
  }
  return paged(rows, q);
}

export function handleTikTok(url: URL, headers: IncomingHttpHeaders, method = 'GET', body: Record<string, unknown> = {}): { status: number; body: unknown } | null {
  if (!url.pathname.startsWith(PREFIX)) return null;
  const path = url.pathname.slice(PREFIX.length);
  if (method === 'POST') return handleWrite(path, headers, body);
  const known = ['campaign/get/', 'smart_plus/campaign/get/', 'adgroup/get/', 'smart_plus/adgroup/get/', 'report/integrated/get/'];
  if (!known.includes(path)) return reply(404, 40002, `unknown path ${path}`);

  if (!headers['access-token']) return reply(200, 40001, 'Access-Token is missing');
  const q = url.searchParams;
  if (q.get('advertiser_id') !== MOCK_ADVERTISER) return reply(200, 40002, 'advertiser has no permission');

  if (path === 'report/integrated/get/') return reportRows(q);
  const smart = path.startsWith('smart_plus/');
  if (path.endsWith('campaign/get/')) return paged(CAMPAIGNS.filter((c) => c.smart === smart).map(campaignRow), q);
  const ids = campaignIdFilter(q);
  return paged(AD_GROUPS.filter((g) => g.smart === smart && (!ids || ids.includes(g.campaign_id))).map(adGroupRow), q);
}

/** Writes work on manual ad groups only (the writer never touches Smart+); DELETE is rejected like the real policy would. */
function handleWrite(path: string, headers: IncomingHttpHeaders, body: Record<string, unknown>): { status: number; body: unknown } {
  if (path !== 'adgroup/update/' && path !== 'adgroup/status/update/') return reply(404, 40002, `unknown path ${path}`);
  if (!headers['access-token']) return reply(200, 40001, 'Access-Token is missing');
  if (body.advertiser_id !== MOCK_ADVERTISER) return reply(200, 40002, 'advertiser has no permission');
  const known = (id: unknown) => AD_GROUPS.find((g) => g.adgroup_id === id && !g.smart);

  if (path === 'adgroup/update/') {
    const g = known(body.adgroup_id);
    if (!g) return reply(200, 40002, `adgroup ${String(body.adgroup_id)} not found`);
    const budget = Number(body.budget);
    if (!(budget > 0)) return reply(200, 40002, 'budget must be > 0');
    changed.set(g.adgroup_id, { ...changed.get(g.adgroup_id), budget: budget.toFixed(2), modify_time: utcNow() });
    return reply(200, 0, 'OK', { adgroup_id: g.adgroup_id });
  }
  const op = body.operation_status;
  if (op !== 'ENABLE' && op !== 'DISABLE') return reply(200, 40002, `operation_status ${String(op)} is not allowed`);
  const ids = Array.isArray(body.adgroup_ids) ? body.adgroup_ids.map(String) : [];
  const groups = ids.map(known);
  if (ids.length === 0 || groups.some((g) => !g)) return reply(200, 40002, 'unknown adgroup_ids');
  for (const g of groups) changed.set(g!.adgroup_id, { ...changed.get(g!.adgroup_id), operation_status: op, modify_time: utcNow() });
  return reply(200, 0, 'OK', { adgroup_ids: ids });
}
