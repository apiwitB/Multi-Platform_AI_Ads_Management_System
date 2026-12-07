// SmartBoss webhook signature (docs/design/07 §3, port of legacy/n8n/code/verify-signature.js).
// Signed string: "<timestamp>.<raw body>", HMAC-SHA256, header "sha256=<hex>". Constant-time compare.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type VerifyResult = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'future' | 'bad_format' | 'mismatch' };

export function signWebhook(secret: string, timestamp: string, rawBody: string | Buffer): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export function verifyWebhook(args: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: Buffer;
  nowMs: number;
  maxSkewSec: number;
}): VerifyResult {
  const { secret, timestamp, signature, rawBody, nowMs, maxSkewSec } = args;
  if (!timestamp || !signature) return { ok: false, reason: 'missing' };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'bad_format' };
  const skew = nowMs / 1000 - ts;
  if (skew > maxSkewSec) return { ok: false, reason: 'stale' };
  if (skew < -maxSkewSec) return { ok: false, reason: 'future' };

  const expected = Buffer.from(signWebhook(secret, timestamp, rawBody));
  const given = Buffer.from(signature);
  if (given.length !== expected.length) return { ok: false, reason: 'mismatch' };
  return timingSafeEqual(given, expected) ? { ok: true } : { ok: false, reason: 'mismatch' };
}
