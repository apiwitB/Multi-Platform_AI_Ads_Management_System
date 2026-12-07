import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { schema } from './schema.js';

export type AppDb = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: AppDb;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDb(databaseUrl: string): DbHandle {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

/** Run fn inside a transaction with app.org_id set, so RLS scopes every query (docs/design/11 §5). */
export async function withOrg<T>(db: AppDb, orgId: string, fn: (tx: Parameters<Parameters<AppDb['transaction']>[0]>[0]) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new Error(`invalid org id: ${orgId}`);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}
