import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';
import { OrgSettingsSchema } from './org-settings.js';
import { BLOCKED_GOOGLE_CUSTOMER_IDS, GoogleAccountSchema } from './account-overrides.js';

const base = { DATABASE_URL: 'postgres://x@localhost/x', REDIS_URL: 'redis://localhost:6379' };

describe('env', () => {
  it('defaults to demo and kill switch off', () => {
    const env = loadEnv(base);
    expect(env.APP_MODE).toBe('demo');
    expect(env.GLOBAL_KILL_SWITCH).toBe(false);
  });
  it('parses GLOBAL_KILL_SWITCH=true', () => {
    expect(loadEnv({ ...base, GLOBAL_KILL_SWITCH: 'true' }).GLOBAL_KILL_SWITCH).toBe(true);
  });
  it('requires secrets in production', () => {
    expect(() => loadEnv({ ...base, APP_MODE: 'production' })).toThrow(/SESSION_SECRET/);
  });
});

describe('org settings', () => {
  it('auto-apply is off by default (TOR)', () => {
    expect(OrgSettingsSchema.parse({}).auto_apply_types).toEqual([]);
  });
  it('caps budget change at 30%', () => {
    expect(() => OrgSettingsSchema.parse({ max_budget_change_pct: 31 })).toThrow();
  });
});

describe('google account', () => {
  it('strips dashes from customer id', () => {
    expect(GoogleAccountSchema.parse({ customer_id: '123-456-7890' }).customer_id).toBe('1234567890');
  });
  it('blocks the live account from the design docs', () => {
    expect(BLOCKED_GOOGLE_CUSTOMER_IDS).toContain('8969288097');
  });
});
