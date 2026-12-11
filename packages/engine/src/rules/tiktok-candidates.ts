// Rule-based candidates for TikTok (docs/design/06 §4, spec docs/superpowers/specs/2026-12-11-tiktok-analyze-design.md §4).
// Pure. The AI may only pick from this list; every number comes from here.
// Ported line by line from legacy/n8n/code/tiktok-build-candidates.js (test oracle: tiktok-oracle.test.ts), minus the n8n
// cycle gate and API-error check (the worker does those). Intentional changes from legacy:
//   1. Upgraded Smart+ (upgradedSmartPlus) is judged like a manual ad group/campaign; legacy Smart+ stays protected.
//   2. budget_auto_adjust_strategy other than UNSET/empty is protected: "TikTok ปรับงบเองอยู่ (…)".
//   3. BUDGET_MODE_DYNAMIC_DAILY_BUDGET never gets a budget candidate (only BUDGET_MODE_DAY does) but may still be paused.
//   4. Pause also needs spend > 0, so tiktok_pause_min_spend = 0 cannot make an idle ad group a pause candidate.
import type { ProtectedItem } from './validate-ai.js';

// Structural copies of @ads/clients TikTokCampaign / TikTokAdGroup / TikTokAdGroupDay (engine must not import clients).
export interface TikTokCampaignInput {
  campaignId: string;
  campaignName: string;
  operationStatus: string;
  budgetMode: string;
  budget: number;
  budgetAutoAdjust: string; // 'UNSET' when TikTok does not move the budget itself
  isSmartPerformance: boolean;
  upgradedSmartPlus: boolean;
}

export interface TikTokAdGroupInput {
  adgroupId: string;
  adgroupName: string;
  campaignId: string;
  operationStatus: string;
  secondaryStatus: string;
  budgetMode: string;
  budget: number;
  currentBudget: number | null;
  budgetAutoAdjust: string;
  createTime: string; // 'YYYY-MM-DD HH:MM:SS' UTC
  modifyTime: string;
  isSmartPerformance: boolean;
  upgradedSmartPlus: boolean;
}

export interface TikTokAdGroupDayInput {
  adgroupId: string;
  adgroupName: string;
  campaignId: string;
  campaignName: string;
  date: string; // YYYY-MM-DD
  spend: number;
  impressions: number;
  clicks: number;
  results: number;
  value: number;
}

export interface TikTokKpi {
  spend: number;
  impressions: number;
  clicks: number;
  results: number;
  value: number;
  cpa: number | null;
  roas: number;
  ctr_pct: number;
  days_with_spend: number;
}

export interface TikTokRules {
  targetCpa: number; // 0 = judge on ROAS
  targetRoas: number;
  minResults: number;
  minAgeDays: number;
  learningConversions: number;
  pauseMinSpend: number;
  stepPct: number; // min(tiktok_budget_step_pct, max_budget_change_pct, 30); capped at 30 again here
}

export type TikTokCandidateKind = 'tiktok_set_adgroup_budget' | 'tiktok_set_campaign_budget' | 'tiktok_pause_adgroup';

export interface TikTokCandidate {
  candidate_id: string;
  kind: TikTokCandidateKind;
  level: 'adgroup' | 'campaign';
  target_id: string;
  target_name: string;
  campaign_id: string;
  campaign_name: string;
  before_amount: number;
  proposed_amount: number;
  change_pct: number;
  why: string;
  metrics: TikTokKpi;
  previous_7_days: TikTokKpi;
  evidence: Array<{ label: string; value: string }>;
}

export type TikTokProtectedItem = ProtectedItem & { campaign_name: string };

export interface TikTokCandidatesInput {
  campaigns: TikTokCampaignInput[];
  adGroups: TikTokAdGroupInput[];
  days: TikTokAdGroupDayInput[];
  window: { from: string; to: string; prevFrom: string; prevTo: string };
  today: string; // Bangkok YYYY-MM-DD
}

export interface TikTokCandidatesResult {
  candidates: TikTokCandidate[];
  protected: TikTokProtectedItem[];
  campaignsKpi: unknown[];
  adgroupsKpi: unknown[];
  accountTotals: TikTokKpi;
  accountTotalsPrev: TikTokKpi;
}

interface Acc {
  spend: number;
  impressions: number;
  clicks: number;
  results: number;
  value: number;
  days: Set<string>;
}

