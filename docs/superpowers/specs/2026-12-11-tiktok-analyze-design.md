# TikTok ฝั่งอ่าน + analyze pipeline กลาง · 2026-12-11 · ร่าง (รออนุมัติ)

อ้างอิง: `docs/design/04 §6, §6.1` (TikTok + Upgraded Smart+), `docs/design/05` (AI 4 ขั้น), `docs/design/06` (rules), `docs/design/10` (config), legacy `legacy/n8n/code/tiktok-build-candidates.js`, `legacy/docs/v6-tiktok-setup.md`

## ทำไปเพื่ออะไร
ระหว่างรอ TikTok อนุมัติ app ให้ TikTok วิ่งได้ครบตั้งแต่ดึงข้อมูล → คิด KPI → คัด candidate → AI 4 ขั้น บน mock และ AI ในเครื่อง (Ollama) พอได้ token ก็แค่เปลี่ยน `TIKTOK_API_BASE` + token แล้วลองกับบัญชีทดสอบจริงได้ทันที

ระหว่างทาง ยก `analyze` ให้เป็น pipeline กลางที่เสียบ adapter รายแพลตฟอร์ม เพื่อให้ Meta (M5) มาต่อได้โดยไม่ต้องลอกโค้ดอีกชุด

## ขอบเขต
- **ทำ:**
  - pipeline กลาง `runAnalyze(platform adapter)` แล้วย้าย Google มาใช้ (พฤติกรรม Google ต้องเหมือนเดิมทุกอย่าง)
  - TikTok client ฝั่งอ่าน (`packages/clients/tiktok*`) + mock TikTok ใน `tools/mock-platforms`
  - กฎ candidate TikTok แบบ pure function (port จาก legacy ใช้ไฟล์ legacy เป็น oracle)
  - AI 4 ขั้นของ TikTok (prompt + JSON schema + Zod) และ mock AI ตอบ schema TikTok
  - config `TIKTOK_*` + allowlist advertiser ในโหมด demo (กฎข้อ 9) บังคับในโค้ด
  - ใช้ Ollama ในเครื่องแทน OpenAI ได้ (โมเดลที่ไม่มีราคาเป็นศูนย์บาท)
- **ไม่ทำรอบนี้:** สร้าง proposal / การ์ด TikTok, execute/writer TikTok, Budget Guard + Measure ของ TikTok, หน้าเว็บใหม่ (ใช้หน้า Runs เดิม), OAuth flow แลก token (ใส่ token ใน `.env` เอง), Meta
- **ห้ามเกิด:** มีโค้ดส่วนไหนเขียนไป TikTok · AI ใส่ตัวเลขเอง · อ่าน advertiser ที่ไม่อยู่ใน allowlist ตอน `APP_MODE=demo` · พฤติกรรม Google analyze เปลี่ยน · proposal TikTok ที่กดอนุมัติแล้วไม่มีอะไรเกิด

## ทางเลือก
| ทาง | ได้/เสีย |
|---|---|
| job `analyze/tiktok.ts` แยก ลอกโครง Google | ไม่แตะ Google · โค้ดซ้ำ ~100 บรรทัด และ Meta จะซ้ำอีกชุด |
| **pipeline กลาง + adapter รายแพลตฟอร์ม (ผู้ใช้เลือก)** | โครงเดียวใช้ทุกแพลตฟอร์ม · ต้องแก้ Google ที่ใช้ได้แล้ว จึงต้องมี regression test ของ Google ก่อนย้าย |

ผู้ใช้เลือกทาง pipeline กลาง

## 1. Pipeline กลาง (`apps/worker/src/jobs/analyze/pipeline.ts`)
ลำดับเดิมของ `runAnalyzeGoogle` แยกส่วนที่ใช้ร่วมออกมา ส่วนเฉพาะแพลตฟอร์มอยู่ใน adapter:

