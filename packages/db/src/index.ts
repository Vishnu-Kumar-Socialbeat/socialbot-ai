import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export { schema };
export * from './seed-data.js';
export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: pg.Pool;
  close(): Promise<void>;
}

export function createDb(
  connectionString: string,
  opts: { max?: number; applicationName?: string } = {},
): DbHandle {
  const pool = new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    application_name: opts.applicationName ?? 'socialbot',
    idleTimeoutMillis: 30_000,
  });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScopeContext {
  tenantId?: string | null;
  userId?: string | null;
}

/**
 * Run `fn` in a transaction with RLS context set via transaction-local settings.
 * Connection pooling can never leak context because `set_config(..., true)` ends with the transaction.
 */
export async function withScope<T>(db: Db, ctx: ScopeContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (const v of [ctx.tenantId, ctx.userId]) {
    if (v != null && !UUID_RE.test(v)) throw new Error('withScope: invalid uuid in scope context');
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.tenant_id', ${ctx.tenantId ?? ''}, true), set_config('app.user_id', ${ctx.userId ?? ''}, true)`,
    );
    return fn(tx);
  });
}

export const withTenant = <T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>) =>
  withScope(db, { tenantId }, fn);
export * from './seed-plans.js';
