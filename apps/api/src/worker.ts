import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { ApiEnv } from '@socialbot/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { AppModule } from './app.module.js';
import { BillingService } from './billing/billing.service.js';
import type { Logger } from './common/logger.js';
import { ENV, LOGGER } from './infra/tokens.js';
import { startIngestionWorker } from './knowledge/ingestion.queue.js';
import { IngestionService } from './knowledge/ingestion.service.js';
import { startSummaryWorker } from './leads/summary.queue.js';
import { SummaryService } from './leads/summary.service.js';
import { startExportWorker } from './privacy/export.queue.js';
import { ExportService } from './privacy/export.service.js';
import { PrivacyService } from './privacy/privacy.service.js';

/**
 * Background worker: knowledge ingestion, lead summaries, data exports + scheduled maintenance
 * (billing grace expiry, due workspace purges, expired export files).
 * Run as a separate process/container: `node dist/worker.js`.
 */
const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
app.enableShutdownHooks();
const env = app.get<ApiEnv>(ENV);
const log = app.get<Logger>(LOGGER);

const ingest = startIngestionWorker(env, app.get(IngestionService), log);
const summaries = startSummaryWorker(env, app.get(SummaryService), log);
const exportsWorker = startExportWorker(env, app.get(ExportService), log);

const conn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const maintenance = new Queue('maintenance', { connection: conn });
await maintenance.upsertJobScheduler(
  'billing-grace-expiry',
  { every: 15 * 60 * 1000 },
  { name: 'billing-grace-expiry' },
);
await maintenance.upsertJobScheduler('privacy', { every: 15 * 60 * 1000 }, { name: 'privacy' });
const billing = app.get(BillingService);
const privacy = app.get(PrivacyService);
const exportsSvc = app.get(ExportService);
const mWorker = new Worker(
  'maintenance',
  async (job) => {
    if (job.name === 'billing-grace-expiry') {
      const n = await billing.expireGracePeriods();
      log.info({ suspended: n }, 'maintenance.grace_expiry');
    }
    if (job.name === 'privacy') {
      const purged = await privacy.runDuePurges();
      const expired = await exportsSvc.expire();
      log.info({ purged, expired }, 'maintenance.privacy');
    }
  },
  { connection: conn.duplicate(), concurrency: 1 },
);

log.info('SocialBot worker started');
const stop = async () => {
  await Promise.allSettled([
    ingest.close(),
    summaries.close(),
    exportsWorker.close(),
    mWorker.close(),
    maintenance.close(),
  ]);
  await conn.quit().catch(() => undefined);
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
