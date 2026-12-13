# CLAUDE.md: Multi-Platform AI Ads Management System

An AI system that manages Google Ads, Meta and TikTok ads. **This app owns the data and does the thinking.** SmartBoss is only the channel where people approve changes.
Start reading at `docs/design/00-architecture.md`. The original handover is `docs/handover-2026-12-07.md`.

## Status
M0: repo structure and design docs only. **No business logic yet, and dependencies are not installed.** See `docs/design/14-roadmap-open-questions.md`.
This project is completely separate from n8n, so no n8n approval is needed (confirmed 8 Dec 2569). `legacy/` is reference only.

## Structure
```
apps/api      NestJS (Fastify): SmartBoss webhook + REST /api/v1
apps/worker   BullMQ jobs (sync, kpi, analyze, execute, guard, outbox, reconcile, heartbeat, measure, chat)
apps/web      Next.js admin UI
packages/     shared · config (Zod) · db (Drizzle) · clients (read-only) · engine (rules/ai/policy) · execute (writers)
tools/mock-smartboss
legacy/       original n8n material: port it, don't edit it
docs/design/  design 00–14 · docs/decisions/ ADRs
```

## Iron rules (never break these)
1. No ad change without a `proposal_id` in `approved` status. The exception is Google auto-apply when `auto_apply_types` is set, which is empty by default and conflicts with the TOR.
2. **`@ads/execute` is the only place that can write.** Only `apps/worker/src/jobs/execute/**` may import it. AI never calls a mutate.
3. Before writing: not expired, the DB claim succeeded (`approved→executing`, 1 row), `mutation_sent_at` is empty, and the live value matches `before`.
4. Budget/bid changes stay within ±30% per change (Meta/TikTok steps of 20%). Never remove/DELETE; use pause. Never touch billing, conversion settings or account access. Never pause the last ad set or ad group in a campaign. Never touch items that are in learning, newly created or recently edited.
5. AI must answer in the schema; if it doesn't, drop the answer and log it. **AI never sets numbers.** It picks a `candidate_id`, and every number comes from code.
6. Never invent numbers. Every reason must cite real metrics.
7. Log every action (`audit_log`, `platform_calls`, `proposal_events`, `ai_calls`).
8. Secrets never go in code or git. Use `.env` only (see `.env.example`).
9. During the demo, use test accounts only (`APP_MODE=demo`, `is_test`). TikTok uses its Sandbox (`https://sandbox-ads.tiktok.com/open_api`, API v1.3): deprecated for new apps but kept for existing ones; no real money or delivery, no Smart+ (that is v2). Only advertiser ids in `TIKTOK_TEST_ADVERTISER_IDS` may be read or written. **Customer xxx-xxx-8097 is a live account. Never use it.**
10. The kill switch (env + org + account) stops every write on every platform, whether by a person or by auto.

## Working rules
- Every proposal status change goes through `transition()` in `@ads/db`.
- Every call to SmartBoss (cards/messages) goes through the `outbox`.
- `packages/engine/src/rules` is pure functions. Every new rule needs a unit test.
- When porting from `legacy/n8n/code/*.js`, use the legacy file as the test oracle, and record any intentional change in the design doc.
- Every table has `org_id` plus RLS.
- Use `.claude/skills/google-ads-api/` when working on Google Ads.

## Commands (after M1)
```
pnpm install
pnpm db:up            # postgres + redis (docker compose)
pnpm dev
pnpm lint && pnpm typecheck && pnpm test
```