const num = (v: unknown): number => Number(v ?? 0) || 0;
const r2 = (v: unknown): number => Math.round(num(v) * 100) / 100;
const r1 = (v: unknown): number => Math.round(num(v) * 10) / 10;
const fmt = (n: number): string => Number(n).toLocaleString('en-US');
const blank = (): Acc => ({ spend: 0, impressions: 0, clicks: 0, results: 0, value: 0, days: new Set() });
const kpi = (t: Acc): TikTokKpi => ({
  spend: r2(t.spend), impressions: t.impressions, clicks: t.clicks, results: r2(t.results), value: r2(t.value),
  cpa: t.results ? r2(t.spend / t.results) : null, roas: t.spend ? r2(t.value / t.spend) : 0,
  ctr_pct: t.impressions ? r2((t.clicks / t.impressions) * 100) : 0, days_with_spend: t.days.size,
});
const sum = (ks: Acc[]): Acc => {
  const t = blank();
  for (const k of ks) {
    t.spend += k.spend; t.impressions += k.impressions; t.clicks += k.clicks; t.results += k.results; t.value += k.value;
    for (const x of k.days) t.days.add(x);
  }
  return t;
};
// "YYYY-MM-DD HH:MM:SS" from TikTok, assumed UTC+0 unless it carries a zone.
const ms = (s: string): number => Date.parse(String(s ?? '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s ?? '')) ? '' : 'Z'));
const autoAdjusting = (v: string): boolean => !!v && v !== 'UNSET';
// Legacy Smart+ is left to TikTok; Upgraded Smart+ is judged like manual (intentional change 1).
const legacySmart = (x: { isSmartPerformance: boolean; upgradedSmartPlus: boolean }): boolean => x.isSmartPerformance && !x.upgradedSmartPlus;

// Delivering = switched on by the advertiser and TikTok reports it as delivering or only held back by budget.
const DELIVER = new Set(['ADGROUP_STATUS_DELIVERY_OK', 'ADGROUP_STATUS_BUDGET_EXCEED', 'ADGROUP_STATUS_CAMPAIGN_EXCEED']);

export function buildTikTokCandidates(input: TikTokCandidatesInput, rules: TikTokRules): TikTokCandidatesResult {
  const W = input.window;
  const camps = new Map(input.campaigns.map((c) => [c.campaignId, c]));

  const agg = new Map<string, { cur: Acc; prev: Acc }>(), res30 = new Map<string, number>();
  for (const r of input.days) {
    res30.set(r.adgroupId, (res30.get(r.adgroupId) ?? 0) + num(r.results));
    const a = agg.get(r.adgroupId) ?? { cur: blank(), prev: blank() };
    agg.set(r.adgroupId, a);
    const t = r.date >= W.from && r.date <= W.to ? a.cur : r.date >= W.prevFrom && r.date <= W.prevTo ? a.prev : null;
    if (!t) continue;
    t.spend += num(r.spend); t.impressions += num(r.impressions); t.clicks += num(r.clicks); t.results += num(r.results); t.value += num(r.value);
    if (num(r.spend) > 0) t.days.add(r.date);
  }
  const accOf = (id: string) => agg.get(id) ?? { cur: blank(), prev: blank() };

  // Learning-phase protection by proxy (TikTok has no learning field we could confirm): too young, edited inside the
  // window, or under 30 days old with fewer 30-day results than learningConversions.
  const todayMs = Date.parse(input.today + 'T00:00:00+07:00'), fromMs = Date.parse(W.from + 'T00:00:00+07:00');
  const minAge = num(rules.minAgeDays), learnN = num(rules.learningConversions);
  const protect = (g: TikTokAdGroupInput): string => {
    if (legacySmart(g)) return 'เป็นแคมเปญ Smart+ ให้ TikTok คุมเอง';
    if (autoAdjusting(g.budgetAutoAdjust)) return 'TikTok ปรับงบเองอยู่ (' + g.budgetAutoAdjust + ')';
    const age = (todayMs - ms(g.createTime)) / 864e5;
    if (!(age >= minAge)) return 'เพิ่งสร้าง ' + Math.max(0, Math.floor(age || 0)) + ' วัน (ต้องครบ ' + minAge + ' วัน)';
    const mod = ms(g.modifyTime);
    if (mod && mod >= fromMs) return 'เพิ่งแก้เมื่อ ' + new Date(mod + 7 * 36e5).toISOString().slice(0, 10) + ' TikTok อาจเริ่ม Learning ใหม่ ข้อมูลยังปนก่อนแก้';
    const got = res30.get(g.adgroupId) ?? 0;
    if (age < 30 && got < learnN) return 'อาจยังอยู่ในช่วง Learning (อายุ ' + Math.floor(age) + ' วัน ผลลัพธ์ ' + fmt(r2(got)) + '/' + learnN + ')';
    return '';
  };

  const step = Math.min(num(rules.stepPct), 30);
  const tCpa = num(rules.targetCpa), tRoas = num(rules.targetRoas), minRes = num(rules.minResults), minSpend = num(rules.pauseMinSpend);
  const good = (k: TikTokKpi): boolean => k.results >= minRes && (tCpa > 0 ? k.cpa !== null && k.cpa <= tCpa * 0.8 : k.value > 0 && k.roas >= tRoas);
  const bad = (k: TikTokKpi): boolean =>
    k.spend >= minSpend && k.results >= 1 && (tCpa > 0 ? k.cpa !== null && k.cpa > tCpa * 1.5 : k.value > 0 && k.roas < tRoas * 0.5);
  const target = tCpa > 0 ? 'CPA เป้า ฿' + fmt(tCpa) : 'ROAS เป้า ' + tRoas + ' เท่า';
  const ev = (k: TikTokKpi, p: TikTokKpi) => [
    { label: 'ใช้ไป ' + W.from + '–' + W.to, value: '฿' + fmt(k.spend) },
    { label: 'ผลลัพธ์', value: fmt(k.results) },
    { label: 'CPA', value: k.cpa === null ? 'ไม่มีผลลัพธ์' : '฿' + fmt(k.cpa) },
    { label: 'ROAS', value: k.value > 0 ? k.roas + ' เท่า' : 'ไม่มีมูลค่า' },
    { label: '7 วันก่อนหน้า', value: '฿' + fmt(p.spend) + ' · ' + fmt(p.results) + ' ผลลัพธ์' },
  ];

  type Camp = { campaignId: string; campaignName: string; budgetMode?: string; budget?: number } & Partial<TikTokCampaignInput>;
  const candidates: TikTokCandidate[] = [], protectedList: TikTokProtectedItem[] = [];
  const budgetCand = (level: 'adgroup' | 'campaign', id: string, name: string, camp: Camp, cur: number, dir: 1 | -1, k: TikTokKpi, p: TikTokKpi, why: string): void => {
    const nw = Math.round(cur * (1 + (dir * step) / 100));
    if (!(cur > 0) || nw === Math.round(cur) || !(nw > 0)) return;
    candidates.push({
      candidate_id: (level === 'campaign' ? 'cbudget-' : 'budget-') + id + (dir > 0 ? '-up' : '-down'),
      kind: level === 'campaign' ? 'tiktok_set_campaign_budget' : 'tiktok_set_adgroup_budget', level, target_id: id, target_name: name,
      campaign_id: camp.campaignId, campaign_name: camp.campaignName ?? '', before_amount: r2(cur), proposed_amount: nw, change_pct: r1(((nw - cur) / cur) * 100),
      why, metrics: k, previous_7_days: p, evidence: ev(k, p),
    });
  };

  const live = input.adGroups.filter((g) => g.operationStatus === 'ENABLE' && (!g.secondaryStatus || DELIVER.has(g.secondaryStatus))
    && (camps.get(g.campaignId)?.operationStatus ?? 'ENABLE') === 'ENABLE');
  // Note (legacy): protected ad groups still count as live siblings here.
  const activeIn = new Map<string, number>();
  for (const g of live) activeIn.set(g.campaignId, (activeIn.get(g.campaignId) ?? 0) + 1);

  const byCamp = new Map<string, { camp: Camp; cur: Acc[]; prev: Acc[]; blocked: string[] }>();
  for (const g of live) {
    const id = g.adgroupId;
    const camp: Camp = camps.get(g.campaignId) ?? { campaignId: g.campaignId, campaignName: '' };
    const a = accOf(id);
    const k = kpi(a.cur), p = kpi(a.prev);
    const why = protect(g);
    const grp = byCamp.get(camp.campaignId) ?? { camp, cur: [], prev: [], blocked: [] };
    grp.cur.push(a.cur); grp.prev.push(a.prev);
    if (why) grp.blocked.push(g.adgroupName);
    byCamp.set(camp.campaignId, grp);
    if (why) {
      protectedList.push({ level: 'adgroup', target_id: id, target_name: g.adgroupName, campaign_name: camp.campaignName ?? '', reason: why });
      continue;
    }
    // spend > 0: intentional change 4 (legacy paused idle ad groups when the min spend was 0).
    if (k.spend > 0 && k.spend >= minSpend && k.results === 0) {
      if ((activeIn.get(camp.campaignId) ?? 0) >= 2) {
        candidates.push({
          candidate_id: 'pause-' + id, kind: 'tiktok_pause_adgroup', level: 'adgroup', target_id: id, target_name: g.adgroupName,
          campaign_id: camp.campaignId, campaign_name: camp.campaignName ?? '', before_amount: 0, proposed_amount: 0, change_pct: 0,
          why: 'ใช้ไป ฿' + fmt(k.spend) + ' แต่ไม่มีผลลัพธ์', metrics: k, previous_7_days: p, evidence: ev(k, p),
        });
      } else {
        protectedList.push({ level: 'adgroup', target_id: id, target_name: g.adgroupName, campaign_name: camp.campaignName ?? '', reason: 'เป็น ad group สุดท้ายที่เปิดในแคมเปญ ไม่เสนอหยุด' });
      }
      continue;
    }
    // Only a fixed daily budget is proposed; BUDGET_MODE_DYNAMIC_DAILY_BUDGET is left alone (intentional change 3).
    if (g.budgetMode === 'BUDGET_MODE_DAY' && num(g.budget) > 0) {
      if (good(k)) budgetCand('adgroup', id, g.adgroupName, camp, num(g.budget), 1, k, p, 'ผลดีกว่า' + target);
      else if (bad(k)) budgetCand('adgroup', id, g.adgroupName, camp, num(g.budget), -1, k, p, 'ผลแย่กว่า' + target + ' มาก');
    }
  }

  // Campaign daily budget (incl. Campaign Budget Optimization): judge the whole campaign, only when no ad group inside is protected.
  for (const grp of byCamp.values()) {
    const c = grp.camp;
    if (!(c.budgetMode === 'BUDGET_MODE_DAY' && num(c.budget) > 0)) continue;
    if (c.isSmartPerformance === true && c.upgradedSmartPlus !== true) continue;
    if (grp.blocked.length) {
      protectedList.push({ level: 'campaign', target_id: c.campaignId, target_name: c.campaignName, campaign_name: c.campaignName, reason: 'มี ad group ที่ห้ามแตะ: ' + grp.blocked.join(', ') });
      continue;
    }
    if (autoAdjusting(c.budgetAutoAdjust ?? '')) {
      protectedList.push({ level: 'campaign', target_id: c.campaignId, target_name: c.campaignName, campaign_name: c.campaignName, reason: 'TikTok ปรับงบเองอยู่ (' + c.budgetAutoAdjust + ')' });
      continue;
    }
    const k = kpi(sum(grp.cur)), p = kpi(sum(grp.prev));
    if (good(k)) budgetCand('campaign', c.campaignId, c.campaignName, c, num(c.budget), 1, k, p, 'ทั้งแคมเปญผลดีกว่า' + target);
    else if (bad(k)) budgetCand('campaign', c.campaignId, c.campaignName, c, num(c.budget), -1, k, p, 'ทั้งแคมเปญผลแย่กว่า' + target + ' มาก');
  }

  // Read-only facts for the TikTok Analysis Agent: the same KPI per campaign and per live ad group (current vs the 7 days before).
  const accountTotals = kpi(sum(live.map((g) => accOf(g.adgroupId).cur)));
  const accountTotalsPrev = kpi(sum(live.map((g) => accOf(g.adgroupId).prev)));
  const campaignsKpi = [...byCamp.values()]
    .map((g) => ({
      campaign_id: g.camp.campaignId, campaign_name: g.camp.campaignName ?? '', budget_mode: g.camp.budgetMode ?? '',
      daily_budget: g.camp.budgetMode === 'BUDGET_MODE_DAY' ? r2(g.camp.budget) : 0, adgroups_live: g.cur.length, adgroups_protected: g.blocked.length,
      current: kpi(sum(g.cur)), previous_7_days: kpi(sum(g.prev)),
    }))
    .sort((a, b) => b.current.spend - a.current.spend)
    .slice(0, 20);
  const adgroupsKpi = live
    .map((g) => {
      const a = accOf(g.adgroupId);
      return {
        adgroup_id: g.adgroupId, adgroup_name: g.adgroupName ?? '', campaign_name: camps.get(g.campaignId)?.campaignName ?? '',
        daily_budget: g.budgetMode === 'BUDGET_MODE_DAY' ? r2(g.budget) : 0, current: kpi(a.cur), previous_7_days: kpi(a.prev),
      };
    })
    .sort((a, b) => b.current.spend - a.current.spend)
    .slice(0, 30);

  return { candidates, protected: protectedList.slice(0, 30), campaignsKpi, adgroupsKpi, accountTotals, accountTotalsPrev };
}
