import { DynamicModule, Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { createDb, type DbHandle } from '@ads/db';
import { HealthController } from './health/health.controller.js';
import { WebhooksController } from './webhooks/webhooks.controller.js';
import { DB_HANDLE, EXECUTE_QUEUE, WEBHOOK_CONFIG, type WebhookConfig } from './tokens.js';

export interface AppOptions {
  databaseUrl: string;
  redisUrl: string;
  webhook: WebhookConfig;
}

@Module({})
export class AppModule {
  static forRoot(opts: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, WebhooksController],
      providers: [
        { provide: DB_HANDLE, useFactory: (): DbHandle => createDb(opts.databaseUrl) },
        {
          provide: EXECUTE_QUEUE,
          useFactory: (): Queue => {
            const connection = new Redis(opts.redisUrl, { maxRetriesPerRequest: null });
            return new Queue('execute', { connection });
          },
        },
        { provide: WEBHOOK_CONFIG, useValue: opts.webhook },
      ],
    };
  }
}
