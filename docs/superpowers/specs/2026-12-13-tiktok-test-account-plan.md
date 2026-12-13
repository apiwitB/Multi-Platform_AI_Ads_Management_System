# แผนทดสอบ TikTok ด้วยบัญชีทดสอบ (13 ธ.ค. 2569)

สถานะตอนเริ่ม: ใส่ `TIKTOK_ACCESS_TOKEN` และ advertiser id 1 ตัวใน `TIKTOK_TEST_ADVERTISER_IDS` แล้ว · `APP_MODE=demo` · `TIKTOK_API_BASE=https://business-api.tiktok.com/open_api` (production)

ระบบตอนนี้ฝั่ง TikTok **อ่านได้อย่างเดียว**: sync (`campaign/get`, `adgroup/get`, `report/integrated/get`) → KPI → candidates → AI → จบที่ `proposals_disabled` · **ยังไม่มี writer** ใน `@ads/execute` (มีแค่ Google)

## 0. ต้องยืนยันก่อน: บัญชีนี้เป็นแบบไหน

เอกสาร 04 §6 บันทึกไว้ว่า TikTok **Sandbox เลิกใช้ 1 ธ.ค. 2569** ถ้าบัญชีที่ได้มาเป็น sandbox จริง token จะใช้ได้กับ `https://sandbox-ads.tiktok.com/open_api` เท่านั้น ไม่ใช่ base production ที่ตั้งไว้

| ผลที่เป็นไปได้ | ทำอะไรต่อ |
|---|---|
| ยิง `advertiser/info/` ที่ base production แล้ว `code=0` | เป็น ad account ทดสอบบน production · ต้องยืนยันว่า **prepaid ยอด 0** ก่อนทดสอบเขียน |
| production ตอบ token ใช้ไม่ได้ แต่ sandbox base ตอบ `code=0` | เป็น sandbox จริง · เปลี่ยน `TIKTOK_API_BASE` เป็น sandbox · อัปเดตเอกสาร 04 §6 ว่า sandbox ยังใช้ได้ |
| ทั้งสองไม่ผ่าน | token/สิทธิ์ผิด · กลับไปดูสิทธิ์ app (Ads Management, Reporting) และ advertiser ที่ผูกกับ token |

เช็กเพิ่มจาก `advertiser/info/`: ชื่อบัญชี, สกุลเงิน (ควรเป็น THB), timezone, สถานะ, ยอดเงิน (ต้องเป็น 0 หรือ sandbox)

### ผลขั้น 0 (13 ธ.ค. 2569, ยิง `advertiser/info/` แบบอ่านอย่างเดียว)

| base | ผล |
|---|---|
| production `business-api.tiktok.com` | `code 40105` token ไม่ถูกต้อง |
| sandbox `sandbox-ads.tiktok.com` | `code 0` OK |

- **เป็น sandbox จริง** · Sandbox เลิกใช้แล้วแต่ยังไม่ถูกลบ: แอปเดิมที่ผูกไว้ยังใช้ได้บน v1.3 (Smart+ เป็น v2 จึงทดสอบใน sandbox ไม่ได้) → ต้องตั้ง `TIKTOK_API_BASE=https://sandbox-ads.tiktok.com/open_api`
- ชื่อ `baanpoolvillaTest_adsManager` · สกุลเงิน THB · ประเทศ TH · ยอดเงิน 0
- **timezone `Asia/Singapore` (UTC+8) ไม่ใช่ Asia/Bangkok (UTC+7)** → รายงานรายวันของ TikTok ตัดวันตามเวลาสิงคโปร์ ขั้น S3 ต้องเช็กว่าวันที่ใน `daily_metrics` ตรงกับ Ads Manager และ `ad_accounts.timezone` ต้องตั้งเป็น `Asia/Singapore`
- สถานะ `STATUS_PENDING_CONFIRM` (บัญชียังรอยืนยัน) → ต้องดูว่าสร้างแคมเปญได้ไหมก่อนขั้น 2

## 1. การเชื่อมต่อและด่านความปลอดภัย (อ่านอย่างเดียว)

