# 06 — Rules & KPI Engine (`packages/engine/src/rules`)

แทน Rule Engine ที่ SmartBoss เคยคิดให้ผ่าน `GET /report` ทั้งหมดเป็น **pure functions** (input = ข้อมูลจาก DB + settings + `today`, output = ข้อมูล) เพื่อ unit test ด้วย fixture ได้ 100%

## 1. นิยาม KPI
| KPI | สูตร | หมายเหตุ |
|---|---|---|
| CTR % | clicks / impressions × 100 | Meta ใช้ inline_link_clicks |
| CPC | cost / clicks | |
| Conv rate % | conversions / clicks × 100 | |
| CPA | cost / results (null ถ้า results=0) | |
| ROAS | result_value / cost (0 ถ้า cost=0) | |
| days_with_data | จำนวนวันที่ cost > 0 ในช่วง | |
| Δ% | (cur − prev) / prev × 100 | prev=0 → null |
| Pacing | `projected = spent_before_today + Σdaily_budget × days_left` เทียบ `monthly_budget` | under <90%, over >103% |

ปัด: เงิน 2 ตำแหน่ง, อัตรา 1–2 ตำแหน่ง — ฟังก์ชัน `r1`, `r2` ร่วม

## 2. ช่วงเวลา (`windows(today)`)
`from=D-9, to=D-3, prev_from=D-16, prev_to=D-10, yesterday=D-1` ตาม `Asia/Bangkok` (ต้นแบบ `cycle-due.js`)

## 3. ฟังก์ชันที่ต้อง port
| ฟังก์ชันใหม่ | ต้นแบบ legacy | Input | Output |
|---|---|---|---|
| `isCycleDue(lastCycle, today, cycleDays, forced)` | `cycle-due.js` | | bool + windows |
| `checkSources(sources, cfg, windows)` | `check-sources.js` | ผล fetch GA4/GSC/GTM | `{ready, problems[]}` — ไม่ครบ = เลื่อนรอบ ห้ามส่งข้อมูลครึ่งเดียวให้ AI |
| `computeCampaignKpi(rows, windows)` | node Total Per Campaign / Compute KPI | daily_metrics | KPI ต่อแคมเปญ cur/prev |
| `crossCheck(kpi, ga4, gtm, changes, pacing, cfg)` | `attach-keyword-candidates.js` (`check`) | | `{pass, stop_kind: tag/cooldown, stop_reason, flags[], ga4, budget_pacing}` |
| `budgetEligible(kpi, cfg)` | `attach-keyword-candidates.js` | | `days_with_data ≥ min_days && conversions ≥ min_conversions && cost>0` |
| `buildGoogleKeywordCandidates(kw, terms, gsc, cfg)` | `build-keyword-candidates.js` | | ต่อแคมเปญ: pause_candidates, negative_candidates, bid_candidates, groups, protected, blocked_last_enabled, median_cpc |
| `buildGoogleBudgetCandidates(kpi, crossCheck, budgets, cfg)` | ใหม่ (เดิม AI เสนอเอง) | | `budget-<id>-up/down` ด้วย step = min(max_budget_change_pct, 20) ตาม ROAS เทียบ target |
| `buildMetaCandidates(sets, camps, insights, cfg, windows)` | `meta-build-candidates.js` | | candidates + protected + account_totals |
| `buildTiktokCandidates(groups, camps, report, cfg, windows)` | `tiktok-build-candidates.js` | | candidates + protected + campaigns_kpi + adgroups_kpi |
| `validateGoogleProposals(aiOut, candidates, cfg)` | `split-and-validate-proposals.js` | | proposals (valid/invalid_reason) |
| `validateMetaProposals` / `validateTiktokProposals` | `meta-validate-proposals.js`, `tiktok-validate-proposals.js` | | |
| `attachReview(proposals, review, cfg)` | `attach-meta-review.js`, `attach-tiktok-review.js` | | route approve/revise/reject |
| `guardDecide(spend, budgets, todayTerms, cfg, now)` | `guard-decide.js` | | actions: alert / card / auto (ลดงบเท่านั้น) |
| `compare*` / `check-live-before-card` | `*check-current-value.js`, `tiktok-check-live-before-card.js` | | ใช้ร่วมกับ execute (02) |
| `formatEvidence` | กระจายในหลายไฟล์ | | `[{label,value}]` ภาษาไทย ตัวเลขจากโค้ด |

