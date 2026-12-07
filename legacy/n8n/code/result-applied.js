// n8n Code node: Result: Applied
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Read-back check -> status. Same output fields for every change type.
const c = $('Check Current Value').item.json;
const res = $json;
const rows = res.results ?? [];
let ap = {};
for (const n of ['Apply Change']) {
  try { if ($(n).isExecuted) { ap = $(n).item.json; break; } } catch (e) { /* not on this path */ }
}
const type = c.change_type;
const names = (ap.results ?? []).map((r) => r.resourceName).filter(Boolean);
let ok = false;
let error = '';
let after_amount = 0;
let after_value = c.after_value ?? '';
if (type === 'set_campaign_budget') {
  after_amount = Number(rows[0]?.campaignBudget?.amountMicros ?? 0) / 1e6;
  ok = Math.abs(after_amount - Number(c.new_amount)) < 0.01;
  if (!ok) error = 'อ่านค่ากลับมาไม่ตรงกับค่าที่ตั้ง';
} else if (type === 'pause_keyword' || type === 'enable_keyword') {
  const st = rows[0]?.adGroupCriterion?.status ?? '';
  after_value = st;
  ok = st === c.expected_status;
  if (!ok) error = 'อ่านค่ากลับมาไม่ตรงกับค่าที่ตั้ง (สถานะ ' + (st || 'ไม่พบ') + ')';
} else if (type === 'set_keyword_bid') {
  after_amount = Number(rows[0]?.adGroupCriterion?.cpcBidMicros ?? 0) / 1e6;
  after_value = '฿' + after_amount;
  ok = Math.abs(after_amount - Number(c.new_amount)) < 0.01;
  if (!ok) error = 'อ่าน bid กลับมาไม่ตรงกับค่าที่ตั้ง';
} else if (type === 'pause_campaign') {
  after_value = rows[0]?.campaign?.status ?? '';
  ok = after_value === 'PAUSED';
  if (!ok) error = 'อ่านสถานะแคมเปญกลับมาไม่ใช่ PAUSED';
} else if (type === 'add_negative_keywords') {
  const have = new Set(rows.map((r) => String(r.campaignCriterion?.keyword?.text ?? '').toLowerCase() + '|' + String(r.campaignCriterion?.keyword?.matchType ?? '').toUpperCase()));
  const missing = (c.negatives || []).filter((x) => !have.has(String(x.text).toLowerCase() + '|' + String(x.match_type).toUpperCase()));
  ok = (c.negatives || []).length > 0 && missing.length === 0;
  if (!ok) error = 'อ่านค่ากลับแล้วไม่พบคำเชิงลบ ' + missing.length + ' คำ';
}
const resource_names = names.length ? names : (c.resource_name ? [c.resource_name] : []);
return { json: {
  source: c.source, proposal_id: c.proposal_id, customer_id: c.customer_id,
  campaign_id: c.campaign_id, campaign_name: c.campaign_name,
  before_amount: c.before_amount, new_amount: c.new_amount, confidence: c.confidence, decided_by: c.decided_by,
  change_type: type, ad_group_id: c.ad_group_id, criterion_id: c.criterion_id, keyword_text: c.keyword_text,
  negatives: c.negatives, before_value: c.before_value, after_value, target_label: c.target_label,
  current_amount: c.current_amount, after_amount,
  status: ok ? 'applied' : 'failed', error,
  resource_name: resource_names[0] ?? '', resource_names,
} };