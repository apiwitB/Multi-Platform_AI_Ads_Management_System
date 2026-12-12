# AI trust pages: decision trace + AI track record

Date: 2026-12-11 · Status: draft for approval

## Intent

The person who approves proposals wants to know **whether to trust the AI**. Today the proposal page shows the
reason, evidence, manager review, confidence and day 7/14 results of *that one* proposal, and the run page shows
candidates and AI call stats. What is missing:

1. **How the AI got there in this run**: for every code-built candidate, what happened to it: never picked, picked
   but dropped by code validation (and why), sent back or rejected by the manager AI (and why), approved, turned into
   a proposal. Today the pipeline only keeps a count (`analysis_runs.picks_rejected`).
2. **Whether the AI has been right before**: of the AI proposals that were applied and measured, how many improved,
   stayed neutral or got worse, per change type and platform.

The user chose both, and approach C (below).

## Goals

- Run detail page: a "decision trace" section, one row per candidate with its outcome and the reason.
- Raw AI answers kept per stage call and viewable on demand (audit, rule 7).
- New page "ผลงาน AI" (AI track record): outcomes of applied AI proposals from `measurements`, plus approve/reject
  stats of AI proposals.
- Proposal detail page: one line of track record for the same `change_type` + platform ("ขึ้นงบมาแล้ว 8 ครั้ง ดีขึ้น 6").

## Non-goals

- No change to what the AI decides, prompts, schemas or validation rules.
- No automatic "trust score" that changes behaviour (auto-apply, thresholds). Display only.
- No storing prompts (they hold lots of account data); `prompt_hash` stays as is.
- No backfill of trace for old runs; old runs show "ไม่มีข้อมูลเส้นทาง (run ก่อนเปิดฟีเจอร์นี้)".
- No charts library added; reuse existing UI components (`Card`, tables, `StatusBadge`, `trend-chart` if useful).

## Anti-goals (would be a failure even if it works)

- A number on these pages that the code did not compute from real rows (rule 6). Percentages must show the count
  behind them (e.g. "6/8"), and with fewer than 3 measured items show the counts only, no percentage.
- Making the AI look better than it is: `insufficient` verdicts and failed/expired proposals are shown, not hidden.
- Viewers seeing data from another org: every new query goes through `withOrg` (RLS).

## Constraints

- Iron rules from CLAUDE.md; `@ads/execute` untouched. Worker changes only in `apps/worker/src/jobs/analyze/pipeline.ts`
  (shared by Google and TikTok) and the Google adapter's `toDrafts` mapping.
- Migration 0011 via drizzle-kit, same style as 0010; new columns nullable or defaulted so old rows stay valid.
- Raw AI output can be large: cap stored JSON at 64 KB per call (store `{ truncated: true }` marker beyond that).
- Viewer role can see everything on these pages (same as runs/proposals today).

## Approaches considered

- **A. Raw AI output only (`ai_calls.output`), web rebuilds the trace.** Smallest worker change, but the web must
  understand every stage schema per platform, breaks when schemas change, and code-validation reasons are still lost.
- **B. Decision fields on `candidates` only.** Web reads rows directly, works for Google and TikTok through the shared
  pipeline. No raw AI text.
- **C. B + A (chosen).** B drives the UI; raw output is kept for drill-down/audit. Cost: a bit of DB space.

## Design

### Data (migration 0011)

`candidates` gets:
- `outcome text not null default 'not_picked'` with values:
  `not_picked` · `dropped_by_code` · `manager_rejected` · `manager_revise` (still revise after the last revision round)
  · `approved` (approved by manager, no proposal made: TikTok today, or draft failed) · `proposal`
- `outcome_reason text` (code validation reason, manager `why`, or draft error)
- `ai_reason text`, `ai_confidence integer` (from the optimization pick, when picked)
- `manager_verdict text`, `manager_confidence integer`, `manager_why text`
- `proposal_id uuid` (nullable)

`ai_calls` gets `output jsonb` (nullable): the parsed answer when `schema_ok`, otherwise the raw text if the runner has
it (`{ raw: "..." }`), else null.

### Worker (pipeline.ts)

- `callAi` stores `output` (capped at 64 KB).
- Track per candidate during the optimization → manager loop. Over multiple revision rounds, the **last** round wins.
  `validatePicks` already returns `rejected[{candidateId, reason}]`; record those as `dropped_by_code`
  (ids not in the candidate list have no row; they are counted in the "dropped" total shown on the run page and listed
  from `ai_calls.output`).
