# 14 — Roadmap & Open Questions

## Milestones
| # | ขอบเขต | ผลที่เห็นได้ | ต้องมีก่อน |
|---|---|---|---|
| **M0** ✅ | Setup repo + design docs (รอบนี้) | โครง monorepo, docs/design, legacy จัดที่ | — |
| **M1** | `pnpm install`, config (Zod), db schema หลัก (orgs, users, ad_accounts, credentials, settings, proposals, events, audit, outbox, webhook_events) + migrations, api skeleton + auth, worker skeleton + heartbeat, mock-smartboss, หน้า Connections + ปุ่มทดสอบ | login ได้, เห็นสถานะการเชื่อมต่อ, heartbeat เข้า mock | SmartBoss token (หรือ mock) |
| **M2** | Execute Google + webhook HMAC + claim + reconcile + kill switch + audit + outbox การ์ด | สร้าง proposal มือ (seed) → การ์ด → อนุมัติ → test account เปลี่ยนจริง | Google test account + OAuth |
| **M3** | sync-google → kpi → analyze-google (rules + AI 4 stage) → การ์ด · Dashboard + Proposals + Runs | DoD ข้อ 1–4 | OpenAI key + ยืนยันโมเดล, GA4/GSC/GTM SA |
| **M4** | budget-guard, chat (DoD ข้อ 5), measure 7/14 | | |
| **M5** | Meta (sync/analyze/execute) → TikTok (บัญชีทดสอบ prepaid ยอด 0) | TikTok sync + analyze (ไม่สร้าง proposal) ผ่านบน mock 11 ธ.ค. 2569 (04 §6.1) · execute TikTok ยังไม่ทำ | token Meta/TikTok |
| **M6** | Audit, AI cost, Settings UI ครบ, ผู้ใช้, deploy จริง + backup + runbooks | | ตัดสินที่รัน |

ทุก milestone: test ตาม 13 + อัปเดต design ถ้าเปลี่ยน

## เรื่องค้าง (ต้องได้คำตอบ)
### การตัดสินใจ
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
- [ ] TikTok: แอปที่ผ่านรีวิว (App ID/Secret) + ad account ทดสอบบน production (prepaid ยอด 0) + long-term token ผ่าน OAuth + advertiser id — Sandbox เลิกใช้แล้ว 1 ธ.ค. 2569
- [ ] TikTok: บัญชียอด 0 สร้าง/แก้แคมเปญผ่าน API ได้ไหม (อ่าน/แก้งบน่าจะได้ ยังไม่ยืนยัน)
- [ ] OpenAI key + ยืนยันโมเดล · Service Account GA4/GSC/GTM

### เทคนิคที่ต้องทดสอบ
- [x] TikTok `modify_time` เป็น UTC — ใช่ (UTC+0 ตามเอกสาร Smart+, 04 §6.1)
- [ ] TikTok `adgroup/update/` ส่งแค่ budget แล้ว field อื่นไม่ถูกล้าง (Smart+ ใช้ `smart_plus/adgroup/budget/update/` แทน จึงสำคัญน้อยลง)
- [ ] TikTok `report/integrated/get/` ให้ข้อมูลรายวันระดับ ad group ของแคมเปญ Upgraded Smart+ ได้ไหม (report ของ Smart+ มีแค่ระดับ creative) — โค้ดสมมติว่าได้ (ผ่านบน mock เท่านั้น) ต้องยืนยันกับบัญชีจริง
- [ ] TikTok ค่า `secondary_status` ของ ad group (หน้า Enumeration) และมีสัญญาณ learning ไหม
- [ ] ตัดสิน: ปรับงบแคมเปญที่เป็น `BUDGET_MODE_DYNAMIC_DAILY_BUDGET` ได้ไหม (ใช้ได้ถึง 125%/วัน)
- [ ] TikTok `tiktok_value_metric=total_complete_payment_rate` เป็นมูลค่าหรืออัตรา
- [ ] TikTok report แบ่งวันตาม timezone ของ advertiser แต่ช่วงวิเคราะห์ของเราเป็นวันของ Bangkok · ถ้าบัญชีไม่ได้ตั้งเป็น Asia/Bangkok วันจะเหลื่อมกัน · พิจารณาเก็บ `ad_accounts.timezone` แล้วคิดช่วงตามนั้น (04 §6.1)
- [ ] Meta field expansion `campaign{adsets{status}}` · `meta_currency_offset`=100
- [ ] Google: developer token ไม่ต้องใช้จริงกับ v26 (ตาม skill)
- [ ] กฎ budget Google แบบ candidate ให้ผลใกล้ v6
