# 09 — Web Admin UI (`apps/web`)

Next.js 16 App Router + React 19 + Tailwind 4 · ภาษาไทยเป็นหลัก · ดึงข้อมูลผ่าน server components เรียก `apps/api` (forward cookie) · กราฟใช้ไลบรารีเดียวทั้งแอป (เช่น Recharts) · ตาราง: TanStack Table

## Layout
Sidebar: Dashboard · คำขอปรับ · ประวัติการรัน · บัญชี/แคมเปญ · การเชื่อมต่อ · ตั้งค่า · Audit · ค่าใช้ AI · ผลงาน AI · ผู้ใช้
Top bar: เลือกช่วงวันที่, แพลตฟอร์ม, **ป้ายสถานะ Kill switch** (แดงเมื่อเปิด, เห็นทุกหน้า), ป้าย DEMO เมื่อ `APP_MODE=demo`

## หน้าจอ
### 1. Dashboard `/`
- การ์ดตัวเลข: ใช้จ่าย, ผลลัพธ์, CPA, ROAS (รวม + แยก Google/Meta/TikTok) เทียบช่วงก่อน
- กราฟ spend/results รายวัน 30 วัน (แยกแพลตฟอร์ม)
- Pacing งบเดือน (ใช้ไป/คาดการณ์/งบ)
- ตาราง Top แคมเปญตาม spend + findings (warn/critical)
- กล่อง "รอการตัดสินใจ" (pending), "ล่าสุดที่ apply", "ผิดพลาด 24 ชม."
- สถานะ sync ล่าสุดต่อบัญชี
API: `/dashboard/summary`, `/metrics`, `/proposals?status=pending`

### 2. คำขอปรับ `/proposals`
- แท็บตามสถานะ (pending, approved/executing, applied, failed/stale, rejected/expired/cancelled) + filter แพลตฟอร์ม/บัญชี/ชนิด/วันที่
- คอลัมน์: เวลา, แพลตฟอร์ม, เป้าหมาย, before→after, confidence, source (AI/guard/chat/auto), สถานะ, ผู้ตัดสิน
- **Detail `/proposals/[id]`:** การ์ดสรุป (เหตุผล, evidence, ความเสี่ยง), Manager review + scores, timeline จาก `proposal_events`, หลักฐานการยิง (`platform_calls` request/response แบบพับได้), ผลวัดวันที่ 7/14 (กราฟก่อน/หลัง), ปุ่ม "ยกเลิก" (operator, เฉพาะ pending)

### 3. ประวัติการรัน `/runs`
- รายการ sync/analysis: เวลา, แพลตฟอร์ม, บัญชี, trigger, สถานะ, เหตุผลที่ข้าม, candidates → valid → การ์ด, ค่า AI
- Detail: แหล่งข้อมูลที่ตรวจ (GA4/GSC/GTM), candidates + protected (เหตุผล), ผล AI แต่ละ stage (input/output พับได้), ข้อเสนอที่ถูกทิ้ง + invalid_reason
- ปุ่ม "วิเคราะห์ตอนนี้" (operator)

### 4. บัญชี/แคมเปญ `/accounts`, `/campaigns/[id]`
- บัญชี: แพลตฟอร์ม, external id, สกุลเงิน, is_test, enabled, sync ล่าสุด
- แคมเปญ: KPI, กราฟ, ad groups, keywords (Google), proposals ที่เกี่ยวข้อง

### 5. การเชื่อมต่อ `/connections`
- การ์ดต่อแพลตฟอร์ม + SmartBoss + OpenAI + Service Account: สถานะ (✔/✖/ไม่ได้ตั้ง), ทดสอบล่าสุด, error ล่าสุด, ปุ่ม **ทดสอบ** (แทน `smartboss-ads-connection-test.json`), ปุ่มแก้ credential (admin, ช่อง password ไม่แสดงค่าเดิม)
- SmartBoss heartbeat ล่าสุด, webhook ล่าสุดที่รับ (signature ok?)

### 6. ตั้งค่า `/settings`
- ฟอร์มสร้างจาก Zod schema (กลุ่ม: ทั่วไป, Google, Meta, TikTok, Budget Guard, AI) แสดงค่าเริ่มต้น + คำอธิบาย + ช่วงที่ยอมรับ
- Override ต่อบัญชี
- ประวัติการเปลี่ยน (diff)
- **Kill switch:** ปุ่มใหญ่สีแดง "หยุดการแก้โฆษณาทั้งหมด" → dialog พิมพ์ `STOP` + เหตุผล → แจ้งในแชทด้วย · ปิดต้องยืนยันเหมือนกัน

### 7. Audit `/audit`
ตาราง append-only: เวลา, ผู้กระทำ, action, เป้าหมาย, before/after (diff), IP · filter + export CSV

### 8. ค่าใช้ AI `/ai-usage`
กราฟ token และ บาท/USD ต่อวัน แยก stage/โมเดล/แพลตฟอร์ม · ตารางรอบที่แพงสุด · เทียบงบต่อวัน

### 9. ผู้ใช้ `/users` (owner)
เพิ่ม/ปิดผู้ใช้, เปลี่ยน role, reset รหัส

### 10. ผลงาน AI `/insights/ai`
ดูอย่างเดียว ตัวเลขทุกตัวคำนวณจากแถวจริง (กฎ 6) และต้องมีจำนวนกำกับ (เช่น 6/8)
- กลุ่มสถานะของคำขอ AI: รอ (`draft`,`pending`) · อนุมัติ/กำลังทำ (`approved`,`executing`) · applied · ไม่ได้ apply (`rejected`,`expired`,`cancelled`,`stale`,`failed`) · ทุกสถานะแสดงจำนวนของตัวเอง ไม่ซ่อน
- `measured` = applied ที่มีผลวัดอย่างน้อย 1 ครั้ง (ใช้วันที่ 14 ถ้ามี ไม่งั้นวันที่ 7) · % ดีขึ้น/เท่าเดิม/แย่ลง ใช้เฉพาะที่มี verdict เป็นตัวหาร (`insufficient` แยกนับ) · ถ้ามี verdict < 3 รายการ แสดงจำนวนเท่านั้น ไม่แสดง %
- ผลวัดที่ `delta.confounded` ยังนับตาม verdict และมีจำนวน/เครื่องหมายแยก ("มีการเปลี่ยนอื่นทับช่วงวัด") · applied ที่ถูก undo (`undo_of`) นับแยกและยังเก็บผลวัด
- `days` กรองตาม `created_at` ของ proposal (ค่าเริ่มต้น 90) · บรรทัดประวัติในหน้า proposal detail ใช้ทุกช่วงเวลา
- หน้า run detail มีการ์ด "เส้นทางการตัดสินใจ" (funnel + outcome ต่อ candidate) และปุ่ม "ดูคำตอบ" ของแต่ละ AI stage

## UX rules
- ตัวเลขเงินแสดง `฿1,234` (สกุลเงินตามบัญชี), วันที่ไทย `7 ธ.ค. 69 06:00`
- สถานะใช้สี + ข้อความเสมอ (ไม่ใช้สีอย่างเดียว)
- ไม่มีปุ่มที่แก้โฆษณาบนเว็บในเฟสแรก
