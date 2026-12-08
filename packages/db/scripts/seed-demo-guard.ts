// Monthly budget for the local demo Google test account, so Budget Guard has something to compare against.
import { and, eq } from 'drizzle-orm';
import { loadEnvFile } from '@ads/config';
import { createDb, withOrg } from '../src/client.js';
import { adAccounts } from '../src/schema.js';

loadEnvFile();

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const TEST_CUSTOMER = '1234567890';
const MONTHLY_BUDGET = 10_000;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, close } = createDb(url);
  try {
    await withOrg(db, ORG_ID, async (tx) => {
      const [account] = await tx.select().from(adAccounts).where(and(
        eq(adAccounts.orgId, ORG_ID),
        eq(adAccounts.platform, 'google'),
        eq(adAccounts.externalId, TEST_CUSTOMER),
      )).limit(1);
      if (!account) throw new Error('Demo Google account not found; run seed:demo once first');
      if (!account.isTest) throw new Error('Refusing to change a non-test account');
      const overrides = { ...(account.overrides as Record<string, unknown> | null), monthly_budget: MONTHLY_BUDGET };
      await tx.update(adAccounts).set({ overrides }).where(eq(adAccounts.id, account.id));
    });
    console.log(`monthly_budget=${MONTHLY_BUDGET} set on demo account ${TEST_CUSTOMER}`);
  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