```ts
interface AnalyzeAdapter<C extends { candidate_id: string; why: string; kind: string }> {
  platform: Platform;
  cycleDays(s: OrgSettings): number;          // google: cycle_days, tiktok: tiktok_cycle_days
  maxRevisions(s: OrgSettings): number;       // google_manager_max_revisions / tiktok_manager_max_revisions
  ready(deps): string | null;                 // null = พร้อม, ไม่งั้นคือข้อความ error (เช่น ไม่มี credential)
  sync(ctx): Promise<Synced>;                 // ดึง + upsert daily_metrics, throw = sync_failed
  build(ctx, synced): {                       // pure หลัง sync
    hasData: boolean;
    facts: unknown;                           // ข้อมูลภาพรวมที่ส่งให้ AI (campaigns / adgroups KPI)
    findingIds: Set<string>;                  // id ที่ finding อ้างได้ (กรอง finding มั่ว)
    candidates: C[];
    protected: Array<{ level; target_id; target_name; reason }>;
  };
  stages: { analysis; optimization; manager; summary };  // { system, schemaName, jsonSchema, zod } ต่อขั้น
  toDrafts?(approved, ctx): Draft[];          // ไม่มี = หยุดก่อนสร้าง proposal (TikTok รอบนี้)
}
runAnalyze(deps, adapter, { orgId, adAccountId, trigger })
```
- ส่วนกลางทำ: ตรวจบัญชี (`platform` ตรง adapter, enabled) → สร้าง `analysis_runs` → cycle gate → `ready` → `sync` → `build` → AI analysis → บันทึก `candidates` → วน optimization/manager ตาม `maxRevisions` → `validatePicks` → `toDrafts` (ถ้ามี) → summary → outbox ข้อความ → ปิด run
- `callAi`, งบ AI ต่อวัน, การบันทึก `ai_calls`, `finish()` ย้ายมาอยู่ในส่วนกลางเหมือนเดิม
- `validatePicks` เปลี่ยนเป็น generic `<C extends { candidate_id: string }>` (ไม่เปลี่ยนพฤติกรรม)
- `bangkokDay` ย้ายไป `apps/worker/src/jobs/shared/dates.ts` (guard/measure import จากที่ใหม่)
- `runAnalyzeGoogle(deps, args)` ยังคงอยู่เป็นตัวห่อ `runAnalyze(deps, googleAdapter, args)` เพื่อไม่ต้องแก้ `index.ts` / test ที่เรียกชื่อเดิม
- **ถ้า adapter ไม่มี `toDrafts`:** หลัง manager ให้เก็บผลไว้ที่ run: `summary`, `findings`, และคอลัมน์ใหม่ `picks` (jsonb: candidate_id, reason, expected_impact, risk, confidence, manager verdict/why) · `proposals_created = 0` · `skip_reason = 'proposals_disabled'` · ข้อความสรุปในแชทต้องบอกว่า "ยังไม่สร้างการ์ด (TikTok ยังไม่เปิดให้แก้)"

### Regression ของ Google (ต้องทำก่อนย้าย)
ตอนนี้ไม่มี test ที่เรียก `runAnalyzeGoogle` เลย ก่อนแตะโค้ดต้องเขียน characterization test ใน `apps/worker` ที่รัน Google analyze กับ fake Google client + fake OpenAI (`fetchImpl`) บน DB test แล้วจดผล: สถานะ run, จำนวน candidate, proposal ที่สร้าง (changeType, before/after, entityKey), จำนวน `ai_calls` ต่อขั้น, ข้อความ outbox · หลังย้ายแล้ว test นี้ต้องผ่านโดยไม่แก้ค่าที่คาดหวัง

