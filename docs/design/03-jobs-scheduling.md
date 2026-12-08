# 03 — Jobs & Scheduling (BullMQ บน Redis)

## 1. หลักการ
- Scheduler = BullMQ **Job Schedulers** (`upsertJobScheduler`) ต่อ org/บัญชี, timezone `Asia/Bangkok`; ตอน worker เริ่มจะ sync schedulers จาก DB (เพิ่ม/ลบบัญชีแล้วตารางเปลี่ยนตาม)
- งานที่ต่อกันใช้ **BullMQ Flow** (parent รอ children) เช่น sync ทุกแหล่ง → kpi → analyze
- กันรันซ้อน: jobId แบบ deterministic + `pg_try_advisory_lock` ต่อ (ad_account, job kind)
- ทุก job เขียนผลลง DB (`sync_runs`, `analysis_runs`, …) — BullMQ เก็บประวัติแค่ 7 วัน
- ทุก job มี correlation id (`job_id`, `run_id`, `proposal_id`) ใน log

## 2. ตาราง jobs
| Queue | Job | Trigger | jobId | Retry | Concurrency | ทำอะไร |
|---|---|---|---|---|---|---|
| `sync` | `sync.google` | 06:00 ต่อบัญชี | `sync:google:<acct>:<date>` | 3, exp 1m | 2 | cycle check → GA4/GSC/GTM/recent changes/month spend → **check-sources** (ขาด = analysis_run skipped `sources_missing` + แจ้งแชท) → campaigns/ad groups/keywords/search terms/metrics 30 วัน → upsert |
| `sync` | `sync.meta` | 06:00 | `sync:meta:<acct>:<date>` | 3 | 2 | campaigns, ad sets (learning_stage_info, daily_budget), insights 30 วัน รายวัน |
| `sync` | `sync.tiktok` | 06:00 | `sync:tiktok:<acct>:<date>` | 3 | 2 | campaigns, ad groups, report 30 วัน (`code≠0` = error ทั้งรอบ) |
| `kpi` | `kpi.compute` | child ของ sync | `kpi:<acct>:<date>` | 1 | 4 | KPI ต่อ entity ช่วง D-9..D-3 vs D-16..D-10, cross-check, findings → `kpi_snapshots` (ทุกวัน เพื่อ dashboard) |
| `analyze` | `analyze.<platform>` | หลัง kpi เมื่อ **cycle due** (`cycle_state` + cycle_days) หรือ `force` | `analyze:<platform>:<acct>:<date>` | 0 | 1 | ดู 05 · บันทึก `cycle_state` หลังอ่านแหล่งครบเท่านั้น |
| `execute` | `execute.proposal` | webhook approve / auto / reconcile | `exec:<proposal_id>` | **0** | 1 ต่อบัญชี | ดู 02 §4 |
| `guard` | `guard.google` | ทุกชั่วโมง :05 | `guard:<acct>:<date-hour>` | 1 | 2 | spend เดือนนี้/วันนี้, budgets, คำค้นวันนี้ → `guardDecide` → alert / การ์ดลดงบ (ไม่ใช้ validateOnly เพราะเป็น mutate; auto pause ยังไม่สร้าง) · `guard_alerts` วันละครั้งต่อ kind |
| `outbox` | `outbox.drain` | repeat ทุก 5 วิ | (single) | ภายใน: backoff 10s→1h จน 24 ชม. แล้ว `dead` + แจ้ง | 1 | ส่ง card.create/update, message, typing ไป SmartBoss ตามลำดับต่อ proposal |
| `reconcile` | `reconcile.run` | ตอน worker เริ่ม + ทุก 5 นาที | `reconcile:<5min-slot>` | 0 | 1 | ดู 00 §6.3 |
| `heartbeat` | `heartbeat.send` | ทุก 5 นาที | | 0 | 1 | `POST /heartbeat` + บันทึกสถานะการเชื่อมต่อ |
| `measure` | `measure.run` | 07:00 | `measure:<date>` | 2 | 1 | proposal `applied` ที่ครบ 7/14 วัน → ดึงตัวเลขแคมเปญรายวันจาก Google เอง (การวิเคราะห์ sync แค่ทุกรอบ) → `daily_metrics` → `measurements` + สรุปในแชท |
| `chat` | `chat.reply` | webhook `bot.message` | `chat:<message_id>` | 1 | 2 | typing → Chat AI (tools อ่าน DB) → ตอบ / สร้าง proposal (ผ่าน validate เดียวกับ AI pipeline) |
| `maintenance` | `cleanup` | 03:00 | | 1 | 1 | retention ตาม 01 §9, หมดอายุ sessions |

## 3. ช่วงเวลาวิเคราะห์
- `today` = วันนี้ตามเวลาไทย · ช่วงวิเคราะห์ **D-9..D-3** (เผื่อ conversion มาช้า) · เทียบ **D-16..D-10**
- `cycle due` = ไม่เคยรัน หรือ `today - last_cycle_date ≥ cycle_days(platform)` หรือ force
- force มาจาก: หน้าเว็บ (operator+) หรือแชท ("วิเคราะห์ตอนนี้") → บันทึก `forced_by`

## 4. Flow 06:00 ต่อบัญชี
```
sync.<platform>
  └─ kpi.compute
       └─ analyze.<platform>   (เฉพาะเมื่อ due / force; ไม่ due = analysis_run skipped not_due ไม่ต้องบันทึกก็ได้)
```
แต่ละแพลตฟอร์มแยก flow กัน — Google พังไม่กระทบ Meta

## 5. Rate limits & backoff
| แพลตฟอร์ม | ข้อจำกัด | ทำอย่างไร |
|---|---|---|
| Google Ads | ต่อ Cloud project/ระดับสิทธิ์ (Test/Explorer/Basic) | ใช้ `searchStream`, limiter ต่อ customer 1 req/s, retry `RESOURCE_EXHAUSTED` ด้วย retryDelay |
| Meta | BUC rate limit header `x-business-use-case-usage` | อ่าน header, ถ้า >80% หน่วงรอบถัดไป, error 17/613 = backoff |
| TikTok | QPS ต่อ app/advertiser | limiter 5 req/s, code 40100 = backoff |
| OpenAI | TPM/RPM | retry 429 ด้วย SDK + งบ AI ต่อวัน (หยุด analyze ถ้าเกิน) |

## 6. การปิด/หยุด
- **Kill switch** ไม่หยุด sync/analyze/การ์ด (ยังวิเคราะห์ได้) แต่หยุดทุก execute และ auto
- `ad_accounts.enabled=false` → ไม่สร้าง scheduler ของบัญชีนั้น
- `enable_<platform>=false` → ไม่สร้าง scheduler ของแพลตฟอร์มนั้น
- Graceful shutdown: worker รอ job ที่กำลังทำ (execute) เสร็จก่อนปิด สูงสุด 60 วิ
