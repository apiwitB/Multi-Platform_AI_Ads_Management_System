// DI tokens. Explicit tokens because esbuild (tsx) does not emit decorator metadata.
export const DB_HANDLE = Symbol('DB_HANDLE');
export const EXECUTE_QUEUE = Symbol('EXECUTE_QUEUE');
export const WEBHOOK_CONFIG = Symbol('WEBHOOK_CONFIG');

export interface WebhookConfig {
  secret: string | undefined;
  orgId: string | undefined;
  maxSkewSec: number;
}
