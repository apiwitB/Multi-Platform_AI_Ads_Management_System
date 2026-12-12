# 05 — AI Pipeline

## 1. หลักการ
1. **AI ไม่กำหนดตัวเลข** — โค้ด (06) สร้าง `candidates` พร้อมตัวเลขครบ AI ทำได้แค่ (ก) เลือก `candidate_id` (ข) เขียนเหตุผล/ความเสี่ยง/ผลที่คาด (ค) ให้คะแนนความมั่นใจ
2. AI ตอบตาม schema เท่านั้น — ไม่ผ่าน = retry 1 ครั้ง (ส่ง error กลับไปบอก) แล้วทิ้ง + log ห้ามเดา
3. ลำดับตายตัว ไม่ใช้ agent framework / LangGraph; Chat AI ใช้ tool calling แบบจำกัด (อ่านอย่างเดียว + `propose_change`)
4. ทุก call บันทึก `ai_calls` (prompt hash, token, ค่าใช้)

> **เปลี่ยนจาก v6:** schema Optimization ของ Google เดิมให้ AI ส่ง `proposed_amount` ของงบแคมเปญเอง (โค้ดแค่ตรวจเพดาน) → แอปใหม่ให้โค้ดสร้าง budget candidate `budget-<id>-up/down` ด้วย step % แบบเดียวกับ Meta/TikTok แล้ว AI เลือกเท่านั้น (ตรงกฎเหล็กข้อ 5)

## 2. Stages ต่อแพลตฟอร์ม
```
Enough data? (โค้ด) ─no→ analysis_run skipped(not_enough_data)
   │yes
Analysis AI        input: KPI ปัจจุบัน/ก่อนหน้า, cross_check, findings  → output: สรุปสถานการณ์, ปัญหา, โอกาส (ไม่มีข้อเสนอ)
   │
Optimization AI    input: analysis + candidates (+ protected list)        → output: [{candidate_id, reason, evidence_notes, expected_impact, risk}]
   │
validateProposals (โค้ด)  candidate_id ต้องมีจริง, ไม่ซ้ำ entity_key, ไม่อยู่ใน protected, รอบแก้ไขรับเฉพาะงบ (Google)
   │                      → ตัวเลข/evidence เติมจาก candidate · invalid → log ไม่ส่งต่อ
Manager AI         input: ข้อเสนอที่ผ่าน + ประวัติ proposal คล้ายกัน 90 วัน (จาก DB: applied/rejected+เหตุผล+ผลวัด)
   │               → {verdict approve|revise|reject, confidence, scores{data_quality,evidence_support,change_risk,past_similarity}, why, revision_notes}
   ├─revise (≤ manager_max_revisions) → กลับ Optimization พร้อม revision_notes
   ├─reject → log (proposal ไม่เกิด, เก็บใน analysis_run)
   └─approve
Business rules (โค้ด/policy)  เพดาน %, cooldown, learning, shared budget, การ์ดสูงสุดต่อรอบ
   │
Auto? (Google, auto_apply_types, confidence≥threshold) ─yes→ draft→approved(auto) → execute
   │no
Validate กับแพลตฟอร์ม  (Google validateOnly / Meta validate_only / TikTok readCurrent+compare)  ไม่ผ่าน → cancelled
   │
Chat Summary AI   input: proposals ของรอบ → ข้อความสรุปสั้นภาษาไทยสำหรับแชท
   │
proposals draft + outbox card.create (ทีละใบ) + message(summary)
```

## 3. `runStage`
```ts
runStage<T>({
  stage: AiStage, platform: Platform, model: string,
  prompt: { name: string; system: string; user: (input) => string },  // จากไฟล์ .md
  input: unknown, schema: z.ZodType<T>, runId, orgId,
  maxRetries = 1, temperature?, maxOutputTokens?
}): Promise<{ ok: true; data: T } | { ok: false; error: string }>
```
- ใช้ OpenAI SDK Responses API + `zodTextFormat` (structured outputs, strict)
- ก่อนเรียก: เช็คงบ AI ต่อวัน (`AI_DAILY_BUDGET_USD`) เกิน → `{ok:false, error:'AI_BUDGET_EXCEEDED'}` และ run skipped
- ตัด input ให้อยู่ในขนาด (top N ตาม spend: candidates ≤ 40, groups ≤ 30, protected ≤ 30 ตามที่ v6 ทำ)
- บันทึก `ai_calls` ทุก attempt: prompt_hash = sha256(system+user template), tokens, cost (ตารางราคาต่อโมเดลใน config)
- `ai_calls.output` เก็บคำตอบที่ parse แล้ว (schema ไม่ผ่าน = `{raw}` ถ้ามี) ไม่เก็บ prompt · เกิน 64 KB เก็บ `{truncated:true, preview}` (preview 2,000 ตัวอักษรแรก)
- Decision trace: ท้ายรัน pipeline เขียน `candidates.outcome` ต่อ candidate (ดู 01 §4) ทั้ง Google/TikTok · ถ้ารอบ revise ถัดมาไม่เลือกอะไรที่ valid จะคง `approved` ของรอบก่อน · manager ไม่ตอบ/ตอบซ้ำ = `manager_rejected` ("manager ไม่ได้ตอบรายการนี้") · id ที่ไม่มีจริงนับใน `analysis_runs.dropped_unknown`
- หลังได้ผล: Zod parse อีกชั้น (refine: ห้ามมีตัวเลขในเหตุผลที่ไม่อยู่ใน evidence — **ตรวจแบบเตือน** ไม่ทิ้ง ในเฟสแรก)

