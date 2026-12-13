# 04 — Platform Adapters

## 1. Interfaces (`packages/shared`)
```ts
interface PlatformReader {
  platform: Platform;
  sync(account: AdAccount, range: DateRange): Promise<SyncBundle>;       // entities + daily rows (normalized)
  readCurrent(p: ProposalTarget): Promise<LiveState>;                    // ค่าจริงตอนนี้ของ entity เป้าหมาย
  validate(p: ProposalDraft): Promise<ValidateResult>;                   // dry-run: Google validateOnly, Meta validate_only, TikTok = readCurrent+compare
  testConnection(account: AdAccount): Promise<ConnectionTest>;           // ปุ่ม "ทดสอบ"
}

// packages/engine/rules (pure) — ใช้ร่วมระหว่างตอนสร้างการ์ดและตอน execute
function compare(p: Proposal, live: LiveState, s: Settings): { ok: true } | { ok: false; reason: string; code: StaleCode };

// packages/execute เท่านั้น
interface PlatformWriter {
  platform: Platform;
  buildMutation(p: Proposal, live: LiveState): Mutation;                 // pure, ไม่ยิง
  apply(m: Mutation, ctx: CallCtx): Promise<ApplyResult>;                // ยิงจริง ครั้งเดียว
  readBack(p: Proposal): Promise<LiveState>;
  matchesAfter(p: Proposal, back: LiveState): boolean;
}
```
`Mutation` เป็น discriminated union ต่อแพลตฟอร์ม (`{platform:'google', collection, operations}` / `{platform:'meta', objectId, body}` / `{platform:'tiktok', path, body}`) เพื่อให้ `policy.assertAllowed` ตรวจ whitelist ได้แบบ type-safe

## 2. Normalization
| แนวคิด | Google | Meta | TikTok | ของเรา |
|---|---|---|---|---|
| campaign | campaign | campaign | campaign | `campaigns` |
| ระดับกลาง | ad_group | ad set | ad group | `ad_groups` |
| keyword | ad_group_criterion | — | — | `keywords` |
| เงิน | micros ÷ 1e6 | หน่วยย่อย ÷ `meta_currency_offset` (100) | หน่วยหลักตรง | `numeric(14,2)` หน่วยหลัก |
| ผลลัพธ์ | conversions / conversions_value | `actions` ที่ type ∈ `meta_result_action_types` / `action_values` ∈ `meta_value_action_types` | metric `tiktok_result_metric` / `tiktok_value_metric` | `results` / `result_value` (Google: = conversions/conv_value) |
| สถานะเปิด | ENABLED | ACTIVE | operation_status=ENABLE (+secondary_status delivering) | normalized `status` + raw |
| learning | — | learning_stage_info.status | ไม่มี field → proxy (อายุ, modify_time, ผลลัพธ์ < 50) | `learning_state` + `learning_info` |
| เวลาเปลี่ยนล่าสุด | change_event / change_status | learning_stage_info.last_sig_edited_ts | modify_time (UTC+0 ตามเอกสาร Smart+ `adgroup/get/`) | `platform_changes` |

แปลงเงินทำที่ adapter เท่านั้น (`Money.fromMicros`, `Money.fromMinor(offset)`, `Money.toMicros`) — engine/AI เห็นแต่หน่วยหลัก

## 3. Google Ads
- REST `https://googleads.googleapis.com/v26/customers/{cid}/googleAds:searchStream` (อ่าน) และ `/{collection}:mutate` (เขียน, `validateOnly`)
- Auth: OAuth2 refresh token → access token (cache ใน memory จนหมดอายุ −60 วิ) · header `login-customer-id` ถ้าผ่าน MCC · developer token ไม่ต้องใช้แล้ว (ยกเลิก 9 ก.ย. 69 — ยืนยันกับ skill `.claude/skills/google-ads-api/`)
- GAQL ทั้งหมดอยู่ใน `packages/clients/google-ads/queries.ts` ใส่ id ได้เฉพาะ `/^\d+$/` (กัน injection) ต้นแบบ 58 calls ใน `legacy/n8n/requests/http-requests.json`
- Sync: campaign metrics รายวัน 30 วัน, keywords 7 วัน (D-9..D-3), search terms 7 วัน, budgets + reference_count, change_event 14 วัน, month spend
- Error map: `AUTHENTICATION_ERROR`→`AUTH`, `AUTHORIZATION_ERROR`→`PERMISSION`, `RESOURCE_EXHAUSTED`→`RATE_LIMIT`, `*_ERROR` ใน mutate → `PLATFORM_REJECTED` (เก็บ `errors[].errorCode` เต็ม)
- **ห้ามใช้ customer 896-928-8097** (บัญชีจริง) ในโหมด demo — hardcode blocklist + `is_test`

