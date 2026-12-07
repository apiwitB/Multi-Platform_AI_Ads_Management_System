// n8n Code node: Guard Decide
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Fixed rules only. Guard may lower budgets, never raise them.
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0, fmt = (n) => '฿' + Math.round(n).toLocaleString('en-US');
const now = $now.setZone('Asia/Bangkok'), day = now.toISODate(), M = num(cfg.monthly_budget);
let before = 0, today = 0;
for (const r of $('Guard Fetch Spend').all().flatMap((i) => i.json.results ?? [])) { const v = num(r.metrics.costMicros) / 1e6; if (r.segments.date === day) today += v; else before += v; }
const budgets = new Map();
const camps = $('Guard Fetch Budgets').all().flatMap((i) => i.json.results ?? []);
for (const r of camps) {
  const b = r.campaign.campaignBudget;
  if (!budgets.has(b)) budgets.set(b, { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, amount: num(r.campaignBudget?.amountMicros) / 1e6, shared: 0, refs: num(r.campaignBudget?.referenceCount) });
  budgets.get(b).shared++;
}
const daily = [...budgets.values()].reduce((s, b) => s + b.amount, 0);
const left = Math.max(0, M - before), days = Math.max(1, now.daysInMonth - now.day + 1), rec = left / days;
const projected = before + daily * days, auto = cfg.guard_auto_apply === true, out = [];
const push = (o) => out.push({ json: { dedupe: 'guard-' + o.key + '-' + day, ...o }, pairedItem: { item: 0 } });
const base = { source: 'auto', proposal_id: '', customer_id: String(cfg.customer_id).replace(/-/g, ''), decided_by: 'Budget Guard', confidence: 100, ad_group_id: '', criterion_id: '', keyword_text: '', negatives: [] };
if (before + today >= M) {
  push({ key: 'full', route: 'alert', text: '⛔ ใช้ครบงบเดือนแล้ว ' + fmt(before + today) + ' จาก ' + fmt(M) + (auto ? '\nBudget Guard กำลังหยุดแคมเปญที่เปิดอยู่' : '\nระบบยังไม่ได้หยุดแคมเปญ กรุณาหยุดเองใน Google Ads') });
  if (auto) for (const r of camps) push({ key: 'pause-' + r.campaign.id, route: 'auto', ...base, change_type: 'pause_campaign', campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, before_amount: 0, new_amount: 0, before_value: 'ENABLED', after_value: 'PAUSED', target_label: 'แคมเปญ ' + r.campaign.name, reason: 'ใช้ครบงบเดือน' });
} else if (daily > 0 && projected > M * 1.03) {
  const cap = num(cfg.max_budget_change_pct) / 100;
  for (const [res, b] of budgets) {
    const target = Math.max(1, Math.ceil(Math.max(b.amount * rec / daily, b.amount * (1 - cap))));
    if (target >= b.amount) continue;
    const reason = 'คาดว่าทั้งเดือนใช้ ' + fmt(projected) + ' เกินงบ ' + fmt(M) + ' จึงลดงบรายวัน' + (b.shared > 1 ? ' (งบร่วม ' + b.shared + ' แคมเปญ)' : '');
    if (Math.max(b.shared, b.refs) > 1) { push({ key: 'shared-' + res, route: 'alert', text: '⚠️ ' + reason + '\nควรลด ' + fmt(b.amount) + ' → ' + fmt(target) + ' แต่ระบบไม่แก้งบร่วม กรุณาปรับเองใน Google Ads' }); continue; }
    push({ key: 'cut-' + res, validate_body: { operations: [{ update: { resourceName: res, amountMicros: String(target * 1e6) }, updateMask: 'amount_micros' }] }, route: auto ? 'auto' : 'card', ...base, change_type: 'set_campaign_budget', campaign_id: b.campaign_id, campaign_name: b.campaign_name, before_amount: b.amount, new_amount: target, before_value: '', after_value: '', target_label: '', reason,
      evidence: [{ label: 'ใช้ถึงเมื่อวาน', value: fmt(before) }, { label: 'คาดใช้ทั้งเดือน', value: fmt(projected) }, { label: 'งบรายวันรวมที่ควรตั้ง', value: fmt(rec) }] });
  }
}
const expected = daily * (now.hour + now.minute / 60) / 24;
if (before + today < M && now.hour >= 10 && expected > 0 && today / expected > 1 + num(cfg.guard_fast_pct) / 100) {
  const terms = ($('Guard Fetch Today Terms').first().json.results ?? []).map((r) => r.searchTermView.searchTerm + ' ' + fmt(num(r.metrics.costMicros) / 1e6));
  push({ key: 'fast', route: 'alert', text: '⚠️ วันนี้ใช้เงินเร็วกว่าแผน ' + Math.round((today / expected - 1) * 100) + '%\nใช้แล้ว ' + fmt(today) + ' / แผนถึงตอนนี้ ' + fmt(expected) + (terms.length ? '\nคำค้นที่ใช้เงินมากสุด: ' + terms.join(', ') : '') });
}
return out;