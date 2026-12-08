// Outbox drain: sends cards/messages to SmartBoss. Never touches ad platforms.
import { and, eq } from 'drizzle-orm';
import { claimOutboxBatch, enqueueOutbox, markOutboxDead, markOutboxRetry, markOutboxSent, proposals, transition, withOrg, type AppDb, type OutboxRow } from '@ads/db';
import type { SmartBossClient, SmartBossResult } from '@ads/clients';

export interface DrainCounts {
  sent: number;
  retried: number;
  dead: number;
  skipped_not_configured: number;
}

export async function drainOutbox(db: AppDb, smartboss: SmartBossClient | null): Promise<DrainCounts> {
  const counts: DrainCounts = { sent: 0, retried: 0, dead: 0, skipped_not_configured: 0 };
  const rows = await claimOutboxBatch(db, 20);
  for (const row of rows) {
    if (!smartboss) {
      await markOutboxRetry(db, row, 'SmartBoss not configured');
      counts.skipped_not_configured++;
      continue;
    }
    const res = await send(db, smartboss, row);
    if (res.ok) {
      await markOutboxSent(db, row.id);
      counts.sent++;
    } else if (res.status === null || res.status >= 500 || res.status === 429) {
      await markOutboxRetry(db, row, res.error);
      counts.retried++;
    } else {
      await markOutboxDead(db, row.id, `HTTP ${res.status}: ${res.error}`);
      counts.dead++;
    }
  }
  return counts;
}

/** Card update telling SmartBoss that the guard withdrew a proposal. */
export function cancelledCardPayload(proposalId: string): Record<string, unknown> {
  return { external_id: proposalId, status: 'cancelled', message: 'ยกเลิกแล้ว: งบเดือนใกล้เกินหรือครบ' };
}

async function isCancelled(db: AppDb, orgId: string, proposalId: string): Promise<boolean> {
  const [p] = await withOrg(db, orgId, (tx) =>
    tx.select({ status: proposals.status }).from(proposals).where(and(eq(proposals.id, proposalId), eq(proposals.orgId, orgId))));
  return p?.status === 'cancelled';
}

async function send(db: AppDb, sb: SmartBossClient, row: OutboxRow): Promise<SmartBossResult> {
  const p = row.payload as Record<string, unknown>;
  switch (row.kind) {
    case 'card.create': {
      if (row.proposalId && (await isCancelled(db, row.orgId, row.proposalId))) return { ok: false, status: 410, error: 'proposal cancelled' };
      const res = await sb.createCard(p);
      if (res.ok && row.proposalId) {
        // Card exists on SmartBoss now: draft -> pending. Idempotent: a second run finds no draft.
        const cardId = (res.data as { card_id?: string } | undefined)?.card_id ?? String(p.external_id);
        const moved = await withOrg(db, row.orgId, (tx) =>
          transition(tx, {
            orgId: row.orgId,
            id: row.proposalId as string,
            from: ['draft'],
            to: 'pending',
            actor: { type: 'system' },
            patch: { smartbossCardId: cardId },
          }),
        );
        // Cancelled while the card was in flight: tell SmartBoss, or the card stays clickable.
        if (!moved && (await isCancelled(db, row.orgId, row.proposalId))) {
          const proposalId = row.proposalId;
          await withOrg(db, row.orgId, (tx) =>
            enqueueOutbox(tx, { orgId: row.orgId, kind: 'card.update', proposalId, payload: cancelledCardPayload(proposalId) }));
        }
      }
      return res;
    }
    case 'card.update':
      return sb.updateCard(String(p.external_id), p);
    case 'message':
      return sb.sendMessage(String(p.text ?? ''));
    default:
      return { ok: false, status: null, error: `unknown outbox kind ${row.kind}` };
  }
}
