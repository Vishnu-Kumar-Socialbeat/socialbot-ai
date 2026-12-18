/**
 * Release step run before each deploy (Cloud Run job, tools image): apply migrations, then upsert the plan
 * catalogue. The upsert never changes prices of existing plans, so it is safe on every release.
 */
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { createDb, seedPlans } from '../src/index.js';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required (owner role, not the runtime app role).');
  process.exit(1);
}
const handle = createDb(url, { max: 1, applicationName: 'socialbot-release' });
try {
  await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  await seedPlans(handle.db);
  console.warn('Migrations applied and plan catalogue up to date.');
} finally {
  await handle.close();
}
