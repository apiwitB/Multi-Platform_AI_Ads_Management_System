# M3 Backend Design

## Intent
Complete the Google Ads analysis backend so the current sync/KPI/candidate/optimization path becomes an auditable analysis pipeline and exposes read data for the planned dashboard, proposal, and run screens.

## Goals
- Add Analysis and Manager AI stages around the existing deterministic Google candidate rules and Optimization stage; add a Chat Summary result.
- Keep all numeric changes and policy checks code-owned. Persist stage outcomes, usage, costs, and skip/failure reasons for run history.
- Add organization-scoped read APIs for dashboard summary, proposals, and analysis runs.
- Require session and role checks before returning organization data; follow the existing API/auth contract.

## Non-goals
- Web UI, Meta/TikTok pipelines, Google auto-apply, and production credentials/integration setup.

## Approaches considered
1. Backend pipeline and read APIs first (selected): finishes the agreed M3 server-side foundation and enables the later web milestone. Requires completing the missing user session guard before exposing data.
2. Vertical slice with mock UI: makes screens visible sooner but duplicates or fakes data while the pipeline and auth are unfinished.

## Constraints and design
- Follow `docs/design/05-ai-pipeline.md`, `06-rules-kpi-engine.md`, `08-api-auth.md`, and existing Google optimizer contracts.
- AI output must pass Zod validation; retry schema failures once; candidates and validation remain deterministic.
- Never return credentials or unscoped cross-organization data.
- Keep auto-apply disabled; proposals remain drafts for SmartBoss approval.
- Use tests before implementation. Do not change unrelated files.

## Deliverables
1. Session/auth guard prerequisite and authenticated read endpoints.
2. Persisted Google Analysis, Optimization, Manager, and Summary stage outcomes with AI usage accounting.
3. Dashboard, proposal, and run read APIs with org scoping and pagination/date bounds.
4. Targeted tests and updated operator/API documentation.
