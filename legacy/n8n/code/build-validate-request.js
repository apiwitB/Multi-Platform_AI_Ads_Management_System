// n8n Code node: Build Validate Request
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Same operation the executor would send, built only for Google's dry run.
const p = $json, cid = String($('Workflow Config').first().json.customer_id).replace(/-/g, '');
const kw = 'customers/' + cid + '/adGroupCriteria/' + p.ad_group_id + '~' + p.criterion_id;
let collection, operations;
if (p.change_type === 'set_campaign_budget') { collection = 'campaignBudgets'; operations = [{ update: { resourceName: p.budget_resource, amountMicros: String(Math.round(p.proposed_amount * 1e6)) }, updateMask: 'amount_micros' }]; }
else if (p.change_type === 'set_keyword_bid') { collection = 'adGroupCriteria'; operations = [{ update: { resourceName: kw, cpcBidMicros: String(Math.round(p.proposed_amount * 100) * 10000) }, updateMask: 'cpc_bid_micros' }]; }
else if (p.change_type === 'pause_keyword') { collection = 'adGroupCriteria'; operations = [{ update: { resourceName: kw, status: 'PAUSED' }, updateMask: 'status' }]; }
else if (p.change_type === 'add_negative_keywords') { collection = 'campaignCriteria'; operations = p.negatives.map((x) => ({ create: { campaign: 'customers/' + cid + '/campaigns/' + p.campaign_id, negative: true, keyword: { text: x.text, matchType: x.match_type } } })); }
else throw new Error('ไม่รองรับชนิดคำขอ: ' + p.change_type);
return { json: { collection, operations } };