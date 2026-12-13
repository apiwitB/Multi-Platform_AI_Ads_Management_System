# 02 — Proposal Lifecycle & Execute Pipeline

ส่วนที่เสี่ยงที่สุดของระบบ ทุกอย่างที่นี่ต้อง **fail closed**

## 1. State machine

```mermaid
stateDiagram-v2
  [*] --> draft: AI/guard/chat สร้าง (validated + reviewed)
  draft --> pending: outbox ส่งการ์ดสำเร็จ
  draft --> approved: auto-apply (actor=auto)
  draft --> cancelled: validateOnly ไม่ผ่าน / ซ้ำ / kill switch
  pending --> approved: proposal.decided=approve
  pending --> rejected: proposal.decided=reject
  pending --> expired: เลย expires_at (reconcile)
  pending --> cancelled: admin ยกเลิก / entity หายไป
  approved --> executing: claim (atomic)
  approved --> expired: เลย expires_at ก่อน claim
  executing --> applied: read-back ตรง
  executing --> failed: API error / unverified / kill switch หลัง claim
  executing --> stale: ค่าจริงไม่ตรง before / policy ตอนยิงไม่ผ่าน
  applied --> [*]
  failed --> [*]
  stale --> [*]
  rejected --> [*]
  expired --> [*]
  cancelled --> [*]
```

ตาราง transition ที่อนุญาต (โค้ดเก็บเป็น const map และ test ครบทุกคู่):

| from \ to | pending | approved | executing | applied | failed | stale | rejected | expired | cancelled |
|---|---|---|---|---|---|---|---|---|---|
| draft | ✔ outbox | ✔ auto | | | | | | | ✔ |
| pending | | ✔ SB/user | | | | | ✔ | ✔ | ✔ |
| approved | | | ✔ claim | | | | | ✔ | |
| executing | | | | ✔ | ✔ | ✔ | | | |

## 2. ตาราง `proposals`
| คอลัมน์ | ชนิด | ความหมาย |
|---|---|---|
| id | uuid | = `external_id` ที่ส่งให้ SmartBoss |
| org_id, ad_account_id, platform | | |
| run_id | uuid? | analysis_run ที่สร้าง (null ถ้า chat/undo) |
| source | enum | ai / guard / chat / undo |
| change_type | text | ดู §6 |
| entity_level, entity_external_id, campaign_external_id, ad_group_external_id | | เป้าหมาย |
| entity_key | text | `budget-<campaign>`, `kw-<adgroup>~<criterion>`, `neg-<campaign>`, `adset-<id>`… ใช้กันซ้ำ |
| dedupe_key | text? | สำหรับ guard/auto: `guard-cut-<res>-<date>` |
| target_label | text | ข้อความคนอ่าน |
| before | jsonb | ค่าที่ต้องตรงตอนยิง เช่น `{amount: 500}` / `{status: "ENABLED"}` / `{negatives_existing: []}` |
| after | jsonb | ค่าเป้าหมาย `{amount: 600}` / `{status:"PAUSED"}` / `{negatives:[{text,match_type}]}` |
| change_pct | numeric | |
| reason, expected_impact, risk | text | จาก AI (ห้ามมีตัวเลขที่ไม่ได้มาจาก evidence) |
| evidence | jsonb | `[{label, value}]` — ตัวเลขสร้างโดยโค้ด + ข้อความ AI ต่อท้าย |
| confidence | int 0–100 | จาก Manager |
| manager_review | jsonb | verdict, notes, revisions |
| candidate_id | uuid | อ้าง `candidates` |
| editable_fields | jsonb | เช่น `{amount:{min,max}}` ส่งไปการ์ด |
| edited_after | jsonb? | ค่าที่คนแก้ (validate แล้ว) |
| status | enum | |
| is_auto | bool | |
| expires_at | timestamptz | default สร้าง + `proposal_ttl_hours` (48) |
| decided_by_id, decided_by_name, decided_at, reject_reason | | จาก SmartBoss |
| claimed_at, mutation_sent_at, executed_at | timestamptz | `mutation_sent_at` ≠ null = ห้ามยิงซ้ำเด็ดขาด |
| live_before | jsonb | ค่าที่อ่านได้ตอน execute |
| result | jsonb | ค่าอ่านกลับ, จำนวน op |
| stale_reason, error_code, error | text | |
| smartboss_card_id, card_synced_status | text | |
| undo_of | uuid? | |
| version | int | optimistic |

## 3. `transition()` — ทางเดียวในการเปลี่ยนสถานะ
```ts
transition(tx, {
  id, from: ProposalStatus[], to: ProposalStatus,
  actor: { type, id?, name? }, patch?: Partial<Proposal>, note?
}): Promise<Proposal | null>
```
1. `UPDATE proposals SET status=$to, version=version+1, …patch WHERE id=$id AND status = ANY($from) [AND expires_at > now() เมื่อ to ∈ {approved, executing}] RETURNING *`
2. ถ้าได้ 0 แถว → return null (ผู้เรียกต้อง log `transition_refused` แล้วหยุด) — **ไม่ throw**
3. insert `proposal_events` + `audit_log` ใน transaction เดียวกัน
4. ตรวจกับ const map ว่า `from→to` อนุญาต (ไม่อนุญาต = throw ProgrammingError)

