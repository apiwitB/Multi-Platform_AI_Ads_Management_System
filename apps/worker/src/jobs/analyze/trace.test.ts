import { describe, expect, it } from 'vitest';
import { emptyTrace, markDraftFailed, markProposal, MANAGER_NO_ANSWER, mergeDropped, roundTrace } from './trace.js';

const pick = (id: string) => ({ candidate: { candidate_id: id }, reason: `why ${id}`, confidence: 0.8 });

describe('decision trace', () => {
  it('approve → approved with ai and manager fields', () => {
    const t = roundTrace(emptyTrace(['c1']), [], [pick('c1')], [{ candidate_id: 'c1', verdict: 'approve', confidence: 0.7, why: 'ok' }]);
    expect(t.entries.get('c1')).toMatchObject({
      aiReason: 'why c1', aiConfidence: 0.8, managerVerdict: 'approve', managerConfidence: 0.7, managerWhy: 'ok', outcome: 'approved',
    });
  });

  it('reject and revise keep manager why as outcomeReason', () => {
    const t = roundTrace(emptyTrace(['c1', 'c2']), [], [pick('c1'), pick('c2')], [
      { candidate_id: 'c1', verdict: 'reject', confidence: 0.6, why: 'too risky' },
      { candidate_id: 'c2', verdict: 'revise', confidence: 0.5, why: 'lower it' },
    ]);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'manager_rejected', outcomeReason: 'too risky' });
    expect(t.entries.get('c2')).toMatchObject({ outcome: 'manager_revise', outcomeReason: 'lower it' });
  });

  it('missing or duplicate review → manager_rejected with MANAGER_NO_ANSWER', () => {
    const r = { candidate_id: 'c2', verdict: 'approve', confidence: 0.7, why: 'ok' };
    const t = roundTrace(emptyTrace(['c1', 'c2']), [], [pick('c1'), pick('c2')], [r, r]);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'manager_rejected', outcomeReason: MANAGER_NO_ANSWER });
    expect(t.entries.get('c2')).toMatchObject({ outcome: 'manager_rejected', outcomeReason: MANAGER_NO_ANSWER });
  });

  it('unexpected verdict → manager_rejected with manager why', () => {
    const t = roundTrace(emptyTrace(['c1']), [], [pick('c1')], [{ candidate_id: 'c1', verdict: 'maybe', confidence: 0.5, why: 'unsure' }]);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'manager_rejected', outcomeReason: 'unsure', managerVerdict: 'maybe' });
  });

  it('reviews undefined keeps ai fields and not_picked', () => {
    const t = roundTrace(emptyTrace(['c1']), [], [pick('c1')], undefined);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'not_picked', aiReason: 'why c1', managerVerdict: null });
  });

  it('rejected pick → dropped_by_code with validatePicks reason', () => {
    const base = emptyTrace(['c1']);
    const t = roundTrace(base, [{ candidateId: 'c1', reason: 'duplicate pick' }], [], undefined);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'dropped_by_code', outcomeReason: 'duplicate pick' });
    expect(base.entries.get('c1')?.outcome).toBe('not_picked');
  });

  it('unknown ids are counted, not lost', () => {
    const rej = { candidateId: 'ghost', reason: 'candidate_id not in candidate list' };
    const t = roundTrace(emptyTrace(['c1']), [rej, rej], [], undefined);
    expect(t.droppedUnknown).toEqual([rej]);
    expect(t.entries.has('ghost')).toBe(false);
  });

  it('empty later round keeps the committed round', () => {
    const committed = roundTrace(emptyTrace(['c1', 'c2']), [], [pick('c1')], [{ candidate_id: 'c1', verdict: 'approve', confidence: 0.7, why: 'ok' }]);
    const t = mergeDropped(committed, [{ candidateId: 'c2', reason: 'duplicate pick' }, { candidateId: 'c1', reason: 'duplicate pick' }]);
    expect(t.entries.get('c1')?.outcome).toBe('approved');
    expect(t.entries.get('c2')).toMatchObject({ outcome: 'dropped_by_code', outcomeReason: 'duplicate pick' });
  });

  it('draft failure and proposal marking', () => {
    const t = roundTrace(emptyTrace(['c1', 'c2', 'c3']), [], [pick('c1'), pick('c2'), pick('c3')],
      ['c1', 'c2', 'c3'].map((id) => ({ candidate_id: id, verdict: 'approve', confidence: 0.7, why: 'ok' })));
    markDraftFailed(t, ['c1'], 'open proposal exists');
    markProposal(t, ['c2', 'c3'], 'p-1');
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'approved', outcomeReason: 'open proposal exists' });
    expect(t.entries.get('c2')).toMatchObject({ outcome: 'proposal', proposalId: 'p-1' });
    expect(t.entries.get('c3')).toMatchObject({ outcome: 'proposal', proposalId: 'p-1' });
  });

  it('markDraftFailed sets outcome approved explicitly', () => {
    const t = emptyTrace(['c1']);
    markDraftFailed(t, ['c1'], 'boom');
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'approved', outcomeReason: 'boom' });
  });

  it('no-answer pick has null manager fields', () => {
    const seeded = roundTrace(emptyTrace(['c1']), [], [pick('c1')], [{ candidate_id: 'c1', verdict: 'approve', confidence: 0.7, why: 'ok' }]);
    const t = roundTrace(seeded, [], [pick('c1')], []);
    expect(t.entries.get('c1')).toMatchObject({ outcome: 'manager_rejected', managerVerdict: null, managerConfidence: null, managerWhy: null });
  });
});