## 2. TikTok client (`packages/clients/src/tiktok*.ts`) — อ่านอย่างเดียว
- `TikTokClient({ baseUrl, version, accessToken, fetchImpl, allowAdvertiser })` → `get(path, params)`: GET `${base}/${version}/${path}` header `Access-Token` · params ที่เป็น object/array ส่งเป็น JSON string · response ต้อง `code === 0` ไม่งั้น throw `PlatformError` (มีอยู่แล้วใน `packages/shared/src/platform.ts`) (code `PLATFORM_REJECTED`/`AUTH`/`RATE_LIMIT` ตาม `code` ของ TikTok, 40001/40002 = AUTH, 40100 = RATE_LIMIT — ตรวจกับเอกสาร error codes ตอนเขียน)
- แบ่งหน้า: `page` + `page_size` (สูงสุดตามเอกสาร) วนจนครบ `page_info.total_page`
- **ไม่มี method POST เลย** ในไฟล์นี้ (writer จะอยู่ใน `@ads/execute` ภายหลัง)
- **allowlist:** ทุก call ตรวจ `advertiser_id` ผ่าน `allowAdvertiser(id)` ก่อนยิง ถ้าไม่ผ่าน throw ก่อนออก network · worker สร้าง client ด้วย `allowAdvertiser = APP_MODE === 'demo' ? id ∈ TIKTOK_TEST_ADVERTISER_IDS : () => true` · และ analyze ตรวจ `ad_accounts.is_test` ตอน demo ด้วย (สองชั้น)
- ฟังก์ชันอ่าน (คืนข้อมูลเรียบ ๆ แบบ `google-sync.ts`):
  - `fetchTikTokCampaigns(advertiserId)`: รวมผลจาก `campaign/get/` และ `smart_plus/campaign/get/` ตัดซ้ำด้วย `campaign_id` (ถ้าซ้ำใช้ของ smart_plus) ติดธง `upgradedSmartPlus`
  - `fetchTikTokAdGroups(advertiserId, campaignIds)`: รวม `adgroup/get/` กับ `smart_plus/adgroup/get/` แบบเดียวกัน · field ที่ต้องมี: `adgroup_id, adgroup_name, campaign_id, operation_status, secondary_status, budget_mode, budget, current_budget?, budget_auto_adjust_strategy?, create_time, modify_time, is_smart_performance_campaign?`
  - `fetchTikTokAdGroupDaily(advertiserId, from, to)`: `report/integrated/get/` `report_type=BASIC, data_level=AUCTION_ADGROUP, dimensions=["adgroup_id","stat_time_day"]`, metrics `spend, impressions, clicks, conversion` + ค่าจาก `tiktok_result_metric` / `tiktok_value_metric` + `campaign_id, campaign_name, adgroup_name`
- เงิน: TikTok เป็นหน่วยหลักอยู่แล้ว ไม่ต้องแปลง

## 3. ข้อมูลใน DB
- `daily_metrics`: เพิ่มคอลัมน์ `entity_level text not null default 'campaign'` และ `parent_external_id text not null default ''` (migration 0010) · TikTok เก็บแถวระดับ ad group (`entity_level='adgroup'`, `parent_external_id=campaign_id`, `budget_amount` = งบรายวันของ ad group ถ้า `BUDGET_MODE_DAY` ไม่งั้น 0, `channel_type` = `budget_mode`, `status` = `operation_status/secondary_status`) · unique index เดิมใช้ได้ (id ของ ad group ไม่ชนกับ campaign ในบัญชีเดียว)
- `analysis_runs`: เพิ่ม `picks jsonb` (null ได้) และ `protected jsonb` (รายการห้ามแตะพร้อมเหตุผล ให้หน้า Runs แสดงได้ภายหลัง) — migration เดียวกัน
- RLS: คอลัมน์ใหม่อยู่ในตารางที่มี RLS แล้ว ไม่ต้องเพิ่ม policy

## 4. กฎ candidate TikTok (`packages/engine/src/rules/tiktok-candidates.ts`, pure)
Port จาก legacy ทีละบรรทัด ตัวเลขทุกตัวมาจากโค้ด · ใช้ช่วง D-9..D-3 เทียบ D-16..D-10 เหมือน Google
- **candidate kinds:** `tiktok_set_adgroup_budget`, `tiktok_set_campaign_budget`, `tiktok_pause_adgroup` (id: `budget-<id>-up/down`, `cbudget-<id>-up/down`, `pause-<id>`)
- step งบ = `min(tiktok_budget_step_pct, max_budget_change_pct, 30)`
- **เปลี่ยนจาก legacy โดยตั้งใจ** (บันทึกลง `docs/design/04 §6.1` และ `06`):
  1. ไม่ข้าม Upgraded Smart+ ทั้งหมดแล้ว ad group/แคมเปญ Upgraded Smart+ ใช้กฎเดียวกับ manual
  2. ห้ามแตะเพิ่ม: `budget_auto_adjust_strategy` ไม่ใช่ `UNSET`/ว่าง → "TikTok ปรับงบเองอยู่ (…)"
  3. ห้ามแตะเพิ่ม: `budget_mode = BUDGET_MODE_DYNAMIC_DAILY_BUDGET` → ไม่เสนอปรับงบ (ยังไม่ตัดสินใน 14) แต่ยังเสนอ pause ได้
  4. legacy Smart+ เดิม (`is_smart_performance_campaign = true` ที่ไม่ใช่ upgraded) ยังห้ามแตะเหมือนเดิม
