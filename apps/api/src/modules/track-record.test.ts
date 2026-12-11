import { describe, expect, it } from 'vitest';
import { buildTrackRecord, type TrMeasurement, type TrProposal } from './track-record.js';

let n = 0;
const prop = (over: Partial<TrProposal> = {}): TrProposal => ({
  id: `p${++n}`, platform: 'google', changeType: 'budget_change', status: 'applied', targetLabel: 'Camp', createdAt: new Date('2026-12-01T00:00:00Z'), ...over,
});
const meas = (proposalId: string, verdict: string, over: Partial<TrMeasurement> = {}): TrMeasurement => ({
  proposalId, dayOffset: 7, verdict, delta: {}, measuredAt: new Date('2026-12-08T00:00:00Z'), ...over,
});

describe('buildTrackRecord', () => {
  it('day 14 wins over day 7', () => {
    const p = prop();
    const r = buildTrackRecord([p], [meas(p.id, 'improved', { dayOffset: 7 }), meas(p.id, 'worse', { dayOffset: 14 })], new Set());
    expect(r.totals).toMatchObject({ measured: 1, worse: 1, improved: 0 });
    expect(r.latest).toHaveLength(1);
    expect(r.latest[0]).toMatchObject({ dayOffset: 14, verdict: 'worse' });
  });
  it('no percentage under 3 verdicts', () => {
    const ps = Array.from({ length: 7 }, () => prop());
    const ms = ps.map((p, i) => meas(p.id, i < 2 ? 'improved' : 'insufficient'));
    const t = buildTrackRecord(ps, ms, new Set()).totals;
    expect(t.improvedPct).toBeNull();
    expect(t.worsePct).toBeNull();
    expect(t.insufficient).toBe(5);
  });
  it('insufficient is outside the denominator', () => {
    const verdicts = ['improved', 'improved', 'improved', 'worse', 'insufficient', 'insufficient', 'insufficient', 'insufficient'];
    const ps = verdicts.map(() => prop());
    const t = buildTrackRecord(ps, ps.map((p, i) => meas(p.id, verdicts[i]!)), new Set()).totals;
    expect(t.improvedPct).toBe(75);
    expect(t.worsePct).toBe(25);
  });
  it('confounded and undone are counted, not dropped', () => {
    const a = prop(); const b = prop();
    const t = buildTrackRecord([a, b], [meas(a.id, 'worse', { delta: { confounded: true } }), meas(b.id, 'improved')], new Set([a.id])).totals;
    expect(t.worse).toBe(1);
    expect(t.confounded).toBe(1);
    expect(t.undone).toBe(1);
  });
  it('every status key present', () => {
    const t = buildTrackRecord([prop({ status: 'pending' }), prop()], [], new Set()).totals;
    expect(t.statuses.stale).toBe(0);
    expect(t.statuses.pending).toBe(1);
    expect(t.statuses.applied).toBe(1);
    expect(t.total).toBe(2);
    expect(t.applied).toBe(1);
  });
  it('latest is newest first and capped at 20', () => {
    const ps = Array.from({ length: 25 }, () => prop());
    const ms = ps.map((p, i) => meas(p.id, 'improved', { measuredAt: new Date(Date.UTC(2026, 11, 1, i)) }));
    const r = buildTrackRecord(ps, ms, new Set());
    expect(r.latest).toHaveLength(20);
    expect(r.latest[0]!.proposalId).toBe(ps[24]!.id);
    expect(r.latest[19]!.proposalId).toBe(ps[5]!.id);
  });
  it('groups by platform and change type, largest first', () => {
    const r = buildTrackRecord([prop(), prop({ platform: 'meta' }), prop({ platform: 'meta' })], [], new Set());
    expect(r.groups.map((g) => [g.platform, g.total])).toEqual([['meta', 2], ['google', 1]]);
  });
});
