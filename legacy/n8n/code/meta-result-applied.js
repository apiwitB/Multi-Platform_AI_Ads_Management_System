// n8n Code node: Meta Result: Applied
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

const num = (v) => Number(v ?? 0) || 0, fmt = (n) => Number(n).toLocaleString('en-US');
const pick = (c, x) => ({ platform: 'meta', source: c.source, proposal_id: c.proposal_id, customer_id: c.customer_id, campaign_id: c.campaign_id, campaign_name: c.campaign_name,
  target_id: c.target_id, meta_level: c.meta_level, before_amount: c.before_amount, new_amount: c.new_amount, confidence: c.confidence, decided_by: c.decided_by, change_type: c.change_type,
  target_label: c.target_label, before_value: c.before_value, current_amount: c.current_amount, resource_name: x.status === 'applied' ? c.target_id : '', resource_names: x.status === 'applied' ? [c.target_id] : [], ...x });
// Read-back check -> status
const c = $('Meta Check Current Value').item.json;
const ap = $('Apply Meta Change').item.json;
const off = num($('Workflow Config').first().json.meta_currency_offset) || 100;
let ok = ap.success !== false, after_amount = 0, after_value = '';
if (c.change_type === 'meta_pause_adset') { after_value = $json.status ?? ''; ok = ok && after_value === 'PAUSED'; }
else { after_amount = num($json.daily_budget) / off; after_value = '฿' + fmt(after_amount) + '/วัน'; ok = ok && Math.abs(after_amount - num(c.new_amount)) < 0.01; }
return { json: pick(c, { status: ok ? 'applied' : 'failed', error: ok ? '' : 'อ่านค่ากลับจาก Meta ไม่ตรงกับค่าที่ตั้ง (' + (after_value || 'ไม่พบ') + ')', after_amount, after_value }) };