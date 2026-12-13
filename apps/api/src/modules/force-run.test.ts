import { describe, expect, it } from 'vitest';
import { FORCE_RUN_PLATFORMS } from './run-view.js';

describe('FORCE_RUN_PLATFORMS', () => {
  it('is exactly google + tiktok and excludes meta', () => {
    expect([...FORCE_RUN_PLATFORMS]).toEqual(['google', 'tiktok']);
    expect(FORCE_RUN_PLATFORMS).not.toContain('meta');
  });
});
