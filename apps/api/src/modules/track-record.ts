import { PROPOSAL_STATUSES } from '@ads/shared';

export interface TrProposal { id: string; platform: string; changeType: string; status: string; targetLabel: string; createdAt: Date }
export interface TrMeasurement { proposalId: string; dayOffset: number; verdict: string; delta: unknown; measuredAt: Date }
export interface TrGroup {
  total: number; statuses: Record<string, number>;
  applied: number; measured: number; improved: number; neutral: number; worse: number; insufficient: number;
  confounded: number; undone: number; improvedPct: number | null; worsePct: number | null;
}
export interface TrLatest { proposalId: string; targetLabel: string; platform: string; changeType: string; verdict: string; dayOffset: number; confounded: boolean; measuredAt: string }
export interface TrackRecord { totals: TrGroup; groups: Array<TrGroup & { platform: string; changeType: string }>; latest: TrLatest[] }

const isConfounded = (delta: unknown): boolean =>
  typeof delta === 'object' && delta !== null && (delta as { confounded?: unknown }).confounded === true;

function summarize(items: Array<{ proposal: TrProposal; chosen: TrMeasurement | undefined }>, undoneIds: Set<string>): TrGroup {
  const statuses: Record<string, number> = Object.fromEntries(PROPOSAL_STATUSES.map((s) => [s, 0]));
  const g: TrGroup = { total: items.length, statuses, applied: 0, measured: 0, improved: 0, neutral: 0, worse: 0, insufficient: 0, confounded: 0, undone: 0, improvedPct: null, worsePct: null };
  for (const { proposal, chosen } of items) {
    statuses[proposal.status] = (statuses[proposal.status] ?? 0) + 1;
    if (proposal.status !== 'applied') continue;
    g.applied += 1;
    if (undoneIds.has(proposal.id)) g.undone += 1;
    if (!chosen) continue;
    g.measured += 1;
    if (chosen.verdict === 'improved') g.improved += 1;
    else if (chosen.verdict === 'neutral') g.neutral += 1;
    else if (chosen.verdict === 'worse') g.worse += 1;
    else g.insufficient += 1;
    if (isConfounded(chosen.delta)) g.confounded += 1;
  }
  const verdicts = g.improved + g.neutral + g.worse;
  if (verdicts >= 3) {
    g.improvedPct = Math.round((100 * g.improved) / verdicts);
    g.worsePct = Math.round((100 * g.worse) / verdicts);
  }
  return g;
}

export function buildTrackRecord(proposals: TrProposal[], measurements: TrMeasurement[], undoneIds: Set<string>): TrackRecord {
  const best = new Map<string, TrMeasurement>();
  for (const m of measurements) {
    const cur = best.get(m.proposalId);
    if (!cur || m.dayOffset > cur.dayOffset) best.set(m.proposalId, m);
  }
  const items = proposals.map((proposal) => ({ proposal, chosen: proposal.status === 'applied' ? best.get(proposal.id) : undefined }));

  const buckets = new Map<string, { platform: string; changeType: string; items: typeof items }>();
  for (const it of items) {
    const key = `${it.proposal.platform}\u0000${it.proposal.changeType}`;
    const b = buckets.get(key) ?? { platform: it.proposal.platform, changeType: it.proposal.changeType, items: [] };
    b.items.push(it);
    buckets.set(key, b);
  }
  const groups = [...buckets.values()]
    .map((b) => ({ ...summarize(b.items, undoneIds), platform: b.platform, changeType: b.changeType }))
    .sort((a, b) => b.total - a.total);

  const latest = items
    .flatMap(({ proposal, chosen }) => (chosen ? [{ proposal, chosen }] : []))
    .sort((a, b) => b.chosen.measuredAt.getTime() - a.chosen.measuredAt.getTime())
    .slice(0, 20)
    .map(({ proposal, chosen }): TrLatest => ({
      proposalId: proposal.id, targetLabel: proposal.targetLabel, platform: proposal.platform, changeType: proposal.changeType,
      verdict: chosen.verdict, dayOffset: chosen.dayOffset, confounded: isConfounded(chosen.delta), measuredAt: chosen.measuredAt.toISOString(),
    }));

  return { totals: summarize(items, undoneIds), groups, latest };
}
