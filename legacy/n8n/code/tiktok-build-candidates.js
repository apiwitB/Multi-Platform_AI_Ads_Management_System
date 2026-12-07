// n8n Code node: TikTok Build Candidates
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// TikTok: own cycle gate + rule-based candidates. The AI may only pick from this list; every number comes from here.
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0, r2 = (v) => Math.round(num(v) * 100) / 100;
const SRC = ['TikTok Fetch Campaigns', 'TikTok Fetch Ad Groups', 'TikTok Fetch Report 30 Days'];
// TikTok answers HTTP 200 with code != 0 on errors; the HTTP node keeps going (continueRegularOutput) so check every page here.
const apiErrors = SRC.flatMap((n) => $(n).all().map((i) => i.json).filter((p) => p.error || Number(p.code) !== 0).map((p) => n + ': ' + String(p.message ?? p.error?.message ?? JSON.stringify(p.error ?? p)).slice(0, 200)));
const list = (n) => $(n).all().flatMap((i) => (Number(i.json.code) === 0 ? i.json.data?.list ?? [] : []));
const camps = new Map(list('TikTok Fetch Campaigns').map((c) => [String(c.campaign_id), c]));
const groups = list('TikTok Fetch Ad Groups');
const report = list('TikTok Fetch Report 30 Days').map((r) => {
  const d = r.dimensions ?? {}, m = r.metrics ?? {};
  return { adgroup_id: String(d.adgroup_id ?? ''), date: String(d.stat_time_day ?? '').slice(0, 10), campaign_id: String(m.campaign_id ?? ''), campaign_name: m.campaign_name ?? '', adgroup_name: m.adgroup_name ?? '',
    spend: num(m.spend), impressions: num(m.impressions), clicks: num(m.clicks), reach: num(m.reach), frequency: num(m.frequency),
    results: num(m[cfg.tiktok_result_metric]), value: num(m[cfg.tiktok_value_metric]) };
});
const advertiser_id = String(cfg.tiktok_advertiser_id ?? '').trim();
const sd = $getWorkflowStaticData('global');
const today = $now.setZone('Asia/Bangkok').startOf('day');
const forced = cfg.trigger_source === 'analysis.force';
const passed = sd.tiktok_last_cycle ? Math.round(today.diff(DateTime.fromISO(sd.tiktok_last_cycle, { zone: 'Asia/Bangkok' }), 'days').days) : null;
if (!forced && passed !== null && passed < Number(cfg.tiktok_cycle_days)) return [];
if (apiErrors.length) return []; // do not judge on half the data; the cycle is not marked done so tomorrow tries again
const d = (n) => today.minus({ days: n }).toISODate();
// Same window as Google/Meta (D-9..D-3): late attributed conversions keep arriving for a few days.
const W = { from: d(9), to: d(3), prev_from: d(16), prev_to: d(10) };
const r1 = (v) => Math.round(num(v) * 10) / 10;
const fmt = (n) => Number(n).toLocaleString('en-US');
const blank = () => ({ spend: 0, impressions: 0, clicks: 0, results: 0, value: 0, days: new Set() });
const agg = new Map(), res30 = new Map();
for (const r of report) {
  res30.set(r.adgroup_id, (res30.get(r.adgroup_id) ?? 0) + r.results);
  const a = agg.get(r.adgroup_id) ?? { cur: blank(), prev: blank() };
  agg.set(r.adgroup_id, a);
  const t = r.date >= W.from && r.date <= W.to ? a.cur : r.date >= W.prev_from && r.date <= W.prev_to ? a.prev : null;
  if (!t) continue;
  t.spend += r.spend; t.impressions += r.impressions; t.clicks += r.clicks; t.results += r.results; t.value += r.value;
  if (r.spend > 0) t.days.add(r.date);
}
const kpi = (t) => ({ spend: r2(t.spend), impressions: t.impressions, clicks: t.clicks, results: r2(t.results), value: r2(t.value),
  cpa: t.results ? r2(t.spend / t.results) : null, roas: t.spend ? r2(t.value / t.spend) : 0, ctr_pct: t.impressions ? r2(t.clicks / t.impressions * 100) : 0, days_with_spend: t.days.size });
const sum = (ks) => { const t = blank(); for (const k of ks) { t.spend += k.spend; t.impressions += k.impressions; t.clicks += k.clicks; t.results += k.results; t.value += k.value; for (const x of k.days) t.days.add(x); } return t; };

