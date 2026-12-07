// n8n Code node: Build Read Request
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Builds the read query for the current change type (one query per item).
// Only numeric ids are allowed into GAQL strings.
const j = $json;
const type = j.change_type || 'set_campaign_budget';
const isId = (v) => /^\d+$/.test(String(v ?? ''));
if (!isId(j.campaign_id)) throw new Error('campaign_id ไม่ใช่ตัวเลข: ' + j.campaign_id);
let read_query;
if (type === 'set_campaign_budget') {
  read_query = 'SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.reference_count FROM campaign WHERE campaign.id = ' + j.campaign_id;
} else if (type === 'pause_keyword' || type === 'enable_keyword') {
  if (!isId(j.ad_group_id) || !isId(j.criterion_id)) throw new Error('ad_group_id / criterion_id ไม่ถูกต้อง');
  read_query = "SELECT ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.keyword.text FROM ad_group_criterion WHERE ad_group.id = " + j.ad_group_id + " AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'";
} else if (type === 'set_keyword_bid') {
  if (!isId(j.ad_group_id) || !isId(j.criterion_id)) throw new Error('ad_group_id / criterion_id ไม่ถูกต้อง');
  read_query = 'SELECT campaign.bidding_strategy_type, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.effective_cpc_bid_micros FROM ad_group_criterion WHERE ad_group.id = ' + j.ad_group_id + ' AND ad_group_criterion.criterion_id = ' + j.criterion_id;
} else if (type === 'pause_campaign') {
  if (j.source !== 'auto' || j.decided_by !== 'Budget Guard') throw new Error('pause_campaign ใช้ได้เฉพาะ Budget Guard');
  read_query = 'SELECT campaign.id, campaign.status FROM campaign WHERE campaign.id = ' + j.campaign_id;
} else if (type === 'add_negative_keywords') {
  read_query = "SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type FROM campaign_criterion WHERE campaign.id = " + j.campaign_id + " AND campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD'";
} else {
  throw new Error('ไม่รองรับชนิดคำขอ: ' + type);
}
return { json: { ...j, change_type: type, read_query } };