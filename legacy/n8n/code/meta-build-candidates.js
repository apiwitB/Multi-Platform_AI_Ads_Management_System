// n8n Code node: Meta Build Candidates
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Meta: own 7-day gate + rule-based candidates. The AI may only pick from this list; every number comes from here.
const cfg = $('Workflow Config').first().json;
const sd = $getWorkflowStaticData('global');
const today = $now.setZone('Asia/Bangkok').startOf('day');
const forced = cfg.trigger_source === 'analysis.force';
const passed = sd.meta_last_cycle ? Math.round(today.diff(DateTime.fromISO(sd.meta_last_cycle, { zone: 'Asia/Bangkok' }), 'days').days) : null;
if (!forced && passed !== null && passed < Number(cfg.meta_cycle_days)) return [];
const d = (n) => today.minus({ days: n }).toISODate();
// Same window as Google (D-9..D-3): Meta keeps adding late conversions for a few days.
const W = { from: d(9), to: d(3), prev_from: d(16), prev_to: d(10) };
const num = (v) => Number(v ?? 0) || 0, r1 = (v) => Math.round(num(v) * 10) / 10, r2 = (v) => Math.round(num(v) * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('en-US');
const off = num(cfg.meta_currency_offset) || 100;
const list = (s) => new Set(String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean));
const resultTypes = list(cfg.meta_result_action_types), valueTypes = list(cfg.meta_value_action_types);
const pages = (n) => $(n).all().flatMap((i) => i.json.data ?? []);
const camps = new Map(pages('Meta Fetch Campaigns').map((c) => [String(c.id), c]));
const sets = pages('Meta Fetch Ad Sets');
const sumActs = (arr, types) => (arr ?? []).filter((a) => types.has(a.action_type)).reduce((s, a) => s + num(a.value), 0);
const blank = () => ({ spend: 0, impressions: 0, link_clicks: 0, results: 0, value: 0, days: new Set() });
const agg = new Map();
for (const r of pages('Meta Fetch Insights 30 Days')) {
  const a = agg.get(String(r.adset_id)) ?? { cur: blank(), prev: blank() };
  agg.set(String(r.adset_id), a);
  const t = r.date_start >= W.from && r.date_start <= W.to ? a.cur : r.date_start >= W.prev_from && r.date_start <= W.prev_to ? a.prev : null;
  if (!t) continue;
  t.spend += num(r.spend); t.impressions += num(r.impressions); t.link_clicks += num(r.inline_link_clicks);
  t.results += sumActs(r.actions, resultTypes); t.value += sumActs(r.action_values, valueTypes);
  if (num(r.spend) > 0) t.days.add(r.date_start);
}
const kpi = (t) => ({ spend: r2(t.spend), impressions: t.impressions, link_clicks: t.link_clicks, results: r2(t.results), value: r2(t.value),
  cpa: t.results ? r2(t.spend / t.results) : null, roas: t.spend ? r2(t.value / t.spend) : 0, link_ctr_pct: t.impressions ? r2(t.link_clicks / t.impressions * 100) : 0, days_with_spend: t.days.size });
const sum = (ks) => { const t = blank(); for (const k of ks) { t.spend += k.spend; t.impressions += k.impressions; t.link_clicks += k.link_clicks; t.results += k.results; t.value += k.value; for (const x of k.days) t.days.add(x); } return t; };

