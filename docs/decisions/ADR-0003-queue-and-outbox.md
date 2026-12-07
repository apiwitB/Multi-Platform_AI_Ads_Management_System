# ADR-0003: BullMQ for jobs and an outbox table for every call to SmartBoss

**Status:** Accepted, 7 Dec 2569

## Context
We need cron jobs, flows (sync → kpi → analyze), concurrency limits per account, and retries. Calling SmartBoss directly inside the same transaction that changes state risks a card the DB doesn't know about, or a status in the DB that never reaches the card.

## Decision
- BullMQ runs on Redis (Job Schedulers and Flows) with deterministic job ids.
- Every card or message going to SmartBoss is first written to the `outbox` table in the same transaction, then the `outbox.drain` job sends it.
- Postgres is the source of truth. If Redis is lost, the system recovers from the DB through reconcile.

## Consequences
- We need Redis with `noeviction` and AOF.
- Messages arrive a few seconds late, but they are never lost.

## Alternative considered
pg-boss (Postgres only, no Redis). It is simpler, but the team already knows BullMQ from SmartBoss.
