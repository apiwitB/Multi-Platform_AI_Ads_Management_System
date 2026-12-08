# Budget Guard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An hourly job that warns about Google Ads overspend and sends budget-cut cards for a person to approve.

**Architecture:** All decisions are pure functions in `packages/engine/src/rules/guard.ts`. The worker job only reads (Google, DB), calls them, and writes proposals/alerts through the existing outbox. Nothing here writes to Google.

**Tech Stack:** TypeScript, vitest, Drizzle/Postgres, BullMQ. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-08-budget-guard-design.md` (rule oracle: `legacy/n8n/code/guard-decide.js`, do not edit it)

## Global Constraints

- Never raise a budget. Never cut more than `min(max_budget_change_pct, 30)` percent.
- The guard job must not import `@ads/execute` or call `GoogleAdsClient.mutate` (no `validateOnly` either).
- Every proposal status change goes through `transition()`; every card/message goes through the outbox.
- New table has `org_id` + RLS.
- Time zone is `Asia/Bangkok` (UTC+7, no DST). Money format: `'฿' + Math.round(n).toLocaleString('en-US')`.
- Demo mode processes only `is_test` accounts; customer `8969288097` is always skipped.
- Do not read or edit `.env`. Do not commit or push unless the user asks; "Checkpoint" steps mean stop and check `git status`.
- Checks for a touched package: `pnpm.cmd --filter <pkg> test|typecheck|lint`, plus `pnpm.cmd boundaries`.

## Review Focus

1. Month edges: day 1, last day of month, and a UTC time that is already the next month in Bangkok. (Task 1)
2. No enabled campaigns, or `daily` is 0: no cuts, no division by zero. (Task 1)
3. A tiny budget where the rounded-up target is not below the current amount: no card. (Task 1)
4. Google rows with `costMicros` as string or missing: counted as numbers, missing = 0, never `NaN`. (Task 2)
5. A card sent at the same moment its proposal is cancelled: SmartBoss must receive a cancel update. (Tasks 4, 6)

---

### Task 1: `guardDecide`

**Files:**
- Create: `packages/engine/src/rules/guard.ts`, `packages/engine/src/rules/guard.test.ts`
- Modify: `packages/engine/src/index.ts` (add `export * from './rules/guard.js';`)

**Interfaces (Produces):**
```ts
export interface GuardBudget { resource: string; campaignId: string; campaignName: string; amount: number; referenceCount: number; campaignCount: number }
export interface GuardInput { now: Date; monthlyBudget: number; spentBeforeToday: number; spentToday: number; budgets: GuardBudget[]; maxChangePct: number; fastPct: number }
export interface GuardCut extends GuardBudget { target: number; changePct: number } // changePct is negative, 2 decimals
export interface GuardDecision {
  status: 'not_set' | 'ok' | 'full' | 'over';
  projected: number; recommendedDaily: number;
  cuts: GuardCut[];   // not shared: these become cards
  shared: GuardCut[]; // referenceCount > 1 or campaignCount > 1: alert only
  fast: { spentToday: number; expectedByNow: number; overPct: number } | null;
}
export function guardDecide(input: GuardInput): GuardDecision;
```

- [ ] **Step 1: Write the failing tests** (`guard.test.ts`). Base input: `now = new Date('2026-12-08T08:00:00Z')` (15:00 Bangkok, 24 days left including today), `monthlyBudget: 10000`, `spentBeforeToday: 700`, `spentToday: 100`, one budget `{resource:'b1', campaignId:'42', campaignName:'Search A', amount:500, referenceCount:1, campaignCount:1}`, `maxChangePct: 30`, `fastPct: 50`.

| test | change to base | expect |
|---|---|---|
| over pace cuts | — | `status 'over'`, `projected 12700`, `recommendedDaily 387.5`, `cuts[0].target 388`, `cuts[0].changePct -22.4`, `fast null` |
| cut capped at 30% | `monthlyBudget: 3000` | `cuts[0].target 350`, `changePct -30` |
| cap never above 30 | `monthlyBudget: 3000, maxChangePct: 90` | `target 350` |
| within 103% | `monthlyBudget: 12400` | `status 'ok'`, `cuts []` |
| month budget used | `spentBeforeToday: 9950` | `status 'full'`, `cuts []`, `fast null` |
| not set | `monthlyBudget: 0` | `status 'not_set'`, `cuts []`, `shared []`, `fast null` |
| shared budget | `campaignCount: 2` | `cuts []`, `shared.length 1` |
| shared by reference | `referenceCount: 3` | `cuts []`, `shared.length 1` |
| fast after 10:00 | `spentToday: 500` (expected 312.5) | `fast.overPct 60` |
| not fast before 10:00 | `now: 2026-12-08T02:00:00Z, spentToday: 500` | `fast null` |
| day 1 | `now: 2026-12-01T08:00:00Z, spentBeforeToday: 0` | `projected 15500` |
| last day | `now: 2026-12-31T08:00:00Z, spentBeforeToday: 9800` | `projected 10300`, `status 'ok'` |
| Bangkok month rollover | `now: 2026-12-31T18:00:00Z, spentBeforeToday: 0` (1 Jan in Bangkok) | `projected 15500` |
| no campaigns | `budgets: []` | `status 'ok'`, `cuts []`, `fast null` |
| tiny budget | `budgets amount: 1, monthlyBudget: 10, spentBeforeToday: 5` | `cuts []` |
| never raises | any of the above | every `cut.target < cut.amount` |

- [ ] **Step 2:** `pnpm.cmd --filter @ads/engine test` → fails, `guardDecide` not found.
- [ ] **Step 3: Implement.** Bangkok parts: `new Date(now.getTime() + 7*3600_000)` then `getUTC*`. `daysLeft = max(1, daysInMonth - day + 1)`. Order: `not_set` → `full` (`before + today >= M`) → `over` (`daily > 0 && before + daily*daysLeft > M*1.03`) → `ok`. `daily` = sum of `amount` over unique budgets. `target = max(1, ceil(max(amount*rec/daily, amount*(1-cap))))`, `cap = min(maxChangePct, 30)/100`, keep only `target < amount`. `fast` is evaluated when not `full`/`not_set`: `hour >= 10 && expected > 0 && today/expected > 1 + fastPct/100`, `expected = daily*(hour + minute/60)/24`, `overPct = round((today/expected - 1)*100)`.
- [ ] **Step 4:** engine `test`, `typecheck`, `lint` pass.
- [ ] **Step 5: Checkpoint.**

---

### Task 2: Row parsing, skip rules, conflict plan, alert texts

**Files:** Modify `packages/engine/src/rules/guard.ts`, `guard.test.ts`

**Interfaces (Produces):**
```ts
export function parseGuardRows(spendRows: unknown[], budgetRows: unknown[], today: string): { spentBeforeToday: number; spentToday: number; budgets: GuardBudget[] };
export function guardSkipReason(i: { enabled: boolean; appMode: 'demo' | 'production'; isTest: boolean; customerId: string; monthlyBudget: number }):
  'disabled' | 'blocked_account' | 'demo_live' | 'no_monthly_budget' | null;
