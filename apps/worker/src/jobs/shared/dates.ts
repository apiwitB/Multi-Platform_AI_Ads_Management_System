// Date helpers shared by the worker jobs (analyze, guard, measure).

/** YYYY-MM-DD in Asia/Bangkok, offset in days from today (negative = past). */
export function bangkokDay(offset: number, now: Date = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
