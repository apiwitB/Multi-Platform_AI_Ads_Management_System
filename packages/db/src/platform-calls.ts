// platform_calls: one row per platform call made by the execute job (docs/design/01 §7, 02 §4).
// Pure redaction helpers + a best-effort-friendly insert (the caller decides whether to swallow errors).
import type { AppDb } from './client.js';
import { withOrg } from './client.js';
import { platformCalls } from './schema.js';

const SECRET_KEYS = new Set(['access-token', 'authorization', 'access_token', 'accesstoken', 'refresh_token', 'client_secret']);

/** Strip access_token=... query values so a token can never be stored in the url column. */
export function redactUrl(url: string): string {
  return url.replace(/([?&;]access_token=)[^&#\s]*/gi, '$1[REDACTED]');
}

/** Drop secret-bearing keys, recursively, case-insensitively. Never mutates the input. */
export function redactRequest(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactRequest);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k.toLowerCase())) continue;
      out[k] = redactRequest(v);
    }
    return out;
  }
  return value;
}

/** Keep jsonb small: over maxBytes becomes {truncated, bytes, head}. */
export function truncateJson(value: unknown, maxBytes = 65536): unknown {
  if (value === undefined) return null;
  const text = JSON.stringify(value) ?? 'null';
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes <= maxBytes) return value;
  return { truncated: true, bytes, head: text.slice(0, maxBytes) };
}

export type PlatformCallStep = 'read' | 'validate' | 'mutate' | 'read_back' | 'sync';

export interface PlatformCallInput {
  orgId: string;
  proposalId?: string | null;
  runId?: string | null;
  platform: 'google' | 'meta' | 'tiktok';
  step: PlatformCallStep;
  method: string;
  url: string;
  request?: unknown;
  response?: unknown;
  httpStatus?: number | null;
  ok: boolean;
  errorCode?: string | null;
  durationMs: number;
}

export async function recordPlatformCall(db: AppDb, input: PlatformCallInput): Promise<void> {
  await withOrg(db, input.orgId, async (tx) => {
    await tx.insert(platformCalls).values({
      orgId: input.orgId,
      proposalId: input.proposalId ?? null,
      runId: input.runId ?? null,
      platform: input.platform,
      step: input.step,
      method: input.method,
      url: redactUrl(input.url),
      request: input.request === undefined ? null : truncateJson(redactRequest(input.request)),
      response: input.response === undefined ? null : truncateJson(redactRequest(input.response)),
      httpStatus: input.httpStatus ?? null,
      ok: input.ok,
      errorCode: input.errorCode ?? null,
      durationMs: Math.max(0, Math.round(input.durationMs)),
    });
  });
}