export interface OpenBudgetProposal { id: string; entityKey: string; status: 'draft' | 'pending' | 'approved' | 'executing'; beforeAmount: number; afterAmount: number }
export function planGuard(decision: GuardDecision, open: OpenBudgetProposal[]): {
  cancel: Array<{ id: string; from: 'draft' | 'pending' }>;
  cards: GuardCut[];
  stuckIncreases: OpenBudgetProposal[]; // approved/executing increases, alert only
};
export type GuardAlertKind = 'full' | 'fast' | 'shared' | 'conflict';
export function guardAlertText(kind: GuardAlertKind, d: GuardDecision, ctx: { monthlyBudget: number; spent: number; topTerms: Array<{ term: string; cost: number }>; stuck: number }): string;
```

Row shapes (Google REST): spend `{ segments: { date }, metrics: { costMicros } }`; budget `{ campaign: { id, name, campaignBudget }, campaignBudget: { amountMicros, referenceCount } }`. Group budgets by `campaign.campaignBudget`; first campaign gives `campaignId`/`campaignName`; `campaignCount` counts campaigns in the group.

Rules for `planGuard`: only when `decision.status` is `full` or `over` (otherwise all three lists empty). An increase is `afterAmount > beforeAmount`. Draft/pending increases → `cancel`; approved/executing increases → `stuckIncreases`. A cut becomes a card unless an open proposal with `entityKey === 'budget-' + campaignId` remains (is not in `cancel`).

Texts (Thai, from the legacy file):
- `full`: `⛔ ใช้ครบงบเดือนแล้ว ฿X จาก ฿M\nระบบยังไม่ได้หยุดแคมเปญ กรุณาหยุดเองใน Google Ads`
- `fast`: `⚠️ วันนี้ใช้เงินเร็วกว่าแผน N%\nใช้แล้ว ฿X / แผนถึงตอนนี้ ฿Y` + (if terms) `\nคำค้นที่ใช้เงินมากสุด: term ฿c, …`
- `shared`: one line per shared budget: `⚠️ <campaignName>: ควรลด ฿a → ฿t แต่ระบบไม่แก้งบร่วม กรุณาปรับเองใน Google Ads`
- `conflict`: `⚠️ มีข้อเสนอเพิ่มงบ N รายการที่อนุมัติแล้ว ยกเลิกอัตโนมัติไม่ได้ ทั้งที่งบเดือนใกล้เกินหรือครบแล้ว`

- [ ] **Step 1: Write failing tests.**
  - `parseGuardRows`: rows with `costMicros: '100000000'` on yesterday and today, one row with no `costMicros` → `spentBeforeToday 100`, `spentToday 100`, no `NaN`; two campaigns sharing one resource → one budget, `campaignCount 2`.
  - `guardSkipReason`: one case per return value; `customerId '896-928-8097'` → `blocked_account` even in production.
  - `planGuard`: pending increase on `budget-42` → cancelled and card created; pending decrease on `budget-42` → no cancel, no card; approved increase → in `stuckIncreases`, no card for that entity; status `ok` with a pending increase → all empty.
  - `guardAlertText('full', …, { monthlyBudget: 10000, spent: 10050, … })` contains `฿10,050 จาก ฿10,000`; `fast` with no terms has no `คำค้น` line.
- [ ] **Step 2:** run, see them fail.
- [ ] **Step 3: Implement.** Use `BLOCKED_GOOGLE_CUSTOMER_IDS` from `../policy/assert-allowed.js` (compare digits only).
- [ ] **Step 4:** engine `test`, `typecheck`, `lint`, and `pnpm.cmd boundaries` pass.
- [ ] **Step 5: Checkpoint.**

---

### Task 3: `guard_alerts` table, dedupe key on drafts

**Files:**
- Modify: `packages/db/src/schema.ts`, `packages/db/src/proposals.ts`, `packages/db/src/proposals.test.ts`, `packages/db/src/index.ts`
- Create: `packages/db/src/guard-alerts.ts`, two migrations under `packages/db/migrations/`

**Interfaces (Produces):**
```ts
export const guardAlerts; // id, orgId, adAccountId (fk), date text 'YYYY-MM-DD', kind text, createdAt; unique(adAccountId, date, kind)
export async function claimGuardAlert(tx: Pick<AppDb, 'insert'>, row: { orgId: string; adAccountId: string; date: string; kind: string }): Promise<boolean>; // true only for the first insert
// DraftInput gains: dedupeKey?: string | null
export function draftConflict(err: unknown): 'open_entity' | 'dedupe' | null;
```

- [ ] **Step 1: Failing test** in `proposals.test.ts`: `draftConflict` returns `'open_entity'` for cause `{code:'23505', constraint:'proposals_open_entity_uq'}`, `'dedupe'` for `proposals_dedupe_uq`, `null` for `new Error('x')`.
- [ ] **Step 2:** `pnpm.cmd --filter @ads/db test` fails.
- [ ] **Step 3:** Implement `draftConflict`, make `describeDraftError` use it (same output as now), store `dedupeKey: input.dedupeKey ?? null`, add the table and `claimGuardAlert` (`onConflictDoNothing().returning()`), export from `index.ts`.
- [ ] **Step 4:** `pnpm.cmd --filter @ads/db generate` (creates `0006_*.sql`), then `pnpm.cmd --filter @ads/db generate --custom --name m4_guard_rls` and fill it with the `DO $$` block from `0004_m3_rls.sql` using `ARRAY['guard_alerts']`.
- [ ] **Step 5:** `pnpm.cmd db:up`, `pnpm.cmd --filter @ads/db migrate`; then confirm RLS:
  `docker exec ads-agent-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\d guard_alerts"'` shows `tenant_isolation` and the unique index.
