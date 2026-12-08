import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { DbHandle } from '@ads/db';
import { DB_HANDLE, EXECUTE_QUEUE, REDIS_CLIENT, SYSTEM_QUEUE } from './tokens.js';

@Injectable()
export class ApiLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(DB_HANDLE) private readonly db: DbHandle,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(EXECUTE_QUEUE) private readonly executeQueue: Queue,
    @Inject(SYSTEM_QUEUE) private readonly systemQueue: Queue,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.executeQueue.close(), this.systemQueue.close()]);
    await this.redis.quit();
    await this.db.close();
  }
}
