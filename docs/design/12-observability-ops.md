# 12 — Observability & Operations

## 1. Logging
- pino JSON → stdout (Docker เก็บ / ส่งต่อทีหลัง) · `LOG_LEVEL`
- ทุก log มี `org_id`, `job`, `job_id`, `run_id`, `proposal_id`, `platform` ถ้ามี (AsyncLocalStorage)
- Redaction ตาม 11 §2
- ข้อความสำคัญมีชื่อคงที่ (`event`): `proposal.transition`, `transition_refused`, `execute.blocked_kill_switch`, `webhook.bad_signature`, `outbox.dead`, `ai.schema_failed`, `sync.sources_missing`

## 2. Health
- `GET /health` = process ยังอยู่ · `GET /ready` = DB + Redis ตอบ + migrations ล่าสุด
- Worker: heartbeat key ใน Redis ทุก 30 วิ; api `/ready` รายงานว่า worker ยังมีชีวิต
- หน้า Connections แสดง heartbeat SmartBoss + webhook ล่าสุด

## 3. Alerting (แทน workflow D — Error notifier)
ส่งข้อความเข้ากลุ่ม SmartBoss (ผ่าน outbox; ถ้า SmartBoss ล่มเอง → log `critical` + อีเมล/LINE ทีหลัง)
| เหตุ | ระดับ |
|---|---|
| execute failed / UNVERIFIED | สูง ทันที |
| kill switch เปิด/ปิด | ทันที |
| sync ล้ม 2 วันติด / sources missing | วันละครั้ง |
| outbox dead | ทันที |
| webhook signature ผิด > 5 ครั้ง/ชม. | ทันที |
| งบ AI เกิน 80% / 100% | วันละครั้ง |
| credential test ล้ม / token ใกล้หมดอายุ | วันละครั้ง |
| worker heartbeat หาย > 2 นาที | (ต้องมี watchdog นอก worker — systemd/Docker healthcheck restart) |

## 4. Dashboards ภายใน
- Bull Board ที่ `/admin/queues` (admin, ผ่าน api) — ดูคิว/retry/dead
- หน้า runs/audit/AI cost ใน web (09)

## 5. Deployment (ยังไม่ตัดสินใจ — รองรับทั้งสอง)
| | A: เครื่อง Windows บริษัท | B: VM เดียวกับ SmartBoss |
|---|---|---|
| Runtime | Docker Desktop + `docker compose` (postgres, redis, api, worker, web) | systemd units (api, worker, web) + Postgres/Redis ของ VM หรือ compose |
| Ingress | Cloudflare Tunnel (เดิม) ingress rule: `path: ^/webhooks/` → api:4000, อื่นๆ `http_status:404` | Caddy: `handle /webhooks/* { reverse_proxy 127.0.0.1:4000 }`, อื่นๆ respond 404 |
| Admin | localhost / LAN | SSH tunnel / Cloudflare Access / VPN |
| ข้อดี | ใช้ของที่มี, แยกจาก SmartBoss | ใกล้ SmartBoss, uptime ดีกว่า, ทีมคุ้น |
| ข้อเสีย | เครื่องดับ/อัปเดต Windows = ระบบหยุด | แชร์ทรัพยากรกับ SmartBoss |

Dockerfile ต่อ app (multi-stage, `pnpm deploy --filter`), image tag = git sha, migrations รันเป็น step แยก (`pnpm db:migrate`) ก่อน start

## 6. Backup & Restore
- `pg_dump` รายวัน 02:00 เก็บ 14 วัน + รายสัปดาห์ 8 สัปดาห์, เข้ารหัส, เก็บนอกเครื่อง
- ทดสอบ restore เดือนละครั้ง
- Redis ไม่ต้อง backup (กู้จาก DB ด้วย reconcile + scheduler sync)

## 7. Runbooks (`docs/runbooks/` ตอนลงมือ)
1. **หยุดฉุกเฉิน:** เปิด kill switch บนเว็บ (หรือ `GLOBAL_KILL_SWITCH=true` + restart worker) → ตรวจ `executing` ค้าง
2. **ย้อนการเปลี่ยนแปลง:** ดู proposal → สร้าง undo proposal / แก้เองในแพลตฟอร์ม → บันทึกใน audit (อ้าง `legacy/docs/rollback-runbook.md`)
3. **หมุน token:** อัปเดตใน Connections → ทดสอบ → ดู sync ถัดไป
4. **SmartBoss ล่ม:** outbox สะสม ไม่มีอะไรหาย; reconcile จะไล่ตามเมื่อกลับมา
5. **Webhook หาย:** reconcile `GET /cards/:id` ทุก 5 นาที
6. **กู้ DB:** restore → worker เริ่ม → reconcile