- [ ] **Step 6:** db `test`, `typecheck`, `lint` pass. **Checkpoint.**

---

### Task 4: Outbox must not publish cancelled proposals

**Files:** Modify `apps/worker/src/jobs/outbox/drain.ts`

**Interfaces (Consumes):** `enqueueOutbox`, `transition`, `withOrg`, `proposals` from `@ads/db`.

- [ ] **Step 1:** In the `card.create` case, before calling SmartBoss, read the proposal status. If it is `'cancelled'`, do not send; return `{ ok: false, status: 410, error: 'proposal cancelled' }` (the existing code marks 4xx rows `dead`).
- [ ] **Step 2:** After a successful `createCard`, if `transition(draft → pending)` returned `null`, re-read the status; if `'cancelled'`, enqueue `card.update` with payload `{ external_id: <proposalId>, status: 'cancelled', message: 'ยกเลิกแล้ว: งบเดือนใกล้เกินหรือครบ' }`.
- [ ] **Step 3:** `pnpm.cmd --filter @ads/worker typecheck` and `lint` pass. The worker has no test setup; both paths are checked against the database in Task 6.
- [ ] **Step 4: Checkpoint.**

---

### Task 5: The job and its schedule

**Files:**
- Create: `apps/worker/src/jobs/guard/google.ts`
- Modify: `apps/worker/src/schedules.ts`, `apps/worker/src/index.ts`

