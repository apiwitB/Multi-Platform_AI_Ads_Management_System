# 01 — Data Model (Postgres 17 + Drizzle)

## หลักทั่วไป
- PK = `uuid` (v7, เรียงตามเวลา) ยกเว้นตาราง metrics ที่ใช้ composite key
- ทุกตาราง (ยกเว้น `orgs`) มี `org_id uuid not null` + **RLS**: `USING (org_id = current_setting('app.org_id')::uuid)` — repo ทุกตัวเปิด transaction แล้ว `SET LOCAL app.org_id`; worker ที่วิ่งข้าม org ใช้ role แยก `ads_system` ที่ BYPASSRLS แต่ต้องส่ง org_id ตรง ๆ ทุก query
- `created_at`, `updated_at timestamptz default now()`
- **เงิน** = `numeric(14,2)` หน่วยหลักของสกุลเงินบัญชี (บาท) · bid ใช้ `numeric(12,2)` · อัตรา/เปอร์เซ็นต์ `numeric(7,2)`
- id จากแพลตฟอร์มเก็บเป็น `text` (`external_id`) — ห้ามแปลงเป็นตัวเลข (Google id เกิน 2^53)
- enum ใช้ Postgres enum ผ่าน Drizzle `pgEnum`

## Enums
```
platform:          google | meta | tiktok
entity_level:      account | campaign | ad_group | keyword | search_term
proposal_status:   draft | pending | approved | executing | applied | failed | stale | rejected | expired | cancelled
proposal_source:   ai | guard | chat | undo
actor_type:        system | auto | user | smartboss
run_status:        running | skipped | completed | failed
ai_stage:          analysis | optimization | manager | summary | chat
user_role:         owner | admin | operator | viewer
outbox_status:     pending | sending | sent | dead
```

## 1. Tenant & Auth
| ตาราง | คอลัมน์ | หมายเหตุ |
|---|---|---|
| `orgs` | id, name, slug unique, status, timezone default 'Asia/Bangkok' | |
| `users` | id, org_id, email (citext unique), name, role, password_hash (argon2id), disabled_at, last_login_at | ผู้ใช้หน้าเว็บ (ไม่ใช่สมาชิก SmartBoss) |
| `sessions` | id (random 32B, hash เก็บ), user_id, expires_at, ip, user_agent | idle 8 ชม., absolute 7 วัน |

## 2. บัญชีและการเชื่อมต่อ
| ตาราง | คอลัมน์ | หมายเหตุ |
|---|---|---|
| `ad_accounts` | id, org_id, platform, external_id, name, currency, timezone, login_customer_id, **is_test** bool, enabled bool, overrides jsonb (ดู 10-config) | unique(platform, external_id) · demo mode ยิงได้เฉพาะ `is_test=true` |
| `platform_credentials` | id, org_id, platform, kind (oauth_refresh / system_user / access_token / service_account), payload_enc bytea, iv, tag, key_version, scopes text[], expires_at, last_tested_at, last_test_ok, last_error | AES-256-GCM, KEK จาก env |
| `smartboss_connections` | org_id PK, base_url, token_enc, webhook_secret_enc, group_id, last_heartbeat_at, last_heartbeat_ok | |

## 3. ข้อมูลโฆษณา (normalized ข้ามแพลตฟอร์ม)
| ตาราง | คอลัมน์ | หมายเหตุ |
|---|---|---|
| `campaigns` | id, org_id, ad_account_id, platform, external_id, name, status, objective (Meta/TikTok) / channel_type (Google), budget_amount, budget_mode (daily/lifetime/none), budget_ref (Google budget resource), budget_shared bool, bidding_strategy, is_smart (TikTok Smart+/Advantage+), platform_created_at, platform_updated_at, raw jsonb, synced_at | unique(ad_account_id, external_id) |
| `ad_groups` | id, org_id, campaign_id, platform, external_id, name, status, budget_amount, budget_mode, bid_amount, learning_state (LEARNING/…/unknown), learning_info jsonb, last_significant_edit_at, platform_created_at, platform_updated_at, raw jsonb | = Google ad group / Meta ad set / TikTok ad group |
| `keywords` | id, org_id, ad_group_id, external_id (criterion_id), text, match_type, status, cpc_bid, effective_cpc_bid, quality_score, raw | Google เท่านั้น |
| `campaign_negatives` | id, org_id, campaign_id, external_id, text, match_type, created_by_proposal_id | |
| `search_terms` | id, org_id, campaign_id, ad_group_id, term, status (ADDED/EXCLUDED/NONE), range_start, range_end, impressions, clicks, cost, conversions | snapshot ต่อช่วง (ไม่ใช่รายวัน) |
| `daily_metrics` | org_id, ad_account_id, platform, level, entity_id (uuid ของเรา), date, impressions, clicks, cost, conversions, conv_value, results, result_value, reach, frequency, extra jsonb, synced_at | **PK(level, entity_id, date)**, index (ad_account_id, date) · ต่อมา partition รายเดือนถ้าเกิน 10M แถว |
| `web_metrics` | org_id, ad_account_id, source (ga4/gsc), date, dim1 (campaign id/query), dim2 (landing page), sessions, engagement_rate, key_events, impressions, clicks, position | GA4 ตาม campaign + landing; GSC ตาม query |
| `platform_changes` | id, org_id, ad_account_id, platform, entity_level, entity_external_id, changed_at, change_type, source (platform history / ours) | กัน "เพิ่งแก้" (cooldown) |
| `tag_versions` | org_id, gtm_container_id, version_id, published_at | GTM เปลี่ยนในช่วง = flag |

