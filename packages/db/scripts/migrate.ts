import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/index.js';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required (owner role, not the runtime app role).');
  process.exit(1);
}
const handle = createDb(url, { max: 1, applicationName: 'socialbot-migrate' });
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
try {
  await migrate(handle.db, { migrationsFolder });
  console.warn('Migrations applied.');
} finally {
  await handle.close();
}
