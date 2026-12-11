# TikTok Read Side + Shared Analyze Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** TikTok runs sync → KPI → candidates → 4 AI stages on mocks or local Ollama, through one analyze pipeline shared with Google, without creating TikTok proposals.

**Architecture:** `runAnalyze(deps, adapter, args)` in `apps/worker/src/jobs/analyze/pipeline.ts` owns the run lifecycle, AI calls and pick validation; `googleAdapter` and `tiktokAdapter` own sync, candidate building and prompts. A characterization test pins current Google behavior before the move. The TikTok client is GET-only and checks an advertiser allowlist before any network call.

**Tech Stack:** TypeScript, pnpm workspaces, Drizzle (Postgres), BullMQ, Zod, Vitest, depcruise.

**Spec:** `docs/superpowers/specs/2026-12-11-tiktok-analyze-design.md`

## Global Constraints

- No dependencies may be added (no luxon). Workspace `workspace:*` links are allowed.
- Nothing outside `apps/worker/src/jobs/execute/**` imports `@ads/execute`; no file in this plan writes to TikTok (no POST to TikTok anywhere).
- `packages/engine/src/rules/**` stays pure; every new rule has a unit test.
- `legacy/**` is read-only; the legacy TikTok file is the test oracle for candidates.
- AI never sets numbers: picks are `candidate_id` only, numbers come from candidates.
- `APP_MODE=demo`: TikTok calls only for advertiser ids in `TIKTOK_TEST_ADVERTISER_IDS`, and only for `ad_accounts.is_test = true`.
- Never touch customer `896-928-8097`. Never print or commit `.env` values.
- Scheduler job name stays `analyze-google-all`.
- TikTok runs end with `status='completed'`, `skip_reason='proposals_disabled'`, `proposals_created=0`, no `proposals` rows.
- Free (zero-price) models only when `OPENAI_BASE_URL` host is `localhost` or `127.0.0.1`.
- Per changed package: `pnpm.cmd --filter <pkg> lint`, `typecheck`, `test` pass; at the end `pnpm.cmd boundaries` passes.
- Commit style `feat(scope): ...` / `test(scope): ...` / `refactor(scope): ...`, one commit per task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. TikTok returns HTTP 200 with `code != 0` (bad token, rate limit) → run `failed` with `sync failed: ...`, no candidates stored. Test in Task 5 and Task 9.
2. An ad group with no report rows in the window (new, or zero spend) → KPI zeros, no crash, not a pause candidate. Test in Task 7.
3. `budget` is a string in TikTok JSON (`"1000.00"`) or missing under CBO (returns 0) → parsed as number, no budget candidate when 0. Test in Task 7.
4. Same campaign/ad group id from both legacy and `smart_plus` endpoints → counted once, `upgradedSmartPlus=true`. Test in Task 5.
5. AI picks a `candidate_id` that a protected (do-not-touch) ad group would have had → rejected by `validatePicks`, never stored as a pick. Test in Task 9.

---

## File Structure

| File | Responsibility |
|---|---|
| `apps/worker/src/jobs/analyze/fake-db.ts` (create) | Recording fake for `@ads/db` used by analyze tests |
| `apps/worker/src/jobs/analyze/google.test.ts` (create) | Google characterization test |
| `apps/worker/src/jobs/shared/dates.ts` (create) | `bangkokDay` |
| `apps/worker/src/jobs/analyze/pipeline.ts` (create) | `runAnalyze`, `callAi`, `AnalyzeAdapter`, `AnalyzeDeps` |
| `apps/worker/src/jobs/analyze/google.ts` (modify) | `googleAdapter` + `runAnalyzeGoogle` wrapper |
| `apps/worker/src/jobs/analyze/tiktok.ts` (create) | `tiktokAdapter`, `runAnalyzeTikTok` |
| `apps/worker/src/jobs/analyze/tiktok.test.ts` (create) | TikTok adapter + pipeline no-drafts path |
| `apps/worker/src/jobs/sync/tiktok-daily.ts` (create) | Upsert ad-group daily rows |
| `packages/db/src/schema.ts` + migration `0010_*` | New columns |
| `packages/config/src/env.ts` | `TIKTOK_*`, `AI_FREE_MODELS` |
| `packages/engine/src/ai/cost.ts` | free models |
| `packages/engine/src/rules/validate-ai.ts` | generic `validatePicks` |
| `packages/engine/src/rules/tiktok-candidates.ts` (+ `.test.ts`, `tiktok-oracle.test.ts`, `__fixtures__/tiktok.ts`) | TikTok rules |
| `packages/engine/src/ai/tiktok-{analysis,optimization,manager,summary}.ts` | TikTok AI stages |
| `packages/clients/src/tiktok.ts` (+ `tiktok.test.ts`) | GET client, paging, allowlist, reads |
| `tools/mock-platforms/src/tiktok.ts` + `index.ts` + `ai.ts` | Mock TikTok + mock AI schemas |
| `apps/worker/src/index.ts` | Adapter routing, deps |

