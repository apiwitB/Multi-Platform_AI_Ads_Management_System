// Turns the AI's picks into proposals. Only candidate_ids that exist survive; numbers come from the candidate.
// Generic over the platform's candidate type: anything with a candidate_id.

export interface ValidatedPick<C extends { candidate_id: string }> {
  candidate: C;
  reason: string;
  expectedImpact: string;
  risk: string;
  confidence: number;
}

export interface RejectedPick {
  candidateId: string;
  reason: string;
}

/** A candidate the rules refused to offer the AI, with the reason (shown on the run, never picked). */
export interface ProtectedItem {
  level: string;
  target_id: string;
  target_name: string;
  reason: string;
}

export function validatePicks<C extends { candidate_id: string }>(
  picks: Array<{ candidate_id: string; reason: string; expected_impact: string; risk: string; confidence: number }>,
  candidates: C[],
  maxProposals = 8,
): { valid: ValidatedPick<C>[]; rejected: RejectedPick[] } {
  const byId = new Map(candidates.map((c) => [c.candidate_id, c]));
  const seen = new Set<string>();
  const valid: ValidatedPick<C>[] = [];
  const rejected: RejectedPick[] = [];
  for (const p of picks) {
    const c = byId.get(p.candidate_id);
    if (!c) {
      rejected.push({ candidateId: p.candidate_id, reason: 'candidate_id not in candidate list' });
      continue;
    }
    if (seen.has(p.candidate_id)) {
      rejected.push({ candidateId: p.candidate_id, reason: 'duplicate pick' });
      continue;
    }
    if (valid.length >= maxProposals) {
      rejected.push({ candidateId: p.candidate_id, reason: 'over max proposals per run' });
      continue;
    }
    seen.add(p.candidate_id);
    valid.push({ candidate: c, reason: p.reason, expectedImpact: p.expected_impact, risk: p.risk, confidence: p.confidence });
  }
  return { valid, rejected };
}