- [ ] T1 สร้างแถว `ad_accounts` (platform `tiktok`, `external_id` = advertiser id, `is_test=true`, currency ตามบัญชี) ด้วย seed script ไม่ใช่แก้ DB มือ
- [ ] T2 allowlist: เรียกด้วย advertiser id อื่น → ต้องได้ `PERMISSION` ก่อนยิง HTTP (มี unit test อยู่แล้ว ยืนยันกับค่า env จริงอีกครั้ง)
- [ ] T3 token ไม่ถูก log: เช็ก `platform_calls` และ log ของ worker ว่าไม่มี token
- [ ] T4 ทุก response `code≠0` กลายเป็น `PlatformError` ที่อ่านรู้เรื่อง (ลองด้วย token ผิด 1 ครั้ง)

### ผลขั้น 1 (13 ธ.ค. 2569)

- T1 ✅ `pnpm --filter @ads/db seed:tiktok-sandbox` สร้างบัญชี `tiktok` · `is_test=true` · `Asia/Singapore` · THB (สคริปต์ปฏิเสธถ้า `TIKTOK_API_BASE` ไม่ใช่ sandbox) · timezone ตั้งตาม TikTok แม้ตั้งผิดตอนสร้างบัญชี เพราะรายงานตัดวันตามค่านี้
- T2 ✅ advertiser อื่นได้ `PERMISSION` และ **ไม่มี HTTP ออกไปเลย** (0 call)
- T3 ✅ token อยู่ใน header `Access-Token` เท่านั้น ไม่อยู่ใน URL และไม่อยู่ในข้อความ error
- T4 ✅ token ผิด → `AUTH` "40105: Access token is incorrect or has been revoked."
- ⚠️ **token ขาดสิทธิ์ (scope)** — ตรวจทีละ endpoint (GET เท่านั้น):

| endpoint | ผล |
|---|---|
| `advertiser/info/` | ✅ 0 |
| `report/integrated/get/` | ✅ 0 (ยังไม่มีข้อมูล) |
| `campaign/get/`, `adgroup/get/`, `ad/get/` | ❌ 40001 token lacks the required scope |
| `smart_plus/campaign/get/`, `smart_plus/adgroup/get/` | ❌ ไม่ได้ JSON กลับมา (น่าจะไม่มีใน sandbox) |

ตรวจซ้ำหลังขอ scope Ads Management + Audience Management (13 ธ.ค.): ผลเหมือนเดิมทุก endpoint → token ใน `.env` ยังเป็น token ที่ออกก่อนได้ scope (scope ผูกกับ token ตอนออก ต้องออกใหม่หลัง scope ได้รับอนุมัติ)

ตรวจอีกครั้งหลังออก token ใหม่ (13 ธ.ค.): ✅ `campaign/get/`, `adgroup/get/`, `ad/get/` ได้ code 0 · บัญชียังไม่มีแคมเปญ (total=0) · `smart_plus/*` ยังไม่ตอบใน sandbox → ข้อ S4 ทดสอบใน sandbox ไม่ได้

ต้องเปิดสิทธิ์จัดการโฆษณา (Ads Management: campaign / ad group / ad) ให้ app ใน TikTok developer portal แล้วออก token sandbox ใหม่ ก่อนทำขั้น 2 · Smart+ ทดสอบใน sandbox อาจไม่ได้ ต้องเช็กอีกครั้งหลังได้ token ใหม่

## 2. Sync ข้อมูลจริง

บัญชีทดสอบมักไม่มีแคมเปญหรือไม่มียอด ต้องสร้างแคมเปญ/ad group ใน TikTok Ads Manager เองก่อน (แคมเปญ manual 1 ตัว + Upgraded Smart+ 1 ตัว, ad group อย่างน้อย 2 ตัวต่อแคมเปญ) · ถ้า prepaid 0 จะไม่มี impression/cost: ส่วนตัวเลขให้ทดสอบกับ mock ต่อ

