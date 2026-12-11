# AI Trust Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the approver whether to trust the AI. Each run gets a per-candidate decision trace and the raw AI answers. A new "ผลงาน AI" page and a line on each proposal show the past outcomes of AI proposals.

**Architecture:** Per candidate, the analyze pipeline (shared by Google and TikTok) records what happened: never picked, dropped by code, dropped by the manager, approved, or turned into a proposal. A pure `trace.ts` builds that record and the pipeline writes it onto the `candidates` rows. `ai_calls.output` keeps each stage's answer. The API computes the track record at read time from `proposals` + `measurements` in a pure `track-record.ts`, and the web adds one page and two sections.

**Tech Stack:** TypeScript, Drizzle (Postgres, drizzle-kit), NestJS (Fastify), Next.js app router, Vitest, pnpm/turbo (`pnpm.cmd` on Windows).

**Spec:** `docs/superpowers/specs/2026-12-11-ai-trust-pages-design.md` (read it; the "Settled after the builder check" section is binding).

## Global Constraints

- CLAUDE.md iron rules apply. `@ads/execute` is untouched. Never print or commit `.env` values.
- Every new query goes through `withOrg` (RLS). The viewer role can read every new endpoint.
- Migration 0011 is generated with `pnpm.cmd --filter @ads/db generate`. Every new column is nullable or has a default.
- `ai_calls.output` is capped at 64 KB (65536 chars of JSON). Above that, store `{ truncated: true, preview: <first 2000 chars> }`. Prompts are never stored.
- Rule 6: every percentage shows its count ("6/8"). When fewer than 3 items have a verdict, the percentage is `null` and the UI shows counts only.
- `insufficient` is excluded from the % denominator and shown as its own count. Confounded and undone items are counted separately and never dropped.
- Statuses come from `PROPOSAL_STATUSES` in `@ads/shared`. The UI groups them as waiting (draft, pending), in flight (approved, executing), applied, and not applied (rejected, expired, cancelled, stale, failed).
- `days` filters on proposal `created_at` (default 90, allowed 1–365). The proposal-page `track_record` uses all history and leaves out the proposal itself.
- Runs from before this feature have every candidate at `not_picked` with `outcome_reason` null and no `ai_reason`. The UI says "ไม่มีข้อมูลเส้นทาง (run ก่อนเปิดฟีเจอร์นี้)" when `funnel.hasTrace` is false (Task 5).

## Review Focus

1. **A pick whose candidate_id isn't in the list.** There's no candidate row for it, so it can't go in the trace table. The run page must still show it in the funnel's "dropped by code" count (read from `trace.droppedUnknown`). Test: `trace.test.ts › unknown ids are counted, not lost`.
2. **A later revision round with no valid pick.** The earlier round's outcomes must stay. Test: `trace.test.ts › empty later round keeps the committed round`.
3. **A draft that throws** (for example the open-proposal unique index). Its candidates must become `approved` with the error as the reason, never `proposal`. Test: `trace.test.ts › draft failure`, plus a pipeline test.
4. **An AI answer of 100 KB.** It must be truncated rather than stored whole or crash the insert. Test: `ai-output.test.ts › caps large output`.
5. **Fewer than 3 verdicts, or only `insufficient`.** The percentages must be null, not 0% or NaN. Test: `track-record.test.ts › no percentage under 3 verdicts`.

---

### Task 1: Schema: candidate outcome columns and `ai_calls.output`

**Files:**
- Modify: `packages/db/src/schema.ts` (`candidates` table ~line 329, `aiCalls` ~line 345)
- Create: `packages/db/migrations/0011_*.sql` (generated) + `meta/0011_snapshot.json`
- Modify: `packages/shared/src/enums.ts` (add outcome list)

**Interfaces:**
- Produces: `CANDIDATE_OUTCOMES = ['not_picked','dropped_by_code','manager_rejected','manager_revise','approved','proposal'] as const` and `type CandidateOutcome` exported from `@ads/shared`.
- Produces: new `candidates` columns: `outcome text not null default 'not_picked'`, `outcomeReason text`, `aiReason text`, `aiConfidence integer`, `managerVerdict text`, `managerConfidence integer`, `managerWhy text`, `proposalId uuid` (no FK; index `candidates_proposal_idx` on `proposal_id`).
- Produces: `aiCalls.output jsonb` (nullable).
- Produces: `analysisRuns.droppedUnknown` (`dropped_unknown jsonb`, nullable). It holds picks whose candidate_id isn't in the list, which have no candidate row to carry the outcome. Null means the run predates the feature.

