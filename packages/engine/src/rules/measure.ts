// Day 7/14 measurement (docs/superpowers/specs/2026-12-08-measure-design.md). Pure.
// Compares the 7 days before a change with 7 days after. An observation, not proof of cause.
import type { Kpi } from './kpi.js';

export type MeasureOffset = 7 | 14;
export type MeasureVerdict = 'improved' | 'neutral' | 'worse' | 'insufficient';
export type MeasureMetric = 'roas' | 'cpa';

export interface MeasureWindows {
  baselineFrom: string;
  baselineTo: string;
  afterFrom: string;
  afterTo: string;
  /** First Bangkok day on which the after window is complete. */
  dueOn: string;
}

export interface MeasureDelta {
  spend: number | null;
  conversions: number | null;
  roas: number | null;
  cpa: number | null;
}

const MIN_DAYS = 5;
const MIN_CONVERSIONS = 3;
const CHANGE_PCT = 10;
/** Google reports conversions days after the click: grade a week only after this many more days. */
const CONVERSION_LAG_DAYS = 3;
const BANGKOK_OFFSET_MS = 7 * 3600_000;

function day(executedAt: Date, offset: number): string {
  const local = new Date(executedAt.getTime() + BANGKOK_OFFSET_MS);
  local.setUTCDate(local.getUTCDate() + offset);
  return local.toISOString().slice(0, 10);
}

export function measureWindows(executedAt: Date, offset: MeasureOffset): MeasureWindows {
  const start = offset === 7 ? 1 : 8;
  return {
    baselineFrom: day(executedAt, -7),
    baselineTo: day(executedAt, -1),
    afterFrom: day(executedAt, start),
    afterTo: day(executedAt, start + 6),
    dueOn: day(executedAt, start + 6 + CONVERSION_LAG_DAYS),
  };
}

const pct = (before: number | null, after: number | null): number | null =>
  before === null || after === null || before === 0 ? null : Math.round(((after - before) / before) * 10000) / 100;

export function measureVerdict(baseline: Kpi, after: Kpi, metric: MeasureMetric): { verdict: MeasureVerdict; delta: MeasureDelta } {
  const delta: MeasureDelta = {
    spend: pct(baseline.spend, after.spend),
    conversions: pct(baseline.conversions, after.conversions),
    roas: pct(baseline.roas, after.roas),
    cpa: pct(baseline.cpa, after.cpa),
  };
  const enough = (k: Kpi) => k.daysWithData >= MIN_DAYS && k.conversions >= MIN_CONVERSIONS;
  const change = metric === 'roas' ? delta.roas : delta.cpa === null ? null : -delta.cpa; // positive = better
  if (!enough(baseline) || !enough(after) || change === null) return { verdict: 'insufficient', delta };
  const verdict: MeasureVerdict = change >= CHANGE_PCT ? 'improved' : change <= -CHANGE_PCT ? 'worse' : 'neutral';
  return { verdict, delta };
}

const VERDICT_TEXT: Record<MeasureVerdict, string> = { improved: 'ดีขึ้น', neutral: 'ใกล้เดิม', worse: 'แย่ลง', insufficient: 'ข้อมูลไม่พอสรุป' };
const baht = (n: number | null): string => (n === null ? '-' : `฿${Math.round(n).toLocaleString('en-US')}`);

export function measureMessage(
  items: Array<{ label: string; offset: MeasureOffset; metric: MeasureMetric; verdict: MeasureVerdict; baseline: Kpi; after: Kpi; confounded?: boolean }>,
): string {
  const lines = items.map((i) => {
    const numbers = i.metric === 'roas'
      ? `ROAS ${i.baseline.roas.toFixed(2)} → ${i.after.roas.toFixed(2)}`
      : `CPA ${baht(i.baseline.cpa)} → ${baht(i.after.cpa)}`;
    return `• ${i.label} · วันที่ ${i.offset}: ${VERDICT_TEXT[i.verdict]} (${numbers}, conversion ${i.baseline.conversions} → ${i.after.conversions})${i.confounded ? ' · มีการปรับอื่นในแคมเปญเดียวกันช่วงนี้ ผลอาจปนกัน' : ''}`;
  });
  return ['📊 ผลหลังปรับโฆษณา (7 วันก่อน เทียบ 7 วันหลัง)', ...lines, 'ผลนี้เป็นข้อสังเกต ไม่ได้พิสูจน์ว่าการปรับเป็นสาเหตุ'].join('\n');
}