## 4. GA4 / Search Console / GTM (Service Account)
- GA4 Data API `runReport`: sessions, engagementRate, keyEvents ต่อ `sessionGoogleAdsCampaignId` และ landing page
- GSC `searchanalytics.query` dims [date, query] → organic position, และตรวจว่ามีข้อมูลถึง D-3
- GTM `containers/versions:live` → fingerprint/published date
- ใช้เป็น cross-check (05/06) เท่านั้น ไม่เขียน

## 5. Meta
- Graph `https://graph.facebook.com/v24.0` · System User token (`ads_read`, `ads_management`)
- Sync: `act_<id>/campaigns`, `act_<id>/adsets?fields=…learning_stage_info,daily_budget,created_time`, `act_<id>/insights?level=adset&time_increment=1&date_preset=last_30d` (paging ตาม `paging.next`)
- Validate: `POST /{id}` + `execution_options=["validate_only"]`
- เรื่องต้องยืนยัน: field expansion `campaign{adsets{status}}` ใน read ได้จริงไหม, offset = 100 สำหรับ THB

## 6. TikTok
- Base `https://business-api.tiktok.com/open_api/v1.3` · header `Access-Token`
- **อัปเดต 13 ธ.ค. 2569: Sandbox เลิกใช้แล้ว (ไม่เปิดให้แอปใหม่) แต่ยังไม่ถูกลบ** แอปเดิมที่ผูกกับ sandbox ยังใช้ได้บน API **v1.3** เท่านั้น · Smart+ เป็นของ v2 จึงไม่มีใน sandbox (sandbox ตอบ 404 ที่ `smart_plus/*`) · token sandbox ยิง `advertiser/info/` ที่ `https://sandbox-ads.tiktok.com/open_api` ได้ `code 0` (ที่ base production ได้ 40105) ใช้ sandbox สำหรับ demo/ทดสอบ (ดู docs/superpowers/specs/2026-12-13-tiktok-test-account-plan.md) · บัญชี sandbox timezone เป็น Asia/Singapore
- ~~Sandbox เลิกใช้แล้ว (1 ธ.ค. 2569 ตามหน้า Sandbox accounts ของ TikTok)~~ (บันทึกเดิม) — demo ใช้ ad account ทดสอบบน production ที่แยกจากบัญชีลูกค้า จ่ายแบบ prepaid ยอด 0 (ยิงโฆษณาไม่ได้แม้มีคำสั่งเปิด) · ได้ token ผ่าน OAuth ของ app (`TIKTOK_APP_ID`/`TIKTOK_APP_SECRET` แลก `auth_code` เป็น long-term token) · ใน `APP_MODE=demo` adapter ต้องปฏิเสธ `advertiser_id` ที่ไม่อยู่ใน `TIKTOK_TEST_ADVERTISER_IDS` ทั้งอ่านและเขียน
- Sync: `campaign/get/`, `adgroup/get/`, `report/integrated/get/` (BASIC, AUCTION_ADGROUP, stat_time_day)
- ทุก response: `code===0` เท่านั้นที่สำเร็จ
- **Writer (13 ธ.ค. 2569, `packages/execute/src/tiktok-writer.ts`)** — ขอบเขตเฉพาะ ad group แบบ manual (ไม่ใช่ Smart+) · POST ได้เฉพาะ 2 path นี้ (policy `assertAllowedTikTok` whitelist, ที่เหลือ deny `PATH`):

  | change_type | endpoint (POST) | body |
  |---|---|---|
  | `tiktok_set_adgroup_budget` | `adgroup/update/` | `{advertiser_id, adgroup_id, budget}` เท่านั้น |
  | `tiktok_pause_adgroup` | `adgroup/status/update/` | `{advertiser_id, adgroup_ids:[id], operation_status:'DISABLE'}` |
  | `tiktok_enable_adgroup` (undo เท่านั้น) | `adgroup/status/update/` | `{…, operation_status:'ENABLE'}` |

  ไม่ retry · `code≠0` = ปฏิเสธชัดเจน (status = HTTP จริง) · network error / HTTP 5xx = ไม่แน่ใจ → read-back · ห้าม `DELETE` · ตรวจ allowlist `TIKTOK_TEST_ADVERTISER_IDS` ก่อนยิง · ยังไม่ทำ: งบระดับแคมเปญ, Smart+ (`smart_plus/*`, ถูกปฏิเสธเป็น `POLICY_DENIED`/stale `SMART_PLUS`), สถานะระดับ ad/campaign · รูปแบบ request/response ยังไม่ได้ยืนยันกับ sandbox จริง (W1–W6 ใน spec)
