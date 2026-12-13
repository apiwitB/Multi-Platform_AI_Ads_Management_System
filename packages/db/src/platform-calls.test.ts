import { describe, expect, it } from 'vitest';
import { redactRequest, redactUrl, truncateJson } from './platform-calls.js';

describe('redactUrl', () => {
  it('removes access_token values', () => {
    const u = redactUrl('https://x.test/v1/a?foo=1&access_token=SECRET123&bar=2');
    expect(u).not.toContain('SECRET123');
    expect(u).toContain('foo=1');
    expect(u).toContain('bar=2');
  });
  it('leaves clean urls alone', () => {
    expect(redactUrl('https://x.test/v1/a')).toBe('https://x.test/v1/a');
  });
});

describe('redactRequest', () => {
  it('drops secret keys recursively, case-insensitively', () => {
    const out = redactRequest({ a: 1, 'Access-Token': 't', nested: { Authorization: 'x', ok: true, list: [{ refresh_token: 'r', k: 1 }] }, accessToken: 'z', CLIENT_SECRET: 's' });
    expect(out).toEqual({ a: 1, nested: { ok: true, list: [{ k: 1 }] } });
    expect(JSON.stringify(out)).not.toMatch(/"t"|"x"|"r"|"z"|"s"/);
  });
  it('does not mutate input', () => {
    const i = { access_token: 'a', b: 1 };
    redactRequest(i);
    expect(i.access_token).toBe('a');
  });
});

describe('truncateJson', () => {
  it('passes small values through', () => {
    expect(truncateJson({ a: 1 })).toEqual({ a: 1 });
  });
  it('truncates large values', () => {
    const big = { s: 'x'.repeat(200) };
    const out = truncateJson(big, 100) as { truncated: boolean; bytes: number; head: string };
    expect(out.truncated).toBe(true);
    expect(out.bytes).toBe(JSON.stringify(big).length);
    expect(out.head).toHaveLength(100);
  });
});
