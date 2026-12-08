import type { AppDb } from './client.js';
import { measurements } from './schema.js';

export type NewMeasurement = typeof measurements.$inferInsert;

/** True only for the first result of this proposal and day. Call in the same transaction as the chat message. */
export async function recordMeasurement(tx: Pick<AppDb, 'insert'>, row: NewMeasurement): Promise<boolean> {
  const inserted = await tx.insert(measurements).values(row).onConflictDoNothing().returning({ id: measurements.id });
  return inserted.length > 0;
}
