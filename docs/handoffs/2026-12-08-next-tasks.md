# Next tasks after M3 — work orders for a small model

Read this whole file before starting. Do **one task at a time**, in order. Each task lists the files to touch, the exact change, and how to check it. If a check fails and the fix is not obvious, **stop and report**; do not guess.

Background: `docs/handoffs/2026-12-08-m3-handoff.md` (state of the repo), `CLAUDE.md` (iron rules).

## Rules for every task

- Never print, copy or commit values from `.env`. If a task needs a new `.env` value, tell the user the key name and value to add; do not edit `.env` yourself.
- Do not edit `packages/execute`, `packages/engine/src/policy`, `packages/db/src/transition.ts`, or anything under `legacy/`.
- Use only mock servers and the demo test account (`1234567890`). Never use customer `896-928-8097` / `8969288097`.
- Keep `APP_MODE=demo`.
- Do not add dependencies.
- After any code change, run in the package you changed: `pnpm.cmd --filter <pkg> lint`, `typecheck`, `test`. All must pass.
- Do not commit unless the user says so. When they do, one commit per task, message style `feat(scope): ...` / `fix(scope): ...` / `test(scope): ...`.

## Overview

| # | Task | Size | Needs running services |
|---|---|---|---|
| T1 | Verify and commit the Accounts page | small | API + web (user's session) |
| T2 | Mock OpenAI: answer all 4 AI stages | small | no |
| T3 | Test for the mock OpenAI answers | small | no |
| T4 | Run the whole Google pipeline against mocks | medium | Postgres, Redis, API, worker, both mocks |
| T5 | Check outbox delivery and retry with mock SmartBoss | medium | same as T4 |
| T6 | Write results back into the handoff | small | no |

Not for this list (needs a person or a design decision): M4 (budget guard, chat, measure 7/14), Meta/TikTok, production mode, live credentials, credential management UI, anything that writes to a real ad account.

---

## T1 — Verify and commit the Accounts page

Files already changed (uncommitted): `apps/api/src/modules/accounts.controller.ts`, `apps/api/src/app.module.ts`, `apps/api/README.md`, `apps/web/src/app/(portal)/accounts/page.tsx`, `apps/web/src/components/portal-shell.tsx`, `apps/web/src/lib/api.ts`, `apps/web/README.md`.

Steps:
1. `pnpm.cmd --filter @ads/api lint`, `typecheck`, `build`. Same for `@ads/web`.
2. Ask the user to open `http://localhost:3000/accounts` while signed in and confirm the demo account (`1234567890`, test, enabled) is listed. You cannot sign in yourself.
3. Read `accounts.controller.ts` and confirm the response never includes `overrides`, credentials or tokens, and that the query is scoped by `orgId`.

Done when: checks pass, the user confirmed the page, and (if the user agrees) one commit `feat(accounts): list ad accounts in API and web`.

---

## T2 — Mock OpenAI: answer all 4 AI stages

Problem: `tools/mock-platforms/src/index.ts` answers `/v1/responses` with `{ proposals: [...] }` for every request. The worker calls four stages, and each sends a different schema name in `body.text.format.name` (see `packages/engine/src/ai/run-stage.ts`). Three of the four stages therefore fail schema validation.

Schema names and the shape the mock must return (match the Zod schemas in `packages/engine/src/ai/google-*.ts`):

| `text.format.name` | Input (`body.input`, a JSON string) | Mock output |
|---|---|---|
| `google_analysis` | `{ campaigns, candidates: [{candidate_id, kind, campaign_id, ...}] }` | `{ summary: "สรุปทดสอบ", findings: [{ campaign_id: "42", finding: "ทดสอบ", evidence: ["ROAS 6"] }] }` |
| `google_optimization` | `{ analysis, campaigns, candidates, revision_notes }` | keep the current `pickFromInput` result |
| `google_manager_review` | `{ analysis, proposals: [{ candidate_id, ..., candidate: { candidate_id } }] }` | `{ reviews: [ one per proposal: { candidate_id, verdict: "approve", confidence: 80, why: "ทดสอบ", revision_notes: "" } ] }` |
| `google_run_summary` | anything | `{ summary: "สรุปผลการวิเคราะห์ทดสอบ" }` |
| anything else | — | HTTP 400 `{ error: "unknown_schema" }` |

Change only `tools/mock-platforms/src/index.ts`:
1. Add a function `answerFor(schemaName: string, input: string): unknown | null` that implements the table. Wrap `JSON.parse(input)` in try/catch; on failure use an empty object. For the manager, read `candidate_id` from each proposal, falling back to `proposal.candidate.candidate_id`.
2. In the `/v1/responses` branch, read `(body.text as { format?: { name?: string } } | undefined)?.format?.name`, call `answerFor`, and return 400 when it returns `null`.
3. Update the comment at the top of the file to say it covers all four Google stages.

Check: `pnpm.cmd --filter @ads/mock-platforms typecheck` and `lint` (package name `@ads/mock-platforms`).

Done when: the mock returns a valid object for each of the four names. Commit message: `fix(mock-platforms): answer every M3 AI stage schema`.

---

## T3 — Test for the mock OpenAI answers

Goal: prove each mock answer passes the real Zod schema, so a future schema change breaks a test instead of the demo.

1. Move `answerFor` (from T2) into its own file `tools/mock-platforms/src/ai.ts` and export it; import it in `index.ts`.
2. Add `tools/mock-platforms/src/ai.test.ts` (vitest). For each of the four schema names, call `answerFor` with a small realistic input and `expect(zod.safeParse(out).success).toBe(true)` using `googleAnalysisZod`, `googleOptimizationZod`, `googleManagerZod`, `googleSummaryZod` from `@ads/engine`.
3. Add a test that an unknown schema name returns `null`.
4. Add a test that the manager answer contains exactly the candidate IDs it was given.

`tools/mock-platforms/package.json` has no dependencies yet. Add `"devDependencies": { "@ads/engine": "workspace:*" }` (a workspace package, not an external one), run `pnpm.cmd install`, then `pnpm.cmd boundaries`. If boundaries rejects `tools -> packages/engine`, undo the change and stop and report.

Check: `pnpm.cmd --filter @ads/mock-platforms test` passes; `pnpm.cmd boundaries` passes.

---

## T4 — Run the whole Google pipeline against mocks

Goal: one analysis run reaches `completed` with proposals, using only local mocks.

1. Ask the user to set these in `.env` (they are mock-only values; give the user this list, do not edit `.env`):
   ```
   GOOGLE_ADS_CLIENT_ID=mock
   GOOGLE_ADS_CLIENT_SECRET=mock
   GOOGLE_ADS_REFRESH_TOKEN=mock
   GOOGLE_ADS_BASE_URL=http://127.0.0.1:4020/v26
   GOOGLE_OAUTH_TOKEN_URL=http://127.0.0.1:4020/oauth2/token
   OPENAI_API_KEY=mock
   OPENAI_BASE_URL=http://127.0.0.1:4020
   ```
   The Google base URL must include `/v26`: `packages/clients/src/google-ads.ts` uses `baseUrl` as-is in place of `https://googleads.googleapis.com/v26`, and the mock serves `/v26/customers/1234567890/...`.
2. Start, each in its own terminal: `pnpm.cmd db:up`, `pnpm.cmd --filter @ads/mock-platforms start` (port 4020), API, worker. Confirm the worker log no longer says `google=off`.
3. Trigger a run: the user clicks the force-run control in the web UI, or calls `POST /api/v1/runs/force` with `{ "account_id": "<demo account id>" }` using their session.
4. Watch the worker log for `analyze.done`. Open the run in `/runs`.

Expected: status `completed`, candidates > 0, proposals created ≥ 1 (the mock picks `budget-42-up`, `pause-7~99`, `neg-42-1` when those candidates exist), rows in `ai_calls` for analysis, optimization, manager, summary.

If the run fails with `AI model has no configured price`: the org's `ai_models` setting names a model that has no entry in `packages/engine/src/ai/cost.ts` (the defaults `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-luna` are priced). **Stop and report**; do not invent prices.

If the run fails for another reason: copy the `error` field of the run and the last 30 worker log lines into your report. Do not change engine or rule code to make it pass.

Reset the mock between runs: `POST http://127.0.0.1:4020/__reset`.

---

## T5 — Check outbox delivery and retry with mock SmartBoss

Goal: proposals from T4 become cards in mock SmartBoss, and failures retry.

1. Ask the user to set `SMARTBOSS_BASE_URL=http://127.0.0.1:4010` and `SMARTBOSS_TOKEN=sbads_mock_dev_only` in `.env`. Do **not** add `/api/agent/ads`: `packages/clients/src/smartboss.ts` appends it itself.
2. Start mock SmartBoss: `pnpm.cmd --filter @ads/mock-smartboss start` (port 4010) and restart the worker.
3. Happy path: after the outbox drain runs, `GET http://127.0.0.1:4010/__requests` shows one `POST /cards` per proposal, and those proposals moved `draft → pending` in `/proposals`.
4. Retry path: stop mock SmartBoss, create a new run (T4 step 3), check the outbox row gets an incremented attempt count and stays pending. Start the mock again; it must be delivered on a later drain.
5. Report the counts the worker logged (`sent`, `retried`, `dead`).

Do not change `drain.ts` unless a check fails; if one fails, report first.

---

## T6 — Write the results back

Update `docs/handoffs/2026-12-08-m3-handoff.md`:
- Move finished items from "Suggested next steps" to "Completed and checked", with the date and what was checked.
- Add any new blocker found in T4/T5 under "Blockers and deferred work", with the exact error text.
- Keep the rule: no `.env` values in the file.
