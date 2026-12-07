// Reconcile: expire what is past its TTL, settle executions stuck after a crash, requeue stuck outbox rows.
// Read-back for ambiguous sends is M2's known gap: stuck-after-send goes to UNVERIFIED for a human to check.
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { enqueueOutbox, proposals, requeueStuckOutbox, transition, withOrg, type AppDb } from '@ads/db';

export interface ReconcileCounts {
  expired: number;
  stuck_failed: number;
  outbox_requeued: number;
}

export interface ReconcileDeps {
  db: AppDb;
  /** Re-enqueue an approved proposal whose execute job was lost (enqueue failed after commit). */
  enqueueExecute: (orgId: string, proposalId: string) => Promise<void>;
}

export async function reconcile({ db, enqueueExecute }: ReconcileDeps): Promise<ReconcileCounts & { re_enqueued: number }> {
  const counts = { expired: 0, stuck_failed: 0, outbox_requeued: 0, re_enqueued: 0 };

  // Approved for over a minute and not claimed: the execute job was lost. Enqueue again (jobId dedupes).
  const lost = await db
    .select({ id: proposals.id, orgId: proposals.orgId })
    .from(proposals)
    .where(and(eq(proposals.status, 'approved'), lt(proposals.decidedAt, sql`now() - interval '1 minute'`)))
    .limit(200);
  for (const p of lost) {
    await enqueueExecute(p.orgId, p.id);
    counts.re_enqueued++;
  }

  // Past TTL and not yet executing: expire and tell SmartBoss.
  const due = await db
    .select({ id: proposals.id, orgId: proposals.orgId, status: proposals.status })
    .from(proposals)
    .where(and(inArray(proposals.status, ['pending', 'approved']), lt(proposals.expiresAt, sql`now()`)))
    .limit(200);
  for (const p of due) {
    await withOrg(db, p.orgId, async (tx) => {
      const row = await transition(tx, {
        orgId: p.orgId,
        id: p.id,
        from: [p.status],
        to: 'expired',
        actor: { type: 'system' },
      });
      if (row) {
        counts.expired++;
        await enqueueOutbox(tx, { orgId: p.orgId, kind: 'card.update', proposalId: p.id, payload: { external_id: p.id, status: 'expired' } });
      }
    });
  }

  // Executing for more than 10 minutes: settle it, do not resend.
  const stuck = await db
    .select({ id: proposals.id, orgId: proposals.orgId, sent: proposals.mutationSentAt })
    .from(proposals)
    .where(and(eq(proposals.status, 'executing'), lt(proposals.claimedAt, sql`now() - interval '10 minutes'`)))
    .limit(200);
  for (const p of stuck) {
    await withOrg(db, p.orgId, async (tx) => {
      const row = await transition(tx, {
        orgId: p.orgId,
        id: p.id,
        from: ['executing'],
        to: 'failed',
        actor: { type: 'system' },
        patch: {
          errorCode: p.sent ? 'UNVERIFIED' : 'INTERRUPTED_BEFORE_SEND',
          error: p.sent ? 'worker stopped after the send; check the ad in Google Ads' : 'worker stopped before the send',
        },
      });
      if (row) {
        counts.stuck_failed++;
        await enqueueOutbox(tx, {
          orgId: p.orgId,
          kind: 'card.update',
          proposalId: p.id,
          payload: { external_id: p.id, status: 'failed', message: 'ระบบหยุดระหว่างดำเนินการ ต้องตรวจในแพลตฟอร์ม' },
        });
      }
    });
  }

  counts.outbox_requeued = await requeueStuckOutbox(db, 10);
  return counts;
}
