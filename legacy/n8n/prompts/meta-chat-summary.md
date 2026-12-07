# Meta Chat Summary

node type: chainLlm

## System prompt



## User prompt (text)

=เขียนเหตุผลสั้นสำหรับการ์ดขออนุมัติ Meta Ads ในแชท ภาษาไทย ไม่เกิน 3 บรรทัด ห้ามแต่งตัวเลขเพิ่ม ใช้เฉพาะตัวเลขในข้อมูลด้านล่าง
บรรทัด 1: ปัญหา/โอกาสพร้อมตัวเลขจริง (ใช้จาก metrics เทียบ previous_7_days) · บรรทัด 2 (ใช้ข้อความนี้ตามตัวอักษร): {{ $('Attach Meta Review').item.json.change_type === 'meta_pause_adset' ? 'หยุด ad set "' + $('Attach Meta Review').item.json.target_name + '" (กลับมาเปิดได้)' : ($('Attach Meta Review').item.json.level === 'campaign' ? 'งบแคมเปญ "' + $('Attach Meta Review').item.json.target_name + '" ฿' : 'งบ ฿') + Number($('Attach Meta Review').item.json.before_amount).toLocaleString('en-US') + ' → ฿' + Number($('Attach Meta Review').item.json.proposed_amount).toLocaleString('en-US') + '/วัน (' + ($('Attach Meta Review').item.json.change_pct > 0 ? '+' : '') + $('Attach Meta Review').item.json.change_pct + '%)' }} · บรรทัด 3: Manager มั่นใจ {{ $('Attach Meta Review').item.json.confidence }}% เพราะอะไร (สรุปจาก why_manager สั้นๆ) และรอคนอนุมัติ

ข้อมูล:
{{ JSON.stringify({ change_type: $('Attach Meta Review').item.json.change_type, target_label: $('Attach Meta Review').item.json.target_label + '', campaign_name: $('Attach Meta Review').item.json.campaign_name, before_value: $('Attach Meta Review').item.json.before_value, after_value: $('Attach Meta Review').item.json.after_value, metrics: $('Attach Meta Review').item.json.metrics, evidence: $('Attach Meta Review').item.json.evidence, ai_reason: $('Attach Meta Review').item.json.reason, expected_impact: $('Attach Meta Review').item.json.expected_impact, confidence: $('Attach Meta Review').item.json.confidence, why_manager: $('Attach Meta Review').item.json.why }) }}
