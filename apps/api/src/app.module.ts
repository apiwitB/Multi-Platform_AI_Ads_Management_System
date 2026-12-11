import { DynamicModule, Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { createDb, type DbHandle } from '@ads/db';
import { HealthController } from './health/health.controller.js';
import { WebhooksController } from './webhooks/webhooks.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { CsrfGuard, SessionGuard } from './auth/session.js';
import { AUTH_CONFIG, DB_HANDLE, EXECUTE_QUEUE, REDIS_CLIENT, STATUS_CONFIG, SYSTEM_QUEUE, WEBHOOK_CONFIG, type AuthConfig, type StatusConfig, type WebhookConfig } from './tokens.js';
import { DashboardController } from './modules/dashboard.controller.js';
import { AccountsController } from './modules/accounts.controller.js';
import { ProposalsController } from './modules/proposals.controller.js';
import { InsightsController } from './modules/insights.controller.js';
import { RunsController } from './modules/runs.controller.js';
import { StatusController } from './modules/status.controller.js';
import { ApiLifecycle } from './lifecycle.js';

export interface AppOptions {
  databaseUrl: string;
  redisUrl: string;
  webhook: WebhookConfig;
  auth: AuthConfig;
  status: StatusConfig;
}

@Module({})
export class AppModule {
  static forRoot(opts: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, WebhooksController, AuthController, DashboardController, ProposalsController, RunsController, AccountsController, StatusController, InsightsController],
      providers: [
        { provide: DB_HANDLE, useFactory: (): DbHandle => createDb(opts.databaseUrl) },
        { provide: REDIS_CLIENT, useFactory: (): Redis => new Redis(opts.redisUrl, { maxRetriesPerRequest: null }) },
        { provide: AUTH_CONFIG, useValue: opts.auth },
        { provide: STATUS_CONFIG, useValue: opts.status },
        SessionGuard,
        CsrfGuard,
        {
          provide: EXECUTE_QUEUE,
          useFactory: (): Queue => {
            const connection = new Redis(opts.redisUrl, { maxRetriesPerRequest: null });
            return new Queue('execute', { connection });
          },
        },
        {
          provide: SYSTEM_QUEUE,
          useFactory: (): Queue => {
            const connection = new Redis(opts.redisUrl, { maxRetriesPerRequest: null });
            return new Queue('system', { connection });
          },
        },
        { provide: WEBHOOK_CONFIG, useValue: opts.webhook },
        ApiLifecycle,
      ],
    };
  }
}
