// n8n Code node: TikTok Build Rows
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Daily ad group rows for Smartboss, max 5,000 rows per call. Money is already in account currency (TikTok does not use minor units).
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0, r2 = (v) => Math.round(num(v) * 100) / 100;
const SRC = ['TikTok Fetch Campaigns', 'TikTok Fetch Ad Groups', 'TikTok Fetch Report 30 Days'];
// TikTok answers HTTP 200 with code != 0 on errors; the HTTP node keeps going (continueRegularOutput) so check every page here.
const apiErrors = SRC.flatMap((n) => $(n).all().map((i) => i.json).filter((p) => p.error || Number(p.code) !== 0).map((p) => n + ': ' + String(p.message ?? p.error?.message ?? JSON.stringify(p.error ?? p)).slice(0, 200)));
const list = (n) => $(n).all().flatMap((i) => (Number(i.json.code) === 0 ? i.json.data?.list ?? [] : []));
const camps = new Map(list('TikTok Fetch Campaigns').map((c) => [String(c.campaign_id), c]));
const groups = list('TikTok Fetch Ad Groups');
const report = list('TikTok Fetch Report 30 Days').map((r) => {
  const d = r.dimensions ?? {}, m = r.metrics ?? {};
  return { adgroup_id: String(d.adgroup_id ?? ''), date: String(d.stat_time_day ?? '').slice(0, 10), campaign_id: String(m.campaign_id ?? ''), campaign_name: m.campaign_name ?? '', adgroup_name: m.adgroup_name ?? '',
    spend: num(m.spend), impressions: num(m.impressions), clicks: num(m.clicks), reach: num(m.reach), frequency: num(m.frequency),
    results: num(m[cfg.tiktok_result_metric]), value: num(m[cfg.tiktok_value_metric]) };
});
const advertiser_id = String(cfg.tiktok_advertiser_id ?? '').trim();
const gmap = new Map(groups.map((g) => [String(g.adgroup_id), g]));
const rows = report.map((r) => {
  const g = gmap.get(r.adgroup_id) ?? {}, c = camps.get(String(g.campaign_id ?? r.campaign_id)) ?? {};
  const level = g.budget_mode === 'BUDGET_MODE_DAY' && num(g.budget) > 0 ? 'adgroup' : c.budget_mode === 'BUDGET_MODE_DAY' && num(c.budget) > 0 ? 'campaign'
    : g.budget_mode === 'BUDGET_MODE_TOTAL' || c.budget_mode === 'BUDGET_MODE_TOTAL' ? 'lifetime' : 'none';
  return {
    date: r.date, campaign_id: String(g.campaign_id ?? r.campaign_id), campaign_name: c.campaign_name ?? r.campaign_name, adgroup_id: r.adgroup_id, adgroup_name: g.adgroup_name ?? r.adgroup_name,
    status: g.secondary_status ?? '', operation_status: g.operation_status ?? '', budget_level: level,
    daily_budget: level === 'adgroup' ? r2(g.budget) : level === 'campaign' ? r2(c.budget) : 0,
    impressions: r.impressions, reach: r.reach, frequency: r2(r.frequency), clicks: r.clicks, spend: r2(r.spend), results: r2(r.results), results_value: r2(r.value),
  };
});
const t = $now.setZone('Asia/Bangkok');
const base = { platform: 'tiktok', account_id: advertiser_id, from: t.minus({ days: 30 }).toISODate(), to: t.minus({ days: 1 }).toISODate(), total_rows: rows.length, api_error: apiErrors.join(' | ') };
const out = [];
for (let i = 0; i < rows.length; i += 5000) out.push({ json: { ...base, rows: rows.slice(i, i + 5000) } });
return out.length ? out : [{ json: { ...base, rows: [] } }];