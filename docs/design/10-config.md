# 10 — Configuration (`packages/config`)

แทน node `Workflow Config` ของ n8n (`legacy/n8n/config-defaults.json`) แบ่ง 3 ชั้น ทุกชั้นเป็น Zod schema; ค่าที่ใช้จริง = `defaults ⊕ org settings ⊕ account overrides`

## 1. ชั้น env (process, ห้ามอยู่ใน DB/git)
ดู `.env.example` · โหลดครั้งเดียวตอนบูต `EnvSchema.parse(process.env)` ไม่ผ่าน = process exit
| key | หมายเหตุ |
|---|---|
| `NODE_ENV`, `APP_MODE` (demo/production), `TZ`, `LOG_LEVEL` | `demo` = ยิงได้เฉพาะบัญชี `is_test` |
| `GLOBAL_KILL_SWITCH` | true = บล็อกการเขียนทุก org (ต้องแก้ env + restart) |
| `DATABASE_URL`, `REDIS_URL`, ports, `API_PUBLIC_BASE_URL`, `WEB_ORIGIN` | |
| `SESSION_SECRET`, `CREDENTIALS_KEK`, `CREDENTIALS_KEK_VERSION` | |
| `SMARTBOSS_*`, `GOOGLE_ADS_*`, `GOOGLE_SA_JSON_PATH`, `META_*`, `TIKTOK_*`, `OPENAI_API_KEY` | เฟสแรกอยู่ใน env; multi-tenant ย้ายไป `platform_credentials` |
| `AI_MODEL_*`, `AI_DAILY_BUDGET_USD` | ค่าเริ่มต้น (org override ได้) |

## 2. ชั้น org settings (DB `settings` scope=org)
| key | default | ช่วง | หมายเหตุ |
|---|---|---|---|
| `kill_switch` | false | | org-level |
| `enable_google_ads` / `enable_meta` / `enable_tiktok` | true / false / false | | |
| `confidence_threshold` | 80 | 50–100 | |
| `max_budget_change_pct` | 30 | 1–30 | เพดานแข็ง 30 ในโค้ด |
| `auto_apply_types` | [] | subset ของ Google types | **ว่าง = ปิด (TOR ห้าม Auto Approve)** |
| `proposal_ttl_hours` | 48 | 1–168 | ใหม่ (เดิมมาจาก SmartBoss settings) |
| `max_cards_per_day` | 20 | | ใหม่ กันสแปม (รอตัดสิน) |
| `min_days` / `min_conversions` | 7 / 15 | | budget eligibility |
| `supported_channel_types` | [SEARCH, PERFORMANCE_MAX, SHOPPING, DISPLAY] | | |
| `kw_min_clicks` / `kw_min_cost` / `st_min_clicks` / `st_min_cost` | 30 / 1000 / 30 / 1000 | | |
| `brand_terms` | ["ซีบรีซ","seabreeze"] | | array แทน CSV |
| `negative_match_type` | EXACT | EXACT/PHRASE/BROAD | |
| `max_negatives_per_proposal` / `kw_max_pauses_per_campaign` | 10 / 2 | | |
| `cycle_days` / `meta_cycle_days` / `tiktok_cycle_days` | 7 | 1–30 | |
| `target_roas` | 4 | | |
| `conversion_diff_max_pct` / `session_ratio_min_pct` | 30 / 70 | | cross-check |
| `enable_ga4` / `enable_search_console` / `enable_gtm` | true | | |
| `enable_budget_guard` / `guard_auto_apply` / `guard_fast_pct` / `guard_cooldown_hours` | true / false / 50 / 24 | | |
| `meta_result_action_types` / `meta_value_action_types` | [purchase, lead, onsite_conversion.messaging_conversation_started_7d] / [purchase] | | |
| `meta_target_cpa` / `meta_min_results` / `meta_min_age_days` / `meta_pause_min_spend` / `meta_budget_step_pct` / `meta_max_cards_per_run` / `meta_manager_max_revisions` / `meta_analysis_min_days` | 0 / 10 / 7 / 1000 / 20 / 5 / 1 / 3 | | |
| `tiktok_result_metric` / `tiktok_value_metric` | conversion / total_complete_payment_rate | | ⚠ value metric ดูเป็น "rate" ต้องตรวจว่าถูกต้อง |
| `tiktok_target_cpa` / `tiktok_min_results` / `tiktok_min_age_days` / `tiktok_learning_conversions` / `tiktok_pause_min_spend` / `tiktok_budget_step_pct` / `tiktok_max_cards_per_run` / `tiktok_manager_max_revisions` / `tiktok_analysis_min_days` | 0 / 10 / 7 / 50 / 1000 / 20 / 5 / 1 / 3 | | |
| `ai_models` | {analysis, optimization, manager, summary, chat} | | override env |
| `ai_daily_budget_usd` | 20 | | |

## 3. ชั้น account overrides (`ad_accounts.overrides` / settings scope=account)
| key | ใช้กับ |
|---|---|
| `customer_id`, `login_customer_id` | Google (ย้ายจาก config เป็น `ad_accounts.external_id`, `login_customer_id`) |
| `monthly_budget` | Google guard / pacing |
| `ga4_property_id`, `search_console_site`, `gtm_account_id`, `gtm_container_id` | Google cross-check |
| `meta_currency_offset` | Meta (default 100) |
| `target_roas`, `meta_target_cpa`, `tiktok_target_cpa` | override ต่อบัญชี |
| `api_version` | `ads_api_version` v26, `meta_api_version` v24.0, `tiktok_api_version` v1.3 — เก็บที่ env เป็นหลัก |

## 4. ตัดทิ้ง
- `trigger_source` (expression เฉพาะ n8n) · `smartboss_base_url` (ย้ายไป env/`smartboss_connections`) · `tiktok_api_base` (env)

## 5. กติกา
- PUT settings: Zod validate → version+1 → `settings_history` → audit → worker อ่านค่าใหม่รอบถัดไป (cache 60 วิ, kill_switch ไม่ cache)
- ค่าเพดานแข็งในโค้ด (ไม่ขึ้นกับ settings): budget/bid ≤ 30%, ห้าม remove, ห้ามแตะ billing/conversion/access
