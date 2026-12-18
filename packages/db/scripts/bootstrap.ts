/**
 * Creates the database roles and database (idempotent). Used by CI and by the Cloud Run db-bootstrap job,
 * where the connecting user is Cloud SQL's `postgres` (CREATEROLE/CREATEDB, not a true superuser).
 * Re-running with new passwords rotates them.
 *
 * Env: BOOTSTRAP_DATABASE_URL (admin connection to the `postgres` database), DB_OWNER_PASSWORD, DB_APP_PASSWORD,
 *      DB_NAME (or first argument; default socialbot).
 */
import pg from 'pg';

const adminUrl = process.env.BOOTSTRAP_DATABASE_URL;
const ownerPassword = process.env.DB_OWNER_PASSWORD ?? (isLocal() ? 'socialbot_owner_dev' : undefined);
const appPassword = process.env.DB_APP_PASSWORD ?? (isLocal() ? 'socialbot_app_dev' : undefined);
const dbName = process.argv[2] ?? process.env.DB_NAME ?? 'socialbot';

function isLocal() {
  return !process.env.APP_ENV || ['local', 'ci'].includes(process.env.APP_ENV);
}

if (!adminUrl || !ownerPassword || !appPassword) {
  console.error('BOOTSTRAP_DATABASE_URL, DB_OWNER_PASSWORD and DB_APP_PASSWORD are required.');
  process.exit(1);
}
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(dbName)) {
  console.error('DB_NAME must be a plain lower-case identifier.');
  process.exit(1);
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'socialbot-bootstrap' });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const lit = (c: pg.Client, v: string) => c.escapeLiteral(v);
const id = (c: pg.Client, v: string) => c.escapeIdentifier(v);

async function ensureRole(c: pg.Client, name: string, options: string, password: string | null) {
  const exists = await c.query('select 1 from pg_roles where rolname = $1', [name]);
  const pw = password === null ? '' : ` PASSWORD ${lit(c, password)}`;
  // ALTER only sets LOGIN and the password: changing BYPASSRLS needs BYPASSRLS, which Cloud SQL's admin lacks.
  if (exists.rowCount)
    await c.query(`ALTER ROLE ${id(c, name)} ${options.replace(/\s*NOBYPASSRLS/, '')}${pw}`);
  else await c.query(`CREATE ROLE ${id(c, name)} ${options}${pw}`);
}

await withClient(adminUrl, async (c) => {
  await ensureRole(c, 'socialbot_owner', 'LOGIN', ownerPassword);
  await ensureRole(c, 'socialbot_app', 'LOGIN NOBYPASSRLS', appPassword);
  await ensureRole(c, 'socialbot_admin_ro', 'NOLOGIN', null);
  // Cloud SQL's admin is not a superuser: it must be a member of the owner role to create a database owned by it.
  const me = (
    await c.query<{ u: string; su: boolean }>(
      'select current_user as u, rolsuper as su from pg_roles where rolname = current_user',
    )
  ).rows[0]!;
  if (!me.su) await c.query(`GRANT socialbot_owner TO ${id(c, me.u)}`);
  const db = await c.query('select 1 from pg_database where datname = $1', [dbName]);
  if (!db.rowCount) await c.query(`CREATE DATABASE ${id(c, dbName)} OWNER socialbot_owner`);
});

const dbUrl = new URL(adminUrl);
dbUrl.pathname = `/${dbName}`;
await withClient(dbUrl.toString(), async (c) => {
  await c.query('CREATE EXTENSION IF NOT EXISTS vector');
  await c.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await c.query('GRANT USAGE, CREATE ON SCHEMA public TO socialbot_owner');
  await c.query('GRANT USAGE ON SCHEMA public TO socialbot_app, socialbot_admin_ro');
});

console.warn(`Database ${dbName} and roles are ready.`);
