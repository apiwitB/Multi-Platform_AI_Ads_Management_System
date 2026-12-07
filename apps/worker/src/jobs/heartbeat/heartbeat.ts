// Job: heartbeat (docs/design/03-jobs-scheduling.md §2, every 5 min).
// Tells SmartBoss the bot is alive, and records locally that the worker is up for /ready.
import type { Redis } from 'ioredis';
import type { SmartBossClient, SmartBossResult } from '@ads/clients';

export const WORKER_HEARTBEAT_KEY = 'worker:heartbeat';
export const WORKER_HEARTBEAT_TTL_SEC = 600;

export interface HeartbeatDeps {
  redis: Redis;
  smartboss: SmartBossClient | null; // null when SmartBoss is not configured yet
  now?: () => Date;
}

export interface HeartbeatOutcome {
  localOk: true;
  smartboss: 'skipped_not_configured' | 'ok' | 'failed';
  smartbossError?: string;
}

export async function runHeartbeat(deps: HeartbeatDeps): Promise<HeartbeatOutcome> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  await deps.redis.set(WORKER_HEARTBEAT_KEY, at, 'EX', WORKER_HEARTBEAT_TTL_SEC);

  if (!deps.smartboss) return { localOk: true, smartboss: 'skipped_not_configured' };

  const res: SmartBossResult = await deps.smartboss.heartbeat({ at, service: 'ads-worker' });
  if (res.ok) return { localOk: true, smartboss: 'ok' };
  return { localOk: true, smartboss: 'failed', smartbossError: res.error };
}
