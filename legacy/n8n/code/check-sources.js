// n8n Code node: Check Sources
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Are all sources complete for the window? Incomplete = postpone to tomorrow, never send partial data to AI.
const cfg = $('Workflow Config').first().json, c = $('Cycle Due?').first().json;
const get = (n) => $(n).first().json;
const problems = [];
const ga = get('Fetch GA4'), gs = get('Fetch Search Console'), gt = get('Fetch GTM Live Version');
const msg = (x) => String(x?.error?.message ?? x?.error ?? 'ไม่มีข้อมูล').slice(0, 120);
if (cfg.enable_ga4 && (!Array.isArray(ga.reports) || ga.error)) problems.push('GA4: ' + msg(ga));
if (cfg.enable_search_console) {
  if (gs.error) problems.push('Search Console: ' + msg(gs));
  else if (!(gs.rows ?? []).some((r) => r.keys[0] >= c.to)) problems.push('Search Console: ยังไม่มีข้อมูลถึง ' + c.to);
}
if (cfg.enable_gtm && (gt.error || !gt.containerVersionId)) problems.push('Tag Manager: ' + msg(gt));
return [{ json: { ready: problems.length === 0, problems } }];