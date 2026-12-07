// Repeatable jobs (BullMQ job schedulers). Timezone-sensitive crons (06:00, 07:00) come with their jobs in M3/M4.
import type { Queue } from 'bullmq';

export const QUEUE_SYSTEM = 'system';
export const JOB_HEARTBEAT = 'heartbeat';
export const HEARTBEAT_EVERY_MS = 5 * 60_000;

export async function registerSchedules(queue: Queue): Promise<void> {
  await queue.upsertJobScheduler(JOB_HEARTBEAT, { every: HEARTBEAT_EVERY_MS }, { name: JOB_HEARTBEAT, data: {} });
}
