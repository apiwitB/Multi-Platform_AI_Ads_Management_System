// DI tokens. Explicit tokens because esbuild (tsx) does not emit decorator metadata.
export const DB_HANDLE = Symbol('DB_HANDLE');
export const EXECUTE_QUEUE = Symbol('EXECUTE_QUEUE');
export const SYSTEM_QUEUE = Symbol('SYSTEM_QUEUE');
export const WEBHOOK_CONFIG = Symbol('WEBHOOK_CONFIG');
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');
export const AUTH_CONFIG = Symbol('AUTH_CONFIG');
export const STATUS_CONFIG = Symbol('STATUS_CONFIG');

export interface StatusConfig {
  appMode: 'demo' | 'production';
  globalKillSwitch: boolean;
}

export interface WebhookConfig {
  secret: string | undefined;
  orgId: string | undefined;
  maxSkewSec: number;
}

export interface AuthConfig {
  orgId: string | undefined;
  webOrigin: string;
  secureCookie: boolean;
}
