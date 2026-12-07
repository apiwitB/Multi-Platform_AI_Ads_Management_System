# 07 — SmartBoss Integration (สัญญาใหม่ — ร่างเพื่อคุยกับทีม SmartBoss)

> สถานะ: **ยังไม่ตกลง** · ระหว่างรอใช้ `tools/mock-smartboss` · สัญญาเดิมอ้างอิง `legacy/docs/smartboss-ads-api.md`, `legacy/docs/smartboss-ads.openapi.yaml`

## 1. แบ่งหน้าที่
| แอปนี้ | SmartBoss |
|---|---|
| ข้อมูลโฆษณา, KPI, proposal + สถานะ, audit, วัดผล, token แพลตฟอร์ม | แสดงการ์ดในกลุ่ม "🤖 Ads Agent", ให้คนกด อนุมัติ/ปฏิเสธ/แก้ตัวเลข, ล็อกการ์ดคนแรกชนะ, ส่งผลกด + ข้อความแชทกลับ, รู้สมาชิกกลุ่ม (สิทธิ์กด) |

## 2. แอป → SmartBoss
Auth: `Authorization: Bearer sbads_…` (ผูก 1 บริษัท) · Base `/api/agent/ads` · ทุก request มี `Idempotency-Key` (= outbox id)

| Method | Path | ใช้ทำ | สถานะ |
|---|---|---|---|
| POST | `/cards` | สร้างการ์ดขออนุมัติ | **ใหม่** (แทน `POST /proposals`) |
| PATCH | `/cards/{external_id}` | อัปเดตสถานะ/ผลลัพธ์ | **ใหม่** (แทน `/result`) |
| GET | `/cards/{external_id}` | reconcile: ถูกตัดสินหรือยัง | **ขอเพิ่ม** |
| POST | `/messages` | ส่งข้อความเข้ากลุ่ม | เดิม |
| POST | `/typing` | แสดงกำลังพิมพ์ | เดิม |
| GET | `/group` | สมาชิกกลุ่ม | เดิม |
| POST | `/heartbeat` | สถานะบอท | เดิม |

### `POST /cards` body
```json
{
  "external_id": "0193b7c2-…",            // proposals.id ของเรา
  "platform": "google",
  "account": { "external_id": "1234567890", "name": "Seabreeze TH" },
  "change_type": "set_campaign_budget",
  "target_label": "แคมเปญ \"Search - Brand\"",
  "before_value": "฿500/วัน",
  "after_value": "฿600/วัน",
  "change_pct": 20,
  "reason": "…",
  "evidence": [{ "label": "ROAS 7 วัน", "value": "5.2 เท่า" }],
  "expected_impact": "…",
  "risk": "…",
  "confidence": 82,
  "is_auto": false,
  "expires_at": "2026-12-09T06:00:00+07:00",
  "editable_fields": { "amount": { "min": 350, "max": 650, "step": 1, "unit": "THB" } },
  "links": { "detail": "https://<admin>/proposals/0193b7c2-…" }
}
```
ตอบ `201 { card_id }` · ซ้ำ external_id = `200` คืนการ์ดเดิม (idempotent)

### `PATCH /cards/{external_id}`
```json
{ "status": "applied|failed|stale|expired|cancelled", "message": "ข้อความผลลัพธ์", "result": { "before": "฿500", "after": "฿600" }, "at": "…" }
```
การ์ดสถานะปลายทางต้องกดไม่ได้อีก

### `GET /cards/{external_id}`
```json
{ "status": "open|decided|expired", "decision": "approve|reject|null", "decided_by": {"id":"u_1","name":"…"}, "decided_at": "…", "edited_values": {"amount": 580}, "reason": "…" }
```

## 3. SmartBoss → แอป (webhook)
`POST {API_PUBLIC_BASE_URL}/webhooks/smartboss`
Headers: `X-Smartboss-Timestamp: <unix sec>`, `X-Smartboss-Signature: sha256=<hex>`, `X-Smartboss-Event-Id: <uuid>` (ขอเพิ่มเพื่อ dedupe)
SmartBoss ส่ง **ครั้งเดียว ไม่ retry** → แอปต้องมี reconcile

| event | data |
|---|---|
| `proposal.decided` | `external_id, decision (approve/reject), decided_by{id,name}, decided_at, edited_values?, reason?` |
| `proposal.approved` / `proposal.rejected` | รองรับชั่วคราว (สัญญาเดิม) map เป็น decided |
| `bot.message` | `message_id, user{id,name}, text, at` |
| `ping` | — |

### การตรวจ (ต้นแบบ `legacy/n8n/code/verify-signature.js`)
1. Fastify `rawBody: true` เฉพาะ route นี้ — **อ่าน raw bytes ก่อน parse**
2. `|now − ts| ≤ SMARTBOSS_WEBHOOK_MAX_SKEW_SEC (300)` ไม่งั้น 401
3. `expected = HMAC_SHA256(secret, ts + "." + rawBody)` เทียบด้วย `crypto.timingSafeEqual` ไม่ตรง 401 + log (`webhook_events.signature_ok=false`)
4. dedupe: `dedupe_key = event_id ?? sha256(ts + body)` insert ใน `webhook_events` (unique) ซ้ำ = 200 `{duplicate:true}`
5. ภายใน transaction: `proposal.decided` → `transition(pending → approved|rejected)` (0 แถว = มาช้า/ซ้ำ/หมดอายุ → 200 `{ignored:true}`) แล้ว enqueue `execute` หลัง commit
6. ตอบ 200 ภายใน < 1 วิ

### ผู้กด
- SmartBoss ตรวจว่าผู้กดอยู่ในกลุ่ม · แอปเก็บ `decided_by` และ (ทางเลือก) ตรวจซ้ำกับ `GET /group` cache 5 นาที

## 4. Outbox
- ทุก call ไป SmartBoss (ยกเว้น heartbeat/typing) เขียนลง `outbox` ใน transaction เดียวกับการเปลี่ยนสถานะ แล้ว `outbox.drain` ส่ง
- ลำดับต่อ proposal: card.create ต้อง sent ก่อน card.update
- card.create สำเร็จ → `transition(draft → pending, smartboss_card_id)`
- 4xx (ยกเว้น 409/429) = dead ทันที + แจ้ง error · 5xx/network = backoff 10s, 30s, 2m, 10m, 1h… จน 24 ชม.

## 5. การกันซ้ำ 2 ชั้น
SmartBoss ล็อกการ์ดคนแรกชนะ + แอป state machine (decision ซ้ำ / หลังหมดอายุ = ไม่ทำอะไร)

## 6. สิ่งที่ไม่ใช้แล้ว
`/accounts`, `/ingest/*`, `/report`, `/search-terms`, `/settings`, `GET /proposals`, `/claim`, `/measurement` · `/summaries` เก็บไว้ถ้าต้องการให้สรุปโชว์ในแชท (ใช้ `/messages` แทนได้)

## 7. คำถามสำหรับทีม SmartBoss
1. ตกลง endpoint `/cards` (POST/PATCH/GET) ไหม หรือปรับ `/proposals` เดิมให้รับ `external_id`
2. เพิ่ม header `X-Smartboss-Event-Id` ได้ไหม
3. `editable_fields` รองรับแบบไหน (ตัวเลขช่องเดียว?)
4. endpoint ingest/report ที่ทำไปแล้วจะเก็บหรือทิ้ง
5. แดชบอร์ดโฆษณาใน SmartBoss ยังต้องมีไหม — ถ้ามี จะอ่านจาก API ของแอปนี้ (กลับทิศ)
6. จำกัดการ์ดต่อวันฝั่งไหน