## 4. รอบงาน
| ตาราง | คอลัมน์ |
|---|---|
| `sync_runs` | id, org_id, ad_account_id, platform, kind (daily/guard/backfill), range_start, range_end, status, rows jsonb (นับต่อประเภท), source_checks jsonb (`{ga4:{ok,problem}, gsc:…, gtm:…}`), error, started_at, finished_at |
| `analysis_runs` | id, org_id, ad_account_id, platform, trigger (schedule/force/chat), forced_by, window_from, window_to, prev_from, prev_to, status, skip_reason (not_due/sources_missing/not_enough_data/no_candidates/kill_switch/api_error), candidates_count, proposals_valid, proposals_invalid, dropped_unknown (candidate_id ที่ AI อ้างแต่ไม่มีจริง), cards_created, auto_applied, ai_cost_usd, started_at, finished_at |
| `cycle_state` | org_id, ad_account_id, last_cycle_date — แทน `$getWorkflowStaticData().last_cycle` (บันทึกหลังอ่านแหล่งครบเท่านั้น) |

## 5. วิเคราะห์
| ตาราง | คอลัมน์ |
|---|---|
| `kpi_snapshots` | id, org_id, run_id, level, entity_id, window (current/previous), metrics jsonb (spend, clicks, conv, cpa, roas, ctr, cpc, days_with_data…), cross_check jsonb (ga4 diff, session ratio, gtm, pacing, stop_kind, flags), budget_eligible bool |
| `candidates` | id, org_id, run_id, candidate_key (`pause-<id>`, `budget-<id>-up`, `neg-<campaign>`…), kind, change_type, entity_level, entity_external_id, numbers jsonb (before, proposed, change_pct, metrics), evidence jsonb, why, protected bool, protected_reason, outcome (`not_picked`/`dropped_by_code`/`manager_rejected`/`manager_revise`/`approved`/`proposal`; รอบสุดท้ายชนะ), outcome_reason, ai_reason, ai_confidence, manager_verdict, manager_confidence, manager_why, proposal_id? (เขียนแบบ best-effort ท้ายรัน; run เก่าไม่มี trace) |
| `ai_calls` | id, org_id, run_id, proposal_id?, stage, platform, model, prompt_name, prompt_hash, attempt, input jsonb, output jsonb, schema_ok, error, input_tokens, output_tokens, cached_tokens, cost_usd numeric(10,6), latency_ms, created_at |

## 6. คำขอปรับ (รายละเอียดใน 02)
| ตาราง | คอลัมน์ |
|---|---|
| `proposals` | ดู 02-proposal-lifecycle §2 |
| `proposal_events` | id, org_id, proposal_id, from_status, to_status, actor_type, actor_id, actor_name, note, payload jsonb, at |
| `measurements` | id, org_id, proposal_id, day_offset (7/14), baseline jsonb (7 วันก่อนปรับ), after jsonb (7 วันหลัง), delta jsonb, verdict (improved/neutral/worse/insufficient), measured_at · unique(proposal_id, day_offset) |

Indexes สำคัญ:
- `proposals (org_id, status, expires_at)` — reconcile
- **partial unique** `proposals (org_id, entity_key) WHERE status IN ('draft','pending','approved','executing')` — entity เดียวมีข้อเสนอเปิดได้ใบเดียว
- unique `proposals (org_id, dedupe_key)` — guard/auto วันละครั้ง (`guard-cut-<budget>-<date>`)

