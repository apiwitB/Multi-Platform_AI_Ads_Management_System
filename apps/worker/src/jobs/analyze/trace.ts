import type { CandidateOutcome } from '@ads/shared';

export interface TraceEntry {
  outcome: CandidateOutcome;
  outcomeReason: string | null;
  aiReason: string | null;
  aiConfidence: number | null;
  managerVerdict: string | null;
  managerConfidence: number | null;
  managerWhy: string | null;
  proposalId: string | null;
}
export interface Trace {
  entries: Map<string, TraceEntry>;
  droppedUnknown: Array<{ candidateId: string; reason: string }>;
}
export interface ManagerReviewIn {
  candidate_id: string;
  verdict: string;
  confidence: number;
  why: string;
}
type Rejected = Array<{ candidateId: string; reason: string }>;

export const MANAGER_NO_ANSWER = 'manager ไม่ได้ตอบรายการนี้';

const blank = (): TraceEntry => ({
  outcome: 'not_picked', outcomeReason: null, aiReason: null, aiConfidence: null,
  managerVerdict: null, managerConfidence: null, managerWhy: null, proposalId: null,
});

export function emptyTrace(candidateIds: string[]): Trace {
  return { entries: new Map(candidateIds.map((id) => [id, blank()])), droppedUnknown: [] };
}

function copy(t: Trace): Trace {
  return { entries: new Map([...t.entries].map(([id, e]) => [id, { ...e }])), droppedUnknown: [...t.droppedUnknown] };
}

function addUnknown(t: Trace, candidateId: string, reason: string): void {
  if (!t.droppedUnknown.some((d) => d.candidateId === candidateId && d.reason === reason)) t.droppedUnknown.push({ candidateId, reason });
}

/** One optimization→manager round. `reviews` undefined = the manager was not called (no valid picks). */
export function roundTrace(
  base: Trace,
  rejected: Rejected,
  valid: Array<{ candidate: { candidate_id: string }; reason: string; confidence: number }>,
  reviews: ManagerReviewIn[] | undefined,
): Trace {
  const t = copy(base);
  for (const r of rejected) {
    const e = t.entries.get(r.candidateId);
    if (e) { e.outcome = 'dropped_by_code'; e.outcomeReason = r.reason; } else addUnknown(t, r.candidateId, r.reason);
  }
  for (const p of valid) {
    const e = t.entries.get(p.candidate.candidate_id);
    if (!e) continue;
    e.aiReason = p.reason;
    e.aiConfidence = p.confidence;
    if (!reviews) continue;
    const mine = reviews.filter((r) => r.candidate_id === p.candidate.candidate_id);
    if (mine.length !== 1) {
      e.outcome = 'manager_rejected';
      e.outcomeReason = MANAGER_NO_ANSWER;
      e.managerVerdict = null;
      e.managerConfidence = null;
      e.managerWhy = null;
      continue;
    }
    const review = mine[0]!;
    e.managerVerdict = review.verdict;
    e.managerConfidence = review.confidence;
    e.managerWhy = review.why;
    if (review.verdict === 'approve') { e.outcome = 'approved'; e.outcomeReason = null; }
    else if (review.verdict === 'revise') { e.outcome = 'manager_revise'; e.outcomeReason = review.why; }
    else { e.outcome = 'manager_rejected'; e.outcomeReason = review.why; }
  }
  return t;
}

/** Later round with no valid pick: keep `committed`; add only dropped_by_code for still-not_picked ids. */
export function mergeDropped(committed: Trace, rejected: Rejected): Trace {
  const t = copy(committed);
  for (const r of rejected) {
    const e = t.entries.get(r.candidateId);
    if (!e) addUnknown(t, r.candidateId, r.reason);
    else if (e.outcome === 'not_picked') { e.outcome = 'dropped_by_code'; e.outcomeReason = r.reason; }
  }
  return t;
}

export function markProposal(t: Trace, candidateIds: string[], proposalId: string | null): void {
  for (const id of candidateIds) {
    const e = t.entries.get(id);
    if (e) { e.outcome = 'proposal'; e.proposalId = proposalId; }
  }
}

export function markDraftFailed(t: Trace, candidateIds: string[], error: string): void {
  for (const id of candidateIds) {
    const e = t.entries.get(id);
    if (e) { e.outcome = 'approved'; e.outcomeReason = error; }
  }
}
