# ADR-0004: Claim proposals with an atomic conditional UPDATE in Postgres

**Status:** Accepted, 7 Dec 2569

## Context
Before, we claimed a proposal with `POST /proposals/:id/claim` on SmartBoss. Now this app owns the status.

## Decision
`UPDATE proposals SET status='executing' WHERE id=$1 AND status='approved' AND expires_at>now() RETURNING *`. If this returns 0 rows, stop. Every status change goes through the single `transition()` function, which also writes `proposal_events`. We set `mutation_sent_at` before sending the change, which blocks a second send after a crash.

## Consequences
- Duplicate clicks and late webhooks are blocked in the DB, as a second layer after SmartBoss locking the card.
- `executing` rows stuck after a crash are handled by reconcile, using a read-back rather than a resend.
