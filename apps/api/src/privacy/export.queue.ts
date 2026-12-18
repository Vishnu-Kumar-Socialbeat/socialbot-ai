import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from '../common/logger.js';
import { ENV, LOGGER } from '../infra/tokens.js';
import { ExportService } from './export.service.js';

export interface ExportJob {
  tenantId: string;
  jobId: string;
}
export const EXPORT_QUEUE_NAME = 'data-exports';

/** Same inline/queue split as knowledge ingestion (INGESTION_INLINE). */
@Injectable()
export class ExportQueue implements OnModuleDestroy {
  private queue: Queue<ExportJob> | null = null;
  private conn: Redis | null = null;
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly exports: ExportService,
  ) {}

  async enqueue(job: ExportJob) {
    if (this.env.INGESTION_INLINE) {
      const p = this.exports
        .build(job.tenantId, job.jobId)
        .catch((e) => this.log.error({ err: e }, 'inline export failed'));
      this.inflight.add(p);
      void p.finally(() => this.inflight.delete(p));
      return;
    }
    if (!this.queue) {
      this.conn = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
      this.queue = new Queue<ExportJob>(EXPORT_QUEUE_NAME, { connection: this.conn });
    }
    await this.queue.add('export', job, {
      jobId: job.jobId,
      attempts: 2,
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  async drain() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  async onModuleDestroy() {
    await this.drain();
    await this.queue?.close();
    await this.conn?.quit().catch(() => undefined);
  }
}

export function startExportWorker(env: ApiEnv, exports: ExportService, log: Logger) {
  const conn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker<ExportJob>(
    EXPORT_QUEUE_NAME,
    async (job) => exports.build(job.data.tenantId, job.data.jobId),
    {
      connection: conn,
      concurrency: 1,
    },
  );
  worker.on('failed', (job, err) => log.error({ err, jobId: job?.id }, 'export job failed'));
  return {
    close: async () => {
      await worker.close();
      await conn.quit().catch(() => undefined);
    },
  };
}
