// n8n Code node: TikTok Result: Applied
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

const num = (v) => Number(v ?? 0) || 0, fmt = (n) => Number(n).toLocaleString('en-US');
const pick = (c, x) => ({ platform: 'tiktok', source: c.source, proposal_id: c.proposal_id, customer_id: c.customer_id, campaign_id: c.campaign_id, campaign_name: c.campaign_name,
  target_id: c.target_id, tiktok_level: c.tiktok_level, before_amount: c.before_amount, new_amount: c.new_amount, confidence: c.confidence, decided_by: c.decided_by, change_type: c.change_type,
  target_label: c.target_label, before_value: c.before_value, current_amount: c.current_amount, resource_name: x.status === 'applied' ? c.target_id : '', resource_names: x.status === 'applied' ? [c.target_id] : [], ...x });
// TikTok answers HTTP 200 even when it refuses: the write counts only if code = 0 AND the read-back shows the new value.
const c = $('TikTok Check Current Value').item.json;
const ap = $('Apply TikTok Change').item.json;
const id = String(c.target_id);
const live = Number($json.code) === 0 ? ($json.data?.list ?? []).find((x) => String(c.tiktok_level === 'campaign' ? x.campaign_id : x.adgroup_id) === id) : null;
let ok = Number(ap.code) === 0, after_amount = 0, after_value = '';
if (c.change_type === 'tiktok_pause_adgroup') { after_value = live?.operation_status ?? ''; ok = ok && after_value === 'DISABLE'; }
else { after_amount = num(live?.budget); after_value = '฿' + fmt(after_amount) + '/วัน'; ok = ok && Math.abs(after_amount - num(c.new_amount)) < 0.01; }
const why = Number(ap.code) !== 0 ? 'TikTok ตอบ code ' + ap.code + ': ' + String(ap.message ?? '').slice(0, 300) : 'อ่านค่ากลับจาก TikTok ไม่ตรงกับค่าที่ตั้ง (' + (after_value || 'ไม่พบ') + ')';
return { json: pick(c, { status: ok ? 'applied' : 'failed', error: ok ? '' : why, after_amount, after_value }) };