- [ ] S1 `campaign/get` คืนครบทุกแคมเปญ รวม paging (>1 หน้าถ้ามี)
- [ ] S2 `adgroup/get` ได้ `budget`, `budget_mode`, สถานะ, `create_time`/`modify_time` · **ยืนยันว่าเวลาเป็น UTC** (คำถามค้างใน handover)
- [ ] S3 `report/integrated/get` (BASIC, AUCTION_ADGROUP, stat_time_day) เขียนลง `daily_metrics` · เทียบกับ Ads Manager ว่าวันที่ตรง (timezone ของบัญชี vs Asia/Bangkok)
- [ ] S4 Smart+: แคมเปญ Upgraded Smart+ ถูกอ่านผ่าน `/smart_plus/` หรือถูกกันออกตามกฎ (04 §6.1) ไม่ใช่หายเงียบ
- [ ] S5 หน้า `/insights/performance` เลือกบัญชี TikTok แท็บแคมเปญเห็นแคมเปญจริง 7/30/90 วัน

### ผลขั้น 2 (13 ธ.ค. 2569)

ของทดสอบใน sandbox (สร้างผ่าน `campaign/create/` + `adgroup/create/` 6 call, ผ่านทุกตัวครั้งแรก): แคมเปญ `TEST-A traffic`, `TEST-B traffic` (TRAFFIC, งบไม่จำกัดระดับแคมเปญ) แต่ละอันมี `/ AG1` งบวันละ 500 และ `/ AG2` งบวันละ 300 · สคริปต์ตั้งค่าอยู่นอก repo

- S1 ✅ ได้ 2 แคมเปญ ค่าแปลงถูก · S2 ✅ ได้ 4 ad group งบ/โหมด/สถานะตรงกับค่าดิบ · S3 ✅ รายงาน 30 วันได้ 0 แถว ไม่ error (sandbox ไม่ยิงโฆษณาจริง)
- **เวลา: `create_time`/`modify_time` เป็น UTC** แม้บัญชีตั้ง Asia/Singapore (สร้าง 06:15:59 UTC → ค่าดิบ "2026-12-13 06:15:59") · engine (`tiktok-candidates.ts:140`) แปลงเป็น UTC อยู่แล้ว ✅ ปิดคำถามค้างเรื่อง UTC
- ไม่มี `secondary_status`/`current_budget` ใน ad group ใหม่ของ sandbox
- 🐞 `smart_plus/campaign/get/` และ `smart_plus/adgroup/get/` ตอบ HTTP 404 ใน sandbox → `fetchTikTokCampaigns`/`fetchTikTokAdGroups` (`packages/clients/src/tiktok.ts:153,178`) โยน `READ_FAILED` ทั้ง sync ล้ม
- 🐞 sandbox จำกัด 1 request/วินาที (`40100`) · client ไม่มีหน่วงหรือ retry ทั้งที่ map เป็น `RATE_LIMIT` (retriable)
- ✅ แก้ทั้ง 2 บั๊กแล้ว (13 ธ.ค.): smart_plus 404 = ไม่มี Smart+ (error อื่นยังล้ม) · client มี `minIntervalMs` (1100 ใน sandbox) และ retry `RATE_LIMIT` 3 ครั้ง (1/2/4 วินาที) · ดึงจริงจาก sandbox ได้ 2 แคมเปญ + 4 ad group ใน 3.4 วินาที โดยไม่ต้อง stub
- ไม่มีทาง sync อย่างเดียว: sync อยู่ใน `tiktokAdapter.sync` ซึ่งเรียกจาก analyze ที่ใช้ AI · และ sync เก็บแค่ daily metrics ไม่เก็บ snapshot แคมเปญ/ad group → หน้า "ข้อมูลโฆษณา" ของ sandbox จะยังว่างจนกว่าจะมีตัวเลข

## 3. Analyze บนบัญชีจริง (ยังไม่เสนอการเปลี่ยน)

