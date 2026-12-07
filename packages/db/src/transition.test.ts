import { describe, expect, it } from 'vitest';
import { PROPOSAL_STATUSES } from '@ads/shared';
import { TRANSITIONS } from './transition.js';
import { open, seal, loadKek } from './crypto.js';

describe('proposal state machine', () => {
  it('covers every status', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...PROPOSAL_STATUSES].sort());
  });
  it('terminal states have no outgoing edges', () => {
    for (const s of ['applied', 'failed', 'stale', 'rejected', 'expired', 'cancelled'] as const) {
      expect(TRANSITIONS[s]).toEqual([]);
    }
  });
  it('execution path is approved -> executing -> applied|failed|stale only', () => {
    expect(TRANSITIONS.approved).toContain('executing');
    expect(TRANSITIONS.approved).not.toContain('applied');
    expect(TRANSITIONS.executing).toEqual(['applied', 'failed', 'stale']);
  });
  it('nothing reaches executing except from approved', () => {
    for (const [from, tos] of Object.entries(TRANSITIONS)) {
      if (tos.includes('executing')) expect(from).toBe('approved');
    }
  });
});

describe('crypto', () => {
  const kek = loadKek(Buffer.alloc(32, 7).toString('base64'));
  it('round-trips and uses a fresh iv each time', () => {
    const a = seal('sbads_secret_1234', kek);
    const b = seal('sbads_secret_1234', kek);
    expect(open(a, kek)).toBe('sbads_secret_1234');
    expect(a.iv.equals(b.iv)).toBe(false);
  });
  it('rejects tampered ciphertext', () => {
    const s = seal('x', kek);
    s.ciphertext[0] = (s.ciphertext[0] ?? 0) ^ 1;
    expect(() => open(s, kek)).toThrow();
  });
  it('rejects a KEK that is not 32 bytes', () => {
    expect(() => loadKek(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
  });
});
