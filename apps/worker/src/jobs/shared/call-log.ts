// Records platform reads made during analyze/sync into platform_calls (step 'sync'), docs/design/01 §7, 02 §4.
// Wraps a read-only client in a Proxy: listed methods are timed and logged best-effort; everything else passes through.
import { recordPlatformCall, type AppDb } from '@ads/db';
import { PlatformError } from '@ads/shared';

export interface CallLogOptions {
  db: AppDb;
  orgId: string;
  runId: string;
  platform: 'google' | 'tiktok';
  methods: string[];
  describe: (method: string, args: unknown[]) => { httpMethod: string; url: string; request: unknown };
}

/** Row count only (never the payload): array length, else the number of keys of an object. */
function rowCount(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object') return Object.keys(result).length;
  return 0;
}

export function withCallLog<T extends object>(client: T, opts: CallLogOptions): T {
  const methods = new Set(opts.methods);
  const record = async (method: string, args: unknown[], t0: number, outcome: { ok: true; result: unknown } | { ok: false; error: unknown }): Promise<void> => {
    try {
      const d = opts.describe(method, args);
      const pe = !outcome.ok && outcome.error instanceof PlatformError ? outcome.error : null;
      await recordPlatformCall(opts.db, {
        orgId: opts.orgId,
        runId: opts.runId,
        platform: opts.platform,
        step: 'sync',
        method: d.httpMethod,
        url: d.url,
        request: d.request,
        response: outcome.ok ? { rows: rowCount(outcome.result) } : { error: String(outcome.error instanceof Error ? outcome.error.message : outcome.error).slice(0, 500) },
        httpStatus: pe?.status ?? null,
        ok: outcome.ok,
        errorCode: outcome.ok ? null : (pe?.code ?? 'UNKNOWN'),
        durationMs: Date.now() - t0,
      });
    } catch (err) {
      console.error(JSON.stringify({ event: 'analyze.platform_call_log_failed', runId: opts.runId, method, error: String(err instanceof Error ? err.message : err).slice(0, 200) }));
    }
  };

  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== 'function') return value;
      const fn = value as (...a: unknown[]) => unknown;
      if (typeof prop !== 'string' || !methods.has(prop)) return fn.bind(target);
      return async (...args: unknown[]) => {
        const t0 = Date.now();
        let result: unknown;
        try {
          result = await fn.apply(target, args);
        } catch (error) {
          await record(prop, args, t0, { ok: false, error });
          throw error;
        }
        await record(prop, args, t0, { ok: true, result });
        return result;
      };
    },
  });
}