- เรื่องต้องยืนยันในบัญชีทดสอบ: `adgroup/update/` ส่งแค่ budget แล้ว field อื่นไม่ถูกล้าง (เอกสาร Smart+ บอกว่าเป็น incremental update แต่ยังไม่ได้ลองกับ endpoint เดิม)

### 6.1 Upgraded Smart+ (อ่านเอกสาร 11 ธ.ค. 2569)
ที่มา: https://business-api.tiktok.com/portal/docs/upgraded-smart+-upgraded-smart+/v1.3 (อ่านครบทุกหน้าย่อย ยังไม่ได้ยิงจริง)

**ทำไมต้องรองรับ:** ตั้งแต่ **1 ม.ค. 2570 (2027)** `/campaign/create/`, `/campaign/copy/task/create/`, `/adgroup/create/`, `/ad/create/`, `/ad/aco/create/` จะสร้าง/คัดลอกแคมเปญ manual แบบเดิม (ที่ไม่ใช่ Search) ไม่ได้อีกสำหรับเป้าหมาย Sales, App Promotion, Lead Generation แคมเปญใหม่จะเป็น Upgraded Smart+ เกือบหมด กฎ legacy ที่ "ห้ามแตะ Smart+" (`legacy/n8n/code/tiktok-build-candidates.js`) จะทำให้ระบบแทบไม่มีอะไรให้ดูแล → **ต้องเปลี่ยนเป็นรองรับ Upgraded Smart+** (การเปลี่ยนนี้ต่างจาก legacy โดยตั้งใจ)

Endpoint ทั้งหมดอยู่ใต้ `/v1.3/smart_plus/` (ตามเอกสารที่อ่าน 11 ธ.ค.) · ⚠️ 13 ธ.ค.: ผู้ใช้แจ้งว่า Smart+ อยู่ใน **v2** — ต้องยืนยัน path/เวอร์ชันกับบัญชี production ก่อนพึ่ง Smart+ (ตอนนี้ client เรียก `v1.3/smart_plus/*` และถือ 404 ว่าไม่มี Smart+) · header `Access-Token` · ต้องมี `advertiser_id` ทุกครั้ง

| กลุ่ม | Endpoint | เราใช้ไหม |
|---|---|---|
| Campaign | `GET campaign/get/` | อ่าน (sync) |
| | `POST campaign/create/`, `campaign/copy/task/create/` + `GET .../check/` (copy เป็น allowlist) | ไม่ใช้ (ไม่สร้าง) |
| | `POST campaign/update/` (incremental) | เขียน: งบแคมเปญ (CBO) |
| | `POST campaign/status/update/` `{campaign_ids (1–20), operation_status: ENABLE/DISABLE/DELETE}` | ไม่ใช้ระดับแคมเปญ |
| | `GET campaign/quota/get/` | อ่าน: โควตาแคมเปญที่เปิดได้ (เปิดแคมเปญที่หยุดไว้คืนไม่ได้ถ้าโควตาเต็ม) |
| Ad group | `GET adgroup/get/` (filtering: `campaign_ids`, `adgroup_ids` ≤100, `effective_statuses`) | อ่าน (sync) |
| | `POST adgroup/create/` (≤30 ต่อแคมเปญ) | ไม่ใช้ |
| | `POST adgroup/update/` (incremental) | ไม่ใช้สำหรับงบ |
| | `POST adgroup/status/update/` `{adgroup_ids, operation_status}` | เขียน: หยุด ad group (`DISABLE` เท่านั้น) |
| | `POST adgroup/budget/update/` `{budget: [{adgroup_id, budget}] ≤20}` มีผลทันที | **เขียน: งบ ad group** (`scheduled_budget` เป็น allowlist ไม่ใช้) |
| Ad | `GET ad/get/` (คืนเฉพาะ creative ที่เลือกเอง), `GET ad/creative/get/` (รวมที่ TikTok เพิ่มเอง) | อ่าน (ถ้าต้องใช้ระดับ ad) |
| | `ad/create/`, `ad/update/`, `ad/status/update/`, `ad/material_status/update/`, `creative/auto_select/get/`, `ad/preview/` | ไม่ใช้ |
| Ad review | `GET ad/review_info/` (`ALL_AVAILABLE` / `PART_AVAILABLE` / `UNAVAILABLE` + `reject_info`), `GET material/review_info/` | อ่าน: ใช้เป็นเหตุผล "ห้ามแตะ" / แจ้งเตือน |
| | `POST ad/appeal/` | ไม่ใช้ |
| Report | `GET material_report/overview/` (ไม่แบ่งเวลา, มี `query_lifetime`), `GET material_report/breakdown/` (แบ่ง hour/day/week/month) | ระดับ creative เท่านั้น — KPI ระดับ ad group ยังต้องใช้ `report/integrated/get/` (**ต้องยืนยันว่าครอบคลุม Smart+**) |

