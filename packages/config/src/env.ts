// Layer 1 of docs/design/10-config.md: process env. Fail fast if invalid.
import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const optStr = z.string().optional().transform((v) => (v === undefined || v === '' ? undefined : v));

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

    OPENAI_API_KEY: optStr,
    /** Overrides for local mocks only (tools/mock-platforms). Unset in real use. */
    OPENAI_BASE_URL: optStr,
    GOOGLE_ADS_BASE_URL: optStr,
    GOOGLE_OAUTH_TOKEN_URL: optStr,
    AI_MODEL_OPTIMIZATION: z.string().default('gpt-6.1-sol'),
    AI_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(20),
  })
  .superRefine((env, ctx) => {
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
