// Dev seed: the read-only REPLAY account served by tools/mock-platforms (MOCK_GOOGLE_REPLAY_DIR).
// Run: pnpm --filter @ads/db seed:replay
// The external id is a fake one (see tools/mock-platforms/src/replay.ts); the real customer id is never stored.
// is_test=false on purpose: in APP_MODE=demo the execute and measure jobs refuse non-test accounts,
// so a proposal on replayed real data can be reviewed but never applied.
import { and, eq } from 'drizzle-orm';
import { createDb } from '../src/client.js';
import { adAccounts, orgs } from '../src/schema.js';
import { loadEnvFile } from '@ads/config';

loadEnvFile();

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const REPLAY_CUSTOMER = '9990000097';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, close } = createDb(url);
  try {
    await db.insert(orgs).values({ id: ORG_ID, name: 'Demo org', slug: 'demo' }).onConflictDoNothing();
    let [acc] = await db
      .select()
      .from(adAccounts)
      .where(and(eq(adAccounts.platform, 'google'), eq(adAccounts.externalId, REPLAY_CUSTOMER)));
    if (!acc) {
      [acc] = await db
        .insert(adAccounts)
        .values({ orgId: ORG_ID, platform: 'google', externalId: REPLAY_CUSTOMER, name: 'Replay: export Google (อ่านอย่างเดียว)', isTest: false })
        .returning();
    }
    if (!acc || acc.isTest) throw new Error('refusing: the replay account must be is_test=false');
    console.log(JSON.stringify({ seeded: true, accountId: acc.id, externalId: acc.externalId, isTest: acc.isTest }));
  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
