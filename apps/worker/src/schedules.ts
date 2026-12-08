// Repeatable jobs (BullMQ job schedulers). Timezone-sensitive crons (06:00, 07:00) come with their jobs in M3/M4.
import type { Queue } from 'bullmq';

export const QUEUE_SYSTEM = 'system';
export const QUEUE_EXECUTE = 'execute';
export const JOB_HEARTBEAT = 'heartbeat';
export const JOB_RECONCILE = 'reconcile';
export const HEARTBEAT_EVERY_MS = 5 * 60_000;
export const RECONCILE_EVERY_MS = 5 * 60_000;
export const JOB_ANALYZE_ALL = 'analyze-google-all';
export const JOB_ANALYZE_ONE = 'analysis.force';
export const ANALYZE_CRON = '0 6 * * *'; // 06:00 Asia/Bangkok, docs/design/03 §4

export const JOB_GUARD_ALL = 'guard-google-all';
export const GUARD_CRON = '5 * * * *'; // hourly at :05, docs/design/03

export const JOB_MEASURE_ALL = 'measure-google-all';
export const MEASURE_CRON = '0 7 * * *'; // 07:00 Asia/Bangkok, docs/design/03

export async function registerSchedules(queue: Queue): Promise<void> {
  await queue.upsertJobScheduler(JOB_HEARTBEAT, { every: HEARTBEAT_EVERY_MS }, { name: JOB_HEARTBEAT, data: {} });
  await queue.upsertJobScheduler(JOB_RECONCILE, { every: RECONCILE_EVERY_MS }, { name: JOB_RECONCILE, data: {} });
  await queue.upsertJobScheduler(JOB_ANALYZE_ALL, { pattern: ANALYZE_CRON, tz: 'Asia/Bangkok' }, { name: JOB_ANALYZE_ALL, data: {} });
  await queue.upsertJobScheduler(JOB_GUARD_ALL, { pattern: GUARD_CRON, tz: 'Asia/Bangkok' }, { name: JOB_GUARD_ALL, data: {} });
  await queue.upsertJobScheduler(JOB_MEASURE_ALL, { pattern: MEASURE_CRON, tz: 'Asia/Bangkok' }, { name: JOB_MEASURE_ALL, data: {} });
}
