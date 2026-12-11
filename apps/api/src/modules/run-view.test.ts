import { describe, expect, it } from 'vitest';
import { runFunnel } from './run-view.js';

const c = (outcome: string) => ({ outcome });

describe('runFunnel', () => {
  it('counts each stage of a mixed set', () => {
    const cands = [
      c('not_picked'), c('not_picked'), c('dropped_by_code'), c('manager_rejected'),
      c('manager_revise'), c('approved'), c('proposal'), c('proposal'),
    ];
    const dropped = [{ candidateId: 'x', reason: 'unknown' }, { candidateId: 'y', reason: 'unknown' }];
    expect(runFunnel(cands, dropped)).toEqual({
      candidates: 8, picked: 6 + 2, droppedByCode: 1 + 2, managerDropped: 2, approved: 3, proposals: 2, hasTrace: true,
    });
  });
  it('has no trace when droppedUnknown is null and nothing was picked', () => {
    expect(runFunnel([c('not_picked'), c('not_picked')], null)).toMatchObject({ picked: 0, hasTrace: false });
  });
  it('has a trace for an empty droppedUnknown array', () => {
    expect(runFunnel([c('not_picked')], [])).toMatchObject({ picked: 0, droppedByCode: 0, hasTrace: true });
  });
});
