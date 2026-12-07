import { Queue, Worker } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import { loadEnv } from '@ads/config';
import { SmartBossClient } from '@ads/clients';
import { runHeartbeat } from './jobs/heartbeat/heartbeat.js';
import { JOB_HEARTBEAT, QUEUE_SYSTEM, registerSchedules } from './schedules.js';

async function main(): Promise<void> {
  const env = loadEnv(process.env);

  // BullMQ requires maxRetriesPerRequest=null for workers.
  const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(QUEUE_SYSTEM, { connection });

  const smartboss =
    env.SMARTBOSS_BASE_URL && env.SMARTBOSS_TOKEN
      ? new SmartBossClient({ baseUrl: env.SMARTBOSS_BASE_URL, token: env.SMARTBOSS_TOKEN })
      : null;

  const worker = new Worker(
    QUEUE_SYSTEM,
    async (job) => {
      if (job.name !== JOB_HEARTBEAT) throw new Error(`unknown job ${job.name}`);
      const out = await runHeartbeat({ redis: connection, smartboss });
      console.log(JSON.stringify({ event: 'job.heartbeat', ...out }));
      return out;
    },
    { connection, concurrency: 1 },
  );

  await registerSchedules(queue);
  // Run once on boot so /ready and SmartBoss see us without waiting 5 minutes.
  await queue.add(JOB_HEARTBEAT, {}, { removeOnComplete: 10, removeOnFail: 50 });

  console.log(`worker up, smartboss ${smartboss ? 'configured' : 'NOT configured (heartbeat stays local)'}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`worker stopping on ${signal}`);
    await worker.close(); // waits for the running job
    await queue.close();
    connection.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
