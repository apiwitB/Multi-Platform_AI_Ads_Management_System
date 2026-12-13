# TikTok writer (ขั้น 4 ของแผนทดสอบ) — 13 ธ.ค. 2569

แผนทดสอบ: `2026-12-13-tiktok-test-account-plan.md` §4 · ต้นแบบ: Google writer (`packages/execute/src/google-writer.ts`) + execute job (`apps/worker/src/jobs/execute/run.ts`) · กฎ: CLAUDE.md ข้อ 1–4, 7, 9, 10

## ขอบเขต

ทำเฉพาะระดับ **ad group แบบ manual (ไม่ใช่ Smart+)**:

| change_type | ทำอะไร | endpoint (POST) | body ที่ส่ง |
|---|---|---|---|
| `tiktok_set_adgroup_budget` | ปรับงบรายวัน | `adgroup/update/` | `{advertiser_id, adgroup_id, budget}` |
| `tiktok_pause_adgroup` | หยุด | `adgroup/status/update/` | `{advertiser_id, adgroup_ids:[id], operation_status:'DISABLE'}` |
| `tiktok_enable_adgroup` | เปิดคืน (ใช้เป็น undo เท่านั้น) | `adgroup/status/update/` | `{…, operation_status:'ENABLE'}` |

ยังไม่ทำ (writer ปฏิเสธเป็น `POLICY_DENIED`): `tiktok_set_campaign_budget`, Smart+ (`smart_plus/*`), ระดับ ad/campaign status, `toDrafts` ของ TikTok analyze (สร้าง proposal) — แยกเป็นงานถัดไป · การทดสอบในขั้นนี้สร้าง proposal `approved` ตรงใน DB ผ่าน `transition()` (test harness)

## ชิ้นส่วน

1. **`@ads/shared`**: `TikTokChangeType` (3 ค่าข้างบน), `TikTokTarget {advertiserId, campaignId, adgroupId}`, `TikTokLive {exists, budget?, budgetMode?, operationStatus?, modifyTime?, isSmartPlus?, enabledSiblings?}` (enabledSiblings = จำนวน ad group อื่นในแคมเปญเดียวกันที่ `operation_status=ENABLE`)
2. **`@ads/clients` (อ่านอย่างเดียว)**: `readTikTokLive(client, target)` — `GET adgroup/get/` filtering `campaign_ids:[campaignId]` ครั้งเดียว → หา ad group เป้าหมาย + นับพี่น้องที่เปิดอยู่ · ไม่เจอ = `{exists:false}`
3. **`@ads/engine`**:
   - `assertAllowedTikTok({path, body}, ctx)` (pure, ไฟล์ policy ใหม่ข้าง `assert-allowed.ts`):
     - path ต้องอยู่ใน whitelist `adgroup/update/`, `adgroup/status/update/` เท่านั้น (Smart+/อื่นๆ = deny `PATH`)
     - `adgroup/update/`: key ใน body ต้องเป็น `advertiser_id, adgroup_id, budget` เท่านั้น (deny `FIELD`) · budget > 0
     - `adgroup/status/update/`: `operation_status` ∈ {DISABLE, ENABLE} (DELETE = deny `NO_DELETE`) · `adgroup_ids` ยาว 1
     - `advertiser_id` ต้องตรง ctx.advertiserId · demo: ต้อง `isTestAccount` และอยู่ใน allowlist (`DEMO_LIVE_BLOCKED`)
     - changePct: |x| ≤ min(`tiktok_budget_step_pct`, `max_budget_change_pct`, 30) + 0.5 (deny `MAX_CHANGE`)
   - `compareTikTok({changeType, before, after, live, stepPct})` (pure, คู่กับ `compareGoogle`):
     - ไม่มีอยู่ → stale · `isSmartPlus` → stale (`SMART_PLUS`)
     - budget: `budgetMode` ต้องเป็น `BUDGET_MODE_DAY`; live.budget ต้องเท่ากับ before.budget (±0.01)
     - pause: live ต้อง `ENABLE`; `enabledSiblings` ≥ 1 (ห้ามหยุดตัวสุดท้าย — `LAST_ADGROUP`)
     - enable: live ต้อง `DISABLE`
     - `before.modify_time` มี และ live.modifyTime ใหม่กว่า → stale (`EDITED_SINCE`)
