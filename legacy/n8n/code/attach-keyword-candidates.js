// n8n Code node: Attach Keyword Candidates
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Joins the screened keyword candidates (per campaign) onto each KPI item and decides whether the budget lane has enough data.
// Order matters (execution order v1): the keyword row sits ABOVE the budget row on the canvas so it runs first.
if (!$('Build Keyword Candidates').isExecuted) {
  throw new Error('Build Keyword Candidates ยังไม่ทำงาน: เลนคีย์เวิร์ดต้องอยู่สูงกว่าเลนงบบนผัง (execution order v1)');
}
const cfg = $('Workflow Config').first().json;
let cands = [];
try { cands = $('Build Keyword Candidates').all(); } catch (e) { cands = []; }
const byId = new Map(cands.map((c) => [String(c.json.campaign_id), c.json]));
const minDays = Number(cfg.min_days);
const minConv = Number(cfg.min_conversions);
// --- v4: cross-source checks per campaign ---
const cyc = $('Cycle Due?').first().json;
const num = (v) => Number(v ?? 0) || 0, r1 = (v) => Math.round(v * 10) / 10;
const ga = new Map(), land = new Map();
if (cfg.enable_ga4) {
  const m = (r) => ({ sessions: num(r.metricValues[0].value), engagement_pct: r1(num(r.metricValues[1].value) * 100), key_events: num(r.metricValues[2].value) });
  const [byCamp, byPage] = $('Fetch GA4').first().json.reports ?? [];
  for (const r of byCamp?.rows ?? []) ga.set(r.dimensionValues[0].value, m(r));
  for (const r of byPage?.rows ?? []) {
    const id = r.dimensionValues[0].value, a = land.get(id) ?? [];
    a.push({ page: r.dimensionValues[1].value, ...m(r) }); land.set(id, a);
  }
}
const gt = $('Fetch GTM Live Version').first().json;
const published = cfg.enable_gtm && num(gt.fingerprint) ? DateTime.fromMillis(num(gt.fingerprint), { zone: 'Asia/Bangkok' }).toISODate() : '';
const gtmChanged = published !== '' && published >= cyc.from;
const changes = [...($('Fetch Recent Changes').first().json.results ?? []), ...($('Fetch Changed Items').first().json.results ?? []).map((r) => ({ changeEvent: { changeDateTime: r.changeStatus.lastChangeDateTime, campaign: r.changeStatus.campaign, changeResourceName: r.changeStatus.campaignBudget } }))];
const prev = new Map();
for (const { json: r } of $('Flatten Daily Rows').all()) if (r.date >= cyc.prev_from && r.date <= cyc.prev_to) {
  const p = prev.get(String(r.campaign_id)) ?? { clicks: 0, cost: 0, conversions: 0, conversions_value: 0 };
  p.clicks += r.clicks; p.cost += r.cost_micros / 1e6; p.conversions += r.conversions; p.conversions_value += r.conversions_value; prev.set(String(r.campaign_id), p);
}
// Month pacing: being under budget is only a reason to grow when ROAS reaches the target.
const today = $now.setZone('Asia/Bangkok'), monthly = num(cfg.monthly_budget);
const spent = $('Fetch Month Spend').all().flatMap((i) => i.json.results ?? []).filter((r) => r.segments.date < today.toISODate()).reduce((s, r) => s + num(r.metrics.costMicros) / 1e6, 0);
const budgets = new Map($input.all().map((i) => [i.json.budget_resource, num(i.json.budget_amount)]));
const daily = [...budgets.values()].reduce((a, b) => a + b, 0);
const projected = spent + daily * (today.daysInMonth - today.day + 1);
const check = (k) => {
  const id = String(k.campaign_id), g = ga.get(id) ?? { sessions: 0, engagement_pct: 0, key_events: 0 };
  const flags = []; let stop_kind = '', stop_reason = '';
  const hits = changes.filter((x) => String(x.changeEvent?.campaign ?? '').endsWith('/' + id) || x.changeEvent?.changeResourceName === k.budget_resource);
  const last = hits.map((x) => String(x.changeEvent.changeDateTime).slice(0, 10)).sort().pop() ?? '';
  const mx = Math.max(num(k.conversions), g.key_events);
  const diff = mx ? r1(Math.abs(num(k.conversions) - g.key_events) / mx * 100) : 0;
  const ratio = k.clicks ? r1(g.sessions / k.clicks * 100) : 100;
  if (cfg.enable_ga4 && diff > num(cfg.conversion_diff_max_pct)) { stop_kind = 'tag'; stop_reason = 'Conversion ใน Ads ' + k.conversions + ' แต่ GA4 ' + g.key_events + ' (ต่าง ' + diff + '%) สงสัย Tag ผิดปกติ ให้ตรวจ Tag ก่อน' + (gtmChanged ? ' · Tag Manager มีการแก้เมื่อ ' + published : ''); }
  else if (last && last >= cyc.from) { stop_kind = 'cooldown'; stop_reason = 'แคมเปญเพิ่งถูกปรับเมื่อ ' + last + ' ข้อมูลยังปนก่อนปรับ ข้ามไปรอบหน้า'; }
  if (cfg.enable_ga4 && ratio < num(cfg.session_ratio_min_pct)) flags.push('session ใน GA4 เพียง ' + ratio + '% ของคลิก อาจหน้าเว็บช้าหรือไม่มี Tag');
  if (gtmChanged) flags.push('Tag Manager มีการแก้เมื่อ ' + published + ' เทียบตัวเลขก่อน/หลังตรงๆ ไม่ได้');
  let budget_pacing = 'normal';
  if (monthly > 0 && projected < monthly * 0.9) budget_pacing = num(k.roas) >= num(cfg.target_roas) ? 'under_can_grow' : 'under_do_not_grow';
  else if (monthly > 0 && projected > monthly * 1.03) budget_pacing = 'over_do_not_grow';
  return { pass: stop_kind === '', stop_kind, stop_reason, flags, ga4: cfg.enable_ga4 ? { ...g, conversion_diff_pct: diff, session_ratio_pct: ratio, landing_pages: (land.get(id) ?? []).sort((a, b) => b.sessions - a.sessions).slice(0, 5) } : null, gtm_published: published, budget_pacing };
};
$getWorkflowStaticData('global').last_cycle = cyc.today; // every source was read: next cycle starts 7 days from here
return $input.all().map((it, i) => {
  const k = it.json;
  const c = byId.get(String(k.campaign_id)) ?? {};
  const budget_eligible = Number(k.days_with_data) >= minDays && Number(k.conversions) >= minConv && Number(k.cost) > 0;
  return {
    json: {
      ...k,
      budget_eligible,
      previous_7_days: prev.get(String(k.campaign_id)) ?? null,
      cross_check: check(k),
      keyword: {
        pause_candidates: c.pause_candidates ?? [],
        negative_candidates: c.negative_candidates ?? [],
        bid_candidates: c.bid_candidates ?? [],
        groups: c.groups ?? [],
        median_cpc: c.median_cpc ?? null,
        protected: c.protected ?? [],
        blocked_last_enabled: c.blocked_last_enabled ?? [],
      },
    },
    pairedItem: { item: i },
  };
});