// n8n Code node: Meta Build Rows
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Daily ad set rows for Smartboss, max 5,000 rows per call. Money is in account currency (Meta minor units / meta_currency_offset).
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0, r2 = (v) => Math.round(num(v) * 100) / 100;
const off = num(cfg.meta_currency_offset) || 100;
const list = (s) => new Set(String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean));
const resultTypes = list(cfg.meta_result_action_types), valueTypes = list(cfg.meta_value_action_types);
const pages = (n) => $(n).all().flatMap((i) => i.json.data ?? []);
const camps = new Map(pages('Meta Fetch Campaigns').map((c) => [String(c.id), c]));
const sets = new Map(pages('Meta Fetch Ad Sets').map((s) => [String(s.id), s]));
const sumActs = (arr, types) => (arr ?? []).filter((a) => types.has(a.action_type)).reduce((s, a) => s + num(a.value), 0);
const rows = pages('Meta Fetch Insights 30 Days').map((r) => {
  const s = sets.get(String(r.adset_id)) ?? {}, c = camps.get(String(r.campaign_id)) ?? {};
  const level = num(s.daily_budget) > 0 ? 'adset' : num(c.daily_budget) > 0 ? 'campaign' : (num(s.lifetime_budget) || num(c.lifetime_budget)) ? 'lifetime' : 'none';
  return {
    date: r.date_start, campaign_id: String(r.campaign_id), campaign_name: r.campaign_name, adset_id: String(r.adset_id), adset_name: r.adset_name,
    status: s.effective_status ?? '', budget_level: level, daily_budget: level === 'adset' ? num(s.daily_budget) / off : level === 'campaign' ? num(c.daily_budget) / off : 0,
    impressions: num(r.impressions), reach: num(r.reach), frequency: r2(r.frequency), clicks: num(r.clicks), link_clicks: num(r.inline_link_clicks),
    spend: r2(r.spend), results: r2(sumActs(r.actions, resultTypes)), results_value: r2(sumActs(r.action_values, valueTypes)),
  };
});
const account_id = String(cfg.meta_ad_account_id).replace(/^act_/, '');
const t = $now.setZone('Asia/Bangkok');
const base = { platform: 'meta', account_id, from: t.minus({ days: 30 }).toISODate(), to: t.minus({ days: 1 }).toISODate(), total_rows: rows.length };
const out = [];
for (let i = 0; i < rows.length; i += 5000) out.push({ json: { ...base, rows: rows.slice(i, i + 5000) } });
return out.length ? out : [{ json: { ...base, rows: [] } }];