- [ ] **Step 1:** Add the enum list and the columns. Keep `outcome` as `text`, not pgEnum, so a later value needs no enum migration.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/db generate`. Expected: one new `0011_*.sql` with only `ALTER TABLE ... ADD COLUMN` and `CREATE INDEX`, and no drops.
- [ ] **Step 3:** With `pnpm.cmd db:up` running, apply with `pnpm.cmd --filter @ads/db migrate`. Expected: exits 0. Then run `pnpm.cmd --filter @ads/db typecheck` and expect it to pass.
- [ ] **Step 4:** Commit: `feat(db): candidate decision outcome columns and ai_calls.output`.

### Task 2: Pure decision trace (`trace.ts`)

**Files:**
- Create: `apps/worker/src/jobs/analyze/trace.ts`
- Test: `apps/worker/src/jobs/analyze/trace.test.ts`

**Interfaces:**
- Consumes: `CandidateOutcome` (Task 1), `RejectedPick` / `ValidatedPick` from `@ads/engine`.
- Produces:
```ts
export interface TraceEntry {
  outcome: CandidateOutcome; outcomeReason: string | null;
  aiReason: string | null; aiConfidence: number | null;
  managerVerdict: string | null; managerConfidence: number | null; managerWhy: string | null;
  proposalId: string | null;
}
export interface Trace { entries: Map<string, TraceEntry>; droppedUnknown: Array<{ candidateId: string; reason: string }> }
export interface ManagerReviewIn { candidate_id: string; verdict: string; confidence: number; why: string }
export function emptyTrace(candidateIds: string[]): Trace;
/** One optimization→manager round. `reviews` undefined = the manager was not called (no valid picks). */
export function roundTrace(base: Trace, rejected: Array<{ candidateId: string; reason: string }>,
  valid: Array<{ candidate: { candidate_id: string }; reason: string; confidence: number }>,
  reviews: ManagerReviewIn[] | undefined): Trace;
