// Proposal creation. A new proposal is a draft plus a card.create in the outbox, in one transaction.
// The outbox drain moves draft -> pending once SmartBoss has the card (docs/design/02 §1, 07 §4).
import type { ProposalSource } from '@ads/shared';
import type { AppDb } from './client.js';
import { enqueueOutbox } from './outbox.js';
import { proposals, type Proposal } from './schema.js';

export interface DraftInput {
  orgId: string;
  adAccountId: string;
  /** The analysis run that produced it (decision trace link). */
  runId?: string | null;
  platform: 'google' | 'meta' | 'tiktok';
  source: ProposalSource;
  changeType: string;
  entityLevel: string;
  entityExternalId: string;
  entityKey: string;
  target: Record<string, unknown>;
  targetLabel: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  changePct?: number | null;
  reason: string;
  evidence?: Array<{ label: string; value: string }>;
  confidence?: number | null;
  managerReview?: Record<string, unknown> | null;
  expiresAt: Date;
  isAuto?: boolean;
  /** Unique per org across all statuses: stops the same automatic card twice. */
  dedupeKey?: string | null;
}

export async function createProposalDraft(db: AppDb, input: DraftInput): Promise<Proposal> {
  return db.transaction(async (tx) => {
    await tx.execute(`select set_config('app.org_id', '${input.orgId.replace(/'/g, '')}', true)`);
    const [row] = await tx
      .insert(proposals)
      .values({
        orgId: input.orgId,
        adAccountId: input.adAccountId,
        runId: input.runId ?? null,
        platform: input.platform,
        source: input.source,
        changeType: input.changeType,
        entityLevel: input.entityLevel,
        entityExternalId: input.entityExternalId,
        entityKey: input.entityKey,
        dedupeKey: input.dedupeKey ?? null,
        target: input.target,
        targetLabel: input.targetLabel,
        before: input.before,
        after: input.after,
        changePct: input.changePct == null ? null : String(input.changePct),
        reason: input.reason,
        evidence: input.evidence ?? [],
        confidence: input.confidence ?? null,
        managerReview: input.managerReview ?? null,
        expiresAt: input.expiresAt,
        isAuto: input.isAuto ?? false,
        status: 'draft',
      })
      .returning();
    if (!row) throw new Error('insert returned no row');
    await enqueueOutbox(tx, {
      orgId: input.orgId,
      kind: 'card.create',
      proposalId: row.id,
      payload: buildCardPayload(row),
    });
    return row;
  });
}

/** Which "already exists" rule a failed draft insert hit, if any. */
export function draftConflict(err: unknown): 'open_entity' | 'dedupe' | null {
  const cause = (err as { cause?: { code?: string; constraint?: string } } | null)?.cause;
  if (cause?.code !== '23505') return null;
  if (cause.constraint === 'proposals_open_entity_uq') return 'open_entity';
  if (cause.constraint === 'proposals_dedupe_uq') return 'dedupe';
  return null;
}

/** Short text for a failed draft insert. A second open proposal for one entity is expected, so it gets plain words instead of the SQL. */
export function describeDraftError(err: unknown): string {
  if (draftConflict(err) === 'open_entity') return 'an open proposal already exists for this item';
  return String(err).slice(0, 120);
}

/** Card body for SmartBoss (docs/design/07 §2). Ids and numbers come only from the stored proposal. */
export function buildCardPayload(p: Proposal): Record<string, unknown> {
  return {
    external_id: p.id,
    platform: p.platform,
    change_type: p.changeType,
    target_label: p.targetLabel,
    before: p.before,
    after: p.after,
    change_pct: p.changePct === null ? null : Number(p.changePct),
    reason: p.reason,
    evidence: p.evidence,
    confidence: p.confidence,
    manager_review: p.managerReview,
    is_auto: p.isAuto,
    expires_at: p.expiresAt.toISOString(),
  };
}
