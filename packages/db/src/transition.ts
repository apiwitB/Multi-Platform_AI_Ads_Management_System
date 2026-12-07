// The only way to change proposals.status (docs/design/02-proposal-lifecycle.md §3).
// Conditional UPDATE + event + audit in one transaction. 0 rows = refused, never throws for races.
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ActorType, ProposalStatus } from '@ads/shared';
import { auditLog, proposalEvents, proposals, type NewProposal, type Proposal, type schema } from './schema.js';

/** Allowed edges. Anything else is a programming error, not a race. */
export const TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  draft: ['pending', 'approved', 'cancelled'],
  pending: ['approved', 'rejected', 'expired', 'cancelled'],
  approved: ['executing', 'expired'],
  executing: ['applied', 'failed', 'stale'],
  applied: [],
  failed: [],
  stale: [],
  rejected: [],
  expired: [],
  cancelled: [],
};

/** Targets that require the proposal to still be unexpired. */
const NEEDS_LIVE_TTL: readonly ProposalStatus[] = ['approved', 'executing'];

export class IllegalTransitionError extends Error {
  constructor(from: ProposalStatus, to: ProposalStatus) {
    super(`illegal proposal transition ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

export type Db = Pick<NodePgDatabase<typeof schema>, 'update' | 'insert'>;

export interface TransitionInput {
  orgId: string;
  id: string;
  /** Allowed current states. Use one value whenever possible so the event records it. */
  from: readonly ProposalStatus[];
  to: ProposalStatus;
  actor: { type: ActorType; id?: string; name?: string };
  patch?: Partial<NewProposal>;
  note?: string;
}

/**
 * Returns the updated row, or null if the proposal was not in an allowed state
 * (already claimed, decided twice, expired). The caller must stop on null.
 */
export async function transition(db: Db, input: TransitionInput): Promise<Proposal | null> {
  for (const f of input.from) {
    if (!TRANSITIONS[f].includes(input.to)) throw new IllegalTransitionError(f, input.to);
  }
  if (input.from.length === 0) return null;

  const conditions = [
    eq(proposals.id, input.id),
    eq(proposals.orgId, input.orgId),
    inArray(proposals.status, [...input.from]),
  ];
  if (NEEDS_LIVE_TTL.includes(input.to)) conditions.push(gt(proposals.expiresAt, sql`now()`));

  const [row] = await db
    .update(proposals)
    .set({
      ...input.patch,
      status: input.to,
      version: sql`${proposals.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(...conditions))
    .returning();
  if (!row) return null;

  const fromStatus = input.from.length === 1 ? input.from[0]! : null;
  await db.insert(proposalEvents).values({
    orgId: input.orgId,
    proposalId: input.id,
    fromStatus,
    toStatus: input.to,
    actorType: input.actor.type,
    actorId: input.actor.id ?? null,
    actorName: input.actor.name ?? null,
    note: input.note ?? null,
  });
  await db.insert(auditLog).values({
    orgId: input.orgId,
    actorType: input.actor.type,
    actorId: input.actor.id ?? null,
    actorName: input.actor.name ?? null,
    action: `proposal.${input.to}`,
    targetType: 'proposal',
    targetId: input.id,
    before: fromStatus ? { status: fromStatus } : null,
    after: { status: input.to },
  });
  return row;
}