/** Later round with no valid pick: keep `committed`; add only dropped_by_code for still-not_picked ids. */
export function mergeDropped(committed: Trace, rejected: Array<{ candidateId: string; reason: string }>): Trace;
export function markProposal(t: Trace, candidateIds: string[], proposalId: string | null): void;
export function markDraftFailed(t: Trace, candidateIds: string[], error: string): void;
export const MANAGER_NO_ANSWER = 'manager ไม่ได้ตอบรายการนี้';
```
- Rules in `roundTrace` (it starts from `base` so earlier-round info isn't lost, then sets for this round):
  - rejected id in `entries` → `dropped_by_code` with the reason. An id not in `entries` → push to `droppedUnknown` (dedupe by id + reason).
  - valid pick → `aiReason` and `aiConfidence`. Then, by review count for that id:
    - exactly 1 review: `approve` → `approved`; `reject` → `manager_rejected` + `managerWhy` as `outcomeReason`; `revise` → `manager_revise` + why.
    - 0 reviews or more than 1 → `manager_rejected` with `MANAGER_NO_ANSWER`.
  - Always store `managerVerdict`, `managerConfidence` and `managerWhy` when there is exactly one review.
  - `reviews === undefined`: the valid picks keep `aiReason` and stay `not_picked`. This can't happen in practice because the pipeline only calls the manager when there are valid picks. Write it anyway.
- `markProposal` sets `proposal`. `proposalId` may be null (the fake db returns no row).

- [ ] **Step 1: Write the failing tests** in `trace.test.ts`:
  - `approve → approved with ai and manager fields`: confirm `aiReason`, `aiConfidence`, `managerVerdict:'approve'`, `managerConfidence`, `outcome:'approved'`.
  - `reject and revise keep manager why as outcomeReason`.
  - `missing or duplicate review → manager_rejected with MANAGER_NO_ANSWER`.
  - `rejected pick → dropped_by_code with validatePicks reason` (use `'duplicate pick'`).
  - `unknown ids are counted, not lost`: `droppedUnknown` equals `[{candidateId:'ghost', reason:'candidate_id not in candidate list'}]` and `entries` has no `ghost`.
  - `empty later round keeps the committed round`: commit round 1 (c1 approved), then `mergeDropped(committed, [{candidateId:'c2', reason:'duplicate pick'}, {candidateId:'c1', reason:'duplicate pick'}])` → c1 is still `approved`, c2 is `dropped_by_code`.
  - `draft failure`: after `markDraftFailed(t, ['c1'], 'open proposal exists')`, c1 is `approved` with `outcomeReason:'open proposal exists'`; `markProposal(t, ['c2','c3'], 'p-1')` → both are `proposal` with `proposalId:'p-1'`.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/worker test -- trace`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `trace.ts`. Copy the maps instead of mutating `base` in `roundTrace` and `mergeDropped`. `markProposal` and `markDraftFailed` mutate in place.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(worker): pure per-candidate decision trace`.

### Task 3: Store AI output (`ai-output.ts`, `runStage`, `callAi`)

**Files:**
- Create: `apps/worker/src/jobs/analyze/ai-output.ts`
- Test: `apps/worker/src/jobs/analyze/ai-output.test.ts`
- Modify: `packages/engine/src/ai/run-stage.ts` (the failure return also carries `lastText?: string`, the last model text it got, if any)
- Modify: `apps/worker/src/jobs/analyze/pipeline.ts` (`callAi` insert, ~line 108)

**Interfaces:**
- Produces: `export function aiOutputForStorage(result: { ok: true; data: unknown } | { ok: false; lastText?: string }): Record<string, unknown> | null`, with `export const AI_OUTPUT_MAX_CHARS = 65536`.
  - ok → `data`, wrapped as `{ value: data }` when `data` isn't a plain object.
  - fail with `lastText` → `{ raw: lastText }`. Fail without it → `null`.
  - If the serialized result is longer than `AI_OUTPUT_MAX_CHARS` → `{ truncated: true, preview: json.slice(0, 2000) }`.

- [ ] **Step 1: Failing tests:**
  - `stores parsed data on success`.
  - `stores raw text on schema failure`.
  - `null when no text`.
  - `caps large output`: data `{ s: 'x'.repeat(100_000) }` → `truncated: true`, and `preview.length === 2000`.
  - In `packages/engine`, add to the existing run-stage test file (find it with `Glob packages/engine/src/ai/*run-stage*.test.ts`; if there isn't one, create `run-stage.test.ts`): `failure keeps lastText of the final attempt`. Use a fetch stub that returns `{ output_text: '{"bad":1}' }` twice and a zod schema that requires `summary` → `ok:false` and `lastText === '{"bad":1}'`.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/worker test -- ai-output` and `pnpm.cmd --filter @ads/engine test -- run-stage`. Expected: FAIL.
- [ ] **Step 3:** Implement. In `runStage`, keep the latest `text` in a variable outside the loop and return it as `lastText` on every `ok:false` exit that comes after some text was received. In `callAi`, add `output: aiOutputForStorage(result)` to the `aiCalls` insert. The pre-flight failures (no key, budget) have no text, so they store null.
- [ ] **Step 4:** Run both commands, then `pnpm.cmd --filter @ads/worker test`. Expected: all PASS. The existing google and tiktok tests are unaffected.
- [ ] **Step 5:** Commit: `feat(analyze): keep each AI stage answer in ai_calls.output`.

### Task 4: Pipeline writes the trace

**Files:**
- Modify: `apps/worker/src/jobs/analyze/pipeline.ts` (loop ~244–278, the 6a/6b paths, and the failure `finish` calls after candidates exist)
- Modify: `apps/worker/src/jobs/analyze/google.ts` (`toDrafts`: set `candidateKeys`)
- Modify: `apps/worker/src/jobs/analyze/fake-db.ts` (`createProposalDraft` returns `{ id: 'p-<n>' }`)
- Test: `apps/worker/src/jobs/analyze/google.test.ts`, `tiktok.test.ts`

**Interfaces:**
- Consumes: everything from Task 2.
- Changes: `AdapterDraft = DraftInput & { errorLabel?: string; candidateKeys?: string[] }`. The pipeline strips both fields before `createProposalDraft`. This differs slightly from the spec's "DraftInput gets candidateKeys": keeping it on `AdapterDraft` leaves `@ads/db` untouched.
- Produces: `analysis_runs.dropped_unknown` (Task 1) is written with `trace.droppedUnknown`, which is always an array on new runs, even when empty.

- [ ] **Step 1: Failing tests:**
  - google.test.ts `records outcomes on candidates`: use the existing inline AI answers, with the manager approving one pick and rejecting another. Then `log.updates.filter(u => u.table === 'candidates')` contains one set with `{ outcome: 'proposal', proposalId: 'p-1' }` and one with `{ outcome: 'manager_rejected', managerWhy: <the why> }`. Every candidate gets exactly one update.
  - google.test.ts `negative group maps all its candidates to one proposal`: two approved negatives in one campaign → both updates have the same `proposalId`.
  - google.test.ts `draft error leaves candidates approved`: make fake `createProposalDraft` throw for one draft (add a `failDraft?: (draft) => boolean` option to `makeFakeDb`) → that candidate's update has `outcome: 'approved'` and `outcomeReason` containing the error.
  - tiktok.test.ts `proposals disabled: approved picks stay approved`: candidate updates show `outcome: 'approved'`, with no `proposal`.
  - google.test.ts `optimization failure still writes the trace for nothing picked`: every candidate is updated with `not_picked`, and the run is `failed`.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/worker test -- analyze`. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - Start `let committed = emptyTrace(cands.map(c => c.candidate_id))` after the candidates are inserted.
  - In each round: when there are no valid picks, set `committed = mergeDropped(committed, validated.rejected)` and break. Otherwise call the manager and, on success, set `committed = roundTrace(committed, validated.rejected, validated.valid, manager.data.reviews)`. Do this in the same place `approved` is assigned.
  - 6b: on success, `markProposal(committed, draft.candidateKeys ?? [], row?.id ?? null)`. In the catch, call `markDraftFailed`.
  - Add `writeTrace(ctx, runId, committed)`: one `withOrg` with one `update(candidatesTable).set(entry).where(and(eq(runId), eq(candidateKey)))` per entry. Call it before every `finish(...)` reached after the candidates were inserted. Also save `dropped_unknown: committed.droppedUnknown` in that `finish` patch.
  - In google `toDrafts`, single drafts get `candidateKeys: [c.candidate_id]` and negative groups get `g.items.map(i => i.c.candidate_id)`.
- [ ] **Step 4:** Run `pnpm.cmd --filter @ads/worker test`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(analyze): write per-candidate decision trace for Google and TikTok`.

### Task 5: API: run trace and AI output

**Files:**
- Modify: `apps/api/src/modules/runs.controller.ts` (`detail`)
- Create: `apps/api/src/modules/run-view.ts` + `run-view.test.ts`

**Interfaces:**
- Produces: `GET /api/v1/runs/:id?include=output`.
  - Candidates always include the new fields. The run includes `droppedUnknown`.
  - `ai_calls` leave out `output` unless `include=output`. Any other `include` value → 400.
  - Response gains a `funnel` object (below).
- Produces: `export function runFunnel(cands: Array<{ outcome: string }>, droppedUnknown: unknown): { candidates: number; picked: number; droppedByCode: number; managerDropped: number; approved: number; proposals: number; hasTrace: boolean }`.
  - `picked` = candidates whose outcome is not `not_picked`, plus the length of `droppedUnknown`.
  - `droppedByCode` = `dropped_by_code` rows + the `droppedUnknown` length.
  - `managerDropped` = `manager_rejected` + `manager_revise`.
  - `approved` counts `approved` + `proposal`.
  - `hasTrace` = `picked > 0` OR `droppedUnknown` is an array. Pre-feature runs have null `droppedUnknown`; new runs always store an array, even an empty one.

- [ ] **Step 1: Failing tests** for `runFunnel`: a mixed set of outcomes gives the exact counts; null `droppedUnknown` with every candidate at `not_picked` → `hasTrace:false`; an empty array → `hasTrace:true`.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/api test -- run-view`. Expected: FAIL.
- [ ] **Step 3:** Implement. For the `ai_calls` select without output, use `getTableColumns(aiCalls)` with `output` removed.
- [ ] **Step 4:** Run `pnpm.cmd --filter @ads/api test` and `pnpm.cmd --filter @ads/api typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): run decision funnel and optional AI output`.

### Task 6: API: track record (`track-record.ts`, insights controller, proposal line)

**Files:**
- Create: `apps/api/src/modules/track-record.ts` + `track-record.test.ts`
- Create: `apps/api/src/modules/insights.controller.ts`
- Modify: `apps/api/src/app.module.ts` (register `InsightsController`)
- Modify: `apps/api/src/modules/proposals.controller.ts` (`detail` adds `track_record`)

**Interfaces:**
```ts
export interface TrProposal { id: string; platform: string; changeType: string; status: string; targetLabel: string; createdAt: Date }
export interface TrMeasurement { proposalId: string; dayOffset: number; verdict: string; delta: unknown; measuredAt: Date }
export interface TrGroup {
  total: number; statuses: Record<string, number>;              // every PROPOSAL_STATUSES key present, 0 if none
  applied: number; measured: number; improved: number; neutral: number; worse: number; insufficient: number;
  confounded: number; undone: number; improvedPct: number | null; worsePct: number | null;
}
export interface TrLatest { proposalId: string; targetLabel: string; platform: string; changeType: string; verdict: string; dayOffset: number; confounded: boolean; measuredAt: string }
export interface TrackRecord { totals: TrGroup; groups: Array<TrGroup & { platform: string; changeType: string }>; latest: TrLatest[] }
export function buildTrackRecord(proposals: TrProposal[], measurements: TrMeasurement[], undoneIds: Set<string>): TrackRecord;
```
- Rules:
  - Each proposal uses one measurement: day 14 if it exists, otherwise day 7. `measured` counts the proposals that have one.
  - `confounded` = the chosen measurement's `delta` is an object with `confounded === true`.
  - Percentages: `round(100 * improved / (improved + neutral + worse))`, and the same for worse. Both are `null` when that sum is under 3.
  - `latest` = the 20 newest by `measuredAt`.
  - `groups` are sorted by `total` desc.
- Endpoint: `GET /api/v1/insights/ai-track-record?platform=&days=90`. Viewer and above. `platform` must be google, meta or tiktok, or omitted. `days` is an integer from 1 to 365, otherwise 400.
  - Queries, all in one `withOrg`:
    1. AI proposals since `now - days`.
    2. Measurements whose `proposalId` is in those ids (skip when the list is empty).
    3. Ids among them that have an applied `source='undo'` proposal with `undo_of` set to them.
  - Returns `TrackRecord` plus `{ days, platform }`.
- Proposal detail: `track_record` = `buildTrackRecord(<all AI proposals with the same platform + changeType, excluding this id>, …).totals`. For a proposal whose `source` isn't `ai`, `track_record` is null.

- [ ] **Step 1: Failing tests** in `track-record.test.ts`:
  - `day 14 wins over day 7`.
  - `no percentage under 3 verdicts`: 2 improved + 5 insufficient → `improvedPct === null`, `insufficient === 5`.
  - `insufficient is outside the denominator`: 3 improved, 1 worse, 4 insufficient → `improvedPct === 75`, `worsePct === 25`.
  - `confounded and undone are counted, not dropped`: a confounded worse is still counted in `worse` and also in `confounded === 1`; an undone id gives `undone === 1`.
  - `every status key present`: `statuses.stale === 0` when there are none.
  - `latest is newest first and capped at 20`.
- [ ] **Step 2:** Run `pnpm.cmd --filter @ads/api test -- track-record`. Expected: FAIL.
- [ ] **Step 3:** Implement `buildTrackRecord`, the controller and the proposal-detail addition.
- [ ] **Step 4:** Run `pnpm.cmd --filter @ads/api test`, `pnpm.cmd --filter @ads/api typecheck` and `pnpm.cmd boundaries`. Expected: PASS and no violations.
- [ ] **Step 5:** Commit: `feat(api): AI track record endpoint and per-proposal history line`.

### Task 7: Web: decision trace on run detail

**Files:**
- Modify: `apps/web/src/app/(portal)/runs/[id]/page.tsx`
- Create: `apps/web/src/components/decision-trace.tsx`

**Interfaces:**
- Consumes: the Task 5 response (`funnel`, candidate outcome fields, and `ai_calls[].output` with `?include=output`).
- Produces:
  - `DecisionTrace({ funnel, candidates }: { funnel: Funnel; candidates: TraceCandidate[] })`.
  - `AiOutputToggle({ runId, callId }: { runId: string; callId: string })`. On click it fetches `/api/v1/runs/${runId}?include=output` once per page (cache it in state at page level and pass it down) and shows `JsonPanel` for that call.

- [ ] **Step 1:** Add a "เส้นทางการตัดสินใจ" `Card` above Candidates.
  - Funnel row, with the labels fixed as: `Candidates N → AI เลือก N → โค้ดตัด N → manager ตัด N → ผ่าน N → เป็นคำขอปรับ N`.
  - Table columns: Candidate, ชนิด, ผล (badge), เหตุผล, มั่นใจ, คำขอปรับ (a link to `/proposals/{id}` when there is one).
  - Badge labels: not_picked "AI ไม่เลือก", dropped_by_code "โค้ดตัด", manager_rejected "manager ตัด", manager_revise "manager ให้แก้", approved "ผ่าน (ไม่ได้สร้างการ์ด)", proposal "เป็นคำขอปรับ".
  - The เหตุผล cell shows `outcomeReason` when there is one, otherwise `aiReason`. When the two differ, show `aiReason` underneath in muted text.
  - When `funnel.hasTrace` is false, show only the text "ไม่มีข้อมูลเส้นทาง (run ก่อนเปิดฟีเจอร์นี้)".
- [ ] **Step 2:** Add a "ดูคำตอบ" toggle column to the AI stages table.
- [ ] **Step 3:** Run `pnpm.cmd --filter @ads/web typecheck` and `pnpm.cmd --filter @ads/web lint`. Expected: PASS.
- [ ] **Step 4:** Run it in the browser.
  - Commands: `pnpm.cmd dev` (plus the mock platforms), then force an analysis on the Google test account from the web.
  - Open the new run and check: the funnel numbers equal the table's row counts by outcome, and "ดูคำตอบ" shows JSON for optimization.
  - Open an old run and check that the pre-feature text shows.
- [ ] **Step 5:** Commit: `feat(web): decision trace and AI answers on run detail`.

### Task 8: Web: "ผลงาน AI" page and proposal line

**Files:**
- Create: `apps/web/src/app/(portal)/insights/ai/page.tsx`
- Modify: `apps/web/src/components/portal-shell.tsx` (nav item `{ href: '/insights/ai', label: 'ผลงาน AI', icon: IconInsights }`, after "ประวัติการรัน")
- Modify: `apps/web/src/components/icons.tsx` (add `IconInsights`, a simple bar-chart icon in the same `Svg` style)
- Modify: `apps/web/src/app/(portal)/proposals/[id]/page.tsx`

**Interfaces:**
- Consumes: Task 6's `TrackRecord` and `track_record`.

- [ ] **Step 1:** Build the page with `PageHeading`.
  - Filters: platform (all/google/tiktok/meta) and days (30/90/180).
  - 4 tiles:
    - คำขอปรับจาก AI: `total`.
    - Apply แล้ว: `applied`.
    - ดีขึ้น: `improvedPct% (improved/n)`, or just `improved/n` when the percentage is null.
    - แย่ลง: the same rule.
  - Second line under the tiles: `ข้อมูลไม่พอ N · มีการเปลี่ยนอื่นทับช่วงวัด N · ถูก undo N`.
  - Group table, one row per platform × change type, with columns: รอ, กำลังดำเนินการ, Apply, ไม่ได้ apply (with a tooltip or `title` listing the per-status counts), วัดผล, ดีขึ้น, เท่าเดิม, แย่ลง, ข้อมูลไม่พอ.
  - "วัดผลล่าสุด" list linking to `/proposals/{id}`, marked "ทับช่วงวัด" when confounded.
  - Empty state when `total === 0`: "ยังไม่มีคำขอปรับจาก AI ในช่วงนี้". When `measured === 0`, show the note "ผลวัดจะมาหลัง apply 7 และ 14 วัน".
- [ ] **Step 2:** On the proposal detail, add a line under ความมั่นใจ.
  - With measurements: `การเปลี่ยนแบบนี้ที่ผ่านมา: วัดผล {measured} ครั้ง ดีขึ้น {improved} เท่าเดิม {neutral} แย่ลง {worse}`.
  - With `measured === 0`: `ยังไม่มีประวัติ`.
  - Hide the line when `track_record` is null.
- [ ] **Step 3:** Run `pnpm.cmd --filter @ads/web typecheck` and `pnpm.cmd --filter @ads/web lint`. Expected: PASS.
- [ ] **Step 4:** In the browser:
  - Open `/insights/ai` and check the nav highlight and the filters.
  - The numbers match a direct DB check: `select status, count(*) from proposals where source='ai' group by 1`, run through `docker compose exec postgres psql`. Never print `.env`.
  - The proposal page shows the line.
- [ ] **Step 5:** Commit: `feat(web): AI track record page and history line on proposals`.

### Task 9: Final check and docs

- [ ] **Step 1:** Run `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd test` and `pnpm.cmd boundaries`. Expected: all successful.
- [ ] **Step 2:** In `docs/design/` (the doc that covers the web pages and the one covering `ai_calls`/analysis runs; find them with `Grep "ai_calls" docs/design`), add short notes. Cover: the outcome values, the `ai_calls.output` cap, and the track-record rules from the spec's "Settled" section.
- [ ] **Step 3:** Commit: `docs: AI trust pages`.
