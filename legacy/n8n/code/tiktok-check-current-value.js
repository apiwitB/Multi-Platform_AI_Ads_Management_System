// n8n Code node: TikTok Check Current Value
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Compare the live TikTok object with the proposal's "before" and build the body for the single TikTok write node.
const TYPES = ['tiktok_set_adgroup_budget', 'tiktok_set_campaign_budget', 'tiktok_pause_adgroup'];
const PATHS = { tiktok_set_adgroup_budget: 'adgroup/update/', tiktok_set_campaign_budget: 'campaign/update/', tiktok_pause_adgroup: 'adgroup/status/update/' };
const fmt = (n) => Number(n).toLocaleString('en-US');
const ttCheck = (res, req, cfg) => {
  const adv = String(cfg.tiktok_advertiser_id ?? '').trim();
  const type = req.change_type, id = String(req.target_id ?? ''), campId = String(req.campaign_id ?? '');
  if (!TYPES.includes(type)) throw new Error('ไม่รองรับชนิดคำขอ TikTok: ' + type);
  if (!/^\d+$/.test(id)) throw new Error('target_id ของ TikTok ไม่ใช่ตัวเลข: ' + id);
  const level = type === 'tiktok_set_campaign_budget' ? 'campaign' : 'adgroup';
  const out = { level, error: '', body: null, path: '', current_amount: 0, current_value: '', name: id };
  const lim = Math.min(Number(cfg.max_budget_change_pct) || 30, 30);
  if (!/^\d+$/.test(adv)) return { ...out, error: 'ยังไม่ได้ตั้ง tiktok_advertiser_id' };
  if (!res || res.error || Number(res.code) !== 0) return { ...out, error: 'อ่านค่าจาก TikTok ไม่ได้: ' + String(res?.message ?? res?.error?.message ?? 'ไม่มีคำตอบ').slice(0, 200) };
  const list = res.data?.list ?? [];
  const live = list.find((x) => String(level === 'campaign' ? x.campaign_id : x.adgroup_id) === id);
  if (!live) return { ...out, error: 'ไม่พบ ' + level + ' นี้ใน TikTok แล้ว' };
  out.name = (level === 'campaign' ? live.campaign_name : live.adgroup_name) ?? id;
  if (String(live.advertiser_id ?? '') !== adv) return { ...out, error: 'รายการนี้ไม่อยู่ในบัญชีโฆษณาที่ตั้งไว้ (' + adv + ')' };
  if (level === 'adgroup' && campId && String(live.campaign_id ?? '') !== campId) return { ...out, error: 'ad group นี้ไม่อยู่ในแคมเปญ ' + campId + ' แล้ว' };
  if (type === 'tiktok_pause_adgroup') {
    out.current_value = live.operation_status ?? '';
    const on = list.filter((x) => String(x.campaign_id) === String(live.campaign_id) && x.operation_status === 'ENABLE').length;
    if (out.current_value !== 'ENABLE') out.error = 'ad group นี้สถานะ ' + (out.current_value || 'ไม่พบ') + ' อยู่แล้ว ไม่ใช่ ENABLE แบบตอนเสนอ';
    else if (on < 2) out.error = 'ถ้าหยุด ad group นี้ แคมเปญจะไม่เหลือ ad group ที่เปิดอยู่';
    else { out.body = { advertiser_id: adv, adgroup_ids: [id], operation_status: 'DISABLE' }; out.path = PATHS[type]; }
  } else {
    out.current_amount = Number(live.budget ?? 0) || 0;
    out.current_value = '฿' + fmt(out.current_amount);
    const bf = Number(req.before_amount), nw = Number(req.new_amount ?? req.proposed_amount);
    if (live.budget_mode !== 'BUDGET_MODE_DAY' || !(out.current_amount > 0)) out.error = level === 'adgroup' ? 'ad group นี้ไม่ได้ตั้งงบรายวันแล้ว (อาจใช้งบแคมเปญหรืองบตลอดอายุ)' : 'แคมเปญนี้ไม่ได้ตั้งงบรายวันระดับแคมเปญแล้ว';
    else if (Math.abs(out.current_amount - bf) >= 0.01) out.error = 'งบรายวันใน TikTok ตอนนี้ ฿' + fmt(out.current_amount) + ' ไม่ใช่ ฿' + fmt(bf) + ' แบบตอนเสนอ';
    else if (!(nw > 0) || Math.abs(nw - bf) / bf * 100 > lim + 0.5) out.error = 'งบใหม่เกินเพดาน ' + lim + '% ต่อครั้ง';
    else { out.body = level === 'campaign' ? { advertiser_id: adv, campaign_id: id, budget: Math.round(nw * 100) / 100 } : { advertiser_id: adv, adgroup_id: id, budget: Math.round(nw * 100) / 100 }; out.path = PATHS[type]; }
  }
  // Guard rails: the TikTok write node may only pause an ad group or change a daily budget. Never DELETE.
  if (out.body) {
    const keys = Object.keys(out.body).sort().join();
    const okBody = (out.path === 'adgroup/status/update/' && keys === 'adgroup_ids,advertiser_id,operation_status' && out.body.operation_status === 'DISABLE' && out.body.adgroup_ids.length === 1)
      || (out.path === 'adgroup/update/' && keys === 'adgroup_id,advertiser_id,budget') || (out.path === 'campaign/update/' && keys === 'advertiser_id,budget,campaign_id');
    if (!okBody || /DELETE/i.test(JSON.stringify(out.body))) throw new Error('คำขอ TikTok นอกรายการที่อนุญาต: ' + out.path + ' ' + JSON.stringify(out.body));
  }
  return out;
};
const req = $('Route Execute By Platform').item.json;
const r = ttCheck($json, req, $('Workflow Config').first().json);
const pause = req.change_type === 'tiktok_pause_adgroup';
return { json: { ...req, platform: 'tiktok', tiktok_level: r.level, matches: r.error === '', stale_error: r.error, current_amount: r.current_amount, current_value: r.current_value,
  tiktok_body: r.body, tiktok_path: r.path, resource_name: String(req.target_id), target_label: (r.level === 'campaign' ? 'แคมเปญ "' : 'ad group "') + r.name + '"',
  before_value: pause ? 'ENABLE' : '฿' + fmt(req.before_amount) + '/วัน', after_value: pause ? 'DISABLE' : '฿' + fmt(req.new_amount) + '/วัน' } };