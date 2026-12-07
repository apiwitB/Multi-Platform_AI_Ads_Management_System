// n8n Code node: Attach TikTok Review
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// Merge each Manager review into its TikTok proposal (matched by position: the agent returns one item per input item, same order).
// Numbers always stay as the code made them. TikTok has no validate-only, so these checks are the last code gate before the
// live re-read and the card. They can only make a proposal stricter, never looser.
const cfg = $('Workflow Config').first().json;
const props = $('TikTok Proposal Valid?').all(0, $runIndex).map((i) => i.json);
const revs = $input.all().map((i) => i.json.output ?? {});
if (props.length !== revs.length) throw new Error('TikTok Manager returned ' + revs.length + ' reviews for ' + props.length + ' proposals');
const maxRev = Math.max(0, Number(cfg.tiktok_manager_max_revisions ?? 1) || 0);
const step = Math.min(Number(cfg.tiktok_budget_step_pct) || 20, Number(cfg.max_budget_change_pct) || 30, 30);
const TYPES = ['tiktok_set_adgroup_budget', 'tiktok_set_campaign_budget', 'tiktok_pause_adgroup'];
const clamp = (x) => Math.max(0, Math.min(100, Math.round(Number(x) || 0)));
const kept = [];
const out = props.map((p, i) => {
  const r = revs[i];
  const okVerdict = ['approve', 'revise', 'reject'].includes(r.verdict);
  let verdict = okVerdict ? r.verdict : 'reject';
  const confidence = clamp(r.confidence);
  let why = String(r.why ?? '').trim() || (okVerdict ? '' : 'Manager ตอบผิดรูปแบบ');
  const notes = String(r.revision_notes ?? '').trim();
  let hard = '';
  if (!TYPES.includes(p.change_type)) hard = 'ชนิดคำขอ TikTok ไม่รองรับ: ' + p.change_type;
  else if (p.change_type !== 'tiktok_pause_adgroup' && !(Math.abs(Number(p.change_pct)) <= step + 0.5)) hard = 'ปรับงบ ' + p.change_pct + '% เกินขั้นของระบบ ' + step + '%';
  else if (kept.some((k) => k.campaign_id === p.campaign_id && (k.level === 'campaign' || p.level === 'campaign' || (k.change_type === 'tiktok_pause_adgroup' && p.change_type === 'tiktok_pause_adgroup')))) hard = 'ขัดกับข้อเสนออื่นในแคมเปญเดียวกัน';
  if (hard) { verdict = 'reject'; why = hard; }
  const decision = verdict === 'reject' ? 'reject' : verdict === 'revise' ? ($runIndex < maxRev ? 'revise' : 'reject') : 'pass';
  const reject_reason = decision !== 'reject' ? '' : hard || (verdict === 'reject' ? 'Manager ปฏิเสธ · ' + why : 'ตีกลับแล้วยังไม่ผ่าน (ครบ ' + maxRev + ' รอบ) · ' + (notes || why));
  if (decision !== 'reject') kept.push(p);
  const json = { ...p, verdict, confidence, scores: r.scores ?? {}, why, revision_notes: notes || why, decision, revision_round: $runIndex, reject_reason };
  if (decision === 'pass') json.evidence = [...(p.evidence ?? []), { label: 'Manager AI', value: 'มั่นใจ ' + confidence + '% · ' + why.slice(0, 160) }];
  return { json };
});
return out;