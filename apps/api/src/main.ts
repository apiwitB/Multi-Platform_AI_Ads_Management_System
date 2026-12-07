import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { loadEnv } from '@ads/config';
import { AppModule } from './app.module.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv(process.env);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot({
      databaseUrl: env.DATABASE_URL,
      redisUrl: env.REDIS_URL,
      webhook: {
        secret: env.SMARTBOSS_WEBHOOK_SECRET,
        orgId: env.SMARTBOSS_ORG_ID,
        maxSkewSec: env.SMARTBOSS_WEBHOOK_MAX_SKEW_SEC,
      },
    }),
    new FastifyAdapter({ bodyLimit: 256 * 1024 }),
    { rawBody: true, logger: ['log', 'warn', 'error'] },
  );
  app.enableShutdownHooks();
  // Bind to loopback. Only /webhooks/* is meant to be reachable from outside (docs/design/11 §3).
  await app.listen(env.API_PORT, '127.0.0.1');
  console.log(`api listening on http://127.0.0.1:${env.API_PORT}`);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