---

### Task 1: Google analyze characterization test

**Files:**
- Create: `apps/worker/src/jobs/analyze/fake-db.ts`, `apps/worker/src/jobs/analyze/google.test.ts`

**Interfaces:**
- Produces: `makeFakeDb(opts: { account: Record<string, unknown>; settings: Record<string, unknown>; recentRuns?: unknown[] }): { module: Partial<typeof import('@ads/db')>; log: FakeLog }` where `FakeLog = { inserts: Array<{ table: string; values: unknown }>; updates: Array<{ table: string; set: unknown }>; drafts: unknown[] }`. Table names come from Drizzle's `getTableName`. `select().from(adAccounts)` returns `[account]`; `select().from(analysisRuns)…limit()` returns `recentRuns ?? []`; `select({spent|total})` returns `[{ spent: '0', total: '0' }]`; `insert(analysisRuns).returning()` returns `[{ id: 'run-1' }]`. `createProposalDraft` pushes to `drafts` and resolves. Task 9 reuses this.

- [ ] **Step 1: Write the test** `google analyze: same run, candidates, drafts and AI calls as before the refactor`. Use `vi.mock('@ads/db', …)` with `makeFakeDb` (pattern of `jobs/measure/google.test.ts`), a fake `GoogleAdsClient` returning the same rows as `tools/mock-platforms` (campaign 42 at 100 THB/day ROAS 6, budget 500 THB; keyword 99 40 clicks/1500 THB/0 conv), and `openai.fetchImpl` that answers with `answerFor` from `tools/mock-platforms/src/ai.ts` (add `"@ads/mock-platforms": "workspace:*"` to worker devDependencies only if boundaries allow; otherwise copy the four canned answers inline). `now = 2026-12-11T03:00:00Z`, trigger `force`. Assert with `toMatchInlineSnapshot()` on: the returned outcome; `log.drafts` mapped to `{changeType, entityKey, before, after, changePct}`; count of `ai_calls` inserts per `stage`; outbox insert `payload`; the final `analysis_runs` update `set` without `finishedAt`.

- [ ] **Step 2: Run it** — `pnpm.cmd --filter @ads/worker test -- analyze/google` → PASS, snapshot written. Read the snapshot: expect `status: 'completed'`, at least one draft `set_campaign_budget` 500→600 (+20%), ai stages analysis/optimization/manager/summary = 1 each.

- [ ] **Step 3: Commit** `test(worker): pin Google analyze behavior before the pipeline refactor`

---

### Task 2: DB columns for ad-group rows and run picks

**Files:**
- Modify: `packages/db/src/schema.ts` (`dailyMetrics`, `analysisRuns`)
- Create: `packages/db/migrations/0010_*.sql` (+ meta via `drizzle-kit generate`)

**Interfaces:**
- Produces: `dailyMetrics.entityLevel` (`text 'entity_level' not null default 'campaign'`), `dailyMetrics.parentExternalId` (`text 'parent_external_id' not null default ''`), `analysisRuns.picks` (`jsonb 'picks'`, nullable), `analysisRuns.protected` (`jsonb 'protected'`, nullable).