## 4. Execute pipeline (`apps/worker/src/jobs/execute`)
Queue `execute` · jobId = proposal_id (BullMQ กันซ้ำ) · attempts = 1 · concurrency ต่อ ad account = 1 (BullMQ group / advisory lock `pg_try_advisory_xact_lock(hash(ad_account_id))`)

```
1  load proposal; ถ้า status ≠ approved → จบ (log)
2  killSwitch.isOn(org, account)?           → ไม่ claim, log "blocked_before_claim", แจ้งแชท; คงสถานะ approved (หมดอายุเองถ้าไม่ปลด)
3  demoGuard: APP_MODE=demo และ account.is_test=false → transition approved→executing→failed (DEMO_LIVE_BLOCKED)
4  claim = transition(approved → executing, patch claimed_at)
   null → จบ (คนอื่น claim แล้ว / หมดอายุ)
5  killSwitch.isOn อีกครั้ง → failed (KILL_SWITCH)
6  live = reader.readCurrent(proposal)       → platform_calls(step=read)
   อ่านไม่ได้ → failed (READ_FAILED)
7  cmp = compare(proposal, live, settings)   (pure)
   ไม่ตรง → stale (stale_reason)
8  m = writer.buildMutation(proposal, live)
   policy.assertAllowed(m, proposal, live, settings) ไม่ผ่าน → stale (POLICY_<rule>)
9  UPDATE proposals SET mutation_sent_at=now()  (commit ก่อนยิง)
10 res = writer.apply(m)                     → platform_calls(step=mutate)
   error ชัดเจน (4xx validation, permission) → failed
   timeout / 5xx / network                   → ไปข้อ 11 (ไม่ยิงซ้ำ)
11 back = writer.readBack(proposal)          → platform_calls(step=read_back)
   (ทำแล้วสำหรับ execute job ทั้ง Google/TikTok: บันทึกแบบ best-effort ล้มเหลวไม่กระทบผลและไม่ยิงซ้ำ · analyze/sync บันทึก step=sync ผ่าน `withCallLog` ใน worker พร้อม run_id และเก็บเฉพาะจำนวนแถว)
   matchesAfter(back) → applied (result=back)
   ไม่ตรง → failed (UNVERIFIED)
12 audit_log(proposal.applied/failed/stale, before=live, after=back)
13 outbox: card.update(status), message (สรุปผล), ถ้า is_auto && undoable → สร้าง proposal undo (draft→pending)
14 ถ้า applied → platform_changes insert (กัน cooldown) + ตั้งเวลา measure วันที่ 7/14
```

**TikTok (13 ธ.ค. 2569):** ใช้ขั้นเดียวกับ Google ทุกข้อ (1–11) — แยกสาขาตาม `ad_accounts.platform` ตั้งแต่ข้อ 6: อ่านด้วย `readTikTokLive` → `compareTikTok` → `buildTikTokMutation` → `assertAllowedTikTok` → `mutation_sent_at` → `applyTikTok` ครั้งเดียว → read-back → `matchesAfterTikTok` · ขอบเขตเฉพาะ ad group (งบ/หยุด/เปิดคืน) · stale เพิ่ม: `LAST_ADGROUP`, `EDITED_SINCE`, `SMART_PLUS` · ไม่มี credential TikTok → `failed READ_FAILED`

### Crash recovery
- worker ตายระหว่าง 4–11: reconcile เจอ `executing` ที่ `claimed_at < now()-10m`
  - `mutation_sent_at IS NULL` → ยังไม่ยิง → `failed (INTERRUPTED_BEFORE_SEND)` (ไม่ retry อัตโนมัติ ให้คนกดใหม่ด้วย proposal ใหม่)
  - `mutation_sent_at NOT NULL` → readBack → applied หรือ failed(UNVERIFIED)

### Idempotency สรุป
ชั้น 1 SmartBoss ล็อกการ์ดคนแรกชนะ · ชั้น 2 `webhook_events.dedupe_key` · ชั้น 3 BullMQ jobId · ชั้น 4 conditional UPDATE claim · ชั้น 5 `mutation_sent_at` · ชั้น 6 compare กับ before (ยิงซ้ำ = stale เพราะค่าเปลี่ยนแล้ว)

## 5. Edited values (คนแก้ตัวเลขในการ์ด)
- รับได้เฉพาะ field ใน `editable_fields`
- validate: `0 < amount`, `|amount-before|/before ≤ max_change_pct(platform)`, ปัดตามหน่วยแพลตฟอร์ม
- ผ่าน → `edited_after` แล้ว `after` = ค่าใหม่ (เก็บค่าเดิมใน event) · ไม่ผ่าน → ไม่อนุมัติ, การ์ดอัปเดต "ค่าที่แก้เกินเพดาน" (ไม่ execute)

