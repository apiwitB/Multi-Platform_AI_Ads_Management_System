import type { AppDb } from './client.js';
import { guardAlerts } from './schema.js';

/** True only for the first claim of this account/day/kind. Call in the same transaction as the outbox insert. */
export async function claimGuardAlert(
  tx: Pick<AppDb, 'insert'>,
  row: { orgId: string; adAccountId: string; date: string; kind: string },
): Promise<boolean> {
  const inserted = await tx.insert(guardAlerts).values(row).onConflictDoNothing().returning({ id: guardAlerts.id });
  return inserted.length > 0;
}
