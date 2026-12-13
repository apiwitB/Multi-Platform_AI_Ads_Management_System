// Dev seed: the TikTok sandbox ad account (docs/superpowers/specs/2026-12-13-tiktok-test-account-plan.md, step 1).
// Run: pnpm --filter @ads/db seed:tiktok-sandbox
// The advertiser id comes from TIKTOK_TEST_ADVERTISER_IDS (first id) so it always matches the allowlist.
// Timezone/currency are what TikTok reports for the account (advertiser/info): Asia/Singapore, THB.
import { and, eq } from 'drizzle-orm';
import { createDb } from '../src/client.js';
import { adAccounts, orgs } from '../src/schema.js';
import { loadEnvFile } from '@ads/config';

loadEnvFile();

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const TIMEZONE = process.env.TIKTOK_SANDBOX_TIMEZONE ?? 'Asia/Singapore';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const ids = (process.env.TIKTOK_TEST_ADVERTISER_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const advertiserId = ids[0];
  if (!advertiserId || !/^\d+$/.test(advertiserId)) throw new Error('TIKTOK_TEST_ADVERTISER_IDS must hold the sandbox advertiser id');
  if (!/sandbox-ads\.tiktok\.com/.test(process.env.TIKTOK_API_BASE ?? '')) throw new Error('refusing: TIKTOK_API_BASE is not the sandbox base');

  const { db, close } = createDb(url);
  try {
    await db.insert(orgs).values({ id: ORG_ID, name: 'Demo org', slug: 'demo' }).onConflictDoNothing();
    const where = and(eq(adAccounts.platform, 'tiktok'), eq(adAccounts.externalId, advertiserId));
    let [acc] = await db.select().from(adAccounts).where(where);
    if (!acc) {
      [acc] = await db.insert(adAccounts)
        .values({ orgId: ORG_ID, platform: 'tiktok', externalId: advertiserId, name: 'TikTok sandbox', currency: 'THB', timezone: TIMEZONE, isTest: true })
        .returning();
    } else {
      [acc] = await db.update(adAccounts).set({ timezone: TIMEZONE, currency: 'THB', isTest: true, enabled: true }).where(where).returning();
    }
    if (!acc || !acc.isTest) throw new Error('refusing: the sandbox account must be is_test=true');
    console.log(JSON.stringify({ seeded: true, accountId: acc.id, platform: acc.platform, timezone: acc.timezone, currency: acc.currency, isTest: acc.isTest }));
  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