- [ ] A1 กด "วิเคราะห์ตอนนี้" (ต้องเพิ่มให้ปุ่มรองรับ TikTok — ตอนนี้ force run รับเฉพาะ Google) → run จบ `completed` + `proposals_disabled`
- [ ] A2 บัญชีไม่มียอด: run ต้องข้ามอย่างมีเหตุผล (no data) ไม่ใช่ error
- [ ] A3 กฎ "ห้ามแตะ": ad group ที่เพิ่งสร้าง/อยู่ใน learning/แก้ล่าสุด ต้องอยู่ใน `protected` ของ run (ใช้ ad group ที่เพิ่งสร้างในข้อ 2 ได้เลย)
- [ ] A4 ใช้ AI จริง 1 รอบ (ข้อมูลบัญชีทดสอบไม่ใช่ข้อมูลลูกค้า ส่งให้ OpenAI ได้) · เช็กหน้า run detail: funnel, เหตุผลอ้างตัวเลขจริง

### ผลขั้น 3 (13 ธ.ค. 2569)

- ปุ่ม "วิเคราะห์ตอนนี้" และ `POST /api/v1/runs/force` รับบัญชี TikTok แล้ว (`FORCE_RUN_PLATFORMS` = google, tiktok · Meta ยัง 404 เพราะไม่มี analyzer) · worker รองรับอยู่แล้ว
- A1 ✅ รัน `runAnalyzeTikTok` (trigger force) บน sandbox: run `082be278…` จบ `skipped` · `not_enough_data` ไม่ใช่ error (ได้ `proposals_disabled` เมื่อมีตัวเลขเท่านั้น)
- A2 ✅ บัญชีไม่มียอดใช้จ่าย → ข้ามพร้อมเหตุผล
- A3 ✅ `protected` มีทั้ง 4 ad group เหตุผล "เพิ่งสร้าง 0 วัน (ต้องครบ 7 วัน)" (ad group ทดสอบสร้าง 13 ธ.ค.: ครบ 7 วันวันที่ 20 ธ.ค.)
- A4 ⏸ ทดสอบใน sandbox ไม่ได้: sandbox ไม่มี spend จึงไม่ถึงขั้น AI · ใช้ mock-platforms ที่มีตัวเลขแทน
- ยังไม่ได้กดปุ่มจริงในเบราว์เซอร์ (เช็กด้วย test/typecheck/lint)

## 4. ฝั่งเขียน (ยังไม่ได้สร้าง — ต้องออกแบบและทำก่อน)

ทำหลังข้อ 0–3 ผ่าน และยืนยันแล้วว่าบัญชีใช้เงินไม่ได้ (prepaid 0 หรือ sandbox)

ต้องสร้าง: `tiktok-writer.ts` ใน `@ads/execute` + policy (`assertAllowed` path whitelist) + read-before-write + verify-after ตามกฎข้อ 2–4

| ทดสอบ | endpoint | ต้องยืนยัน |
|---|---|---|
| W1 ปรับงบ ad group ±20% | `adgroup/update/` (manual) / `smart_plus/adgroup/budget/update/` | ส่งแค่ `budget` แล้ว field อื่นไม่ถูกล้าง (คำถามค้าง) · ค่าหลังเขียนอ่านกลับได้ตรง |
| W2 หยุด ad group | `adgroup/status/update/` `DISABLE` | ห้ามหยุด ad group ตัวสุดท้ายในแคมเปญ · ห้าม `DELETE` (policy ต้องปฏิเสธ) |
| W3 เปิดคืน (undo) | `adgroup/status/update/` `ENABLE` | ใช้ได้กับ ad group ที่เราหยุดเท่านั้น |
| W4 ค่าเปลี่ยนก่อนเขียน | — | แก้งบใน Ads Manager เองหลังอนุมัติ → executor ต้องได้ `stale` ไม่เขียนทับ |
| W5 kill switch | — | เปิด `GLOBAL_KILL_SWITCH=true` → ไม่มี HTTP เขียนออกไปเลย |
| W6 ข้อจำกัด | — | งบขั้นต่ำของ TikTok, งบเปลี่ยนเกิน 20% ถูกโค้ดตัดก่อนถึง API |

ทุกข้อต้องมีหลักฐานใน `platform_calls`, `proposal_events`, `audit_log` (กฎข้อ 7)

### ผลขั้น 4 (13 ธ.ค. 2569) — writer ตาม `2026-12-13-tiktok-writer.md`, รัน `runExecute` จริงบน sandbox

