import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook } from './hmac.js';

const secret = 'whsec_test';
const body = Buffer.from('{"event":"proposal.decided","external_id":"abc"}');
const now = Date.UTC(2026, 11, 7, 7, 0, 0);
const ts = String(Math.floor(now / 1000));
const ok = (over: Partial<Parameters<typeof verifyWebhook>[0]> = {}) =>
  verifyWebhook({ secret, timestamp: ts, signature: signWebhook(secret, ts, body), rawBody: body, nowMs: now, maxSkewSec: 300, ...over });

describe('verifyWebhook', () => {
  it('accepts a correct signature', () => expect(ok()).toEqual({ ok: true }));
  it('rejects a changed byte in the body', () => {
    const tampered = Buffer.from(body.toString().replace('abc', 'abd'));
    expect(ok({ rawBody: tampered })).toMatchObject({ ok: false, reason: 'mismatch' });
  });
  it('rejects a wrong secret', () => {
    expect(ok({ secret: 'other' })).toMatchObject({ ok: false, reason: 'mismatch' });
  });
  it('rejects a timestamp older than 5 minutes', () => {
    const old = String(Math.floor(now / 1000) - 301);
    expect(ok({ timestamp: old, signature: signWebhook(secret, old, body) })).toMatchObject({ reason: 'stale' });
  });
  it('rejects a timestamp too far in the future', () => {
    const future = String(Math.floor(now / 1000) + 301);
    expect(ok({ timestamp: future, signature: signWebhook(secret, future, body) })).toMatchObject({ reason: 'future' });
  });
  it('rejects missing headers and non-numeric timestamps', () => {
    expect(ok({ signature: undefined })).toMatchObject({ reason: 'missing' });
    expect(ok({ timestamp: 'abc' })).toMatchObject({ reason: 'bad_format' });
  });
});
