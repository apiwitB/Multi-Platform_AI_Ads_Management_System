import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbHandle } from '@ads/db';
import { DB_HANDLE } from '../tokens.js';

@Controller()
export class HealthController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle) {}

  /** Liveness: the process is up. */
  @Get('health')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** Readiness: Postgres answers. Redis and worker heartbeat are added with the worker (docs/design/12 §2). */
  @Get('ready')
  async ready(): Promise<{ status: 'ready'; db: 'ok' }> {
    try {
      await this.handle.db.execute(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException({ status: 'not_ready', db: 'down' });
    }
    return { status: 'ready', db: 'ok' };
  }
}