**ผลต่อกฎและ policy**
- `policy.assertAllowed` (TikTok) whitelist path: `smart_plus/adgroup/budget/update/`, `smart_plus/campaign/update/` (เฉพาะ `budget`), `smart_plus/adgroup/status/update/` (เฉพาะ `operation_status=DISABLE`) · **ห้าม `DELETE` ทุกระดับ** (กฎเหล็กข้อ 4)
- `budget_mode`: `BUDGET_MODE_DAY` (ปรับได้), `BUDGET_MODE_TOTAL` (ไม่ปรับ), `BUDGET_MODE_DYNAMIC_DAILY_BUDGET` = ค่าเฉลี่ยรายสัปดาห์ **วันเดียวใช้ได้ถึง 125%** ของงบ (Budget Guard ต้องใช้เพดานนี้ ไม่ใช่ 100%) — ยังไม่ตัดสินว่าจะปรับโหมดนี้ไหม
- `budget_auto_adjust_strategy`: `AUTO_BUDGET_INCREASE` (เพิ่มเอง +20% ได้ถึง 10 ครั้ง/วัน, allowlist) และ `SCALE_BUDGET` (เพิ่มเองเมื่อ CPA อยู่ในเป้า) → ค่า `budget` เป็นแค่งบตั้งต้น งบจริงคือ `current_budget` · **ถ้าไม่ใช่ `UNSET` ให้จัดเป็น "ห้ามแตะ"** เพราะ before/after เทียบไม่ได้และแพลตฟอร์มปรับเองอยู่แล้ว
- Learning: ยังไม่มี field สถานะ (มีแค่ `skip_learning_phase` ซึ่งเป็นค่าตั้ง) → ใช้ proxy เดิมต่อ · `secondary_status` ดูค่าที่หน้า Enumeration (ยังไม่ได้อ่าน)
- `create_time` / `modify_time` รูปแบบ `YYYY-MM-DD HH:MM:SS` **UTC+0** · วันที่ใน report ใช้ timezone ของบัญชี

**สถานะ (11 ธ.ค. 2569): ฝั่งอ่าน + วิเคราะห์สร้างแล้ว ทดสอบบน mock เท่านั้น** — spec `docs/superpowers/specs/2026-12-11-tiktok-analyze-design.md`, plan `docs/superpowers/plans/2026-12-11-tiktok-analyze.md`
- `createTikTokClient` (`packages/clients/src/tiktok.ts`) อ่านอย่างเดียว ทั้ง endpoint เดิมและ `smart_plus/` · ใน demo ปฏิเสธ advertiser ที่ไม่อยู่ใน `TIKTOK_TEST_ADVERTISER_IDS` ก่อนยิง request
- `analyze.tiktok` (`apps/worker/src/jobs/analyze/tiktok.ts`) ใช้ pipeline ร่วมกับ Google · worker เลือก adapter ตาม platform ของบัญชี และข้ามแพลตฟอร์มที่ `enable_<platform>` ใน org settings เป็น false
- Report ดึง **30 วัน (D-30..D-1)** ไม่ใช่ช่วง sync 16 วันของ Google เพราะเช็ก learning นับผล 30 วัน (เหมือน legacy "TikTok Fetch Report 30 Days")
- **ยังไม่สร้าง proposal**: ฝั่งเขียน TikTok ปิดอยู่ run จึงจบที่ `completed` + `skip_reason = proposals_disabled` เก็บ picks ของ AI และส่งข้อความสรุป 1 ข้อความ ไม่มีการ์ด · โค้ดต่อท้ายข้อความด้วยบรรทัด "ยังไม่สร้างการ์ด (TikTok ยังไม่เปิดให้แก้)" เสมอ (ทั้งข้อความจาก AI และข้อความสำรอง)
- **Dashboard:** `daily_metrics` ของ TikTok เป็นระดับ ad group (`entity_level='adgroup'`, `budget_resource` = ad group id) · รายการแคมเปญบน dashboard รวม ad group ขึ้นเป็นแคมเปญแม่ (`parent_external_id`) · ชื่อแคมเปญยังไม่ได้เก็บใน `daily_metrics` จึงแสดง campaign id แทนชื่อ · pacing นับงบทีละ ad group · ยอดรวมบัญชีไม่เปลี่ยน
- **Rate limit / Smart+ บน sandbox:** sandbox จำกัด 1 req/วินาทีต่อ app (ตอบ `40100`) → worker ตั้ง `minIntervalMs: 1100` เมื่อ base เป็น `sandbox-ads.tiktok.com` · `RATE_LIMIT` retry ได้ 3 ครั้ง backoff 1/2/4 วินาที (error อื่นไม่ retry, เช็ก allowlist ก่อนเสมอ) · `smart_plus/*` ตอบ HTTP 404 บน sandbox → ถือว่า "host นี้ไม่มี Smart+" คืน `[]` (404 ของ endpoint เดิมยัง throw)
- Error ของ TikTok: `detail` ขึ้นต้นด้วย code ตัวเลข (เช่น `40001: ...`) · การจับคู่ code → `AUTH`/`RATE_LIMIT` ยังไม่ได้ยืนยันกับหน้า error code ของ TikTok · `getAll` หยุดเมื่อหน้าว่าง และหยุดด้วย error เมื่อเกิน 100 หน้า