| ข้อ | ผล | POST |
|---|---|---|
| W1 งบ TEST-A/AG1 500→600 | ✅ applied · อ่านกลับ 92 field เปลี่ยนแค่ `budget` + `modify_time` → **`adgroup/update/` ส่งแค่ budget ไม่ล้าง field อื่น** (ปิดคำถามค้าง) | 1 |
| W2a หยุด TEST-A/AG2 | ✅ applied | 1 |
| W2b หยุด TEST-A/AG1 (ตัวสุดท้ายที่เปิด) | ✅ stale `LAST_ADGROUP` | 0 |
| W3 เปิด TEST-A/AG2 คืน | ✅ applied | 1 |
| W4 before ไม่ตรงของจริง (450 vs 500) | ✅ stale `STALE_VALUE` | 0 |
| W5 kill switch | ✅ `blocked_kill_switch` proposal ยัง approved (หมดอายุเอง) | 0 |
| W6 +35% | ✅ stale `POLICY_DENIED MAX_CHANGE` (เพดาน 20%) | 0 |

- `proposal_events` ครบทุกตัว (`approved>executing>applied/stale`) · proposal ทดสอบสร้างตรงใน DB + `transition()` ไม่ส่งการ์ด SmartBoss · แถว outbox `card.update` 6 แถวตั้งเป็น `cancelled`
- sandbox จำกัด 1 req/s: worker หน่วง 1.1 วินาทีก่อน POST ใน sandbox (`apps/worker/src/index.ts`)
- สถานะ sandbox หลังทดสอบ: TEST-A/AG1 งบ 600 (ที่เหลือ 500/300 เหมือนเดิม) ทุกตัว ENABLE
- `audit_log` มีอยู่แล้วผ่าน `transition()` · **`platform_calls` เพิ่มแล้ว** (migration 0015 + RLS 0016): execute job บันทึก read / mutate / read_back ทั้ง Google และ TikTok, token ถูกตัดออก · ทดสอบบน sandbox: คืนงบ TEST-A/AG1 600→500 ได้ 3 แถวครบ ไม่มี token ในแถวไหนเลย
- ยังไม่ได้: log ของ sync/analyze ลง `platform_calls` · งบระดับแคมเปญ · Smart+

### ครบวงจร (13 ธ.ค. 2569) — `toDrafts` ของ TikTok + A4

- analyze TikTok สร้าง proposal แล้ว: งบ ad group (`before {budget, modify_time}`) และหยุด ad group (`before {status, modify_time}`) · entity key `tt-ag-<adgroupId>` (ad group ละ 1 proposal ที่เปิดอยู่, ไม่ชนกับ key ของ Google) · งบแคมเปญข้ามพร้อม log `analyze.pick_skipped`
- แก้เพิ่ม: proposal จาก analyze เก็บ `run_id` แล้ว (เดิม Google ก็ไม่เก็บ ทำให้ย้อนจาก proposal ไป run ไม่ได้)
- mock-platforms รับ POST `adgroup/update/` และ `adgroup/status/update/` (เก็บ state ในหน่วยความจำ) · id ของ mock เป็นตัวเลขเหมือนของจริง
- A4 ✅ รันกับ mock (AI mock): analyze → 2 proposal (Good group 1000→1200, หยุด Bad group) → การ์ด `card.create` เข้า outbox → อนุมัติ → execute → applied ทั้งคู่ · อ่านกลับตรง · `platform_calls` ครบ read/mutate/read_back
- AI จริง (OpenAI) กับ TikTok ยังไม่ได้ลอง: sandbox ไม่มีตัวเลขให้ AI วิเคราะห์

## ลำดับที่แนะนำ

0 → 1 → 2 (สร้างแคมเปญทดสอบใน Ads Manager) → 3 → ออกแบบ writer (spec แยก) → 4

## สิ่งที่ห้าม

- ห้ามใช้ advertiser อื่นนอก allowlist · ห้ามใส่ token ในโค้ด/commit/log
- ห้ามทดสอบเขียนจนกว่าจะยืนยันว่าบัญชีใช้เงินไม่ได้
- ห้าม `DELETE` ทุกระดับ (กฎข้อ 4)
