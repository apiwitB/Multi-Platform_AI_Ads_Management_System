# Chat Summary

node type: chainLlm

## System prompt



## User prompt (text)

=(โหมดรวม) เขียนเหตุผลสั้นสำหรับการ์ดขออนุมัติในแชท ภาษาไทย ไม่เกิน 3 บรรทัด มีตัวเลข ห้ามแต่งตัวเลขเพิ่ม
บรรทัด 1: ปัญหา/โอกาสพร้อมตัวเลขจริง · บรรทัด 2 (ใช้ข้อความนี้ตามตัวอักษร): {{ $('Confidence ≥ 80%?').item.json.change_type === 'set_campaign_budget' ? 'งบ ฿' + $('Confidence ≥ 80%?').item.json.before_amount + ' → ฿' + $('Confidence ≥ 80%?').item.json.proposed_amount + '/วัน (' + $('Confidence ≥ 80%?').item.json.change_pct + '%)' : $('Confidence ≥ 80%?').item.json.change_type === 'set_keyword_bid' ? 'bid ' + $('Confidence ≥ 80%?').item.json.target_label + ' ' + $('Confidence ≥ 80%?').item.json.before_value + ' → ' + $('Confidence ≥ 80%?').item.json.after_value + ' (' + $('Confidence ≥ 80%?').item.json.change_pct + '%)' : $('Confidence ≥ 80%?').item.json.change_type === 'pause_keyword' ? 'หยุดคีย์เวิร์ด ' + $('Confidence ≥ 80%?').item.json.target_label + ' (กลับมาเปิดได้)' : 'เพิ่มคำเชิงลบระดับแคมเปญ ' + $('Confidence ≥ 80%?').item.json.negatives.map(n => n.text).join(', ') + ' (' + ($('Confidence ≥ 80%?').item.json.negatives[0]?.match_type ?? '') + ') · เอาออกต้องลบเองใน Google Ads' }} · บรรทัด 3: Manager มั่นใจ {{ $('Confidence ≥ 80%?').item.json.confidence }}% {{ $('Confidence ≥ 80%?').item.json.verdict === 'approve' && $('Confidence ≥ 80%?').item.json.confidence >= $('Workflow Config').first().json.confidence_threshold ? 'และระบุว่ารอคนอนุมัติตามนโยบายของระบบ' : 'เพราะอะไรจึงต้องให้คนตัดสิน' }}

ข้อมูล:
{{ JSON.stringify({ change_type: $('Confidence ≥ 80%?').item.json.change_type, target_label: $('Confidence ≥ 80%?').item.json.target_label, before_value: $('Confidence ≥ 80%?').item.json.before_value, after_value: $('Confidence ≥ 80%?').item.json.after_value, metrics: $('Confidence ≥ 80%?').item.json.metrics, negatives: $('Confidence ≥ 80%?').item.json.negatives, confidence: $('Confidence ≥ 80%?').item.json.confidence, reason: $('Confidence ≥ 80%?').item.json.reason, evidence: $('Confidence ≥ 80%?').item.json.evidence, why_not_confident: $('Confidence ≥ 80%?').item.json.why, kpi: $('Confidence ≥ 80%?').item.json.kpi }) }}
