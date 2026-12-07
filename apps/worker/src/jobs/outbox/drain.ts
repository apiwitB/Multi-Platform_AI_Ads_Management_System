// Outbox drain: sends cards/messages to SmartBoss. Never touches ad platforms.
import { claimOutboxBatch, markOutboxDead, markOutboxRetry, markOutboxSent, transition, withOrg, type AppDb, type OutboxRow } from '@ads/db';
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

async function send(db: AppDb, sb: SmartBossClient, row: OutboxRow): Promise<SmartBossResult> {
  const p = row.payload as Record<string, unknown>;
  switch (row.kind) {
    case 'card.create': {
      const res = await sb.createCard(p);
      if (res.ok && row.proposalId) {
        // Card exists on SmartBoss now: draft -> pending. Idempotent: a second run finds no draft.
        const cardId = (res.data as { card_id?: string } | undefined)?.card_id ?? String(p.external_id);
        await withOrg(db, row.orgId, (tx) =>
          transition(tx, {
            orgId: row.orgId,
            id: row.proposalId as string,
            from: ['draft'],
            to: 'pending',
            actor: { type: 'system' },
            patch: { smartbossCardId: cardId },
          }),
        );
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
