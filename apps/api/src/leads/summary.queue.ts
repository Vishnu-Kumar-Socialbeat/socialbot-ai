import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from '../common/logger.js';
import { ENV, LOGGER } from '../infra/tokens.js';
import { SummaryService } from './summary.service.js';

export interface SummaryJob {
  tenantId: string;
  leadId: string;
}
export const SUMMARY_QUEUE_NAME = 'lead-summaries';

/** Same inline/queue split as knowledge ingestion (INGESTION_INLINE). */
@Injectable()
export class SummaryQueue implements OnModuleDestroy {
  private queue: Queue<SummaryJob> | null = null;
  private conn: Redis | null = null;
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly summaries: SummaryService,
  ) {}

  async enqueue(job: SummaryJob) {
    if (this.env.INGESTION_INLINE) {
      const p = this.summaries
        .generate(job.tenantId, job.leadId)
        .catch((e) => this.log.error({ err: e }, 'inline summary failed'));
      this.inflight.add(p);
      void p.finally(() => this.inflight.delete(p));
      return;
    }
    if (!this.queue) {
      this.conn = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
      this.queue = new Queue<SummaryJob>(SUMMARY_QUEUE_NAME, { connection: this.conn });
    }
    // Debounced per lead: a burst of edits produces one job.
    await this.queue.add('summarise', job, {
      jobId: `${job.leadId}`,
      delay: 5_000,
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: 1000,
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

export function startSummaryWorker(env: ApiEnv, summaries: SummaryService, log: Logger) {
  const conn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker<SummaryJob>(
    SUMMARY_QUEUE_NAME,
    async (job) => summaries.generate(job.data.tenantId, job.data.leadId),
    { connection: conn, concurrency: 2 },
  );
  worker.on('failed', (job, err) => log.error({ err, jobId: job?.id }, 'summary job failed'));
  return {
    close: async () => {
      await worker.close();
      await conn.quit().catch(() => undefined);
    },
  };
}