- [ ] **Step 1:** Add the four columns. Run `pnpm.cmd --filter @ads/db generate` → one new migration containing exactly 4 `ADD COLUMN`.
- [ ] **Step 2:** `pnpm db:up` then `pnpm.cmd --filter @ads/db migrate` → applies cleanly. `pnpm.cmd --filter @ads/db typecheck test` → PASS.
- [ ] **Step 3: Commit** `feat(db): ad-group level daily metrics and stored AI picks`

---

### Task 3: Shared analyze pipeline, Google as first adapter

**Files:**
- Create: `apps/worker/src/jobs/shared/dates.ts`, `apps/worker/src/jobs/analyze/pipeline.ts`
- Modify: `apps/worker/src/jobs/analyze/google.ts`, `jobs/guard/google.ts`, `jobs/measure/google.ts` (import `bangkokDay` from `../shared/dates.js`), `packages/engine/src/rules/validate-ai.ts`

**Interfaces:**
- Consumes: Task 1 test, Task 2 columns.
- Produces (`pipeline.ts`):
  ```ts
  export interface AnalyzeDeps { db: AppDb; google: GoogleAdsClient | null; tiktok: TikTokClient | null;
    openai: { apiKey: string; model?: string; baseUrl?: string; fetchImpl?: typeof fetch; freeModels?: string[] } | null;
    aiDailyBudgetUsd?: number; appMode?: 'demo' | 'production'; now?: () => Date }
  export interface StageDef<T> { system: string; schemaName: string; jsonSchema: Record<string, unknown>; zod: ZodType<T> }
  export interface Window { curFrom: string; curTo: string; prevFrom: string; prevTo: string; syncFrom: string; syncTo: string }
  export interface AnalyzeCtx { deps: AnalyzeDeps; orgId: string; account: typeof adAccounts.$inferSelect; settings: OrgSettings; window: Window; runId: string }
  export interface Built<C> { hasData: boolean; facts: Record<string, unknown>; findingIds: Set<string>; candidates: C[]; protected: ProtectedItem[] }
  export interface ProtectedItem { level: string; target_id: string; target_name: string; reason: string }
  export interface ApprovedPick<C> { candidate: C; reason: string; expectedImpact: string; risk: string; confidence: number; managerReview: Record<string, unknown> }
  export interface AnalyzeAdapter<C extends { candidate_id: string; kind: string; why: string }, S> {
    platform: 'google' | 'tiktok'; job: string;
    cycleDays(s: OrgSettings): number; maxRevisions(s: OrgSettings): number;
    ready(ctx: AnalyzeCtx): string | null;
    sync(ctx: AnalyzeCtx): Promise<S>;
    build(ctx: AnalyzeCtx, synced: S): Built<C>;
    stages: { analysis: StageDef<{ summary: string; findings: Array<Record<string, unknown>> }>; optimization: StageDef<{ proposals: Pick[] }>; manager: StageDef<{ reviews: Review[] }>; summary: StageDef<{ summary: string }> };
    findingKey: string;                         // 'campaign_id' (Google) | 'target_id' (TikTok)
    toDrafts?(ctx: AnalyzeCtx, approved: ApprovedPick<C>[]): DraftInput[];
  }
  export async function runAnalyze<C, S>(deps: AnalyzeDeps, adapter: AnalyzeAdapter<C, S>, args: { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' }): Promise<AnalyzeOutcome>
  ```
  `Pick` = an item of `googleOptimizationZod`'s `proposals` (`candidate_id, reason, expected_impact, risk, confidence`); `Review` = an item of `googleManagerZod`'s `reviews` (`candidate_id, verdict, confidence, why, revision_notes`). TikTok schemas (Task 8) use the same item shapes.
  `google.ts` exports `googleAdapter` and `runAnalyzeGoogle(deps, args) = runAnalyze(deps, googleAdapter, args)`; `AnalyzeOutcome` and `AnalyzeDeps` re-exported from `google.ts` for existing imports.