## 4. กฎคัดรายการ (สรุปจาก legacy)

### Google — keyword / search term (ช่วง D-9..D-3)
- **pause_keyword:** ENABLED, clicks ≥ `kw_min_clicks`(30), cost ≥ `kw_min_cost`(1000), conversions = 0, ไม่ใช่ brand · เรียงตาม cost · ≤ `kw_max_pauses_per_campaign`(2) ต่อแคมเปญ · ต้องเหลือ keyword เปิดใน ad group ≥ 1 (ไม่งั้นเข้า `blocked_last_enabled`)
- **protected:** brand term (`brand_terms`), มี conversion
- **add_negative_keywords:** เฉพาะ SEARCH · search term ที่ยังไม่ added/excluded, clicks ≥ `st_min_clicks`, cost ≥ `st_min_cost`, conv=0, ไม่ใช่ brand, ไม่ซ้ำ keyword ที่มี · ≤ `max_negatives_per_proposal`(10) · match type `negative_match_type`
- **set_keyword_bid:** MANUAL_CPC, ไม่ใช่ brand, กลุ่ม "แพง/ถูก × คุ้ม/ไม่คุ้ม" (CPC เทียบ median บัญชี, ROAS เทียบ `target_roas`): คุ้ม+organic ≤3 → −15% · คุ้ม+ถูก → +15% · ไม่คุ้ม+แพง+มี conv → −20% · top 3 ต่อแคมเปญ
- **cross-check หยุดทั้งแคมเปญ:** conversion Ads vs GA4 ต่าง > `conversion_diff_max_pct`(30%) → `tag` · แคมเปญเพิ่งถูกแก้ในช่วง → `cooldown` · flag: session/click < `session_ratio_min_pct`(70%), GTM publish ในช่วง
- **budget:** `budget_eligible` + pacing: `under_do_not_grow` / `over_do_not_grow` ห้ามเพิ่ม · งบร่วม (reference_count>1) ห้ามแตะ

### Meta / TikTok — ad set / ad group
- **protect:** learning (Meta `learning_stage_info.status=LEARNING`; TikTok proxy: อายุ < 30 วัน และผลลัพธ์ 30 วัน < `tiktok_learning_conversions`), อายุ < `*_min_age_days`, แก้ครั้งใหญ่/modify ในช่วง, Smart+ (TikTok)
- **pause:** spend ≥ `*_pause_min_spend` และ results = 0 และในแคมเปญมีตัวเปิด ≥ 2
- **good:** results ≥ `*_min_results` และ (CPA ≤ target×0.8 หรือ ROAS ≥ target_roas) → budget +step
- **bad:** spend ≥ min_spend, results ≥ 1 และ (CPA > target×1.5 หรือ ROAS < target×0.5) → budget −step
- step = min(`*_budget_step_pct`(20), `max_budget_change_pct`(30)); งบแคมเปญพิจารณาเมื่อไม่มีตัวลูกที่ protected
- จำกัดการ์ด `*_max_cards_per_run`(5)

