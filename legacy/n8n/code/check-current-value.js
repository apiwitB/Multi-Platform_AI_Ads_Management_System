// n8n Code node: Check Current Value
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Compare live value with the proposal's "before" and build the mutate body for the single write node.
const req = $('Build Read Request').item.json;
const res = $json;
const cfg = $('Workflow Config').first().json;
const type = req.change_type;
const rows = res.results ?? [];
const cid = String(req.customer_id).replace(/-/g, '');
const fmt = (n) => Number(n).toLocaleString('en-US');
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const out = { ...req };
delete out.read_query;
let matches = false;
let stale_error = '';
let current_amount = 0;
let current_value = '';
let resource_name = '';
let mutate = null;
let read_back_query = '';
let ops_count = 1;

if (type === 'set_campaign_budget') {
  current_amount = Number(rows[0]?.campaignBudget?.amountMicros ?? -1e12) / 1e6;
  matches = Math.abs(current_amount - Number(req.before_amount)) < 0.01;
  stale_error = 'งบรายวันใน Google ตอนนี้ ฿' + fmt(Number(rows[0]?.campaignBudget?.amountMicros ?? 0) / 1e6) + ' ไม่ใช่ ฿' + fmt(Number(req.before_amount)) + ' แบบตอนเสนอ';
  if (!matches) current_amount = Number(rows[0]?.campaignBudget?.amountMicros ?? 0) / 1e6;
  if (Number(rows[0]?.campaignBudget?.referenceCount ?? 0) > 1) { matches = false; stale_error = 'งบนี้ใช้ร่วมหลายแคมเปญ ระบบไม่แก้ให้'; }
  resource_name = rows[0]?.campaign?.campaignBudget ?? '';
  if (matches) {
    mutate = { collection: 'campaignBudgets', body: { operations: [{ update: { resourceName: resource_name, amountMicros: String(Math.round(Number(req.new_amount) * 1e6)) }, updateMask: 'amount_micros' }], validateOnly: false } };
  }
  read_back_query = 'SELECT campaign.id, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ' + req.campaign_id;
} else if (type === 'pause_keyword' || type === 'enable_keyword') {
  const want = type === 'pause_keyword' ? 'PAUSED' : 'ENABLED';
  const from = type === 'pause_keyword' ? 'ENABLED' : 'PAUSED';
  const enabledCount = rows.filter((r) => r.adGroupCriterion?.status === 'ENABLED').length;
  const row = rows.find((r) => String(r.adGroupCriterion?.criterionId) === String(req.criterion_id));
  current_value = row?.adGroupCriterion?.status ?? '';
  if (!row) stale_error = 'ไม่พบคีย์เวิร์ดนี้แล้ว';
  else if (current_value !== from) stale_error = 'คีย์เวิร์ดนี้สถานะ ' + current_value + ' อยู่แล้ว ไม่ใช่ ' + from + ' แบบตอนเสนอ';
  else if (type === 'pause_keyword' && enabledCount < 2) stale_error = 'ถ้าหยุดคำนี้ กลุ่มโฆษณาจะไม่เหลือคีย์เวิร์ดที่เปิดอยู่';
  matches = stale_error === '';
  resource_name = 'customers/' + cid + '/adGroupCriteria/' + req.ad_group_id + '~' + req.criterion_id;
  if (matches) {
    mutate = { collection: 'adGroupCriteria', body: { operations: [{ update: { resourceName: resource_name, status: want }, updateMask: 'status' }], validateOnly: false } };
  }
  read_back_query = 'SELECT ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.keyword.text FROM ad_group_criterion WHERE ad_group.id = ' + req.ad_group_id + ' AND ad_group_criterion.criterion_id = ' + req.criterion_id;
  out.expected_status = want;
} else if (type === 'set_keyword_bid') {
  const row = rows[0];
  current_amount = Number(row?.adGroupCriterion?.effectiveCpcBidMicros ?? 0) / 1e6;
  current_value = '฿' + current_amount;
  const bf = Number(req.before_amount), nw = Number(req.new_amount), lim = Number(cfg.max_budget_change_pct);
  if (!row) stale_error = 'ไม่พบคีย์เวิร์ดนี้แล้ว';
  else if (row.campaign?.biddingStrategyType !== 'MANUAL_CPC') stale_error = 'แคมเปญไม่ได้ใช้ Manual CPC แล้ว';
  else if (Math.abs(current_amount - bf) >= 0.01) stale_error = 'bid ใน Google ตอนนี้ ฿' + current_amount + ' ไม่ใช่ ฿' + bf + ' แบบตอนเสนอ';
  else if (!(nw > 0) || (Math.abs(nw - bf) / bf) * 100 > lim + 0.5) stale_error = 'bid ใหม่เกินเพดาน ' + lim + '% ต่อครั้ง';
  matches = stale_error === '';
  resource_name = 'customers/' + cid + '/adGroupCriteria/' + req.ad_group_id + '~' + req.criterion_id;
  if (matches) mutate = { collection: 'adGroupCriteria', body: { operations: [{ update: { resourceName: resource_name, cpcBidMicros: String(Math.round(nw * 100) * 10000) }, updateMask: 'cpc_bid_micros' }], validateOnly: false } };
  read_back_query = 'SELECT ad_group_criterion.criterion_id, ad_group_criterion.cpc_bid_micros FROM ad_group_criterion WHERE ad_group.id = ' + req.ad_group_id + ' AND ad_group_criterion.criterion_id = ' + req.criterion_id;
} else if (type === 'pause_campaign') {
  current_value = rows[0]?.campaign?.status ?? '';
  if (current_value !== 'ENABLED') stale_error = 'แคมเปญไม่ได้เปิดอยู่แล้ว (' + (current_value || 'ไม่พบ') + ')';
  else if (cfg.guard_auto_apply !== true) stale_error = 'guard_auto_apply ปิดอยู่';
  matches = stale_error === '';
  resource_name = 'customers/' + cid + '/campaigns/' + req.campaign_id;
  if (matches) mutate = { collection: 'campaigns', body: { operations: [{ update: { resourceName: resource_name, status: 'PAUSED' }, updateMask: 'status' }], validateOnly: false } };
  read_back_query = 'SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = ' + req.campaign_id;
} else if (type === 'add_negative_keywords') {
  const defMt = String(cfg.negative_match_type || 'EXACT').toUpperCase();
  const MT = ['EXACT', 'PHRASE', 'BROAD'];
  const want = [];
  const seen = new Set();
  for (const k of (req.negatives || [])) {
    const text = String(typeof k === 'string' ? k : (k.text ?? '')).trim();
    const mt0 = String((typeof k === 'object' && k.match_type) || defMt).toUpperCase();
    const mt = MT.includes(mt0) ? mt0 : defMt;
    const key = text.toLowerCase() + '|' + mt;
    if (!text || seen.has(key)) continue;
    seen.add(key);
    want.push({ text, matchType: mt });
  }
  const have = new Set(rows.map((r) => String(r.campaignCriterion?.keyword?.text ?? '').toLowerCase() + '|' + String(r.campaignCriterion?.keyword?.matchType ?? '').toUpperCase()));
  const toAdd = want.filter((x) => !have.has(x.text.toLowerCase() + '|' + x.matchType));
  matches = toAdd.length > 0;
  ops_count = toAdd.length;
  if (!matches) stale_error = want.length ? 'คำเชิงลบทั้งหมดมีอยู่แล้วในแคมเปญ' : 'ไม่มีคำเชิงลบให้เพิ่ม';
  resource_name = '';
  if (matches) {
    mutate = { collection: 'campaignCriteria', body: { operations: toAdd.map((x) => ({ create: { campaign: 'customers/' + cid + '/campaigns/' + req.campaign_id, negative: true, keyword: { text: x.text, matchType: x.matchType } } })), validateOnly: false } };
    out.after_value = 'เพิ่มคำเชิงลบ ' + toAdd.length + ' คำ';
    out.negatives = toAdd.map((x) => ({ text: x.text, match_type: x.matchType }));
  }
  read_back_query = "SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type FROM campaign_criterion WHERE campaign.id = " + req.campaign_id + " AND campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD' AND campaign_criterion.keyword.text IN (" + want.map((x) => "'" + esc(x.text) + "'").join(',') + ')';
} else {
  throw new Error('ไม่รองรับชนิดคำขอ: ' + type);
}

// Guard rails: the write node may only touch these collections and never "remove".
if (mutate) {
  if (!['campaignBudgets', 'adGroupCriteria', 'campaignCriteria', 'campaigns'].includes(mutate.collection)) throw new Error('collection ไม่อยู่ในรายการที่อนุญาต: ' + mutate.collection);
  if (mutate.body.operations.some((o) => Object.prototype.hasOwnProperty.call(o, 'remove'))) throw new Error('ห้ามลบ (remove) ใน Google Ads ให้ใช้ pause แทน');
}
return { json: { ...out, matches, stale_error, current_amount, current_value, resource_name, ops_count, mutate, read_back_query } };