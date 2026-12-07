// n8n Code node: Cycle Due?
// ported from workflows/smartboss-ads-agent-v6.json — uses n8n globals ($input, $json, $('Node'))

// 7-day gate. last_cycle is saved only after all data was read (Attach Keyword Candidates).
const cfg = $('Workflow Config').first().json;
const sd = $getWorkflowStaticData('global');
const today = $now.setZone('Asia/Bangkok').startOf('day');
const forced = cfg.trigger_source === 'analysis.force';
const passed = sd.last_cycle ? Math.round(today.diff(DateTime.fromISO(sd.last_cycle, { zone: 'Asia/Bangkok' }), 'days').days) : null;
if (!forced && passed !== null && passed < Number(cfg.cycle_days)) return [];
const d = (n) => today.minus({ days: n }).toISODate();
return [{ json: { forced, forced_by: forced ? String(cfg.data?.user_name ?? cfg.data?.user_id ?? 'ไม่ระบุ') : '', days_since_last: passed, today: d(0), from: d(9), to: d(3), prev_from: d(16), prev_to: d(10), yesterday: d(1) } }];