// Learning-phase protection. TikTok API v1.3 has no learning-phase field on adgroup/get that we could confirm
// (secondary_status has no LEARNING value), so we use proxies: too young, edited inside the window (modify_time; any edit,
// including our own budget change, counts, which is on the safe side), or young with fewer results than
// tiktok_learning_conversions (TikTok's help centre says about 50 conversions to exit learning). Smart+ ad groups are left to TikTok.
const ms = (s) => Date.parse(String(s ?? '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s ?? '')) ? '' : 'Z')); // "YYYY-MM-DD HH:MM:SS", assumed UTC+0
const todayMs = Date.parse(d(0) + 'T00:00:00+07:00'), fromMs = Date.parse(W.from + 'T00:00:00+07:00');
const minAge = num(cfg.tiktok_min_age_days), learnN = num(cfg.tiktok_learning_conversions);
const protect = (g) => {
  if (g.is_smart_performance_campaign === true) return 'เป็นแคมเปญ Smart+ ให้ TikTok คุมเอง';
  const age = (todayMs - ms(g.create_time)) / 864e5;
  if (!(age >= minAge)) return 'เพิ่งสร้าง ' + Math.max(0, Math.floor(age || 0)) + ' วัน (ต้องครบ ' + minAge + ' วัน)';
  const mod = ms(g.modify_time);
  if (mod && mod >= fromMs) return 'เพิ่งแก้เมื่อ ' + new Date(mod + 7 * 36e5).toISOString().slice(0, 10) + ' TikTok อาจเริ่ม Learning ใหม่ ข้อมูลยังปนก่อนแก้';
  const got = res30.get(String(g.adgroup_id)) ?? 0;
  if (age < 30 && got < learnN) return 'อาจยังอยู่ในช่วง Learning (อายุ ' + Math.floor(age) + ' วัน ผลลัพธ์ ' + fmt(r2(got)) + '/' + learnN + ')';
  return '';
};
const step = Math.min(num(cfg.tiktok_budget_step_pct), num(cfg.max_budget_change_pct), 30);
const tCpa = num(cfg.tiktok_target_cpa), tRoas = num(cfg.target_roas), minRes = num(cfg.tiktok_min_results), minSpend = num(cfg.tiktok_pause_min_spend);
const good = (k) => k.results >= minRes && (tCpa > 0 ? k.cpa !== null && k.cpa <= tCpa * 0.8 : k.value > 0 && k.roas >= tRoas);
const bad = (k) => k.spend >= minSpend && k.results >= 1 && (tCpa > 0 ? k.cpa > tCpa * 1.5 : k.value > 0 && k.roas < tRoas * 0.5);
const target = tCpa > 0 ? 'CPA เป้า ฿' + fmt(tCpa) : 'ROAS เป้า ' + tRoas + ' เท่า';
const ev = (k, p) => [
  { label: 'ใช้ไป ' + W.from + '–' + W.to, value: '฿' + fmt(k.spend) },
  { label: 'ผลลัพธ์', value: fmt(k.results) },
  { label: 'CPA', value: k.cpa === null ? 'ไม่มีผลลัพธ์' : '฿' + fmt(k.cpa) },
  { label: 'ROAS', value: k.value > 0 ? k.roas + ' เท่า' : 'ไม่มีมูลค่า' },
  { label: '7 วันก่อนหน้า', value: '฿' + fmt(p.spend) + ' · ' + fmt(p.results) + ' ผลลัพธ์' },
];
const candidates = [], protectedList = [];
const budgetCand = (level, id, name, camp, cur, dir, k, p, why) => {
  const nw = Math.round(cur * (1 + dir * step / 100));
  if (!(cur > 0) || nw === Math.round(cur) || !(nw > 0)) return;
  candidates.push({ candidate_id: (level === 'campaign' ? 'cbudget-' : 'budget-') + id + (dir > 0 ? '-up' : '-down'),
    action: level === 'campaign' ? 'tiktok_set_campaign_budget' : 'tiktok_set_adgroup_budget', level, target_id: id, target_name: name,
    campaign_id: String(camp.campaign_id), campaign_name: camp.campaign_name ?? '', before_amount: r2(cur), proposed_amount: nw, change_pct: r1((nw - cur) / cur * 100),
    before_value: '฿' + fmt(r2(cur)) + '/วัน', after_value: '฿' + fmt(nw) + '/วัน', why, metrics: k, previous_7_days: p, evidence: ev(k, p) });
};
// Delivering = switched on by the advertiser and TikTok reports it as delivering or only held back by budget.
const DELIVER = new Set(['ADGROUP_STATUS_DELIVERY_OK', 'ADGROUP_STATUS_BUDGET_EXCEED', 'ADGROUP_STATUS_CAMPAIGN_EXCEED']);
const live = groups.filter((g) => g.operation_status === 'ENABLE' && (!g.secondary_status || DELIVER.has(g.secondary_status))
  && (camps.get(String(g.campaign_id))?.operation_status ?? 'ENABLE') === 'ENABLE');
const activeIn = new Map();
for (const g of live) activeIn.set(String(g.campaign_id), (activeIn.get(String(g.campaign_id)) ?? 0) + 1);
const byCamp = new Map();
for (const g of live) {
  const id = String(g.adgroup_id);
  const camp = camps.get(String(g.campaign_id)) ?? { campaign_id: g.campaign_id, campaign_name: '' };
  const a = agg.get(id) ?? { cur: blank(), prev: blank() };
  const k = kpi(a.cur), p = kpi(a.prev);
  const why = protect(g);
  const grp = byCamp.get(String(camp.campaign_id)) ?? { camp, cur: [], prev: [], blocked: [] };
  grp.cur.push(a.cur); grp.prev.push(a.prev); if (why) grp.blocked.push(g.adgroup_name); byCamp.set(String(camp.campaign_id), grp);
  if (why) { protectedList.push({ level: 'adgroup', target_id: id, target_name: g.adgroup_name, campaign_name: camp.campaign_name ?? '', reason: why }); continue; }
  if (k.spend >= minSpend && k.results === 0) {
    if ((activeIn.get(String(camp.campaign_id)) ?? 0) >= 2) candidates.push({ candidate_id: 'pause-' + id, action: 'tiktok_pause_adgroup', level: 'adgroup', target_id: id, target_name: g.adgroup_name,
      campaign_id: String(camp.campaign_id), campaign_name: camp.campaign_name ?? '', before_amount: 0, proposed_amount: 0, change_pct: 0, before_value: 'ENABLE', after_value: 'DISABLE',
      why: 'ใช้ไป ฿' + fmt(k.spend) + ' แต่ไม่มีผลลัพธ์', metrics: k, previous_7_days: p, evidence: ev(k, p) });
    else protectedList.push({ level: 'adgroup', target_id: id, target_name: g.adgroup_name, campaign_name: camp.campaign_name ?? '', reason: 'เป็น ad group สุดท้ายที่เปิดในแคมเปญ ไม่เสนอหยุด' });
    continue;
  }
  if (g.budget_mode === 'BUDGET_MODE_DAY' && num(g.budget) > 0) {
    if (good(k)) budgetCand('adgroup', id, g.adgroup_name, camp, num(g.budget), 1, k, p, 'ผลดีกว่า' + target);
    else if (bad(k)) budgetCand('adgroup', id, g.adgroup_name, camp, num(g.budget), -1, k, p, 'ผลแย่กว่า' + target + ' มาก');
  }
}
// Campaign daily budget (incl. Campaign Budget Optimization): judge the whole campaign, only when no ad group inside is protected.
for (const grp of byCamp.values()) {
  const c = grp.camp;
  if (!(c.budget_mode === 'BUDGET_MODE_DAY' && num(c.budget) > 0)) continue;
  if (c.is_smart_performance_campaign === true) continue;
  if (grp.blocked.length) { protectedList.push({ level: 'campaign', target_id: String(c.campaign_id), target_name: c.campaign_name, campaign_name: c.campaign_name, reason: 'มี ad group ที่ห้ามแตะ: ' + grp.blocked.join(', ') }); continue; }
  const k = kpi(sum(grp.cur)), p = kpi(sum(grp.prev));
  if (good(k)) budgetCand('campaign', String(c.campaign_id), c.campaign_name, c, num(c.budget), 1, k, p, 'ทั้งแคมเปญผลดีกว่า' + target);
  else if (bad(k)) budgetCand('campaign', String(c.campaign_id), c.campaign_name, c, num(c.budget), -1, k, p, 'ทั้งแคมเปญผลแย่กว่า' + target + ' มาก');
}
sd.tiktok_last_cycle = d(0); // every TikTok source was read: next cycle starts tiktok_cycle_days from here
if (!candidates.length) return [];
const all = kpi(sum(live.map((g) => (agg.get(String(g.adgroup_id)) ?? { cur: blank() }).cur)));
// For TikTok Analysis Agent: the same KPI, per campaign and per live ad group (current window vs the 7 days before). Read-only facts.
const account_totals_prev = kpi(sum(live.map((g) => (agg.get(String(g.adgroup_id)) ?? { prev: blank() }).prev)));
const campaigns_kpi = [...byCamp.values()].map((g) => ({ campaign_id: String(g.camp.campaign_id), campaign_name: g.camp.campaign_name ?? '', budget_mode: g.camp.budget_mode ?? '',
  daily_budget: g.camp.budget_mode === 'BUDGET_MODE_DAY' ? r2(g.camp.budget) : 0, adgroups_live: g.cur.length, adgroups_protected: g.blocked.length,
  current: kpi(sum(g.cur)), previous_7_days: kpi(sum(g.prev)) })).sort((a, b) => b.current.spend - a.current.spend).slice(0, 20);
const adgroups_kpi = live.map((g) => { const a = agg.get(String(g.adgroup_id)) ?? { cur: blank(), prev: blank() };
  return { adgroup_id: String(g.adgroup_id), adgroup_name: g.adgroup_name ?? '', campaign_name: camps.get(String(g.campaign_id))?.campaign_name ?? '',
    daily_budget: g.budget_mode === 'BUDGET_MODE_DAY' ? r2(g.budget) : 0, current: kpi(a.cur), previous_7_days: kpi(a.prev) }; })
  .sort((a, b) => b.current.spend - a.current.spend).slice(0, 30);
return [{ json: { platform: 'tiktok', account_id: advertiser_id, forced, ...W, target, account_totals: all, account_totals_prev, campaigns_kpi, adgroups_kpi, candidates, protected: protectedList.slice(0, 30) } }];