// n8n Code node: TikTok Result: Stale
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

const num = (v) => Number(v ?? 0) || 0, fmt = (n) => Number(n).toLocaleString('en-US');
const pick = (c, x) => ({ platform: 'tiktok', source: c.source, proposal_id: c.proposal_id, customer_id: c.customer_id, campaign_id: c.campaign_id, campaign_name: c.campaign_name,
  target_id: c.target_id, tiktok_level: c.tiktok_level, before_amount: c.before_amount, new_amount: c.new_amount, confidence: c.confidence, decided_by: c.decided_by, change_type: c.change_type,
  target_label: c.target_label, before_value: c.before_value, current_amount: c.current_amount, resource_name: x.status === 'applied' ? c.target_id : '', resource_names: x.status === 'applied' ? [c.target_id] : [], ...x });
const c = $json;
return { json: pick(c, { status: 'stale', error: c.stale_error, after_amount: c.current_amount, after_value: c.current_value }) };