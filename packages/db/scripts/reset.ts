import { createDb } from '../src/index.js';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url || process.env.APP_ENV === 'production' || process.env.APP_ENV === 'staging') {
  console.error('reset is local/CI only and needs MIGRATION_DATABASE_URL');
  process.exit(1);
}
const { pool, close } = createDb(url, { max: 1 });
try {
  await pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
  const { rows } = await pool.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname='public'",
  );
  for (const r of rows) await pool.query(`DROP TABLE IF EXISTS "${r.tablename}" CASCADE`);
  const { rows: types } = await pool.query<{ typname: string }>(
    "select t.typname from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype='e'",
  );
  for (const t of types) await pool.query(`DROP TYPE IF EXISTS "${t.typname}" CASCADE`);
  await pool.query(
    'DROP FUNCTION IF EXISTS resolve_widget_bot, resolve_subscription_tenant, resolve_invitation, app_current_tenant, app_current_user CASCADE',
  );
  console.warn('Schema dropped. Run db:migrate.');
} finally {
  await close();
}
