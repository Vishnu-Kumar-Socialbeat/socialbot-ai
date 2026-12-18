import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from '../common/logger.js';
import { ENV, LOGGER } from '../infra/tokens.js';
import { IngestionService } from './ingestion.service.js';

export interface IngestJob {
  tenantId: string;
  versionId: string;
  mode: 'full' | 'text';
}
export const INGEST_QUEUE_NAME = 'knowledge-ingest';

/**
 * Producer side of the ingestion queue (BullMQ on Redis). With INGESTION_INLINE=true (local dev,
 * tests) jobs run in-process right after the HTTP response is prepared, without a worker.
 */
@Injectable()
export class IngestionQueue implements OnModuleDestroy {
  private queue: Queue<IngestJob> | null = null;
  private conn: Redis | null = null;
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly ingestion: IngestionService,
  ) {}

  private q() {
    if (!this.queue) {
      this.conn = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
      this.queue = new Queue<IngestJob>(INGEST_QUEUE_NAME, { connection: this.conn });
    }
    return this.queue;
  }

  async enqueue(job: IngestJob) {
    if (this.env.INGESTION_INLINE) {
      const p = this.ingestion
        .process(job.tenantId, job.versionId, job.mode)
        .catch((e) => this.log.error({ err: e }, 'inline ingest failed'));
      this.inflight.add(p);
      void p.finally(() => this.inflight.delete(p));
      return;
    }
    await this.q().add('ingest', job, {
      jobId: `${job.versionId}:${job.mode}:${Date.now()}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }

  /** Tests/local: wait for inline jobs to finish. */
  async drain() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  async onModuleDestroy() {
    await this.drain();
    await this.queue?.close();
    await this.conn?.quit().catch(() => undefined);
  }
}

/** Consumer side, started only by the worker process (src/worker.ts). */
export function startIngestionWorker(env: ApiEnv, ingestion: IngestionService, log: Logger) {
  const conn = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker<IngestJob>(
    INGEST_QUEUE_NAME,
    async (job: Job<IngestJob>) => {
      await ingestion.process(job.data.tenantId, job.data.versionId, job.data.mode);
    },
    { connection: conn, concurrency: 2 },
  );
  worker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, 'ingest job failed'),
  );
  return {
    async close() {
      await worker.close();
      await conn.quit().catch(() => undefined);
    },
  };
}
