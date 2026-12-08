import { describe, expect, it } from 'vitest';
import { jsonSafe } from './json-safe.js';

describe('jsonSafe', () => {
  it('turns bigint ids (bigserial columns) into strings so the response can be sent', () => {
    const out = jsonSafe([{ id: 12n, note: 'x', nested: { n: 3n } }]);
    expect(out).toEqual([{ id: '12', note: 'x', nested: { n: '3' } }]);
    expect(() => JSON.stringify(out)).not.toThrow();
  });
  it('keeps dates and plain values', () => {
    const at = new Date('2026-12-08T00:00:00Z');
    expect(jsonSafe({ at, n: 1, s: null })).toEqual({ at, n: 1, s: null });
  });
});
