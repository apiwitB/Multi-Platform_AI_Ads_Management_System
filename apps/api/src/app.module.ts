import { DynamicModule, Module } from '@nestjs/common';
import { createDb, type DbHandle } from '@ads/db';
import { HealthController } from './health/health.controller.js';
import { WebhooksController } from './webhooks/webhooks.controller.js';
import { DB_HANDLE } from './tokens.js';

@Module({})
export class AppModule {
  static forRoot(opts: { databaseUrl: string }): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, WebhooksController],
      providers: [
        {
          provide: DB_HANDLE,
          useFactory: (): DbHandle => createDb(opts.databaseUrl),
        },
      ],
    };
  }
}