- **Oracle test:** โหลด `legacy/n8n/code/tiktok-build-candidates.js` ใน test ด้วย stub ของ n8n globals (`$`, `$now`, `DateTime`, `$getWorkflowStaticData`) · repo ไม่มี luxon และห้ามเพิ่ม dependency จึงเขียน stub เล็ก ๆ เฉพาะ method ที่ไฟล์ legacy ใช้ (`setZone`, `startOf('day')`, `minus({days})`, `toISODate`, `diff(...).days`, `DateTime.fromISO`) · ใช้ `new Function` โหลดไฟล์ legacy เป็น body ของฟังก์ชัน (ไฟล์จบด้วย `return`) รันกับ fixture ชุดเดียวกัน แล้วเทียบ `candidates` + `protected` ทุกกรณีที่ไม่โดนข้อเปลี่ยน 1–4 · กรณีที่โดนข้อเปลี่ยนให้มี test แยกที่บอกผลใหม่ชัด ๆ
- ทุกกฎมี unit test (กฎการทำงาน: กฎใหม่ต้องมี test)

## 5. AI ของ TikTok (`packages/engine/src/ai/tiktok-*.ts` + `prompts/`)
- 4 ขั้นเหมือน Google: `tiktok_analysis`, `tiktok_optimization`, `tiktok_manager_review`, `tiktok_run_summary`
- schema รูปแบบเดียวกับ Google (ใช้ shape เดิมได้เลยถ้าเหมาะ เปลี่ยนแค่ชื่อและ id ที่อ้าง: finding อ้าง `campaign_id` หรือ `adgroup_id`)
- prompt: เริ่มจาก `legacy/n8n/prompts/tiktok-{analysis-agent,optimization-agent,manager-agent,chat-summary}.md` ปรับให้ตรง input ใหม่ · ต้องบอกชัดว่า "ห้ามใส่ตัวเลขเอง อ้างได้เฉพาะ candidate_id" และ "ไม่มี validate-only ของ TikTok"
- mock AI (`tools/mock-platforms/src/ai.ts`) ตอบ 4 ชื่อ schema ใหม่ + test ว่าผ่าน Zod เหมือนของ Google

## 6. AI ในเครื่อง (Ollama)
ทดสอบแล้ว 2026-12-11: Ollama 0.40.21 รองรับ `POST /v1/responses` + `text.format.json_schema strict` · `qwen2.5:3b` ตอบ JSON ถูกรูปแบบ
- ใช้: `OPENAI_BASE_URL=http://localhost:11434`, `OPENAI_API_KEY=ollama` (ค่าอะไรก็ได้), `AI_FREE_MODELS=qwen2.5:3b`, ตั้ง `ai_models` ของ org เป็น `qwen2.5:3b` **และ `AI_MODEL_OPTIMIZATION=qwen2.5:3b`** (worker เอาโมเดลขั้น optimization จาก env นี้ ไม่ใช่ `ai_models` ของ org ถ้าไม่ตั้ง ขั้น optimization จะยิงชื่อโมเดล OpenAI ไปที่ Ollama แล้ว fail)
- ปัญหา: `estimateAiCostUsd` คืน `null` กับโมเดลที่ไม่มีราคา แล้ว `callAi` ปฏิเสธ ("AI model has no configured price")
- แก้: env ใหม่ `AI_FREE_MODELS` (คั่นด้วย comma) → ราคา 0 · **ใช้ได้เฉพาะเมื่อ `OPENAI_BASE_URL` ชี้ไป localhost/127.0.0.1** (กันใครตั้งโมเดลจริงเป็นฟรีแล้วข้ามงบ AI) · `ai_calls.cost_usd = 0`
- โมเดล 3B อาจตอบผิด schema บ่อย: พฤติกรรมเดิมใช้ได้ (retry ใน `runStage` แล้ว fail run + log) ไม่ต้องทำอะไรเพิ่ม