## 6. ชนิดคำขอ (map จาก legacy)

### Google Ads (REST v26)
| change_type | before → after | read (GAQL) | mutation | read-back | เงื่อนไขเพิ่ม |
|---|---|---|---|---|---|
| `set_campaign_budget` | amount → amount | campaign.campaign_budget, campaign_budget.amount_micros, reference_count | `campaignBudgets:mutate` update amount_micros | amount_micros | ไม่แก้งบร่วม (reference_count>1), ±max_budget_change_pct |
| `pause_keyword` / `enable_keyword` | ENABLED ↔ PAUSED | ad_group_criterion ใน ad group | `adGroupCriteria:mutate` status | status | pause: ต้องเหลือ keyword เปิด ≥1 |
| `set_keyword_bid` | bid → bid | bidding_strategy_type, effective_cpc_bid_micros | `adGroupCriteria` cpc_bid_micros | cpc_bid_micros | ต้อง MANUAL_CPC, ±30% |
| `add_negative_keywords` | existing set → +N คำ | campaign_criterion negative keyword | `campaignCriteria:mutate` create negative | text+match_type มีครบ | เพิ่มเฉพาะที่ยังไม่มี, ≤ max_negatives_per_proposal |
| `pause_ad_group` / `enable_ad_group` | ENABLED ↔ PAUSED | ad_group.status + จำนวนที่เปิดในแคมเปญ | `adGroups:mutate` status | status | ห้ามตัวสุดท้าย |
| `pause_campaign` | ENABLED → PAUSED | campaign.status | `campaigns:mutate` status | status | **เฉพาะ source=guard** และ `guard_auto_apply=true` |

ต้นแบบ: `legacy/n8n/code/build-read-request.js`, `check-current-value.js`, `result-applied.js`

### Meta (Graph v24.0)
| change_type | before → after | read | mutation (POST /{id}) | เงื่อนไข |
|---|---|---|---|---|
| `meta_set_adset_budget` | daily_budget | `/{adset}?fields=id,account_id,name,status,daily_budget` | `{daily_budget: round(new × offset)}` | ต้องมี daily budget, account ตรง, ±meta_budget_step_pct |
| `meta_set_campaign_budget` | daily_budget (CBO) | `/{campaign}?fields=…` | `{daily_budget}` | เหมือนข้างบน |
| `meta_pause_adset` | ACTIVE → PAUSED | `/{adset}?fields=…,campaign{adsets{status}}` | `{status:"PAUSED"}` | ad set ที่ ACTIVE ในแคมเปญ ≥2 |

body whitelist: มีได้ key เดียว `daily_budget` หรือ `status=PAUSED` เท่านั้น · ต้นแบบ `meta-check-current-value.js`

### TikTok (Business API v1.3)
| change_type | path | body (whitelist ตายตัว) | เงื่อนไข |
|---|---|---|---|
| `tiktok_set_adgroup_budget` | `adgroup/update/` | `{advertiser_id, adgroup_id, budget}` | BUDGET_MODE_DAY, ±min(step,30)% |
| `tiktok_set_campaign_budget` | `campaign/update/` | `{advertiser_id, campaign_id, budget}` | เหมือนข้างบน, ไม่ใช่ Smart+ |
| `tiktok_pause_adgroup` | `adgroup/status/update/` | `{advertiser_id, adgroup_ids:[id], operation_status:"DISABLE"}` | ENABLE ในแคมเปญ ≥2 |

TikTok ตอบ HTTP 200 + `code≠0` เมื่อ error → client ต้องแปลงเป็น error · ไม่มี validate_only → ใช้ readCurrent+compare ก่อนส่งการ์ด (`tiktok-check-live-before-card.js`) · ต้นแบบ `tiktok-check-current-value.js`

## 7. Undo
- auto-apply ที่ applied แล้ว และชนิดย้อนได้ (budget, bid, pause/enable) → สร้าง proposal `source=undo`, `before=after เดิม`, `after=before เดิม`, `undo_of=id` ส่งเป็นการ์ด (ต้องมีคนกด)
- add_negative_keywords ย้อนไม่ได้โดยไม่ remove → **ไม่มี undo** (กฎห้าม remove) แจ้งในการ์ดว่าต้องลบเองใน Google Ads

## 8. Auto-apply (ปิดเป็นค่าเริ่มต้น)
เงื่อนไขครบทุกข้อ: platform=google · change_type ∈ `auto_apply_types` (ค่าเริ่มต้นว่าง — ขัด TOR) · confidence ≥ `confidence_threshold` · Manager verdict=approve · dedupe วันละครั้งต่อ entity · kill switch ปิด · validateOnly ผ่าน
→ `draft → approved (actor=auto)` → execute ตามปกติ → แจ้งแชท + Undo card