### TikTok — ที่สร้างแล้ว (`tiktok-candidates.ts`, 11 ธ.ค.)
> Port จาก `legacy/n8n/code/tiktok-build-candidates.js` ทีละบรรทัด · `tiktok-oracle.test.ts` รันไฟล์ legacy จริง (stub n8n globals) กับ fixture ชุดเดียวกันแล้วเทียบ candidates, protected และ KPI ทั้งโหมด CPA และ ROAS · รายละเอียดใน [spec §4](../superpowers/specs/2026-12-11-tiktok-analyze-design.md)
- **เปลี่ยนจาก legacy โดยตั้งใจ** (มี test แยกใน `tiktok-candidates.test.ts`):
  1. Upgraded Smart+ (`upgradedSmartPlus`) ใช้กฎเดียวกับ manual ทั้งระดับ ad group และแคมเปญ (legacy ข้ามทุกตัวที่ `is_smart_performance_campaign = true`)
  2. `budget_auto_adjust_strategy` ไม่ใช่ `UNSET`/ว่าง → protected "TikTok ปรับงบเองอยู่ (…)" (ad group: ไม่เสนออะไรเลยรวม pause; แคมเปญ: ไม่เสนอปรับงบแคมเปญ)
  3. `BUDGET_MODE_DYNAMIC_DAILY_BUDGET` ไม่เสนอปรับงบ (เสนอเฉพาะ `BUDGET_MODE_DAY`) แต่ยังเสนอ pause ได้ · ข้อนี้ legacy ก็ทำแบบนี้อยู่แล้ว เขียน test ไว้กันถอย
  4. เสนอ pause ต้องมี `spend > 0` ด้วย (นอกจาก `spend >= tiktok_pause_min_spend` และผลลัพธ์ 0) · legacy ไม่เช็ก ถ้าตั้ง `tiktok_pause_min_spend = 0` ad group ที่ไม่ได้ใช้เงินเลยจะกลายเป็น candidate หยุด · oracle test ไม่กระทบเพราะ fixture ใช้ min spend มากกว่า 0
- **ไม่เปลี่ยน:** legacy Smart+ (`is_smart_performance_campaign = true` ที่ไม่ใช่ upgraded) ยังห้ามแตะ · ad group ที่ protected ยังนับเป็น "ตัวเปิด" ในแคมเปญตอนเช็ค pause (เหมือน legacy)
- ตัดออกจากฟังก์ชัน pure: cycle gate (`tiktok_cycle_days`) และเช็ค API error ให้ worker ทำ · คืนค่าเสมอ (legacy คืน `[]` เมื่อไม่มี candidate)

### Budget Guard (Google, ทุกชั่วโมง)
> ที่สร้างแล้ว (8 ธ.ค.): `monthly_budget = 0` ถือว่ายังไม่ตั้ง ข้ามบัญชี (ต้นแบบจะแจ้งว่าครบงบ) · ยังไม่มี auto-apply: แจ้งเตือนและการ์ดเท่านั้น · เมื่อครบงบหรือคาดว่าเกิน ยกเลิกข้อเสนอเพิ่มงบที่ `draft`/`pending` ของบัญชีนั้น · ไม่เสนอลดงบที่ระบบนี้แก้สำเร็จภายใน `guard_cooldown_hours` (24) ชม. (ไม่เห็นการแก้ที่ทำใน Google Ads เอง)
- ใช้ครบงบเดือน → alert (+ pause campaigns ถ้า `guard_auto_apply`)
- คาดการณ์ > 103% ของงบเดือน → ลดงบรายวันแต่ละ budget = max(amount × rec/daily, amount × (1−cap)) · งบร่วม = alert อย่างเดียว · **ลดได้ ไม่เคยเพิ่ม**
- หลัง 10:00 ใช้เร็วกว่าแผน > `guard_fast_pct`(50%) → alert + คำค้นที่ใช้เงินมากสุดวันนี้

## 5. Findings (แสดงบน dashboard)
นอกจาก candidates แต่ละ KPI snapshot มี `findings[]` = `{rule_id, severity: info/warn/critical, message, metric, value, threshold}` เช่น `cpa_up_30pct`, `zero_conv_spend`, `tag_mismatch`, `pacing_over` — ตั้งชื่อ rule_id ให้คงที่เพื่อเทียบกับ Rule Engine ของ SmartBoss ภายหลัง

## 6. เรื่องค้าง
- ขอโค้ด/สเปก Rule Engine ของ SmartBoss เพื่อให้ตัวเลขตรงกับแดชบอร์ดเดิม (`rule_findings`, `*_status`, benchmarks)
- ยืนยันว่ากฎ budget Google แบบ candidate (ใหม่) ให้ผลใกล้เคียง v6
