import { Redis } from 'ioredis';

/** Local stacks only: clear API rate-limit counters so repeated runs don't hit signup limits. */
export default async function globalSetup() {
  const url = process.env.E2E_REDIS_URL;
  if (!url) return;
  const r = new Redis(url);
  const keys = await r.keys('rl:*');
  if (keys.length) await r.del(...keys);
  await r.quit();
}