4. **`@ads/execute`** `tiktok-writer.ts`:
   - `buildTikTokMutation({changeType, target, after})` pure → `{path, body}` ตามตาราง · ไม่ครบ = `MutationBuildError`
   - `applyTikTok(cfg, m)` POST ครั้งเดียว (`Access-Token` header, JSON body) ไม่ retry · cfg = `{baseUrl, version, accessToken, allowAdvertiser, fetchImpl?}` · เช็ก allowlist ก่อนยิง · `code===0` = ok · `code≠0` = `PlatformError` (status = HTTP status จริง เพื่อให้ job แยก "ปฏิเสธชัดเจน" ออกจาก "ไม่แน่ใจ") · network error/HTTP 5xx = ambiguous (`status: null` / ≥500)
   - `matchesAfterTikTok(changeType, after, back)`
   - writer นี้เป็นที่เดียวที่ POST ไป TikTok (กฎข้อ 2) · `@ads/clients` ยังเป็น GET อย่างเดียว
5. **`apps/worker/src/jobs/execute/run.ts`**: แยกตาม `acc.platform` — ขั้น 1–5 (kill switch, load, claim, demo guard, kill switch ซ้ำ) ใช้ร่วมกัน · ขั้น 6–11 มีสาขา TikTok ที่ทำเหมือน Google: read live → compare → build → policy → `mutationSentAt` → send ครั้งเดียว → read back → applied/UNVERIFIED · `ExecuteDeps.tiktok` (read client) + `ExecuteDeps.tiktokWrite` (cfg ของ writer) · ไม่มี → `failed READ_FAILED 'TikTok credentials are not configured'`
6. **`apps/worker/src/index.ts`**: สร้าง `tiktokWrite` จาก env เดียวกับ read client (allowlist เดียวกัน, minIntervalMs ใช้กับ read client)
7. **เอกสาร**: 04 §6 (ตาราง endpoint ที่เขียน) · 02 §4 (TikTok ใช้ขั้นเดียวกับ Google)

## ทดสอบ

Unit (TDD): build ทุก type + ไม่ครบ · policy ทุก deny rule + path แปลก + DELETE · compare ทุกกรณี stale · apply: code 0 / code≠0 (status 200 → ชัดเจน) / network error (status null) / allowlist ก่อนยิง (0 fetch) · execute job ด้วย fake-db: TikTok applied, stale ค่าเปลี่ยน, LAST_ADGROUP, kill switch (0 POST), demo non-test (0 POST), ambiguous → read-back

Sandbox (W1–W6, ผมรันเอง): สร้าง proposal `approved` ใน DB ชี้ไปที่ ad group ทดสอบ แล้วเรียก `runExecute` จริง:
- W1 AG1 500 → 600 (+20%) → applied · อ่านกลับ field อื่น (ชื่อ, schedule, location, optimization) ไม่เปลี่ยน
- W2 หยุด TEST-A/AG2 → applied · แล้วขอหยุด TEST-A/AG1 (ตัวสุดท้ายที่เปิด) → stale `LAST_ADGROUP` ไม่มี POST
- W3 เปิด TEST-A/AG2 คืน → applied
- W4 proposal ที่ before.budget ไม่ตรงของจริง → stale ไม่มี POST
- W5 `GLOBAL_KILL_SWITCH=true` (ใน deps) → `blocked_kill_switch` ไม่มี POST
- W6 +35% → `POLICY_DENIED MAX_CHANGE` ไม่มี POST
ทุกข้อเช็ก `proposal_events` และสถานะสุดท้าย