**Interfaces:**
- Consumes: Tasks 1–3; `bangkokDay` from `../analyze/google.js`; `loadOrgSettings`; `AccountOverridesSchema` from `@ads/config`.
- Produces: `runGuardGoogle(deps: { db: AppDb; google: GoogleAdsClient | null; appMode: 'demo' | 'production'; now?: () => Date }, args: { orgId: string; adAccountId: string }): Promise<{ status: 'ok' | 'skipped' | 'failed'; reason?: string; cards: number; alerts: number; cancelled: number }>`; `JOB_GUARD_ALL = 'guard-google-all'`, `GUARD_CRON = '5 * * * *'` (tz `Asia/Bangkok`).

Queries (`today = bangkokDay(0, now)`, `monthStart = today.slice(0, 8) + '01'`):
```
SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '<monthStart>' AND '<today>'
SELECT campaign.id, campaign.name, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.reference_count FROM campaign WHERE campaign.status = 'ENABLED'
SELECT search_term_view.search_term, metrics.cost_micros FROM search_term_view WHERE segments.date = '<today>' ORDER BY metrics.cost_micros DESC LIMIT 5   -- only when decision.fast
```

- [ ] **Step 1:** Flow: load account (must be enabled Google) → settings and overrides → `guardSkipReason` (`enabled: settings.enable_budget_guard`) → no Google client: `skipped 'google_not_configured'` → read rows inside `try`; on error log `guard.error` and return `failed` with nothing written → `guardDecide` → load open `set_campaign_budget` proposals of this account (`status in draft,pending,approved,executing`; amounts from `before.amount` / `after.amount`) → `planGuard`.
- [ ] **Step 2:** For each `cancel`: in one `withOrg` transaction, `transition({ from: [from], to: 'cancelled', actor: { type: 'system' }, note: 'budget guard' })`; if it returned a row and `from === 'pending'`, enqueue `card.update` (payload as Task 4 Step 2). If `from === 'draft'`, Task 4 handles it. A draft that became pending in between returns `null`: retry once with `from: ['pending']`.
- [ ] **Step 3:** For each card, `createProposalDraft` with: `platform 'google'`, `source 'guard'`, `changeType 'set_campaign_budget'`, `entityLevel 'campaign'`, `entityExternalId campaignId`, `entityKey 'budget-' + campaignId`, `dedupeKey 'guard-cut-' + resource + '-' + today`, `target { customerId, campaignId, budgetResource: resource }`, `targetLabel 'งบรายวัน "<name>"'`, `before { amount }`, `after { amount: target }`, `changePct`, `reason 'คาดว่าทั้งเดือนใช้ ฿P เกินงบ ฿M จึงลดงบรายวัน'`, `evidence` = `ใช้ถึงเมื่อวาน`, `คาดใช้ทั้งเดือน`, `งบรายวันรวมที่ควรตั้ง`, `confidence 100`, `expiresAt new Date(today + 'T23:59:59+07:00')`. A `draftConflict(err) !== null` is skipped silently; any other error is logged and the loop continues.
- [ ] **Step 4:** Alerts: `full` when status `full`; `fast` when `decision.fast`; `shared` when status `over` and `decision.shared.length`; `conflict` when `stuckIncreases.length`. Each: in one transaction, `claimGuardAlert` and only if `true`, `enqueueOutbox({ kind: 'message', payload: { text } })`.
- [ ] **Step 5:** Register the scheduler in `registerSchedules`; in `index.ts` handle `JOB_GUARD_ALL` like `JOB_ANALYZE_ALL` (all enabled Google accounts, per-account `try/catch`), passing `appMode: env.APP_MODE`. Log one `guard.done` line per account.
- [ ] **Step 6:** worker `typecheck`, `lint`, `pnpm.cmd boundaries` pass; `Grep` for `mutate` and `@ads/execute` under `apps/worker/src/jobs/guard` finds nothing. **Checkpoint.**

