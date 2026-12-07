# TikTok Chat Summary

node type: chainLlm

## System prompt



## User prompt (text)

=เขียนเหตุผลสั้นสำหรับการ์ดขออนุมัติ TikTok Ads ในแชท ภาษาไทย ตอบ 3 บรรทัดพอดี ห้ามแต่งตัวเลขเพิ่ม ใช้เฉพาะตัวเลขในข้อมูลด้านล่าง
บรรทัด 1: ปัญหา/โอกาสพร้อมตัวเลขจริง (ใช้จาก metrics เทียบ previous_7_days) · บรรทัด 2 (ใช้ข้อความนี้ตามตัวอักษร): {{ ($json.change_type === 'tiktok_pause_adgroup' ? 'หยุด ad group "' + $json.target_name + '" (กลับมาเปิดได้)' : ($json.level === 'campaign' ? 'งบรายวันแคมเปญ "' : 'งบรายวัน ad group "') + $json.target_name + '" ฿' + Number($json.before_amount).toLocaleString('en-US') + ' → ฿' + Number($json.proposed_amount).toLocaleString('en-US') + '/วัน (' + (Number($json.change_pct) > 0 ? '+' : '') + $json.change_pct + '%)') }} · บรรทัด 3: Manager มั่นใจ {{ $json.confidence }}% เพราะอะไร (สรุปจาก why_manager สั้นๆ) และรอคนอนุมัติ

ข้อมูล:
{{ JSON.stringify({ change_type: $json.change_type, target_label: $json.target_label, campaign_name: $json.campaign_name, before_value: $json.before_value, after_value: $json.after_value, metrics: $json.metrics, evidence: $json.evidence, ai_reason: $json.reason, expected_impact: $json.expected_impact, confidence: $json.confidence, why_manager: $json.why }) }}
