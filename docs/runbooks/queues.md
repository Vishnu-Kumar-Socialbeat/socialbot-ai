# Background queues

Queues (BullMQ on Redis), all processed by the worker (`node dist/worker.js`):

| Queue              | Work                                                                             | Retries        |
| ------------------ | -------------------------------------------------------------------------------- | -------------- |
| `knowledge-ingest` | scan, extract, chunk, embed uploaded files and crawled pages                     | 3, exponential |
| `lead-summaries`   | short and detailed lead summaries                                                | 3, exponential |
| `data-exports`     | workspace export zips                                                            | 2              |
| `maintenance`      | grace-period expiry, due workspace purges, expired export cleanup (every 15 min) | —              |

**Notice**: `/admin` overview → Background jobs table (waiting, running, delayed, failed), or failed knowledge
jobs in "Needs attention".

**Check**

1. Is a worker running? Its log prints `SocialBot worker started` and per-job errors with the job id.
2. Is Redis reachable (`/v1/health/ready`)?
3. Growing **waiting** with zero **running** means no worker is consuming: restart or scale the worker.
4. Growing **failed**: read the worker log for the error. Provider errors (AI, embeddings, malware scanner)
   mean the dependency is down; jobs retry on their own.

**Fix**

- Restart the worker. Jobs are idempotent: knowledge versions swap atomically, summaries are versioned, exports
  are claimed once (`pending → running`).
- A knowledge source left as failed can be reprocessed by the client (Knowledge → Reprocess).
- Do not flush Redis in production: it also holds rate limits, single-use authenticator markers and caches.