- `validatePicks<C extends { candidate_id: string }>(picks, candidates: C[], maxProposals = 8): { valid: ValidatedPick<C>[]; rejected: RejectedPick[] }`.

- [ ] **Step 1:** Move code. `runAnalyze` keeps the exact order of `runAnalyzeGoogle` (account check uses `adapter.platform`; cycle gate uses `adapter.cycleDays`; the error for missing creds is `adapter.ready()`; log `job` from `adapter.job`). Google's sync+KPI+`buildGoogleCandidates` go into `googleAdapter.sync/build`; Google's negative grouping and `singleDraft` go into `googleAdapter.toDrafts`. Each draft's `managerReview` stays as today. When `toDrafts` is absent: skip draft creation, `finish('completed', { …, proposalsCreated: 0, skipReason: 'proposals_disabled', picks: approved.map(toPickRecord) , protected })`, and the summary input carries `proposals_disabled: true`. Store `protected` on every run.
- [ ] **Step 2:** `pnpm.cmd --filter @ads/worker test` → Task 1 snapshot PASSES unchanged (only the `protected: []` field may appear in the final update; if it does, update that single key in the snapshot and say so in the commit body). `pnpm.cmd --filter @ads/engine test`, worker `lint typecheck` → PASS.
- [ ] **Step 3: Commit** `refactor(worker): shared analyze pipeline with Google as an adapter`

---

### Task 4: Config and free local models

**Files:**
- Modify: `packages/config/src/env.ts`, `packages/config/src/config.test.ts`, `packages/engine/src/ai/cost.ts`, `.env.example`
- Test: `packages/engine/src/engine.test.ts` (cost cases)

**Interfaces:**
- Produces: `Env.TIKTOK_APP_ID?`, `TIKTOK_APP_SECRET?`, `TIKTOK_ACCESS_TOKEN?` (optStr), `TIKTOK_API_BASE: string` (url, default `https://business-api.tiktok.com/open_api`), `TIKTOK_API_VERSION` (regex `^v\d+\.\d+$`, default `v1.3`), `TIKTOK_TEST_ADVERTISER_IDS: string[]` (comma list, each `^\d+$`, default `[]`), `AI_FREE_MODELS: string[]` (default `[]`); `estimateAiCostUsd(model, inputTokens, outputTokens, freeModels: string[] = []): number | null` → `0` when `model ∈ freeModels`; `isLocalBaseUrl(url?: string): boolean` exported from `packages/config` (host `localhost` or `127.0.0.1`).

- [ ] **Step 1: Failing tests** in `config.test.ts`:
  - `parses TIKTOK_TEST_ADVERTISER_IDS "7000000000000000001, 7000000000000000002"` → `['7000000000000000001','7000000000000000002']`
  - `rejects a non-numeric advertiser id "abc"`
  - `demo with TIKTOK_ACCESS_TOKEN and empty allowlist fails with "TIKTOK_TEST_ADVERTISER_IDS is required in demo"`
  - `isLocalBaseUrl('http://localhost:11434') === true`, `('http://127.0.0.1:4020') === true`, `('https://api.openai.com') === false`, `(undefined) === false`
  and in engine: `estimateAiCostUsd('qwen2.5:3b', 1000, 1000, ['qwen2.5:3b']) === 0`, `estimateAiCostUsd('qwen2.5:3b', 1, 1) === null`.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 3:** In `pipeline.ts` `callAi`, pass `deps.openai?.freeModels` to both `estimateAiCostUsd` calls; worker tests still PASS.
- [ ] **Step 4:** `.env.example`: add `AI_FREE_MODELS=                  # comma list priced at 0, honoured only when OPENAI_BASE_URL is localhost (e.g. qwen2.5:3b via Ollama)`.
- [ ] **Step 5: Commit** `feat(config): TikTok env, advertiser allowlist and free local models`

---

### Task 5: TikTok read client