---

### Task 6: Mock data, seed, end-to-end check, docs

**Files:**
- Modify: `tools/mock-platforms/src/index.ts`, `packages/db/package.json` (script `"seed:demo-guard": "tsx scripts/seed-demo-guard.ts"`), `docs/design/03-jobs-scheduling.md`, `docs/design/06-rules-kpi-engine.md`, `docs/handoffs/2026-12-08-m3-handoff.md`
- Create: `packages/db/scripts/seed-demo-guard.ts`

- [ ] **Step 1:** Mock `searchStream`: `FROM customer WHERE segments.date` → one row per day in the `BETWEEN` range, `costMicros '100000000'`; `FROM campaign WHERE campaign.status` → campaign `42` `Search A`, budget `customers/1234567890/campaignBudgets/555`, `amountMicros` from `state.budgetMicros`, `referenceCount '1'`. Place both branches before the existing `FROM campaign` ones if the match strings could overlap.
- [ ] **Step 2:** Seed script, same guards as `seed-demo-metrics.ts` (demo org, account `1234567890`, refuse unless `is_test`): merge `{ monthly_budget: 10000 }` into `overrides`.
- [ ] **Step 3: End to end.** Ask the user before stopping any worker of theirs (two workers share the outbox). Run mock platforms, mock SmartBoss, and one worker with mock values as process env vars (`REDIS_URL=redis://127.0.0.1:6379/1`; values in `docs/handoffs/2026-12-08-next-tasks.md` T4/T5). Add job `guard-google-all` to queue `system` on db 1.
  Expected on 2026-12-08: `status ok`; for `budget-42` a card `500 → 388` **only if no open `budget-42` proposal blocks it**. An older open `budget-42` draft exists in the demo DB with an increase or a cut: record which, and expect it to be cancelled (increase) or to block the card (cut).
  On other dates compute the expected numbers from the spec formula first. From about day 22 `monthly_budget 10000` is no longer exceeded; lower it in the seed script.
- [ ] **Step 4:** Add the job again: no new card, no new message.
- [ ] **Step 5:** Cancel race check: with mock SmartBoss stopped, create a guard card (fresh `dedupe_key`), cancel that proposal by running the guard path or `transition`, start mock SmartBoss → the outbox row is `dead` with `proposal cancelled` and `/__requests` has no `POST /cards` for that id.
- [ ] **Step 6:** Docs: in `06` §Budget Guard note that `monthly_budget = 0` skips the account and that auto-apply is not implemented; in `03` remove `validateOnly` from the guard row; add the results to the handoff.
- [ ] **Step 7:** `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd test`, `pnpm.cmd boundaries` all pass. Stop every process you started. **Checkpoint.**
