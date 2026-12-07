# 14 — Roadmap & Open Questions

## Milestones
| # | ขอบเขต | ผลที่เห็นได้ | ต้องมีก่อน |
|---|---|---|---|
| **M0** ✅ | Setup repo + design docs (รอบนี้) | โครง monorepo, docs/design, legacy จัดที่ | — |
| **M1** | `pnpm install`, config (Zod), db schema หลัก (orgs, users, ad_accounts, credentials, settings, proposals, events, audit, outbox, webhook_events) + migrations, api skeleton + auth, worker skeleton + heartbeat, mock-smartboss, หน้า Connections + ปุ่มทดสอบ | login ได้, เห็นสถานะการเชื่อมต่อ, heartbeat เข้า mock | SmartBoss token (หรือ mock) |
| **M2** | Execute Google + webhook HMAC + claim + reconcile + kill switch + audit + outbox การ์ด | สร้าง proposal มือ (seed) → การ์ด → อนุมัติ → test account เปลี่ยนจริง | Google test account + OAuth |
| **M3** | sync-google → kpi → analyze-google (rules + AI 4 stage) → การ์ด · Dashboard + Proposals + Runs | DoD ข้อ 1–4 | OpenAI key + ยืนยันโมเดล, GA4/GSC/GTM SA |
| **M4** | budget-guard, chat (DoD ข้อ 5), measure 7/14 | | |
| **M5** | Meta (sync/analyze/execute) → TikTok (Sandbox) | | token Meta/TikTok |
| **M6** | Audit, AI cost, Settings UI ครบ, ผู้ใช้, deploy จริง + backup + runbooks | | ตัดสินที่รัน |

ทุก milestone: test ตาม 13 + อัปเดต design ถ้าเปลี่ยน

## เรื่องค้าง (ต้องได้คำตอบ)
### การตัดสินใจ
- [ ] **พี่ภีมอนุมัติเลิก n8n หรือยัง** (CLAUDE.md เดิมตัดสินรวมใน n8n เมื่อ 20 พ.ย.) — ก่อนลงแรง M1+
- [ ] รันที่ไหน: Windows บริษัท vs VM SmartBoss (12 §5) และใครเข้าหน้าแอดมินได้
- [ ] auto-apply ขัด TOR — ผู้บริหารรับไหม (ค่าเริ่มต้นปิด)
- [ ] การ์ดสูงสุดต่อวัน (`max_cards_per_day`)
- [ ] เดโมรายงานยังไงเมื่อ test account ไม่มีตัวเลข (mock data จาก `legacy/tests/mock` หรือขอสิทธิ์อ่านบัญชีจริงแบบ read-only)

### SmartBoss
- [ ] ตกลงสัญญาใหม่ (07 §7): `/cards`, `GET /cards/:id`, `X-Smartboss-Event-Id`, editable_fields
- [ ] endpoint ingest/report เดิมเก็บหรือทิ้ง
- [ ] Rule Engine/KPI ของ SmartBoss ขอโค้ดหรือสเปก
- [ ] แดชบอร์ดโฆษณาใน SmartBoss ยังต้องมีไหม

### Credentials (ยังไม่มีสักตัว)
- [ ] SmartBoss: token `sbads_…`, Base URL, webhook secret
- [ ] Google Ads: Cloud project + OAuth client, **test account** + customer_id, access level
- [ ] Meta: System User token + ad account id
- [ ] TikTok: แอป + Sandbox token + advertiser id
- [ ] OpenAI key + ยืนยันโมเดล · Service Account GA4/GSC/GTM

### เทคนิคที่ต้องทดสอบ
- [ ] TikTok `adgroup/update/` ส่งแค่ budget แล้ว field อื่นไม่ถูกล้าง · `modify_time` เป็น UTC
- [ ] TikTok `tiktok_value_metric=total_complete_payment_rate` เป็นมูลค่าหรืออัตรา
- [ ] Meta field expansion `campaign{adsets{status}}` · `meta_currency_offset`=100
- [ ] Google: developer token ไม่ต้องใช้จริงกับ v26 (ตาม skill)
- [ ] กฎ budget Google แบบ candidate ให้ผลใกล้ v6
