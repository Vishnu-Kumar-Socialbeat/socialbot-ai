import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ApiEnv } from '@socialbot/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { AppModule } from './app.module.js';
import { requestIdMiddleware } from './common/request-context.js';
import type { Logger } from './common/logger.js';
import { ENV, LOGGER } from './infra/tokens.js';

export const APP_OPTIONS = {
  rawBody: true, // needed for webhook signature verification
  bodyParser: true,
  logger: ['error', 'warn'] as ('error' | 'warn')[],
};

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, APP_OPTIONS);
  return configureApp(app);
}

/** Shared HTTP configuration (used by main and by tests that override providers). */
export function configureApp(app: NestExpressApplication) {
  const env = app.get<ApiEnv>(ENV);
  const log = app.get<Logger>(LOGGER);
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: '256kb' });
  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      logger: log,
      genReqId: (req) => (req as unknown as { requestId: string }).requestId,
      autoLogging: { ignore: (req) => req.url?.startsWith('/v1/health') ?? false },
    }),
  );
  app.use(
    helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }),
  );
  app.use(cookieParser());
  app.setGlobalPrefix('v1');
  app.enableCors({
    origin: [env.WEB_ORIGIN],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: ['content-type', 'x-csrf-token', 'idempotency-key', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.enableShutdownHooks();
  return app;
}
