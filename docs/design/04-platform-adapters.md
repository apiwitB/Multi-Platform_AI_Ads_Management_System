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
| เวลาเปลี่ยนล่าสุด | change_event / change_status | learning_stage_info.last_sig_edited_ts | modify_time (สันนิษฐาน UTC — ต้องยืนยัน) | `platform_changes` |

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
- Base `https://business-api.tiktok.com/open_api/v1.3` (demo: `https://sandbox-ads.tiktok.com/open_api/v1.3`) · header `Access-Token`
- Sync: `campaign/get/`, `adgroup/get/`, `report/integrated/get/` (BASIC, AUCTION_ADGROUP, stat_time_day)
- ทุก response: `code===0` เท่านั้นที่สำเร็จ
- เรื่องต้องยืนยันใน Sandbox: `adgroup/update/` ส่งแค่ budget แล้ว field อื่นไม่ถูกล้าง, `modify_time` เป็น UTC

## 7. SmartBoss client
ดู 07 · อยู่ใน `packages/clients/smartboss` (ไม่ใช่ writer โฆษณา)

## 8. Cross-cutting
- HTTP: `undici` + timeout (read 30s, mutate 20s), limiter ต่อ host/บัญชี (bottleneck หรือ BullMQ limiter)
- ทุก call ผ่าน `recordCall()` → `platform_calls` (redact `Authorization`, `Access-Token`, `access_token=` ใน URL)
- Errors → `PlatformError { code: ErrorCode, platform, status, detail, retriable }`
- Fixtures: บันทึก response จริงจาก test account/sandbox เป็น JSON ใน `packages/clients/__fixtures__` สำหรับ contract test
