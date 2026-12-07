// Outbox: every card/message to SmartBoss is written here in the same transaction as the state change,
// then drained by the worker (docs/design/07 §4, ADR-0003).
import { and, eq, lte, sql } from 'drizzle-orm';
import type { AppDb } from './client.js';
import { outbox } from './schema.js';

export type OutboxKind = 'card.create' | 'card.update' | 'message';

export interface OutboxInsert {
  orgId: string;
  kind: OutboxKind;
  proposalId?: string | null;
  payload: Record<string, unknown>;
}

export async function enqueueOutbox(db: Pick<AppDb, 'insert'>, row: OutboxInsert): Promise<void> {
  await db.insert(outbox).values({
    orgId: row.orgId,
    kind: row.kind,
    proposalId: row.proposalId ?? null,
    payload: row.payload,
  });
}

export interface OutboxRow {
  id: string;
  orgId: string;
  kind: string;
  proposalId: string | null;
  payload: Record<string, unknown>;
  attempts: number;
}

/** Claim a batch of due rows (SKIP LOCKED so two workers never take the same row). */
export async function claimOutboxBatch(db: AppDb, limit = 20): Promise<OutboxRow[]> {
  const res = await db.execute(sql`
    update outbox set status = 'sending', attempts = attempts + 1
    where id in (
      select id from outbox
      where status = 'pending' and next_attempt_at <= now()
      order by created_at
      limit ${limit}
      for update skip locked
    )
    returning id, org_id as "orgId", kind, proposal_id as "proposalId", payload, attempts
  `);
  return res.rows as unknown as OutboxRow[];
}

export async function markOutboxSent(db: AppDb, id: string): Promise<void> {
  await db.update(outbox).set({ status: 'sent', sentAt: sql`now()`, lastError: null }).where(eq(outbox.id, id));
}

/** Retriable failure: back off 10s, 30s, 2m, 10m, 1h, then give up after 24h (docs/design/07 §4). */
export async function markOutboxRetry(db: AppDb, row: Pick<OutboxRow, 'id' | 'attempts'>, error: string): Promise<void> {
  const delays = [10, 30, 120, 600, 3600];
  const delaySec = delays[Math.min(row.attempts - 1, delays.length - 1)] ?? 3600;
  await db
    .update(outbox)
    .set({
      status: 'pending',
      lastError: error.slice(0, 500),
      nextAttemptAt: sql`now() + make_interval(secs => ${delaySec})`,
    })
    .where(eq(outbox.id, row.id));
}

export async function markOutboxDead(db: AppDb, id: string, error: string): Promise<void> {
  await db.update(outbox).set({ status: 'dead', lastError: error.slice(0, 500) }).where(eq(outbox.id, id));
}

/** Rows stuck in 'sending' after a crash go back to pending. Run from reconcile. */
export async function requeueStuckOutbox(db: AppDb, olderThanMinutes = 10): Promise<number> {
  const rows = await db
    .update(outbox)
    .set({ status: 'pending' })
    .where(and(eq(outbox.status, 'sending'), lte(outbox.createdAt, sql`now() - make_interval(mins => ${olderThanMinutes})`)))
    .returning({ id: outbox.id });
  return rows.length;
}