**Files:**
- Create: `packages/clients/src/tiktok.ts`, `packages/clients/src/tiktok.test.ts`
- Modify: `packages/clients/src/index.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TikTokClientOptions { baseUrl: string; version: string; accessToken: string; allowAdvertiser: (id: string) => boolean; fetchImpl?: typeof fetch }
  export interface TikTokClient { get(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>>; getAll(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]> }
  export function createTikTokClient(o: TikTokClientOptions): TikTokClient
  export interface TikTokCampaign { campaignId: string; campaignName: string; operationStatus: string; budgetMode: string; budget: number; budgetAutoAdjust: string; isSmartPerformance: boolean; upgradedSmartPlus: boolean }
  export interface TikTokAdGroup { adgroupId: string; adgroupName: string; campaignId: string; operationStatus: string; secondaryStatus: string; budgetMode: string; budget: number; currentBudget: number | null; budgetAutoAdjust: string; createTime: string; modifyTime: string; isSmartPerformance: boolean; upgradedSmartPlus: boolean }
  export interface TikTokAdGroupDay { adgroupId: string; adgroupName: string; campaignId: string; campaignName: string; date: string; spend: number; impressions: number; clicks: number; results: number; value: number }
  export function fetchTikTokCampaigns(c: TikTokClient, advertiserId: string): Promise<TikTokCampaign[]>
  export function fetchTikTokAdGroups(c: TikTokClient, advertiserId: string, campaignIds: string[]): Promise<TikTokAdGroup[]>
  export function fetchTikTokAdGroupDaily(c: TikTokClient, advertiserId: string, from: string, to: string, metrics: { result: string; value: string }): Promise<TikTokAdGroupDay[]>
  ```
  `get`: throws `PlatformError` before fetch when `allowAdvertiser(params.advertiser_id)` is false (message contains `not in TIKTOK_TEST_ADVERTISER_IDS`); object/array params JSON-stringified in the query; `code !== 0` → `PlatformError` with `code` `AUTH` for 40001/40002/40105, `RATE_LIMIT` for 40100/40133, else `PLATFORM_REJECTED`, detail = TikTok `message`. `getAll` loops `page` from 1 with `page_size` 1000 (report) / 1000 (get) until `page_info.total_page`. Campaign ids filter chunks of 100. Strings like `"1000.00"` → numbers; `budget_auto_adjust_strategy` missing → `'UNSET'`.

- [ ] **Step 1: Failing tests** (fake `fetchImpl` recording URLs):
  - `refuses an advertiser outside the allowlist without calling fetch` (fetch call count 0)
  - `sends Access-Token header and JSON-encoded filtering`
  - `code 40001 throws PlatformError AUTH`; `code 40100 throws RATE_LIMIT` (Review Focus 1)
  - `walks pages until total_page` (3 pages → 3 calls, rows concatenated)
  - `merges legacy and smart_plus campaigns, de-duplicated, smart_plus wins` (Review Focus 4)
  - `parses string budgets and defaults budgetAutoAdjust to UNSET` (Review Focus 3)
  - `report rows map result/value metrics by the configured names`
- [ ] **Step 2:** Run → FAIL; implement; run → PASS. `pnpm.cmd --filter @ads/clients lint typecheck`.
- [ ] **Step 3:** Confirm `grep -n "POST" packages/clients/src/tiktok.ts` returns nothing.
- [ ] **Step 4: Commit** `feat(clients): read-only TikTok client with advertiser allowlist`

---

### Task 6: Mock TikTok endpoints

**Files:**
- Create: `tools/mock-platforms/src/tiktok.ts`
- Modify: `tools/mock-platforms/src/index.ts`