// Learning-phase protection: never touch an ad set that is learning, too new, or had a significant edit inside the window.
const ms = (s) => Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
const todayMs = Date.parse(d(0) + 'T00:00:00+07:00'), fromMs = Date.parse(W.from + 'T00:00:00+07:00');
const minAge = num(cfg.meta_min_age_days);
const protect = (s) => {
  const li = s.learning_stage_info ?? {};
  if (li.status === 'LEARNING') return 'อยู่ในช่วง Learning (' + num(li.conversions) + ' ผลลัพธ์)';
  const age = (todayMs - ms(s.created_time)) / 864e5;
  if (!(age >= minAge)) return 'เพิ่งสร้าง ' + Math.max(0, Math.floor(age || 0)) + ' วัน (ต้องครบ ' + minAge + ' วัน)';
  const sig = num(li.last_sig_edited_ts) * 1000;
  if (sig && sig >= fromMs) return 'เพิ่งแก้ครั้งใหญ่เมื่อ ' + new Date(sig + 7 * 36e5).toISOString().slice(0, 10) + ' ข้อมูลยังปนก่อนแก้';
  return '';
};
const step = Math.min(num(cfg.meta_budget_step_pct), num(cfg.max_budget_change_pct));
const tCpa = num(cfg.meta_target_cpa), tRoas = num(cfg.target_roas), minRes = num(cfg.meta_min_results), minSpend = num(cfg.meta_pause_min_spend);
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
    action: level === 'campaign' ? 'meta_set_campaign_budget' : 'meta_set_adset_budget', level, target_id: id, target_name: name,
    campaign_id: String(camp.id), campaign_name: camp.name ?? '', before_amount: r2(cur), proposed_amount: nw, change_pct: r1((nw - cur) / cur * 100),
    before_value: '฿' + fmt(r2(cur)) + '/วัน', after_value: '฿' + fmt(nw) + '/วัน', why, metrics: k, previous_7_days: p, evidence: ev(k, p) });
};
const live = sets.filter((s) => s.effective_status === 'ACTIVE' && (camps.get(String(s.campaign_id))?.effective_status ?? 'ACTIVE') === 'ACTIVE');
const activeIn = new Map();
for (const s of live) activeIn.set(String(s.campaign_id), (activeIn.get(String(s.campaign_id)) ?? 0) + 1);
const byCamp = new Map();
for (const s of live) {
  const camp = camps.get(String(s.campaign_id)) ?? { id: s.campaign_id, name: '' };
  const a = agg.get(String(s.id)) ?? { cur: blank(), prev: blank() };
  const k = kpi(a.cur), p = kpi(a.prev);
  const why = protect(s);
  const g = byCamp.get(String(camp.id)) ?? { camp, cur: [], prev: [], blocked: [] };
  g.cur.push(a.cur); g.prev.push(a.prev); if (why) g.blocked.push(s.name); byCamp.set(String(camp.id), g);
  if (why) { protectedList.push({ level: 'adset', target_id: String(s.id), target_name: s.name, campaign_name: camp.name ?? '', reason: why }); continue; }
  if (k.spend >= minSpend && k.results === 0) {
    if ((activeIn.get(String(camp.id)) ?? 0) >= 2) candidates.push({ candidate_id: 'pause-' + s.id, action: 'meta_pause_adset', level: 'adset', target_id: String(s.id), target_name: s.name,
      campaign_id: String(camp.id), campaign_name: camp.name ?? '', before_amount: 0, proposed_amount: 0, change_pct: 0, before_value: 'ACTIVE', after_value: 'PAUSED',
      why: 'ใช้ไป ฿' + fmt(k.spend) + ' แต่ไม่มีผลลัพธ์', metrics: k, previous_7_days: p, evidence: ev(k, p) });
    else protectedList.push({ level: 'adset', target_id: String(s.id), target_name: s.name, campaign_name: camp.name ?? '', reason: 'เป็น ad set สุดท้ายที่เปิดในแคมเปญ ไม่เสนอหยุด' });
    continue;
  }
  if (num(s.daily_budget) > 0) {
    if (good(k)) budgetCand('adset', String(s.id), s.name, camp, num(s.daily_budget) / off, 1, k, p, 'ผลดีกว่า' + target);
    else if (bad(k)) budgetCand('adset', String(s.id), s.name, camp, num(s.daily_budget) / off, -1, k, p, 'ผลแย่กว่า' + target + ' มาก');
  }
}
// Campaign budget (Advantage+ campaign budget): judge the whole campaign, only when no ad set inside is protected.
for (const g of byCamp.values()) {
  if (!(num(g.camp.daily_budget) > 0)) continue;
  if (g.blocked.length) { protectedList.push({ level: 'campaign', target_id: String(g.camp.id), target_name: g.camp.name, campaign_name: g.camp.name, reason: 'มี ad set ที่ห้ามแตะ: ' + g.blocked.join(', ') }); continue; }
  const k = kpi(sum(g.cur)), p = kpi(sum(g.prev));
  if (good(k)) budgetCand('campaign', String(g.camp.id), g.camp.name, g.camp, num(g.camp.daily_budget) / off, 1, k, p, 'ทั้งแคมเปญผลดีกว่า' + target);
  else if (bad(k)) budgetCand('campaign', String(g.camp.id), g.camp.name, g.camp, num(g.camp.daily_budget) / off, -1, k, p, 'ทั้งแคมเปญผลแย่กว่า' + target + ' มาก');
}
sd.meta_last_cycle = d(0); // every Meta source was read: next cycle starts meta_cycle_days from here
if (!candidates.length) return [];
const all = kpi(sum(live.map((s) => (agg.get(String(s.id)) ?? { cur: blank() }).cur)));
return [{ json: { platform: 'meta', account_id: String(cfg.meta_ad_account_id).replace(/^act_/, ''), forced, ...W, target, account_totals: all, candidates, protected: protectedList.slice(0, 30) } }];