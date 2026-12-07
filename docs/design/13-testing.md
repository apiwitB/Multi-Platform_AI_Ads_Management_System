# 13 — Testing Strategy

เครื่องมือ: **vitest** (unit/integration), **testcontainers** (Postgres 17 + Redis 7), **msw** (mock HTTP ของแพลตฟอร์ม/SmartBoss/OpenAI), **Playwright** (web smoke) · CI: lint → typecheck → depcruise → unit → integration → build

## 1. Unit (pure, เร็ว, ครอบคลุมสูงสุด)
| พื้นที่ | กรณีสำคัญ | Fixture |
|---|---|---|
| `rules/windows`, `isCycleDue` | ข้ามเดือน/ปี, force, ไม่เคยรัน | |
| `checkSources` | GA4 error, GSC ยังไม่ถึง D-3, GTM ไม่มี version | |
| Google candidates | brand protected, มี conv protected, ตัวสุดท้ายใน ad group → blocked, max pauses, negatives ≤10, bid groups, median CPC | `legacy/tests/mock/gads.js`, `scenarios*.json` |
| Meta/TikTok candidates | learning, อายุน้อย, แก้ในช่วง, ตัวสุดท้าย, good/bad/CPA vs ROAS, Smart+, TikTok `code≠0` | mock จาก `legacy/tests/` |
| `validate*Proposals` | candidate_id ไม่มีจริง, ซ้ำ entity_key, รอบแก้ไขรับเฉพาะงบ | |
| `compare` (stale) | ค่าไม่ตรง ±0.01, งบร่วม, ไม่ใช่ MANUAL_CPC, เกินเพดาน, keyword หาย, negatives มีครบแล้ว | `legacy/n8n/code/*check-current-value.js` เป็น oracle |
| `policy.assertAllowed` | remove/DELETE ถูกปฏิเสธ, collection นอก whitelist, Meta body 2 keys, TikTok path แปลก, >30% | |
| `guardDecide` | ครบงบ, คาดเกิน 103%, งบร่วม, ใช้เร็ว >50% หลัง 10:00, ไม่เพิ่มงบเด็ดขาด | |
| HMAC verify | ลายเซ็นถูก/ผิด, ts เก่า 301 วิ, body แก้ 1 byte, header หาย | `legacy/postman/` |
| Money | micros, offset 100, ปัดเศษ | |
| State machine | ทุกคู่ from→to ในตาราง 02 §1 (อนุญาต/ไม่อนุญาต) | |
| AI runStage | schema fail → retry → ทิ้ง, budget เกิน | mock OpenAI |

## 2. Integration (testcontainers)
- `transition()` + concurrency: 2 claim พร้อมกัน → ได้ 1 (claim_409 เดิม)
- Webhook end-to-end ใน api: ลายเซ็นถูก → approved → enqueue; ซ้ำ → duplicate; ปลอม → 401 (`forged`); หลังหมดอายุ → ignored (`old`)
- Execute กับ msw: applied, stale (`approve_stale`), failed 4xx, timeout → read-back ตัดสิน, kill switch ก่อน/หลัง claim, demo guard
- Crash recovery: `executing` + `mutation_sent_at` → reconcile read-back
- Outbox: 5xx retry, 4xx dead, ลำดับ create ก่อน update
- RLS: org A อ่านของ org B ไม่ได้
- Audit append-only: UPDATE ถูกปฏิเสธ

## 3. Contract
- Platform clients: replay fixture จริงที่บันทึกจาก test account / sandbox (`__fixtures__`) — ตรวจ parse + normalize
- SmartBoss: test ต่อ `tools/mock-smartboss` ตามสัญญา 07; เมื่อสัญญาจริงตกลงแล้ว ทำ OpenAPI → ตรวจ schema request/response

## 4. Scenarios (port จาก `legacy/tests/results/raw/`)
| Scenario | คาดหวัง |
|---|---|
| `human` | วิเคราะห์ → การ์ด pending |
| `approve` | approved → applied, การ์ด update, ข้อความแชท |
| `approve_edit` | ค่าแก้ในเพดาน → ใช้ค่าใหม่ |
| `approve_stale` | ค่าจริงเปลี่ยน → stale, ไม่ mutate |
| `claim_409` | ตัดสินซ้ำ → ไม่ execute ซ้ำ |
| `forged` | ลายเซ็นผิด → 401 ไม่มีอะไรเปลี่ยน |
| `old` | timestamp เก่า → 401 |
| `reject` | rejected + เหตุผลเก็บไว้ |
| `nodata` | ข้อมูลไม่พอ → run skipped |
| `auto` | (เมื่อเปิด) auto apply + undo card |
| `revise` | Manager ตีกลับ 1 ครั้ง → ผ่าน |
| `ping` | 200 |

## 5. Definition of Done (ระบบรวม)
1. ได้ proposal ≥ 1 จาก Google **test account**
2. การ์ดเข้าแชท SmartBoss (หรือ mock ในช่วงรอสัญญา)
3. อนุมัติ → ค่าเปลี่ยนจริงในแพลตฟอร์ม (read-back ยืนยัน) + บอทตอบผล
4. ปฏิเสธ / หมดอายุ → ไม่มีอะไรเปลี่ยน (`platform_calls` ไม่มี mutate)
5. พิมพ์ "สรุปยอดเมื่อวาน" → ได้ตัวเลขจริงจาก DB
6. Kill switch เปิด → อนุมัติแล้วไม่ยิง
