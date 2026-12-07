# Multi-Platform AI Ads Management System

An AI system that manages ads on **Google Ads, Meta and TikTok**. It pulls daily data into its own database, calculates KPIs, and screens items with fixed rules. AI then analyses them, makes proposals and a manager AI reviews them. The system sends approval cards to the "🤖 Ads Agent" chat group in SmartBoss. When someone approves a card, the system checks the live value, changes the ad, reads the value back, and logs everything.

> **Status: M0.** The repo structure and detailed design are in place. No code has been written yet.

## Documents
| | |
|---|---|
| Overview | [docs/design/00-architecture.md](docs/design/00-architecture.md) |
| Data model | [01-data-model](docs/design/01-data-model.md) |
| Proposal state machine + execute | [02-proposal-lifecycle](docs/design/02-proposal-lifecycle.md) |
| Jobs / scheduling | [03-jobs-scheduling](docs/design/03-jobs-scheduling.md) |
| Platform adapters | [04-platform-adapters](docs/design/04-platform-adapters.md) |
| AI pipeline | [05-ai-pipeline](docs/design/05-ai-pipeline.md) |
| Rules / KPI | [06-rules-kpi-engine](docs/design/06-rules-kpi-engine.md) |
| SmartBoss contract (draft) | [07-smartboss-integration](docs/design/07-smartboss-integration.md) |
| REST API + auth | [08-api-auth](docs/design/08-api-auth.md) |
| Web pages | [09-web-ui](docs/design/09-web-ui.md) |
| Config | [10-config](docs/design/10-config.md) |
| Security | [11-security](docs/design/11-security.md) |
| Ops / deploy | [12-observability-ops](docs/design/12-observability-ops.md) |
| Testing | [13-testing](docs/design/13-testing.md) |
| Roadmap + open items | [14-roadmap-open-questions](docs/design/14-roadmap-open-questions.md) |
| ADRs | [docs/decisions/](docs/decisions/) |
| Original handover | [docs/handover-2026-12-07.md](docs/handover-2026-12-07.md) |

## Structure
```
apps/       api (NestJS) · worker (BullMQ) · web (Next.js)
packages/   shared · config · db · clients · engine · execute
tools/      mock-smartboss
legacy/     n8n/ (code, prompts, schemas, requests, config-defaults) · docs/ · postman/ · tests/
```

## Running it (from M1 onward)
Requires Node 26, pnpm 12 and Docker.
```
cp .env.example .env
pnpm install
pnpm db:up
pnpm dev
```