## 4. Prompts และ Schemas
| Stage | Google | Meta | TikTok | Schema (→ Zod) |
|---|---|---|---|---|
| Analysis | `analysis-agent.md` | `meta-analysis-agent.md` | `tiktok-analysis-agent.md` | `*analysis-json-schema.json` |
| Optimization | `optimization-agent.md` | `meta-optimization-agent.md` | `tiktok-optimization-agent.md` | `*proposal-json-schema.json` (ปรับ Google ให้ใช้ candidate_id) |
| Manager | `manager-agent.md` | `meta-manager-agent.md` | `tiktok-manager-agent.md` | `*review-json-schema.json` |
| Chat Summary | `chat-summary.md` | `meta-chat-summary.md` | `tiktok-chat-summary.md` | text |
| Chat (ใหม่) | ร่วมทุกแพลตฟอร์ม | | | tools schema |

ที่อยู่: ต้นฉบับ `legacy/n8n/prompts/`, `legacy/n8n/schemas/` → ปลายทาง `packages/engine/src/ai/prompts/<platform>/<stage>.md` + `packages/engine/src/ai/schemas/<platform>.ts` · prompt เป็นไฟล์ (ไม่ใช่ DB) เพื่อ review ผ่าน git; hash บันทึกทุก call

## 5. โมเดล (config ต่อ org, รอยืนยัน)
| Stage | ค่าเริ่มต้นตาม TOR | หมายเหตุ |
|---|---|---|
| analysis, optimization | `gpt-6.1-sol` | |
| manager | `gpt-6-astra` | ควรต่างจาก optimization (ตรวจข้ามโมเดล) |
| summary, chat | `gpt-6-luna` | ถูก/เร็ว |
อ้างอิง `legacy/docs/model-switch-openai.md` — ต้องยืนยันชื่อโมเดลและราคาก่อนใช้จริง

## 6. Chat AI (`bot.message`)
- Tools (อ่านอย่างเดียว ผ่าน repo ที่ scope org): `get_account_summary(platform?, date_range)`, `get_campaign_metrics(campaign, range)`, `list_proposals(status?, limit)`, `get_proposal(id)`, `get_run_history(limit)`, `explain_kpi(term)`
- Tool `propose_change(candidate_ref | {change_type, target, amount})` → **ไม่ยิง** สร้าง proposal ผ่าน validate + policy + platform validate เดียวกับ pipeline แล้วส่งการ์ด (ต้องมีคนกดเสมอ แม้ confidence สูง)
- Tool `request_analysis(platform)` → enqueue analyze force
- ระบบห้ามมี tool ที่เรียก `@ads/execute` (lint บังคับ)
- จำกัด: ≤ 6 tool calls ต่อข้อความ, timeout 60 วิ, ตอบภาษาไทย อ้างตัวเลขจาก tool เท่านั้น
- ตัวอย่าง DoD: "สรุปยอดเมื่อวาน" → `get_account_summary(range=yesterday)` → ตัวเลขจริงจาก `daily_metrics`

## 7. การเรียนรู้จากการปฏิเสธ
- `reject_reason` + `measurements.verdict` ของ proposal ที่คล้ายกัน (change_type + entity เดียวกัน/แคมเปญเดียวกัน 90 วัน) ส่งเข้า Manager เป็น `past_proposals`
- ไม่ fine-tune; เป็น context อย่างเดียว

## 8. Failure modes
| เหตุ | ผล |
|---|---|
| schema ไม่ผ่าน 2 ครั้ง | stage ล้ม → run `failed` (Analysis/Optimization) หรือข้อเสนอนั้นถูกทิ้ง (Manager) + แจ้งแชท |
| อ้าง candidate_id ไม่มีจริง | ข้อเสนอนั้น invalid (log `invalid_reason`) |
| OpenAI ล่ม / timeout | retry ตาม SDK 2 ครั้ง → run failed, รอบหน้าทำใหม่ (ไม่บันทึก cycle_state) |
| งบ AI เกิน | run skipped `ai_budget` + แจ้ง |