## 7. Config
- `EnvSchema` เพิ่ม: `TIKTOK_APP_ID?`, `TIKTOK_APP_SECRET?`, `TIKTOK_ACCESS_TOKEN?`, `TIKTOK_API_BASE` (default `https://business-api.tiktok.com/open_api`, ต้องเป็น URL), `TIKTOK_API_VERSION` (default `v1.3`, regex `^v\d+\.\d+$`), `TIKTOK_TEST_ADVERTISER_IDS` (comma → `string[]` ตัวเลขล้วน), `AI_FREE_MODELS` (comma → `string[]`)
- superRefine: `APP_MODE=demo` + มี `TIKTOK_ACCESS_TOKEN` แต่ `TIKTOK_TEST_ADVERTISER_IDS` ว่าง → error (กันลืมตั้ง allowlist)
- `.env.example` มี `TIKTOK_*` แล้ว เพิ่ม `AI_FREE_MODELS=` พร้อมคอมเมนต์

## 8. Mock TikTok (`tools/mock-platforms`)
- route ใต้ `/open_api/v1.3/` (ให้ตั้ง `TIKTOK_API_BASE=http://localhost:4020/open_api` ได้): `campaign/get/`, `smart_plus/campaign/get/`, `adgroup/get/`, `smart_plus/adgroup/get/`, `report/integrated/get/`
- ต้องตรวจ header `Access-Token` (ไม่มี → `code: 40001`) และ `advertiser_id` ต้องเป็นค่า mock (`7000000000000000001`) ไม่งั้น `code: 40002`
- ข้อมูล: 1 แคมเปญ manual (2 ad group: ตัวหนึ่ง ROAS ดี → เสนอเพิ่มงบ, ตัวหนึ่งใช้เกิน `tiktok_pause_min_spend` ไม่มีผลลัพธ์ → เสนอหยุด) + 1 แคมเปญ Upgraded Smart+ (ad group หนึ่งเปิด `SCALE_BUDGET` → ห้ามแตะ) · response รูปแบบ `{ code: 0, message: 'OK', data: { list, page_info } }`
- ไม่ต้องมี endpoint เขียน

## 9. Worker
- `JOB_ANALYZE_ALL` (ชื่อคงเดิม `analyze-google-all` เพื่อไม่ให้ scheduler เก่าใน Redis ค้างซ้ำ) วนทุกบัญชีที่ enabled แล้วเลือก adapter ตาม `platform` · ข้ามแพลตฟอร์มที่ `enable_<platform>` ของ org เป็น false · Meta ยังไม่มี adapter → ข้ามพร้อม log
- `analysis.force` ใช้ adapter ตาม platform ของบัญชีเหมือนกัน
- เวลา 06:00 เดิม (TikTok ใช้ `tiktok_cycle_days` ผ่าน adapter)

## 10. ตรวจว่าเสร็จ
1. `pnpm lint && pnpm typecheck && pnpm test` ผ่านทั้ง repo และ `pnpm boundaries` ผ่าน (ไม่มีอะไรนอก `jobs/execute` import `@ads/execute`)
2. Google characterization test ผ่านโดยไม่แก้ค่าคาดหวัง
3. Oracle test ของกฎ TikTok ผ่าน
4. รันจริงกับ mock: บัญชี TikTok demo (`is_test`, advertiser mock อยู่ใน allowlist) → `analysis.force` → run `completed`, `skip_reason='proposals_disabled'`, candidates 2 ตัว (เพิ่มงบ + หยุด), protected มี ad group `SCALE_BUDGET`, ไม่มีแถวใน `proposals`, outbox มีข้อความสรุป 1 ข้อความ
5. รันซ้ำกับ Ollama (`qwen2.5:3b`) แทน mock AI: run จบได้ (completed หรือ failed เพราะ schema ก็ได้ แต่ต้องมี `ai_calls` ครบและ cost 0) — จดผลคุณภาพไว้ใน handoff
6. ลองถอด advertiser ออกจาก allowlist → run `failed` ด้วยข้อความ allowlist และ mock ไม่ได้รับ request เลย

## เรื่องที่ยังเปิด (ไม่ขวางงานนี้ ต้องตอบตอนมีบัญชีจริง)
- `report/integrated/get/` ให้แถว ad group ของแคมเปญ Upgraded Smart+ ไหม (ถ้าไม่ ต้องหาทางอื่น)
- `campaign/get/` กับ `smart_plus/campaign/get/` คืนแคมเปญซ้ำกันไหม (โค้ดตัดซ้ำไว้แล้ว)
- ค่า `secondary_status` ทั้งหมด (หน้า Enumeration) · `tiktok_value_metric` เป็นมูลค่าหรืออัตรา
- จะปรับงบแบบ `BUDGET_MODE_DYNAMIC_DAILY_BUDGET` ไหม
