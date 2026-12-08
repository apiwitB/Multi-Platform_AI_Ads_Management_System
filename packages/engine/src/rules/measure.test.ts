import { describe, expect, it } from 'vitest';
import { kpiOf, type DailyRow } from './kpi.js';
import { measureMessage, measureVerdict, measureWindows } from './measure.js';

/** `days` days, each with the same cost, conversions and value. */
const kpi = (days: number, cost: number, conversions: number, value: number) =>
  kpiOf(Array.from({ length: days }, (_, i): DailyRow => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`, cost, clicks: 10, impressions: 100, conversions, conversionsValue: value,
  })));

describe('measureWindows', () => {
  it('day 7 compares the week before with the week after', () => {
    expect(measureWindows(new Date('2026-12-01T05:00:00Z'), 7)).toEqual({
      baselineFrom: '2026-11-24', baselineTo: '2026-11-30', afterFrom: '2026-12-02', afterTo: '2026-12-08', dueOn: '2026-12-11',
    });
  });
  // Google reports conversions late; wait 3 days after the week before grading it.
  it('day 14 uses the second week after', () => {
    expect(measureWindows(new Date('2026-12-01T05:00:00Z'), 14)).toMatchObject({ afterFrom: '2026-12-09', afterTo: '2026-12-15', dueOn: '2026-12-18' });
  });
  it('uses the Bangkok day of the change', () => {
    expect(measureWindows(new Date('2026-12-01T18:00:00Z'), 7)).toMatchObject({ baselineTo: '2026-12-01', afterFrom: '2026-12-03' });
  });
});

describe('measureVerdict', () => {
  // 7 days of 100 THB and 1 conversion: CPA 100.
  const base = kpi(7, 100, 1, 400); // ROAS 4
  it.each([
    [kpi(7, 100, 1, 450), 'improved'],
    [kpi(7, 100, 1, 350), 'worse'],
    [kpi(7, 100, 1, 430), 'neutral'],
  ])('ROAS %#', (after, verdict) => {
    expect(measureVerdict(base, after, 'roas').verdict).toBe(verdict);
  });
  it.each([
    [kpi(7, 85, 1, 0), 'improved'],
    [kpi(7, 120, 1, 0), 'worse'],
  ])('CPA %#', (after, verdict) => {
    expect(measureVerdict(base, after, 'cpa').verdict).toBe(verdict);
  });
  it('needs 5 days with spend in both weeks', () => {
    expect(measureVerdict(kpi(4, 100, 1, 400), base, 'roas').verdict).toBe('insufficient');
  });
  it('needs 3 conversions in both weeks', () => {
    expect(measureVerdict(base, kpi(7, 100, 0, 400), 'roas').verdict).toBe('insufficient');
  });
  it('leaves a delta empty when the baseline is zero', () => {
    const noConv = kpi(7, 100, 0, 0);
    expect(measureVerdict(noConv, base, 'cpa').delta).toMatchObject({ cpa: null, conversions: null, roas: null });
  });
  it('reports percent changes', () => {
    expect(measureVerdict(base, kpi(7, 100, 1, 450), 'roas').delta).toEqual({ spend: 0, conversions: 0, roas: 12.5, cpa: 0 });
  });
});

describe('measureMessage', () => {
  it('warns when another change landed on the same campaign in the period', () => {
    const k = kpi(7, 100, 1, 400);
    const text = measureMessage([{ label: 'x', offset: 7, metric: 'roas', verdict: 'neutral', baseline: k, after: k, confounded: true }]);
    expect(text).toContain('มีการปรับอื่นในแคมเปญเดียวกันช่วงนี้ ผลอาจปนกัน');
  });
  it('names the change, the day and the verdict, and states its limits', () => {
    const text = measureMessage([{ label: 'งบรายวัน "Search A"', offset: 7, metric: 'roas', verdict: 'improved', baseline: kpi(7, 100, 1, 400), after: kpi(7, 100, 1, 450) }]);
    expect(text).toContain('งบรายวัน "Search A"');
    expect(text).toContain('วันที่ 7');
    expect(text).toContain('ดีขึ้น');
    expect(text).toContain('ผลนี้เป็นข้อสังเกต ไม่ได้พิสูจน์ว่าการปรับเป็นสาเหตุ');
  });
});