**อัปเดต 13 ธ.ค. 2569: `analyze.tiktok` สร้าง proposal แล้ว (`toDrafts`)**
- pick ที่ manager อนุมัติถูกแปลงเป็น proposal ต่อ ad group: `tiktok_set_adgroup_budget` (before `{budget, modify_time}` → after `{budget}`, `changePct` จาก candidate) และ `tiktok_pause_adgroup` (before `{status:'ENABLE', modify_time}` → after `{status:'DISABLE'}`) · target `{campaignId, adgroupId}` · ตัวเลขมาจาก candidate เท่านั้น · `modify_time` มาจาก ad group ที่ sync ในรอบเดียวกัน (ไม่พบ = ไม่ใส่) ให้ writer เช็ก EDITED_SINCE
- pick `tiktok_set_campaign_budget` **ยังไม่สร้างการ์ด** (writer ยังเขียนระดับแคมเปญไม่ได้) → บันทึก log `analyze.pick_skipped` เหตุผล `campaign budget writes not supported yet` (pipeline ยังไม่มีช่องบันทึก "ข้าม" ใน trace จึง log เป็น event แทน)
- mock (`tools/mock-platforms`) มี `POST adgroup/update/` และ `POST adgroup/status/update/` (DELETE ถูกปฏิเสธ 40002) เก็บสถานะในหน่วยความจำ และ `adgroup/get/` สะท้อนค่าที่เปลี่ยน

**เช็กลิสต์ตอนได้ token จริงครั้งแรก**
- [ ] ยืนยัน error code (`40001`, `40002`, `40105` = AUTH · `40100`, `40133` = RATE_LIMIT) กับหน้า error code ของ TikTok
- [ ] ยืนยัน `page_size` สูงสุดของ `smart_plus/*` (เราส่ง 1000) และ endpoint เดิม
- [ ] ยืนยันว่า report `stat_time_day` ดึงได้สูงสุด 30 วัน (adapter ดึง D-30..D-1 อย่าขยายก่อนเช็ก)
- [ ] ถ้าใช้ Ollama: ตั้ง `AI_MODEL_OPTIMIZATION=qwen2.5:3b` (worker ไม่อ่านขั้นนี้จาก `ai_models` ของ org)
- [ ] ดู timezone ของ advertiser (report แบ่งวันตาม timezone บัญชี ช่วงของเราเป็นวัน Bangkok · 14 เรื่องค้าง)
- [ ] ก่อนเปิดฝั่งเขียน TikTok: ใช้ `tiktok_max_cards_per_run` จำกัดจำนวนการ์ดต่อ run (ตอนนี้ยังไม่มีโค้ดใช้)

## 7. SmartBoss client
ดู 07 · อยู่ใน `packages/clients/smartboss` (ไม่ใช่ writer โฆษณา)

## 8. Cross-cutting
- HTTP: `undici` + timeout (read 30s, mutate 20s), limiter ต่อ host/บัญชี (bottleneck หรือ BullMQ limiter)
- ทุก call ผ่าน `recordCall()` → `platform_calls` (redact `Authorization`, `Access-Token`, `access_token=` ใน URL)
- Errors → `PlatformError { code: ErrorCode, platform, status, detail, retriable }`
- Fixtures: บันทึก response จริงจาก test account เป็น JSON ใน `packages/clients/__fixtures__` สำหรับ contract test
