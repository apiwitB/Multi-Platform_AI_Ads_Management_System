export interface RunFunnel {
  candidates: number;
  picked: number;
  droppedByCode: number;
  managerDropped: number;
  approved: number;
  proposals: number;
  hasTrace: boolean;
}

/** Decision funnel for one analysis run. droppedUnknown is null on pre-feature runs, an array (maybe empty) on new ones. */
export function runFunnel(cands: Array<{ outcome: string }>, droppedUnknown: unknown): RunFunnel {
  const unknown = Array.isArray(droppedUnknown) ? droppedUnknown.length : 0;
  const count = (...outcomes: string[]) => cands.filter((x) => outcomes.includes(x.outcome)).length;
  const picked = cands.filter((x) => x.outcome !== 'not_picked').length + unknown;
  return {
    candidates: cands.length,
    picked,
    droppedByCode: count('dropped_by_code') + unknown,
    managerDropped: count('manager_rejected', 'manager_revise'),
    approved: count('approved', 'proposal'),
    proposals: count('proposal'),
    hasTrace: picked > 0 || Array.isArray(droppedUnknown),
  };
}

/** Platforms that have an analyzer adapter in the worker (Meta has none yet). */
export const FORCE_RUN_PLATFORMS = ['google', 'tiktok'] as const;
