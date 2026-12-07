# 00 — Architecture Overview

> สถานะ: ร่างแรก 7 ธ.ค. 2569 · ที่มา: `docs/handover-2026-12-07.md` · ADR ที่เกี่ยว: 0001–0005

## 1. เป้าหมายระบบ
ระบบ AI ดูแลโฆษณา Google Ads / Meta / TikTok ที่
1. ดึงข้อมูลโฆษณา (+ GA4, Search Console, GTM) มาเก็บใน DB ของตัวเองทุกวัน
2. คิด KPI และคัดรายการด้วย **กฎตายตัวในโค้ด** แล้วให้ AI เลือก/อธิบาย/ตรวจ
3. ส่ง **การ์ดขออนุมัติ** ไปที่กลุ่มแชท "🤖 Ads Agent" ใน SmartBoss
4. เมื่อคนกดอนุมัติ → claim → อ่านค่าจริง → เทียบ before → แก้โฆษณา → อ่านกลับ → รายงาน
5. เฝ้างบรายชั่วโมง (Budget Guard), วัดผลวันที่ 7/14, ตอบแชท, เก็บ audit ทุกอย่าง

**แบ่งหน้าที่:** แอปนี้ = เจ้าของข้อมูล + ผู้คิด + ผู้ลงมือ · SmartBoss = ช่องให้คนตัดสินใจ (การ์ด, แชท, สมาชิกกลุ่ม)

## 2. Context

```mermaid
flowchart LR
  admin([Admin / ทีมการตลาด]) -- browser ภายใน --> web
  subgraph APP[Multi-Platform AI Ads Management System]
    web[apps/web<br/>Next.js]
    api[apps/api<br/>NestJS Fastify]
    worker[apps/worker<br/>BullMQ]
    pg[(Postgres<br/>source of truth)]
    redis[(Redis<br/>queues/locks)]
    web --> api
    api --> pg
    api --> redis
    worker --> pg
    worker --> redis
  end
  sb[SmartBoss<br/>กลุ่มแชท Ads Agent] -- webhook HMAC --> api
  worker -- cards / messages / heartbeat --> sb
  worker -- read / validate --> gads[Google Ads API v26]
  worker -- read / validate --> meta[Meta Graph v24.0]
  worker -- read --> tt[TikTok Business API v1.3]
  worker -- read only --> gsa[GA4 / GSC / GTM]
  worker -- structured output --> oai[OpenAI]
  worker -. "mutate (เฉพาะ jobs/execute)" .-> gads & meta & tt
```

## 3. Containers และหน้าที่

| Container | หน้าที่ | ห้าม |
|---|---|---|
| `apps/api` | รับ webhook SmartBoss (ตรวจ HMAC, dedupe, enqueue), REST `/api/v1` ให้ web, health | mutate โฆษณา, ทำงานยาวใน request |
| `apps/worker` | ทุก job: sync, kpi, analyze, execute, guard, outbox, reconcile, heartbeat, measure, chat | — (แต่ import `@ads/execute` ได้เฉพาะ `jobs/execute`) |
| `apps/web` | หน้าแอดมิน | แตะ DB/clients ตรง |
| Postgres 17 | ข้อมูลทั้งหมด, state machine, audit | — |
| Redis 7 | คิว BullMQ, rate limit, lock ระยะสั้น | เป็น source of truth (`noeviction`, AOF) |

## 4. Package dependency (บังคับด้วย dependency-cruiser)

```
shared  ←  config  ←  db  ←  clients  ←  engine(ai)  ←  apps/worker
                                    ↖  execute  ←  apps/worker/src/jobs/execute  (เท่านั้น)
engine/rules  → shared, config เท่านั้น (pure)
apps/web → HTTP ไป apps/api เท่านั้น
```

## 5. Trust boundaries
1. **อินเทอร์เน็ต → api:** เปิดเฉพาะ `POST /webhooks/smartboss` (Cloudflare Tunnel path rule หรือ Caddy `handle /webhooks/*`) ทุกอย่างอื่น 127.0.0.1/LAN/VPN
2. **Webhook:** เชื่อถือได้เมื่อ HMAC ผ่าน + timestamp ≤ 5 นาที + dedupe ใหม่เท่านั้น
3. **AI output:** ไม่เชื่อถือ — ผ่าน Zod + validator ที่ตรวจว่าอ้าง `candidate_id` ที่มีจริง, ตัวเลขทั้งหมดดึงจาก candidates
4. **ค่าที่คนแก้ในการ์ด:** ไม่เชื่อถือ — ผ่าน policy (เพดาน %, ชนิด) อีกรอบ
5. **Platform write:** ผ่าน `@ads/execute` + `policy.assertAllowed` เท่านั้น

## 6. วงจรหลัก (sequence)

### 6.1 วิเคราะห์ → การ์ด
```mermaid
sequenceDiagram
  participant S as scheduler
  participant W as worker
  participant P as Platform API
  participant DB as Postgres
  participant AI as OpenAI
  participant SB as SmartBoss
  S->>W: sync:google (06:00)
  W->>P: read campaigns/keywords/search terms/metrics
  W->>DB: upsert + sync_runs
  W->>W: kpi → candidates (rules)
  W->>AI: Analysis → Optimization (เลือก candidate_id)
  W->>W: validateProposals (โค้ด)
  W->>AI: Manager review (ตีกลับได้)
  W->>P: validateOnly
  W->>DB: proposals(draft→pending) + outbox(card.create)
  W->>SB: POST /cards (outbox)
```

### 6.2 อนุมัติ → execute
```mermaid
sequenceDiagram
  participant SB as SmartBoss
  participant A as api
  participant DB as Postgres
  participant Q as execute queue
  participant X as jobs/execute
  participant P as Platform API
  SB->>A: proposal.decided (HMAC)
  A->>DB: webhook_events (dedupe) + transition pending→approved
  A->>Q: add(jobId=proposal_id)
  A-->>SB: 200
  Q->>X: run
  X->>DB: kill switch? → claim approved→executing
  X->>P: read current
  X->>X: compare(before, live) → stale?
  X->>X: policy.assertAllowed(mutation)
  X->>P: mutate
  X->>P: read back
  X->>DB: applied/failed/stale + platform_calls + audit + outbox
```

### 6.3 Reconcile (แทน backlog ของ n8n)
ทุก 5 นาที: (a) `pending` → `GET /cards/:id` ถ้าตัดสินแล้วแต่ webhook หาย → ทำเหมือนได้ webhook (b) `pending` ที่หมดอายุ → `expired` + อัปเดตการ์ด (c) `executing` ค้าง > 10 นาที → read back ตัดสิน (d) `approved` ที่ไม่มี job → enqueue ใหม่

## 7. หลักการออกแบบ
- **Postgres คือความจริงเดียว** — Redis หายได้ ระบบกู้คืนจาก DB (reconcile)
- **ทุก side effect ภายนอกที่ไม่ใช่ mutate โฆษณา ผ่าน outbox** (การ์ด, ข้อความ) → DB commit ก่อนแล้วค่อยส่ง ไม่มีการ์ดผีที่ DB ไม่รู้จัก
- **ลำดับตายตัว ไม่ใช้ agent framework** — AI เป็นฟังก์ชัน input→Zod output
- **Multi-tenant ตั้งแต่วันแรก** (`org_id` + RLS) แม้ตอนนี้มี org เดียว
- **Fail closed** — สงสัย = ไม่ยิง (stale/failed) และแจ้งคน