**Interfaces:**
- Produces: `handleTikTok(url: URL, headers: IncomingHttpHeaders): { status: number; body: unknown } | null` (null = not a TikTok path). Constants exported: `MOCK_ADVERTISER = '7000000000000000001'`. Data relative to `bangkokDay` (D-16..D-1):
  - Campaign `c-manual` "Manual A" (`ENABLE`, `BUDGET_MODE_INFINITE`): ad group `ag-good` (budget 1000 `BUDGET_MODE_DAY`, created 60 days ago, modified 30 days ago, 200 THB/day spend, 4 conversions/day, value 1600/day → ROAS 8) and `ag-bad` (budget 800 DAY, same ages, 300 THB/day, 0 conversions).
  - Campaign `c-smart` "Smart+ B" (upgraded, from `smart_plus/campaign/get/` only): ad group `ag-scale` (budget 1500, `budget_auto_adjust_strategy: SCALE_BUDGET`, ROAS 8 data).
  - Paths: `/open_api/v1.3/{campaign/get/, smart_plus/campaign/get/, adgroup/get/, smart_plus/adgroup/get/, report/integrated/get/}`; missing `Access-Token` → `{code: 40001}`; other advertiser → `{code: 40002}`.

- [ ] **Step 1:** Implement; wire in `index.ts` before the 404 branch; update the file's top comment.
- [ ] **Step 2:** `pnpm.cmd --filter @ads/mock-platforms start` then `curl -s -H "Access-Token: x" "http://127.0.0.1:4020/open_api/v1.3/adgroup/get/?advertiser_id=7000000000000000001"` → `code: 0` with 2 ad groups; without the header → `code: 40001`. Lint + typecheck pass.
- [ ] **Step 3: Commit** `feat(mock-platforms): TikTok read endpoints`

---

### Task 7: TikTok candidate rules with legacy oracle

**Files:**
- Create: `packages/engine/src/rules/tiktok-candidates.ts`, `tiktok-candidates.test.ts`, `tiktok-oracle.test.ts`, `packages/engine/src/rules/__fixtures__/tiktok.ts`
- Modify: `packages/engine/src/index.ts`

**Interfaces:**
- Consumes: shapes of Task 5 (`TikTokCampaign`, `TikTokAdGroup`, `TikTokAdGroupDay`) re-declared structurally in engine (engine must not import `@ads/clients`).
- Produces:
  ```ts
  export interface TikTokRules { targetCpa: number; targetRoas: number; minResults: number; minAgeDays: number; learningConversions: number; pauseMinSpend: number; stepPct: number /* already min(…,30) */ }
  export type TikTokCandidate = { candidate_id: string; kind: 'tiktok_set_adgroup_budget' | 'tiktok_set_campaign_budget' | 'tiktok_pause_adgroup'; level: 'adgroup' | 'campaign'; target_id: string; target_name: string; campaign_id: string; campaign_name: string; before_amount: number; proposed_amount: number; change_pct: number; why: string; metrics: TikTokKpi; previous_7_days: TikTokKpi; evidence: Array<{ label: string; value: string }> }
  export function buildTikTokCandidates(input: { campaigns; adGroups; days; window: { from; to; prevFrom; prevTo }; today: string /* Bangkok YYYY-MM-DD */ }, rules: TikTokRules): { candidates: TikTokCandidate[]; protected: ProtectedItem[]; campaignsKpi: unknown[]; adgroupsKpi: unknown[]; accountTotals: TikTokKpi; accountTotalsPrev: TikTokKpi }
  ```
  Thai `why`/`reason`/evidence strings copied verbatim from the legacy file. `kind` = legacy `action`.

- [ ] **Step 1: Oracle test** `matches legacy tiktok-build-candidates.js on the shared fixture`: build n8n stubs (`$('Workflow Config').first().json`, `$(name).all()` returning `[{ json: { code: 0, data: { list } } }]`, `$now`, `DateTime.fromISO`, `$getWorkflowStaticData` → `{}`) as a ~40-line `DateTime` stub implementing only `setZone`, `startOf('day')`, `minus({days})`, `toISODate()`, `diff(other,'days').days`; load the legacy file with `new Function('$', '$now', 'DateTime', '$getWorkflowStaticData', source)`. Fixture (in `__fixtures__/tiktok.ts`): legacy-only cases — good ROAS ad group (up), bad CPA ad group (down), zero-result big spender with a sibling (pause), last live ad group (protected "สุดท้าย"), young ad group (protected), modified inside window (protected), CBO campaign day budget (campaign up). Assert candidates and protected lists deep-equal after mapping legacy `action→kind`.
- [ ] **Step 2: Intentional-change tests** in `tiktok-candidates.test.ts`:
  - `Upgraded Smart+ ad group is judged like manual` (legacy would protect it)
  - `budget_auto_adjust SCALE_BUDGET is protected with reason containing "TikTok ปรับงบเองอยู่"`
  - `BUDGET_MODE_DYNAMIC_DAILY_BUDGET gets no budget candidate but can still be paused`
  - `legacy Smart+ (is_smart_performance_campaign, not upgraded) stays protected`
  - `ad group with no report rows has zero KPI and no candidate` (Review Focus 2)
  - `budget 0 (CBO ad group) gives no ad group budget candidate` (Review Focus 3)
  - `step never exceeds 30 even if stepPct is 50`
