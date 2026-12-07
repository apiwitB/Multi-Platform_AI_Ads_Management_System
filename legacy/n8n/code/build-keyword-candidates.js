// n8n Code node: Build Keyword Candidates
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Screens keywords + search terms with fixed rules; the AI only chooses among these candidates.
const cfg = $('Workflow Config').first().json;
const num = (v) => Number(v ?? 0) || 0;
const r2 = (v) => Math.round(num(v) * 100) / 100;
let kwItems = [];
for (const n of ['Fetch Keywords 7 Days']) {
  try { if ($(n).isExecuted) { kwItems = $(n).all(); break; } } catch (e) { /* not on this path */ }
}
const kwRows = kwItems.flatMap((i) => i.json.results ?? []);
const stRows = $input.all().flatMap((i) => i.json.results ?? []);

const kwMinClicks = num(cfg.kw_min_clicks), kwMinCost = num(cfg.kw_min_cost);
const stMinClicks = num(cfg.st_min_clicks), stMinCost = num(cfg.st_min_cost);
const maxNeg = num(cfg.max_negatives_per_proposal), maxPause = num(cfg.kw_max_pauses_per_campaign);
const brandTerms = String(cfg.brand_terms ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isBrand = (t) => { const x = String(t ?? '').toLowerCase(); return brandTerms.some((b) => x.includes(b)); };

const camps = new Map();
const getC = (id, name) => {
  const k = String(id);
  if (!camps.has(k)) camps.set(k, { campaign_id: k, campaign_name: name ?? '', channel_type: '', kws: [], terms: new Map() });
  const c = camps.get(k);
  if (name && !c.campaign_name) c.campaign_name = name;
  return c;
};
for (const r of kwRows) {
  const c = getC(r.campaign?.id, r.campaign?.name);
  c.channel_type = r.campaign?.advertisingChannelType ?? c.channel_type;
  c.kws.push({
    criterion_id: String(r.adGroupCriterion?.criterionId ?? ''), ad_group_id: String(r.adGroup?.id ?? ''), ad_group_name: r.adGroup?.name ?? '',
    text: r.adGroupCriterion?.keyword?.text ?? '', match_type: r.adGroupCriterion?.keyword?.matchType ?? '', status: r.adGroupCriterion?.status ?? '',
    impressions: num(r.metrics?.impressions), clicks: num(r.metrics?.clicks), cost: r2(num(r.metrics?.costMicros) / 1e6), conversions: r2(r.metrics?.conversions), value: r2(r.metrics?.conversionsValue), bid: r2(num(r.adGroupCriterion?.effectiveCpcBidMicros) / 1e6), bidding: r.campaign?.biddingStrategyType ?? '',
  });
}
for (const r of stRows) {
  const c = getC(r.campaign?.id, r.campaign?.name);
  const term = String(r.searchTermView?.searchTerm ?? '').trim();
  if (!term) continue;
  const key = term.toLowerCase();
  const t = c.terms.get(key) ?? { search_term: term, impressions: 0, clicks: 0, cost: 0, conversions: 0, excluded: false };
  t.impressions += num(r.metrics?.impressions); t.clicks += num(r.metrics?.clicks);
  t.cost += num(r.metrics?.costMicros) / 1e6; t.conversions += num(r.metrics?.conversions);
  if (['ADDED', 'EXCLUDED', 'ADDED_EXCLUDED'].includes(r.searchTermView?.status)) t.excluded = true;
  c.terms.set(key, t);
}

// --- v4: price x return groups (CPC median of the account, ROAS target) + organic position from Search Console ---
const targetRoas = num(cfg.target_roas);
const org = new Map();
if (cfg.enable_search_console) {
  const c0 = $('Cycle Due?').first().json;
  for (const r of ($('Fetch Search Console').first().json.rows ?? [])) {
    if (r.keys[0] < c0.from || r.keys[0] > c0.to) continue;
    const key = String(r.keys[1]).toLowerCase(), o = org.get(key) ?? { w: 0, s: 0 };
    const im = Math.max(1, num(r.impressions)); o.w += im; o.s += im * num(r.position); org.set(key, o);
  }
}
const allKw = [...camps.values()].flatMap((c) => c.kws).filter((k) => k.status === 'ENABLED' && k.clicks >= kwMinClicks);
const cpcs = allKw.map((k) => k.cost / k.clicks).sort((a, b) => a - b), mid = Math.floor(cpcs.length / 2);
const medCpc = cpcs.length ? (cpcs.length % 2 ? cpcs[mid] : (cpcs[mid - 1] + cpcs[mid]) / 2) : 0;
for (const k of allKw) {
  const o = org.get(String(k.text).toLowerCase());
  k.cpc = r2(k.cost / k.clicks); k.roas = k.cost ? r2(k.value / k.cost) : 0; k.organic = o ? Math.round(o.s / o.w * 10) / 10 : null;
  const exp = k.cost / k.clicks > medCpc, good = k.roas >= targetRoas;
  k.group = (exp ? 'แพง' : 'ถูก') + ' · ' + (good ? 'คุ้ม' : 'ไม่คุ้ม');
  k.bid_pct = good && k.organic !== null && k.organic <= 3 ? -15 : good && !exp ? 15 : !good && exp && k.conversions > 0 ? -20 : 0;
}
const out = [];
for (const c of camps.values()) {
  const remaining = {};
  for (const k of c.kws) if (k.status === 'ENABLED') remaining[k.ad_group_id] = (remaining[k.ad_group_id] ?? 0) + 1;
  const protectedList = [];
  const pool = [];
  for (const k of c.kws) {
    if (k.status !== 'ENABLED' || k.clicks < kwMinClicks || k.cost < kwMinCost) continue;
    if (isBrand(k.text)) protectedList.push({ kind: 'brand', text: k.text });
    else if (k.conversions > 0) protectedList.push({ kind: 'has_conversions', text: k.text });
    else pool.push(k);
  }
  pool.sort((a, b) => b.cost - a.cost);
  const pauses = [];
  const blocked = [];
  for (const k of pool) {
    if (pauses.length >= maxPause) break;
    const left = remaining[k.ad_group_id] ?? 0;
    if (left >= 2) {
      pauses.push({ criterion_id: k.criterion_id, ad_group_id: k.ad_group_id, ad_group_name: k.ad_group_name, text: k.text, match_type: k.match_type,
        impressions: k.impressions, clicks: k.clicks, cost: k.cost, conversions: k.conversions, enabled_in_ad_group: left });
      remaining[k.ad_group_id] = left - 1;
    } else {
      blocked.push({ criterion_id: k.criterion_id, ad_group_id: k.ad_group_id, ad_group_name: k.ad_group_name, text: k.text, match_type: k.match_type,
        clicks: k.clicks, cost: k.cost, conversions: k.conversions, enabled_in_ad_group: left });
    }
  }
  const existing = new Set(c.kws.map((k) => String(k.text).toLowerCase()));
  const negs = [];
  if (c.channel_type === 'SEARCH') {
    const terms = [...c.terms.values()].sort((a, b) => b.cost - a.cost);
    for (const t of terms) {
      if (t.excluded || t.clicks < stMinClicks || t.cost < stMinCost) continue;
      if (isBrand(t.search_term)) { protectedList.push({ kind: 'brand', text: t.search_term }); continue; }
      if (t.conversions > 0) { protectedList.push({ kind: 'has_conversions', text: t.search_term }); continue; }
      if (existing.has(t.search_term.toLowerCase())) continue;
      if (negs.length < maxNeg) negs.push({ search_term: t.search_term, impressions: t.impressions, clicks: t.clicks, cost: r2(t.cost), conversions: r2(t.conversions) });
    }
  }
  const groups = c.kws.filter((k) => k.group).sort((a, b) => b.cost - a.cost).slice(0, 30)
    .map((k) => ({ text: k.text, group: k.group, cpc: k.cpc, cost: k.cost, conversions: k.conversions, roas: k.roas, organic_position: k.organic }));
  const bids = c.kws.filter((k) => k.bid_pct && k.bid > 0 && k.bidding === 'MANUAL_CPC' && !isBrand(k.text)).sort((a, b) => b.cost - a.cost).slice(0, 3)
    .map((k) => ({ criterion_id: k.criterion_id, ad_group_id: k.ad_group_id, ad_group_name: k.ad_group_name, text: k.text, match_type: k.match_type, group: k.group, impressions: k.impressions,
      clicks: k.clicks, cost: k.cost, conversions: k.conversions, roas: k.roas, cpc: k.cpc, organic_position: k.organic, current_bid: k.bid, suggested_bid: r2(k.bid * (1 + k.bid_pct / 100)), change_pct: k.bid_pct }));
  if (!pauses.length && !negs.length && !groups.length) continue;
  out.push({ json: {
    campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel_type: c.channel_type,
    pause_candidates: pauses, negative_candidates: negs, protected: protectedList.slice(0, 20), blocked_last_enabled: blocked, bid_candidates: bids, groups, median_cpc: r2(medCpc),
    pause_candidates_count: pauses.length, negative_candidates_count: negs.length,
    thresholds: { kw_min_clicks: kwMinClicks, kw_min_cost: kwMinCost, st_min_clicks: stMinClicks, st_min_cost: stMinCost, period: 'D-9..D-3' },
  }, pairedItem: { item: 0 } });
}
return out;