## 7. ความปลอดภัย / การปฏิบัติการ
| ตาราง | คอลัมน์ | หมายเหตุ |
|---|---|---|
| `platform_calls` | id, org_id, proposal_id?, run_id?, platform, step (read/validate/mutate/read_back/sync), method, url (ไม่มี token), request jsonb (redacted), response jsonb (ตัดที่ 64KB), http_status, ok, error_code, duration_ms, at | หลักฐานทุกการยิง · **สร้างแล้ว** (migration `0015_overrated_warbound` + RLS `0016_platform_calls_rls`) · helper `recordPlatformCall` ใน `@ads/db` redact token/ตัด response 64KB · บันทึกจาก execute job (read/mutate/read_back) และ analyze/sync (step `sync`: มี `run_id`, response เก็บเฉพาะจำนวนแถว `{rows:n}` ไม่เก็บ payload) |
| `ad_entities` | id, org_id, ad_account_id, platform, level (`campaign`/`ad_group`), external_id, parent_external_id (campaign ของ ad group), name, status (operation_status), budget? (campaign: เฉพาะเมื่อ budget_mode ไม่ใช่ INFINITE · ad group: เฉพาะ DAY/TOTAL), budget_mode, is_smart_plus, synced_at | โครงสร้างแคมเปญ/ad group ที่ sync มา (ตอนนี้เฉพาะ TikTok) เพื่อให้เห็นรายการที่ยังไม่มีค่าใช้จ่าย · UNIQUE(org_id, ad_account_id, level, external_id) · **สร้างแล้ว** (migration `0017_ad_entities` + RLS `0018_ad_entities_rls`) |
| `audit_log` | id, org_id, at, actor_type, actor_id, actor_name, action (proposal.applied, settings.updated, kill_switch.on, credential.updated, login…), target_type, target_id, before jsonb, after jsonb, ip | **append-only**: `REVOKE UPDATE, DELETE` จาก role แอป + trigger กัน |
| `settings` | org_id, scope (org/account), ad_account_id?, values jsonb, version int, updated_by, updated_at | validate ด้วย Zod ก่อนเขียน |
| `settings_history` | id, org_id, scope, ad_account_id, version, values, updated_by, at | |
| `webhook_events` | id, org_id?, source, event_type, dedupe_key unique (event id หรือ sha256(ts+body)), signature_ok, received_at, payload jsonb, processed_at, outcome | |
| `outbox` | id, org_id, kind (card.create/card.update/message/typing/heartbeat), proposal_id?, payload jsonb, status, attempts, next_attempt_at, last_error, created_at, sent_at · index (status, next_attempt_at) | |
| `guard_alerts` | id, org_id, ad_account_id, date, kind (full/fast/cut/shared) · unique(ad_account_id, date, kind) | วันละครั้ง |
| `chat_messages` | id, org_id, smartboss_message_id unique, user_id, user_name, text, reply_text, tool_calls jsonb, proposal_id?, at | |
| `job_runs` (ทางเลือก) | ใช้ BullMQ เก็บประวัติแทนได้; หน้า "ประวัติการรัน" อ่าน `sync_runs`/`analysis_runs` | |

## 8. ER ย่อ
```mermaid
erDiagram
  orgs ||--o{ ad_accounts : has
  ad_accounts ||--o{ campaigns : has
  campaigns ||--o{ ad_groups : has
  ad_groups ||--o{ keywords : has
  campaigns ||--o{ daily_metrics : "level=campaign"
  ad_accounts ||--o{ analysis_runs : has
  analysis_runs ||--o{ candidates : produces
  analysis_runs ||--o{ ai_calls : logs
  analysis_runs ||--o{ proposals : produces
  proposals ||--o{ proposal_events : timeline
  proposals ||--o{ platform_calls : evidence
  proposals ||--o{ measurements : "day 7/14"
  proposals ||--o{ outbox : notifies
```

## 9. Retention
| ข้อมูล | เก็บ |
|---|---|
| daily_metrics, proposals, events, measurements, audit_log | ถาวร |
| keyword_stats, search_term_stats | ค่าล่าสุดเท่านั้น ต่อช่วง `range_days` 7/30/90 (แทนทั้งชุดต่อบัญชี+ช่วงทุกครั้งที่ sync Google; sync ยังดึง campaign daily ย้อน 90 วัน; ไว้ให้หน้า `/insights/performance` ดู กฎไม่ได้อ่านจากตารางนี้) |
| ad_entities | ค่าล่าสุดเท่านั้น (แทนทั้งชุดของบัญชีทุกครั้งที่ sync TikTok) |
| platform_calls.response, ai_calls.input/output | 180 วัน (แล้วเก็บเฉพาะ metadata) |
| webhook_events.payload, outbox ที่ sent | 90 วัน |
| raw jsonb ใน entities | ค่าล่าสุดเท่านั้น |
