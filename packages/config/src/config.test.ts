import { describe, expect, it } from 'vitest';
import { isLocalBaseUrl, loadEnv } from './env.js';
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

describe('tiktok env', () => {
  it('parses TIKTOK_TEST_ADVERTISER_IDS with whitespace', () => {
    const env = loadEnv({ ...base, TIKTOK_TEST_ADVERTISER_IDS: '7000000000000000001, 7000000000000000002' });
    expect(env.TIKTOK_TEST_ADVERTISER_IDS).toEqual(['7000000000000000001', '7000000000000000002']);
  });
  it('defaults the allowlist, base, version and free models', () => {
    const env = loadEnv({ ...base, TIKTOK_TEST_ADVERTISER_IDS: '' });
    expect(env.TIKTOK_TEST_ADVERTISER_IDS).toEqual([]);
    expect(env.TIKTOK_API_BASE).toBe('https://business-api.tiktok.com/open_api');
    expect(env.TIKTOK_API_VERSION).toBe('v1.3');
    expect(env.AI_FREE_MODELS).toEqual([]);
  });
  it('rejects a non-numeric advertiser id', () => {
    expect(() => loadEnv({ ...base, TIKTOK_TEST_ADVERTISER_IDS: 'abc' })).toThrow(/TIKTOK_TEST_ADVERTISER_IDS/);
  });
  it('demo with TIKTOK_ACCESS_TOKEN and empty allowlist fails', () => {
    expect(() => loadEnv({ ...base, APP_MODE: 'demo', TIKTOK_ACCESS_TOKEN: 't' })).toThrow(/TIKTOK_TEST_ADVERTISER_IDS is required in demo/);
  });
  it('production with TIKTOK_ACCESS_TOKEN and empty allowlist is allowed', () => {
    const secrets = { SESSION_SECRET: 's', CREDENTIALS_KEK: 'k', SMARTBOSS_WEBHOOK_SECRET: 'w' };
    expect(() => loadEnv({ ...base, ...secrets, APP_MODE: 'production', TIKTOK_ACCESS_TOKEN: 't' })).not.toThrow();
  });
  it('demo without TIKTOK_ACCESS_TOKEN and empty allowlist is allowed', () => {
    expect(() => loadEnv({ ...base, APP_MODE: 'demo', TIKTOK_TEST_ADVERTISER_IDS: '' })).not.toThrow();
  });
  it('parses AI_FREE_MODELS', () => {
    expect(loadEnv({ ...base, AI_FREE_MODELS: 'qwen2.5:3b, llama3 ' }).AI_FREE_MODELS).toEqual(['qwen2.5:3b', 'llama3']);
  });
});

describe('isLocalBaseUrl', () => {
  it('accepts only localhost and 127.0.0.1', () => {
    expect(isLocalBaseUrl('http://localhost:11434')).toBe(true);
    expect(isLocalBaseUrl('http://127.0.0.1:4020')).toBe(true);
    expect(isLocalBaseUrl('https://api.openai.com')).toBe(false);
    expect(isLocalBaseUrl('not a url')).toBe(false);
    expect(isLocalBaseUrl(undefined)).toBe(false);
  });
  it('rejects look-alike hosts and non-http protocols', () => {
    expect(isLocalBaseUrl('http://localhost.evil.com')).toBe(false);
    expect(isLocalBaseUrl('http://127.0.0.1.nip.io')).toBe(false);
    expect(isLocalBaseUrl('http://localhost@evil.com')).toBe(false);
    expect(isLocalBaseUrl('ftp://localhost')).toBe(false);
    expect(isLocalBaseUrl('https://localhost:8443')).toBe(true);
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
