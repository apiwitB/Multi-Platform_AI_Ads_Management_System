// n8n Code node: TikTok Validate Proposals
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// One item per AI pick. Never trust the AI's numbers: target, amounts and evidence come from TikTok Build Candidates.
const cfg = $('Workflow Config').first().json;
const b = $('TikTok Build Candidates').first().json;
const byId = new Map((b.candidates ?? []).map((c) => [c.candidate_id, c]));
const max = Number(cfg.tiktok_max_cards_per_run) || 5, lim = Math.min(Number(cfg.max_budget_change_pct) || 30, 30);
const protectedIds = new Set((b.protected ?? []).map((p) => p.target_id));
const used = new Set();
const out = [];
let n = 0;
for (const p of $input.all().flatMap((i) => i.json.output?.proposals ?? [])) {
  const c = byId.get(String(p.candidate_id ?? ''));
  const item = { platform: 'tiktok', valid: false, invalid_reason: '', candidate_id: String(p.candidate_id ?? ''), reason: String(p.reason ?? ''), expected_impact: String(p.expected_impact ?? ''), risk: p.risk,
    change_type: c?.action ?? '', level: c?.level ?? '', target_id: c?.target_id ?? '', target_name: c?.target_name ?? '', campaign_id: c?.campaign_id ?? '', campaign_name: c?.campaign_name ?? '',
    before_amount: c?.before_amount ?? 0, proposed_amount: c?.proposed_amount ?? 0, change_pct: c?.change_pct ?? 0, before_value: c?.before_value ?? '', after_value: c?.after_value ?? '',
    metrics: c?.metrics ?? {}, evidence: c?.evidence ?? [], target_label: c ? (c.level === 'campaign' ? 'แคมเปญ "' : 'ad group "') + c.target_name + '"' : String(p.candidate_id ?? '') };
  if (!c) item.invalid_reason = 'candidate_id ไม่อยู่ในรายการคัดกรอง: ' + p.candidate_id;
  else if (protectedIds.has(c.target_id)) item.invalid_reason = 'อยู่ในรายการห้ามแตะ';
  else if (used.has(c.target_id)) item.invalid_reason = 'ซ้ำกับข้อเสนอก่อนหน้า';
  else if (n >= max) item.invalid_reason = 'เกินจำนวนการ์ดต่อรอบ (' + max + ')';
  else if (c.action !== 'tiktok_pause_adgroup' && !(c.proposed_amount > 0 && Math.abs(c.change_pct) <= lim)) item.invalid_reason = 'งบใหม่เกินเพดาน ' + lim + '%';
  else if (!String(item.reason).trim()) item.invalid_reason = 'AI ไม่ให้เหตุผล';
  else {
    used.add(c.target_id); n++; item.valid = true;
    if (c.action === 'tiktok_pause_adgroup' && item.risk === 'low') item.risk = 'medium';
    if (!['low', 'medium', 'high'].includes(item.risk)) item.risk = 'medium';
    if (Math.abs(c.change_pct) > 30) item.risk = 'high'; // CLAUDE.md §5.4 (unreachable while the ceiling above is ≤ 30%)
  }
  out.push({ json: item });
}
return out;