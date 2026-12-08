import { describe, expect, it } from 'vitest';
import { describeDraftError, draftConflict } from './proposals.js';

// Drizzle wraps the driver error: the message is the SQL, the pg error is the cause.
const wrapped = (cause: unknown) => new Error('Failed query: insert into "proposals" (...)', { cause });

describe('describeDraftError', () => {
  it('explains an open proposal for the same entity without the SQL', () => {
    const err = wrapped({ code: '23505', constraint: 'proposals_open_entity_uq' });
    expect(describeDraftError(err)).toBe('an open proposal already exists for this item');
  });

  it('keeps other errors, including other unique violations', () => {
    const err = wrapped({ code: '23505', constraint: 'proposals_dedupe_uq' });
    expect(describeDraftError(err)).toContain('Failed query');
    expect(describeDraftError(new Error('connection refused'))).toContain('connection refused');
  });
});

describe('draftConflict', () => {
  it.each([
    [wrapped({ code: '23505', constraint: 'proposals_open_entity_uq' }), 'open_entity'],
    [wrapped({ code: '23505', constraint: 'proposals_dedupe_uq' }), 'dedupe'],
    [new Error('x'), null],
  ])('classifies %s', (err, expected) => {
    expect(draftConflict(err)).toBe(expected);
  });
});
