import { describe, expect, it } from 'vitest';
import { REPLAY_PERIOD_DAYS, rowsForRange, spanDays } from './replay.js';

const q = (from: string, to: string) => `SELECT x FROM keyword_view WHERE segments.date BETWEEN '${from}' AND '${to}'`;
const day = (date: string, id = 'k1') => ({ adGroupCriterion: { criterionId: id }, segments: { date } });

describe('replay rowsForRange', () => {
  it('counts the days of a query inclusively', () => {
    expect(spanDays(q('2026-12-04', '2026-12-10'))).toBe(7);
    expect(spanDays('SELECT x FROM keyword_view')).toBeNull();
  });

  it('filters a date-segmented export to the query range (any length)', () => {
    const rows = [day('2026-12-01'), day('2026-12-04'), day('2026-12-10'), day('2026-12-11')];
    expect(rowsForRange(rows, q('2026-12-04', '2026-12-10')).map((r) => r.segments.date)).toEqual(['2026-12-04', '2026-12-10']);
    expect(rowsForRange(rows, q('2026-09-12', '2026-12-10'))).toHaveLength(3);
  });

  it('a single-period export (no date) answers only a range of that period length', () => {
    const rows = [{ adGroupCriterion: { criterionId: 'k1' } }];
    expect(REPLAY_PERIOD_DAYS).toBe(30);
    expect(rowsForRange(rows, q('2026-11-11', '2026-12-10'))).toHaveLength(1);
    expect(rowsForRange(rows, q('2026-12-04', '2026-12-10'))).toEqual([]);
    expect(rowsForRange(rows, q('2026-09-12', '2026-12-10'))).toEqual([]);
  });
});