- [ ] **Step 3:** Run → FAIL; implement; run → PASS. Record the 3 intentional changes in `docs/design/06-rules-kpi-engine.md` (TikTok section) with a link to the spec.
- [ ] **Step 4: Commit** `feat(engine): TikTok candidate rules ported from legacy with Smart+ support`

---

### Task 8: TikTok AI stages and mock answers

**Files:**
- Create: `packages/engine/src/ai/tiktok-analysis.ts`, `tiktok-optimization.ts`, `tiktok-manager.ts`, `tiktok-summary.ts`
- Modify: `packages/engine/src/index.ts`, `tools/mock-platforms/src/ai.ts`, `tools/mock-platforms/src/ai.test.ts`

**Interfaces:**
- Produces per stage `TIKTOK_<STAGE>_SYSTEM`, `TIKTOK_<STAGE>_SCHEMA_NAME` (`tiktok_analysis`, `tiktok_optimization`, `tiktok_manager_review`, `tiktok_run_summary`), `tiktok<Stage>JsonSchema`, `tiktok<Stage>Zod`. Shapes equal Google's, except analysis findings use `target_id` instead of `campaign_id`. Systems are adapted from `legacy/n8n/prompts/tiktok-*.md`, in English like the Google ones, and must say: pick only listed `candidate_id`s, never write numbers not in the input, no validate-only exists for TikTok, summary must say no cards were sent while TikTok writing is off.

- [ ] **Step 1: Failing tests** in `ai.test.ts`: `answerFor` for each of the four TikTok names passes its Zod; manager answer echoes exactly the given candidate ids.
- [ ] **Step 2:** Implement stages + mock answers; run → PASS; engine + mock lint/typecheck.
- [ ] **Step 3: Commit** `feat(engine): TikTok AI stage schemas and prompts`

---

### Task 9: TikTok adapter

**Files:**
- Create: `apps/worker/src/jobs/analyze/tiktok.ts`, `apps/worker/src/jobs/analyze/tiktok.test.ts`, `apps/worker/src/jobs/sync/tiktok-daily.ts`

**Interfaces:**
- Consumes: Tasks 2–8.
- Produces: `tiktokAdapter: AnalyzeAdapter<TikTokCandidate, TikTokSynced>`, `runAnalyzeTikTok(deps, args)`, `upsertTikTokDaily(tx, orgId, adAccountId, days: TikTokAdGroupDay[], groups: TikTokAdGroup[]): Promise<void>` (rows `platform 'tiktok'`, `entityLevel 'adgroup'`, `parentExternalId = campaignId`, `budgetAmount` = budget when `BUDGET_MODE_DAY` else 0, `channelType = budgetMode`, `status = operationStatus/secondaryStatus`, `conversions = results`, `conversionsValue = value`).
- `ready`: `deps.tiktok` null → `'TikTok credentials are not configured'`; `deps.appMode === 'demo' && !account.isTest` → `'demo mode: account is not a test account'`.
- Rules: `stepPct = min(tiktok_budget_step_pct, max_budget_change_pct, 30)`, `findingKey = 'target_id'`, no `toDrafts`, `cycleDays = tiktok_cycle_days`, `maxRevisions = tiktok_manager_max_revisions`, `job = 'analyze.tiktok'`.

