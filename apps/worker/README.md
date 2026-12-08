# @ads/worker: BullMQ processors and schedulers

Runs every job in `docs/design/03-jobs-scheduling.md`: sync, kpi, analyze, execute, budget-guard, outbox, reconcile, heartbeat, measure and chat.

The Google analysis run performs daily sync, KPI and deterministic candidate generation, then Analysis, Optimization, Manager review, and Chat Summary stages. AI picks are checked against the candidate list in code, and proposals remain drafts for SmartBoss approval. Token counts and estimated USD cost are stored in `ai_calls`; unknown model prices fail closed, and the daily budget uses the lower of the process and organization caps.

```
src/jobs/<job>/      one folder per job
src/jobs/execute/    the ONLY place allowed to import @ads/execute (iron rule #2)
src/schedules.ts     repeatable jobs per org/account (Asia/Bangkok)
```

**Rules**
- Every proposal state change goes through `transition()` in `@ads/db`.
- `execute` has 0 retries. Ambiguous outcomes are settled by a read-back, never by re-applying.
- Check the kill switch before the claim and again after it.
