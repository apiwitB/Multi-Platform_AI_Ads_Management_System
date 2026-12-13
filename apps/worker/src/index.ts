import { Queue, Worker } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import { isLocalBaseUrl, loadEnv, loadEnvFile, PLATFORM_ENABLE_KEY } from '@ads/config';
import { SmartBossClient, GoogleAdsClient, createTikTokClient } from '@ads/clients';
import { createDb, loadOrgSettings } from '@ads/db';
import { runHeartbeat } from './jobs/heartbeat/heartbeat.js';
import { runExecute, type ExecuteJob } from './jobs/execute/run.js';
import { drainOutbox } from './jobs/outbox/drain.js';
import { reconcile } from './jobs/reconcile/reconcile.js';
import { runAnalyzeGoogle, type AnalyzeDeps, type AnalyzeOutcome } from './jobs/analyze/google.js';
import { runAnalyzeTikTok } from './jobs/analyze/tiktok.js';
import { runGuardGoogle } from './jobs/guard/google.js';
import { runMeasureGoogle } from './jobs/measure/google.js';
import { adAccounts, type AppDb } from '@ads/db';
import { and, eq } from 'drizzle-orm';
import { JOB_ANALYZE_ALL, JOB_ANALYZE_ONE, JOB_GUARD_ALL, JOB_HEARTBEAT, JOB_MEASURE_ALL, JOB_RECONCILE, QUEUE_EXECUTE, QUEUE_SYSTEM, registerSchedules } from './schedules.js';

