# 11 — Security

## 1. กฎเหล็ก → กลไกบังคับ
| # | กฎ | บังคับด้วย |
|---|---|---|
| 1 | ไม่มีการแก้โฆษณาโดยไม่มี proposal `approved` (ยกเว้น auto ที่เปิดไว้) | execute เริ่มจาก claim `approved→executing` เท่านั้น; writer รับ `Proposal` ที่ status=executing |
| 2 | จุดเดียวที่เขียนได้ | `@ads/execute` + ESLint `no-restricted-imports` + dependency-cruiser ใน CI + CODEOWNERS บน `packages/execute/`, `apps/worker/src/jobs/execute/` |
| 3 | ตรวจก่อนยิง (หมดอายุ, claim, idempotent, ผู้กด, ค่าตรง before) | 02 §4 |
| 4 | เพดาน ±30% (Meta/TikTok 20%), ห้าม remove/DELETE, ห้ามแตะ billing/conversion/access, ห้ามตัวสุดท้าย, ห้าม learning/ใหม่/เพิ่งแก้ | `policy.assertAllowed` (whitelist ต่อแพลตฟอร์ม) + candidate rules + compare |
| 5 | AI ตอบตาม schema, ไม่กำหนดตัวเลข | Zod strict + validator candidate_id |
| 6 | ห้ามแต่งตัวเลข | evidence สร้างจากโค้ด |
| 7 | log ทุก action | `audit_log`, `platform_calls`, `proposal_events`, `ai_calls` |
| 8 | secrets ไม่อยู่ในโค้ด/git | `.gitignore`, `.env.example` เท่านั้น, gitleaks ใน CI/pre-commit |
| 9 | demo ใช้ test account เท่านั้น | `APP_MODE=demo` + `is_test` + blocklist customer `896-928-8097` + TikTok allowlist `TIKTOK_TEST_ADVERTISER_IDS` (Sandbox เลิกใช้ 1 ธ.ค. 2569; บัญชีทดสอบเป็น prepaid ยอด 0) |
| 10 | Kill switch | env global + org + account; ตรวจก่อนและหลัง claim; ไม่ cache |

## 2. Secrets
- เฟสแรก: env บนเครื่อง (ไฟล์ `.env` สิทธิ์อ่านเฉพาะ service user)
- Multi-tenant: `platform_credentials.payload_enc` = AES-256-GCM(KEK, JSON) เก็บ iv/tag/key_version · หมุน KEK: เพิ่มเวอร์ชันใหม่ → re-encrypt job → ลบเวอร์ชันเก่า
- API ไม่คืนค่า secret ใดๆ (คืนแค่ `configured: true`, 4 ตัวท้าย)
- Logger redaction paths: `*.token`, `*.access_token`, `authorization`, `access-token`, `*.refresh_token`, `*.secret`, `password`

## 3. Network
- Ingress อินเทอร์เน็ต: `POST /webhooks/smartboss` เท่านั้น (Cloudflare Tunnel ingress rule path หรือ Caddy matcher) — อย่างอื่น 404 ที่ edge
- Admin web/API: bind 127.0.0.1 หรือ LAN, เข้าผ่าน VPN/Cloudflare Access ถ้าต้องจากนอก
- Postgres/Redis bind 127.0.0.1 เท่านั้น, Redis มีรหัส (production)

## 4. Webhook
HMAC-SHA256 + timestamp 5 นาที + timingSafeEqual + dedupe + body limit + rate limit 60 req/นาที (ดู 07 §3)

## 5. Database
- RLS ต่อ `org_id` · role แยก: `ads_app` (RLS), `ads_system` (worker ข้าม org), `ads_migrator` (DDL)
- `audit_log` REVOKE UPDATE/DELETE + trigger raise exception
- Backup เข้ารหัส

## 6. Web
- Session cookie HttpOnly/Secure/SameSite, CSRF, CSP เข้ม, ไม่มี `dangerouslySetInnerHTML` กับข้อความจาก AI/SmartBoss (escape เสมอ)
- argon2id, login rate limit, ไม่มี sign-up สาธารณะ

## 7. AI
- Prompt injection: ข้อมูลจากแพลตฟอร์ม (ชื่อแคมเปญ, search term) และข้อความแชทถือเป็น data — ใส่ในบล็อก JSON, AI ไม่มี tool เขียน, ผลลัพธ์ผ่าน validator ที่อ้างแค่ candidate_id
- Chat tool `propose_change` ผ่าน policy เดียวกัน + ต้องมีคนกดเสมอ

## 8. Supply chain / CI
`pnpm audit`, lockfile บังคับ, Renovate (ทีหลัง), gitleaks, dependency-cruiser, typecheck, test ต้องผ่านก่อน merge
