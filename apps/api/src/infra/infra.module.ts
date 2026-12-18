import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { apiEnvSchema, loadEnv, type ApiEnv } from '@socialbot/config';
import { createDb, type DbHandle } from '@socialbot/db';
import { Redis } from 'ioredis';
import { createLogger, type Logger } from '../common/logger.js';
import { DB, ENV, LOGGER, REDIS } from './tokens.js';

@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): ApiEnv => loadEnv(apiEnvSchema) },
    {
      provide: LOGGER,
      inject: [ENV],
      useFactory: (env: ApiEnv): Logger =>
        createLogger(
          env.LOG_LEVEL,
          // Pretty logs only in local development; containers (NODE_ENV=production) always log JSON.
          env.APP_ENV === 'local' && env.NODE_ENV !== 'test' && env.NODE_ENV !== 'production',
        ),
    },
    {
      provide: DB,
      inject: [ENV],
      useFactory: (env: ApiEnv): DbHandle => createDb(env.DATABASE_URL, { applicationName: 'socialbot-api' }),
    },
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: ApiEnv) => new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false }),
    },
  ],
  exports: [ENV, LOGGER, DB, REDIS],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.db.close(), this.redis.quit()]);
  }
}
