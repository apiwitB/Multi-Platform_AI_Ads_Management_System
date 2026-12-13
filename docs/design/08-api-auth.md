# 08 — REST API & Auth (`apps/api`)

## 1. โครง NestJS
```
src/
  main.ts                 Fastify adapter, rawBody เฉพาะ /webhooks/*, helmet, CORS = WEB_ORIGIN
  modules/
    webhooks/             SmartBossWebhookController + HmacGuard + DedupeService
    auth/                 login/logout/me, SessionGuard, RolesGuard, CsrfGuard
    dashboard/ accounts/ campaigns/ metrics/
    proposals/ runs/ connections/ settings/ kill-switch/ audit/ ai-usage/ users/
    health/
  common/                 OrgContext interceptor (SET LOCAL app.org_id), Zod validation pipe, error filter → {error:{code,message}}
```
DTO/validation ใช้ Zod schema จาก `@ads/config`/`@ads/shared` (ไม่ใช้ class-validator) · OpenAPI สร้างจาก Zod (`@asteasolutions/zod-to-openapi`) เผยแพร่ `/api/docs` (admin เท่านั้น)

## 2. Auth
- Email + password (argon2id) → session id สุ่ม 32B ใน cookie `sid` (HttpOnly, Secure, SameSite=Lax), DB เก็บ hash
- Idle timeout 8 ชม., absolute 7 วัน, logout ลบ session
- CSRF: double-submit token (`x-csrf-token`) สำหรับ method ที่ไม่ใช่ GET
- Login rate limit: 5 ครั้ง/15 นาที ต่อ IP+email (Redis)
- สร้าง owner คนแรกผ่าน CLI `pnpm --filter @ads/api seed:owner` (ไม่มีหน้า sign-up)
- อนาคต: SSO กับ SmartBoss (OIDC) — ไม่อยู่ในเฟสแรก

## 3. Roles
| สิทธิ์ | viewer | operator | admin | owner |
|---|---|---|---|---|
| ดู dashboard/proposals/runs/audit/AI cost | ✔ | ✔ | ✔ | ✔ |
| Force run วิเคราะห์, ทดสอบการเชื่อมต่อ | | ✔ | ✔ | ✔ |
| ยกเลิก proposal ที่ pending | | ✔ | ✔ | ✔ |
| แก้ settings, credentials, เปิด/ปิด kill switch | | | ✔ | ✔ |
| จัดการผู้ใช้, ปิด kill switch ระดับ global (env เท่านั้น) | | | | ✔ |

## 4. Endpoints (`/api/v1`)
| Method | Path | Role | คำอธิบาย |
|---|---|---|---|
| POST | `/auth/login` · `/auth/logout` · GET `/auth/me` | — | |
| GET | `/dashboard/summary?from&to&platform` | viewer | spend, results, CPA, ROAS ต่อแพลตฟอร์ม/บัญชี + trend + proposals ค้าง |
| GET | `/accounts` | viewer | บัญชี + สถานะ sync ล่าสุด |
| PATCH | `/accounts/:id` | admin | enabled, is_test, overrides |
| GET | `/campaigns?account&platform&q` | viewer | + KPI ช่วงล่าสุด |
| GET | `/metrics?level&entity&from&to` | viewer | time series |
| GET | `/proposals?status&platform&account&from&to&cursor` | viewer | |
| GET | `/proposals/:id` | viewer | + events, platform_calls, measurements, ai review, `track_record` (ผลรวมเต็ม: total, statuses, applied, measured, improved, neutral, worse, insufficient, confounded, undone, improvedPct, worsePct; เฉพาะ AI proposal; change_type + platform เดียวกัน ไม่รวมตัวเอง ทุกช่วงเวลา) |
| POST | `/proposals/:id/cancel` | operator | pending → cancelled + การ์ด update |
| GET | `/runs?type=sync|analysis&platform&cursor` · `/runs/:id` | viewer | + candidates (พร้อม outcome), funnel, ai_calls (`?include=output` ถึงจะได้ `output`), เหตุผลที่ข้าม |
| GET | `/insights/ai-track-record?platform&days=90` | viewer | ผลงาน AI ต่อ platform × change_type จาก `source='ai'` (ดู 09 §10) |
| GET | `/insights/performance?account_id&level&range=7|30|90&campaign_id&ad_group_id&status&match_type&q&waste=1` | viewer | ข้อมูลโฆษณาตามระดับ `campaign`/`ad_group`/`keyword`/`search_term` + ตัวเลือกตัวกรอง + ผลรวม (ดู 09 §11) |
| POST | `/runs/force` `{account_id}` | operator | enqueue analyze force (เฉพาะ google/tiktok; Meta → 404) |
| GET | `/connections` | viewer | สถานะ credential ต่อแพลตฟอร์ม + SmartBoss heartbeat (ไม่คืนค่า secret) |
| PUT | `/connections/:platform` | admin | บันทึก credential (เข้ารหัส) |
| POST | `/connections/:platform/test` | operator | เรียก `testConnection` ต่อบัญชี |
| GET / PUT | `/settings` · `/settings/accounts/:id` | viewer / admin | Zod validate, version (If-Match) |
| GET | `/settings/history` | admin | |
| GET / POST | `/kill-switch` `{on, reason}` | viewer / admin | org-level; ต้องส่ง `confirm: "STOP"` ตอนเปิด/ปิด |
| GET | `/audit?actor&action&target&from&to&cursor` | viewer | |
| GET | `/ai-usage?from&to&group=day|stage|model` | viewer | |
| GET/POST/PATCH | `/users` | owner | |
| GET | `/health` (liveness) · `/ready` (DB+Redis) | — | ไม่ต้อง auth แต่ไม่ expose ออกอินเทอร์เน็ต |

Pagination: cursor-based (`?cursor=<opaque>&limit≤100`) · วันที่: ISO date ตามเวลาไทย

## 5. Webhook route
`POST /webhooks/smartboss` — ไม่ใช้ session/CSRF, ใช้ HmacGuard (ดู 07 §3) · body limit 256KB · ตอบภายใน 1 วิ

## 6. ไม่มีในเฟสแรก
- ปุ่มอนุมัติบนเว็บ (การตัดสินใจอยู่ที่ SmartBoss เท่านั้น เพื่อมีช่องทางเดียวและ audit เดียว)
- การแก้โฆษณาจากเว็บโดยตรง