async function main(): Promise<void> {
  loadEnvFile();
  const env = loadEnv(process.env);
  const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const { db, close } = createDb(env.DATABASE_URL);

  const smartboss =
    env.SMARTBOSS_BASE_URL && env.SMARTBOSS_TOKEN
      ? new SmartBossClient({ baseUrl: env.SMARTBOSS_BASE_URL, token: env.SMARTBOSS_TOKEN })
      : null;
  const google =
    env.GOOGLE_ADS_CLIENT_ID && env.GOOGLE_ADS_CLIENT_SECRET && env.GOOGLE_ADS_REFRESH_TOKEN
      ? new GoogleAdsClient({
          clientId: env.GOOGLE_ADS_CLIENT_ID,
          clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
          refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN,
          apiVersion: env.GOOGLE_ADS_API_VERSION,
          ...(env.GOOGLE_ADS_BASE_URL ? { baseUrl: env.GOOGLE_ADS_BASE_URL } : {}),
          ...(env.GOOGLE_OAUTH_TOKEN_URL ? { tokenUrl: env.GOOGLE_OAUTH_TOKEN_URL } : {}),
          ...(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ? { loginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID } : {}),
        })
      : null;

  // Read-only TikTok client. In demo every advertiser must be in TIKTOK_TEST_ADVERTISER_IDS (iron rule #9).
  const tiktok = env.TIKTOK_ACCESS_TOKEN
    ? createTikTokClient({
        baseUrl: env.TIKTOK_API_BASE,
        version: env.TIKTOK_API_VERSION,
        accessToken: env.TIKTOK_ACCESS_TOKEN,
        allowAdvertiser: env.APP_MODE === 'demo' ? (id) => env.TIKTOK_TEST_ADVERTISER_IDS.includes(id) : () => true,
        // Sandbox allows 1 request/second per app (docs/design/04 §6).
        minIntervalMs: env.TIKTOK_API_BASE.includes('sandbox-ads.tiktok.com') ? 1100 : 0,
      })
    : null;

  // TikTok writer config: same env and allowlist as the read client (iron rule #9). The only POST path to TikTok.
  const tiktokWrite = env.TIKTOK_ACCESS_TOKEN
    ? {
        baseUrl: env.TIKTOK_API_BASE,
        version: env.TIKTOK_API_VERSION,
        accessToken: env.TIKTOK_ACCESS_TOKEN,
        allowAdvertiser: (id: string) => (env.APP_MODE === 'demo' ? env.TIKTOK_TEST_ADVERTISER_IDS.includes(id) : true),
        // The POST does not share the read client's throttle: in the sandbox (1 request/s) wait before it
        // so the write is not rejected with 40100 right after the live read.
        ...(env.TIKTOK_API_BASE.includes('sandbox-ads.tiktok.com')
          ? { fetchImpl: (async (input, init) => { await new Promise((r) => setTimeout(r, 1100)); return fetch(input, init); }) as typeof fetch }
          : {}),
      }
    : null;

  const execQueue = new Queue(QUEUE_EXECUTE, { connection });

  const analyzeDeps: AnalyzeDeps = {
    db: db as AppDb,
    google,
    tiktok,
    tiktokBaseUrl: env.TIKTOK_API_BASE,
    tiktokVersion: env.TIKTOK_API_VERSION,
    openai: env.OPENAI_API_KEY
      ? {
          apiKey: env.OPENAI_API_KEY,
          model: env.AI_MODEL_OPTIMIZATION,
          ...(env.OPENAI_BASE_URL ? { baseUrl: env.OPENAI_BASE_URL } : {}),
          // Free (cost 0) models count only on a local endpoint such as Ollama.
          freeModels: isLocalBaseUrl(env.OPENAI_BASE_URL) ? env.AI_FREE_MODELS : [],
        }
      : null,
    aiDailyBudgetUsd: env.AI_DAILY_BUDGET_USD,
    appMode: env.APP_MODE,
  };

  type AnalyzeArgs = { orgId: string; adAccountId: string; trigger: 'schedule' | 'force' | 'chat' };
  const ADAPTERS: Partial<Record<keyof typeof PLATFORM_ENABLE_KEY, (deps: AnalyzeDeps, args: AnalyzeArgs) => Promise<AnalyzeOutcome>>> = {
    google: runAnalyzeGoogle,
    tiktok: runAnalyzeTikTok,
  };

  const system = new Worker(
    QUEUE_SYSTEM,
    async (job) => {
      if (job.name === JOB_HEARTBEAT) {
        const out = await runHeartbeat({ redis: connection, smartboss });
        console.log(JSON.stringify({ event: 'job.heartbeat', ...out }));
        return out;
      }
      if (job.name === JOB_RECONCILE) {
        const out = await reconcile({
          db,
          enqueueExecute: async (orgId, proposalId) => {
            await execQueue.add('execute', { orgId, proposalId }, { jobId: `exec-${proposalId}`, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
          },
        });
        console.log(JSON.stringify({ event: 'job.reconcile', ...out }));
        return out;
      }
      if (job.name === JOB_ANALYZE_ALL) {
        const accounts = await db
          .select({ id: adAccounts.id, orgId: adAccounts.orgId, platform: adAccounts.platform })
          .from(adAccounts)
          .where(eq(adAccounts.enabled, true));
        const results: unknown[] = [];
        for (const a of accounts) {
          try {
            const run = ADAPTERS[a.platform];
            if (!run) {
              console.log(JSON.stringify({ event: 'analyze.skip', adAccountId: a.id, platform: a.platform, reason: 'no_adapter' }));
              continue;
            }
            const flag = PLATFORM_ENABLE_KEY[a.platform];
            if (!(await loadOrgSettings(db as AppDb, a.orgId))[flag]) {
              console.log(JSON.stringify({ event: 'analyze.skip', adAccountId: a.id, platform: a.platform, reason: `${flag}=false` }));
              continue;
            }
            results.push(await run(analyzeDeps, { orgId: a.orgId, adAccountId: a.id, trigger: 'schedule' }));
          } catch (err) {
            console.error(JSON.stringify({ event: 'analyze.error', adAccountId: a.id, error: String(err) }));
          }
        }
        return results;
      }
      if (job.name === JOB_GUARD_ALL) {
        const accounts = await db
          .select({ id: adAccounts.id, orgId: adAccounts.orgId })
          .from(adAccounts)
          .where(and(eq(adAccounts.platform, 'google'), eq(adAccounts.enabled, true)));
        const results: unknown[] = [];
        for (const a of accounts) {
          try {
            const out = await runGuardGoogle({ db, google, appMode: env.APP_MODE }, { orgId: a.orgId, adAccountId: a.id });
            console.log(JSON.stringify({ event: 'guard.done', adAccountId: a.id, ...out }));
            results.push(out);
          } catch (err) {
            console.error(JSON.stringify({ event: 'guard.error', adAccountId: a.id, error: String(err) }));
          }
        }
        return results;
      }
      if (job.name === JOB_MEASURE_ALL) {
        const accounts = await db
          .select({ id: adAccounts.id, orgId: adAccounts.orgId })
          .from(adAccounts)
          .where(and(eq(adAccounts.platform, 'google'), eq(adAccounts.enabled, true)));
        const results: unknown[] = [];
        for (const a of accounts) {
          try {
            const out = await runMeasureGoogle({ db, google, appMode: env.APP_MODE }, { orgId: a.orgId, adAccountId: a.id });
            console.log(JSON.stringify({ event: 'measure.done', adAccountId: a.id, ...out }));
            results.push(out);
          } catch (err) {
            console.error(JSON.stringify({ event: 'measure.error', adAccountId: a.id, error: String(err) }));
          }
        }
        return results;
      }
      if (job.name === JOB_ANALYZE_ONE) {
        const data = job.data as { orgId?: string; adAccountId?: string };
        if (!data.orgId || !data.adAccountId) throw new Error('analysis.force requires orgId and adAccountId');
        const [acc] = await db
          .select({ platform: adAccounts.platform })
          .from(adAccounts)
          .where(and(eq(adAccounts.id, data.adAccountId), eq(adAccounts.orgId, data.orgId)));
        if (!acc) throw new Error(`analysis.force: ad account ${data.adAccountId} not found`);
        const run = ADAPTERS[acc.platform];
        if (!run) throw new Error(`analysis.force: no analyze adapter for platform ${acc.platform}`);
        return run(analyzeDeps, { orgId: data.orgId, adAccountId: data.adAccountId, trigger: 'force' });
      }
      throw new Error(`unknown job ${job.name}`);
    },
    { connection, concurrency: 1 },
  );

  const execute = new Worker(
    QUEUE_EXECUTE,
    async (job) => {
      const data = job.data as ExecuteJob;
      return runExecute({ db, google, tiktok, tiktokWrite, appMode: env.APP_MODE, globalKillSwitch: env.GLOBAL_KILL_SWITCH }, data);
    },
    { connection, concurrency: 1 }, // one execute at a time: keeps per-account writes ordered (docs/design/03)
  );

  const sysQueue = new Queue(QUEUE_SYSTEM, { connection });
  await registerSchedules(sysQueue);
  await sysQueue.add(JOB_HEARTBEAT, {}, { removeOnComplete: 10, removeOnFail: 50 });
  await sysQueue.add(JOB_RECONCILE, {}, { removeOnComplete: 10, removeOnFail: 50 });

  // Outbox drain every 5s. In-process loop with an overlap guard; rows are claimed with SKIP LOCKED.
  let draining = false;
  const drainTimer = setInterval(() => {
    if (draining) return;
    draining = true;
    drainOutbox(db, smartboss)
      .then((c) => {
        if (c.sent || c.retried || c.dead) console.log(JSON.stringify({ event: 'outbox.drain', ...c }));
      })
      .catch((err: unknown) => console.error(JSON.stringify({ event: 'outbox.error', error: String(err) })))
      .finally(() => {
        draining = false;
      });
  }, 5_000);

  console.log(`worker up. smartboss=${smartboss ? 'on' : 'off'} google=${google ? 'on' : 'off'} tiktok=${tiktok ? 'on' : 'off'} mode=${env.APP_MODE}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`worker stopping on ${signal}`);
    clearInterval(drainTimer);
    await execute.close(); // waits for a running execute to finish
    await system.close();
    await sysQueue.close();
    await execQueue.close();
    await close();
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
