// n8n Code node: Meta Check Current Value
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Compare the live Meta object with the proposal's "before" and build the body for the single Meta write node.
const req = $('Route Execute By Platform').item.json;
const live = $json;
const cfg = $('Workflow Config').first().json;
const off = Number(cfg.meta_currency_offset) || 100;
const acct = String(cfg.meta_ad_account_id ?? '').replace(/^act_/, '');
const type = req.change_type, id = String(req.target_id ?? '');
const fmt = (n) => Number(n).toLocaleString('en-US');
if (!/^\d+$/.test(id)) throw new Error('target_id ของ Meta ไม่ใช่ตัวเลข: ' + id);
if (!['meta_set_adset_budget', 'meta_set_campaign_budget', 'meta_pause_adset'].includes(type)) throw new Error('ไม่รองรับชนิดคำขอ Meta: ' + type);
const level = type === 'meta_set_campaign_budget' ? 'campaign' : 'adset';
let stale_error = '', meta_body = null, current_amount = 0, current_value = '', expected_status = '';
if (String(live.id ?? '') !== id) stale_error = 'ไม่พบ ' + level + ' นี้ใน Meta แล้ว';
else if (!acct || String(live.account_id ?? '') !== acct) stale_error = 'รายการนี้ไม่อยู่ในบัญชีโฆษณาที่ตั้งไว้ (' + (acct || 'ยังไม่ได้ตั้ง') + ')';
else if (type === 'meta_pause_adset') {
  current_value = live.status ?? '';
  const sib = live.campaign?.adsets?.data;
  if (current_value !== 'ACTIVE') stale_error = 'ad set นี้สถานะ ' + (current_value || 'ไม่พบ') + ' อยู่แล้ว ไม่ใช่ ACTIVE แบบตอนเสนอ';
  else if (!Array.isArray(sib)) stale_error = 'ตรวจจำนวน ad set ที่เปิดในแคมเปญไม่ได้ ระบบไม่หยุดให้';
  else if (sib.filter((s) => s.status === 'ACTIVE').length < 2) stale_error = 'ถ้าหยุด ad set นี้ แคมเปญจะไม่เหลือ ad set ที่เปิดอยู่';
  else { meta_body = { status: 'PAUSED' }; expected_status = 'PAUSED'; }
} else {
  current_amount = Number(live.daily_budget ?? 0) / off;
  current_value = '฿' + fmt(current_amount);
  const bf = Number(req.before_amount), nw = Number(req.new_amount), lim = Number(cfg.max_budget_change_pct);
  if (!(Number(live.daily_budget) > 0)) stale_error = level === 'adset' ? 'ad set นี้ไม่ได้ตั้งงบรายวันแล้ว (อาจย้ายไปใช้งบแคมเปญหรืองบตลอดอายุ)' : 'แคมเปญนี้ไม่ได้ตั้งงบรายวันระดับแคมเปญแล้ว';
  else if (Math.abs(current_amount - bf) >= 0.01) stale_error = 'งบรายวันใน Meta ตอนนี้ ฿' + fmt(current_amount) + ' ไม่ใช่ ฿' + fmt(bf) + ' แบบตอนเสนอ';
  else if (!(nw > 0) || Math.abs(nw - bf) / bf * 100 > lim + 0.5) stale_error = 'งบใหม่เกินเพดาน ' + lim + '% ต่อครั้ง';
  else meta_body = { daily_budget: Math.round(nw * off) };
}
// Guard rails: the Meta write node may only pause or change a daily budget. Never delete or archive.
if (meta_body) {
  const keys = Object.keys(meta_body);
  if (!(keys.length === 1 && (keys[0] === 'daily_budget' || (keys[0] === 'status' && meta_body.status === 'PAUSED')))) throw new Error('คำขอ Meta นอกรายการที่อนุญาต: ' + JSON.stringify(meta_body));
}
const target_label = (level === 'campaign' ? 'แคมเปญ "' : 'ad set "') + (live.name ?? id) + '"';
return { json: { ...req, platform: 'meta', meta_level: level, matches: stale_error === '', stale_error, current_amount, current_value, expected_status, meta_body, resource_name: id, target_label,
  before_value: type === 'meta_pause_adset' ? 'ACTIVE' : '฿' + fmt(req.before_amount) + '/วัน', after_value: type === 'meta_pause_adset' ? 'PAUSED' : '฿' + fmt(req.new_amount) + '/วัน' } };