- After drafts: `DraftInput` gets an optional `candidateKeys: string[]` (not stored on the proposal) so the pipeline can
  set `outcome='proposal', proposal_id` on each candidate the draft came from (Google negative-keyword groups map
  several candidates to one proposal). A draft that throws sets its candidates to `approved` with `outcome_reason` =
  the draft error.
- Write all candidate outcomes in one `withOrg` update batch at the end of the run (also on `failed` after optimization,
  so a partial trace is kept).
- A unit test per outcome type (fake-db style, like `google.test.ts` / `tiktok.test.ts`).

### API

- `GET /api/v1/runs/:id`: candidates now include the new fields; `ai_calls` rows include `output` only when
  `?include=output` is passed (keeps the default response small).
- New `GET /api/v1/insights/ai-track-record?platform=&days=90`, computed at read time:
  - per `platform` × `change_type`: AI proposals (`source='ai'`) counted by status (every `PROPOSAL_STATUSES`
    value, grouped as in "Settled" §1), and measured outcomes by verdict (improved/neutral/worse/insufficient), taking day 14 when it
    exists else day 7.
  - totals row; list of the latest 20 measured proposals (proposalId, targetLabel, platform, changeType, verdict,
    dayOffset, `confounded`, measuredAt; no `delta`).
- `GET /api/v1/proposals/:id` adds `track_record` (null for non-AI proposals): the full group totals (`total`,
  `statuses`, `applied`, `measured`, `improved`, `neutral`, `worse`, `insufficient`, `confounded`, `undone`,
  `improvedPct`, `worsePct`) for the same change type + platform, excluding this proposal.

### Web

- **Run detail** (`runs/[id]`): new "เส้นทางการตัดสินใจ" card above Candidates: a funnel line
  (candidates → AI เลือก → โค้ดตัด → manager ตัด → คำขอปรับ, with counts), then a table: candidate, kind, outcome badge,
  reason (AI reason / code reason / manager why), confidence, link to proposal. AI stages table gets a "ดูคำตอบ" toggle
  that fetches with `?include=output` and shows the JSON.
- **New page `/insights/ai`** "ผลงาน AI" in the nav: totals tiles (applied, measured, improved %, worse %), table by
  change type × platform, latest measured list linking to proposals. Empty state explains measurements arrive 7/14
  days after apply.
- **Proposal detail**: one line under ความมั่นใจ: "การเปลี่ยนแบบนี้ที่ผ่านมา: วัดผล N ครั้ง ดีขึ้น X แย่ลง Y" or
  "ยังไม่มีประวัติ".

## Settled after the builder check (my calls, check them)

1. **Statuses.** Use the real `PROPOSAL_STATUSES`. Track record groups AI proposals as:
   - waiting: `draft`, `pending`
   - approved/in flight: `approved`, `executing`
   - applied: `applied`
   - not applied: `rejected`, `expired`, `cancelled`, `stale`, `failed`

   Every status gets its own count in the table; nothing is hidden. "Applied" means `status='applied'`.
2. **Denominators.** `measured` = applied proposals with at least one measurement. Improved/neutral/worse % use only
   items with a verdict (`insufficient` excluded) as the denominator. `insufficient` is shown as its own count next to
   them. The "fewer than 3" rule counts items with a verdict.
3. **Confounded.** Confounded measurements (`delta.confounded = true`) still count under their verdict. They also
   get a separate count, "มีการเปลี่ยนอื่นทับช่วงวัด N", and a marker in the latest-measured list. They are not dropped.
4. **Time window.** `days` filters on proposal `created_at` (default 90). The proposal-page `track_record` uses all
   history, so the counts are as large as possible.
5. **Undone.** An applied AI proposal that has an applied `source='undo'` proposal pointing to it (`undo_of`) is
   counted as "ถูก undo". It shows as a separate count and keeps its measurement if it has one.
6. **Manager non-answer.** A missing or duplicated manager review becomes `manager_rejected` with the code-written
   reason "manager ไม่ได้ตอบรายการนี้".
7. **Revision rounds.** The trace shows the state that produced `approved`. If a later round picks nothing valid,
   the loop keeps the earlier round's `approved`. The trace keeps that earlier round's outcomes too, and only adds the
   later round's `dropped_by_code` rejections for candidates that have no better outcome. Implement this by building
   the outcome map per round and committing it whenever `approved` is assigned.

## Left to the builder

- Exact component split, Thai wording of labels, badge colours (follow existing `StatusBadge`).
- Whether the funnel is a simple row of numbers or bars.
- Index on `candidates(proposal_id)` if needed.
- How `runStage` exposes raw text on schema failure (add it if missing; otherwise store null).