- [ ] **Step 1: Failing tests** (fake db from Task 1, fake TikTok client from canned Task 6 data, mock AI via `fetchImpl`):
  - `completes with proposals_disabled, stores picks and protected, creates no drafts` → outcome `completed`, `log.drafts.length === 0`, final update `skipReason 'proposals_disabled'`, `picks` has ids ⊂ {`budget-ag-good-up`, `pause-ag-bad`}, `protected` contains `ag-scale`
  - `upserts ad-group rows with entity_level adgroup`
  - `TikTok code 40001 during sync → failed "sync failed"` (Review Focus 1)
  - `demo + non-test account → failed with the ready() message and no TikTok call`
  - `a pick for ag-scale (protected) is rejected and not stored` (mock AI answer injected to pick `budget-ag-scale-up`) (Review Focus 5)
- [ ] **Step 2:** Run → FAIL; implement; run → PASS; worker lint/typecheck.
- [ ] **Step 3: Commit** `feat(worker): TikTok analyze adapter (no proposals yet)`

---

### Task 10: Wiring, docs, end-to-end check

**Files:**
- Modify: `apps/worker/src/index.ts`, `docs/design/04-platform-adapters.md` (§6.1 mark read side built), `docs/design/14-roadmap-open-questions.md`, `docs/handoffs/2026-12-08-m3-handoff.md` (append dated line)

**Interfaces:**
- `ADAPTERS: Record<'google' | 'tiktok', (deps, args) => Promise<AnalyzeOutcome>>`. `JOB_ANALYZE_ALL` selects all enabled accounts, skips platforms with `enable_<platform>` false in org settings (`loadOrgSettings`) or no adapter (log `analyze.skip` with `reason`). `analysis.force` routes by account platform. Deps: `tiktok = env.TIKTOK_ACCESS_TOKEN ? createTikTokClient({ baseUrl: env.TIKTOK_API_BASE, version: env.TIKTOK_API_VERSION, accessToken, allowAdvertiser: env.APP_MODE === 'demo' ? (id) => env.TIKTOK_TEST_ADVERTISER_IDS.includes(id) : () => true }) : null`; `openai.freeModels = isLocalBaseUrl(env.OPENAI_BASE_URL) ? env.AI_FREE_MODELS : []`; `appMode = env.APP_MODE`.

- [ ] **Step 1:** Wire; `pnpm.cmd lint && pnpm.cmd typecheck && pnpm.cmd test && pnpm.cmd boundaries` → all PASS.
- [ ] **Step 2: E2E on mocks.** Ask the user to add to `.env` (do not edit it yourself): `TIKTOK_ACCESS_TOKEN=mock`, `TIKTOK_API_BASE=http://127.0.0.1:4020/open_api`, `TIKTOK_TEST_ADVERTISER_IDS=7000000000000000001`. Seed a TikTok account (`platform 'tiktok'`, `external_id 7000000000000000001`, `is_test true`) and set org setting `enable_tiktok=true`. Run mock-platforms, mock-smartboss, worker; enqueue `analysis.force`. Expected: run `completed`, `skip_reason proposals_disabled`, 2 candidates, `protected` has `ag-scale`, 0 rows in `proposals` for tiktok, 1 outbox message.
- [ ] **Step 3: Allowlist check.** Set `TIKTOK_TEST_ADVERTISER_IDS=1`, rerun → run `failed` with the allowlist message; mock log shows no TikTok request.
- [ ] **Step 4: Ollama run.** User sets `OPENAI_BASE_URL=http://localhost:11434`, `OPENAI_API_KEY=ollama`, `AI_FREE_MODELS=qwen2.5:3b`, org `ai_models` all `qwen2.5:3b`. Rerun. Expected: run ends `completed` or `failed` (schema), `ai_calls` rows have `cost_usd = 0`. Write the outcome and AI quality notes into the handoff line.
- [ ] **Step 5: Commit** `feat(worker): route analyze by platform and enable TikTok on mocks` (+ docs).
