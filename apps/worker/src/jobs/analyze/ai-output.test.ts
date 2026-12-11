import { describe, expect, it } from 'vitest';
import { AI_OUTPUT_MAX_CHARS, aiOutputForStorage } from './ai-output.js';

describe('aiOutputForStorage', () => {
  it('stores parsed data on success', () => {
    expect(aiOutputForStorage({ ok: true, data: { summary: 'x' } })).toEqual({ summary: 'x' });
    expect(aiOutputForStorage({ ok: true, data: [1, 2] })).toEqual({ value: [1, 2] });
  });
  it('stores raw text on schema failure', () => {
    expect(aiOutputForStorage({ ok: false, lastText: '{"bad":1}' })).toEqual({ raw: '{"bad":1}' });
  });
  it('null when no text', () => {
    expect(aiOutputForStorage({ ok: false })).toBeNull();
  });
  it('caps large output', () => {
    const out = aiOutputForStorage({ ok: true, data: { s: 'x'.repeat(100_000) } });
    expect(AI_OUTPUT_MAX_CHARS).toBe(65536);
    expect(out).toMatchObject({ truncated: true });
    expect((out as { preview: string }).preview.length).toBe(2000);
  });
});
