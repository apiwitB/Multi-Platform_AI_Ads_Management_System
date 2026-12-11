// Layer 1 of docs/design/10-config.md: process env. Fail fast if invalid.
import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const optStr = z.string().optional().transform((v) => (v === undefined || v === '' ? undefined : v));

const csv = z
  .string()
  .default('')
  .transform((v) => v.split(',').map((x) => x.trim()).filter((x) => x !== ''));

/** True only for http(s) URLs whose host is localhost or 127.0.0.1. Invalid or missing → false. */
export function isLocalBaseUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_MODE: z.enum(['demo', 'production']).default('demo'),
    TZ: z.literal('Asia/Bangkok').default('Asia/Bangkok'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    GLOBAL_KILL_SWITCH: bool,

    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    API_PORT: z.coerce.number().int().positive().default(4000),
    WEB_PORT: z.coerce.number().int().positive().default(3000),
    API_PUBLIC_BASE_URL: optStr,
    WEB_ORIGIN: z.string().url().default('http://localhost:3000'),

    SESSION_SECRET: optStr,
    CREDENTIALS_KEK: optStr,
    CREDENTIALS_KEK_VERSION: z.coerce.number().int().positive().default(1),

    SMARTBOSS_BASE_URL: optStr,
    SMARTBOSS_TOKEN: optStr,
    SMARTBOSS_WEBHOOK_SECRET: optStr,
    SMARTBOSS_WEBHOOK_MAX_SKEW_SEC: z.coerce.number().int().positive().default(300),

    /** M2 is single-tenant: the SmartBoss webhook maps to this org (multi-tenant later, docs/design/07 §3). */
    SMARTBOSS_ORG_ID: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'must be a uuid').optional(),
    AUTH_ORG_ID: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'must be a uuid').optional(),

    GOOGLE_ADS_CLIENT_ID: optStr,
    GOOGLE_ADS_CLIENT_SECRET: optStr,
    GOOGLE_ADS_REFRESH_TOKEN: optStr,
    GOOGLE_ADS_LOGIN_CUSTOMER_ID: optStr,
    GOOGLE_ADS_API_VERSION: z.string().regex(/^v\d+$/).default('v26'),

    TIKTOK_APP_ID: optStr,
    TIKTOK_APP_SECRET: optStr,
    TIKTOK_ACCESS_TOKEN: optStr,
    TIKTOK_API_BASE: z.string().url().default('https://business-api.tiktok.com/open_api'),
    TIKTOK_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v1.3'),
    /** Demo safety: only these advertiser ids may be read or written (comma list). */
    TIKTOK_TEST_ADVERTISER_IDS: csv.pipe(z.array(z.string().regex(/^\d+$/, 'must be numeric advertiser ids'))),

    OPENAI_API_KEY: optStr,
    /** Comma list of model names priced at 0; honoured only when OPENAI_BASE_URL is local. */
    AI_FREE_MODELS: csv,
    /** Overrides for local mocks only (tools/mock-platforms). Unset in real use. */
    OPENAI_BASE_URL: optStr,
    GOOGLE_ADS_BASE_URL: optStr,
    GOOGLE_OAUTH_TOKEN_URL: optStr,
    AI_MODEL_OPTIMIZATION: z.string().default('gpt-6.1-sol'),
    AI_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(20),
  })
  .superRefine((env, ctx) => {
    if (env.APP_MODE === 'demo' && env.TIKTOK_ACCESS_TOKEN && env.TIKTOK_TEST_ADVERTISER_IDS.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['TIKTOK_TEST_ADVERTISER_IDS'], message: 'TIKTOK_TEST_ADVERTISER_IDS is required in demo' });
    }
    // Production needs real secrets. Demo/dev may run without them.
    if (env.APP_MODE === 'production') {
      for (const key of ['SESSION_SECRET', 'CREDENTIALS_KEK', 'SMARTBOSS_WEBHOOK_SECRET'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

/** Parse and return env (pass process.env), or throw with a readable list of problems. */
export function loadEnv(source: Record<string, string | undefined>): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
