// Repeatable dashboard data for the local demo Google test account.
import { and, eq } from 'drizzle-orm';
import { loadEnvFile } from '@ads/config';
import { createDb, withOrg } from '../src/client.js';
import { adAccounts, dailyMetrics } from '../src/schema.js';

loadEnvFile();

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const TEST_CUSTOMER = '1234567890';
const DAY_COUNT = 30;

function bangkokDate(offset: number): string {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, close } = createDb(url);
  try {
    const account = await withOrg(db, ORG_ID, async (tx) => {
      const [row] = await tx.select().from(adAccounts).where(and(
        eq(adAccounts.orgId, ORG_ID),
        eq(adAccounts.platform, 'google'),
        eq(adAccounts.externalId, TEST_CUSTOMER),
      )).limit(1);
      return row ?? null;
    });
    if (!account) throw new Error('Demo Google account not found; run seed:demo once first');
    if (!account.isTest) throw new Error('Refusing to seed metrics: demo account is not marked is_test=true');

    const today = bangkokDate(0);
    const from = bangkokDate(-(DAY_COUNT - 1));
    const rows = Array.from({ length: DAY_COUNT }, (_, index) => {
      const clicks = 88 + ((index * 17) % 64);
      const impressions = clicks * (9 + (index % 4));
      const conversions = 2 + (index % 5);
      const cost = 280 + ((index * 73) % 310);
      const value = conversions * (390 + ((index * 31) % 180));
      return {
        orgId: ORG_ID,
        adAccountId: account.id,
        platform: 'google' as const,
        entityExternalId: '42',
        entityName: 'Search A',
        date: bangkokDate(index - (DAY_COUNT - 1)),
        cost: cost.toFixed(2),
        clicks,
        impressions,
        conversions: String(conversions),
        conversionsValue: String(value),
        budgetAmount: '500.00',
        budgetResource: `customers/${TEST_CUSTOMER}/campaignBudgets/555`,
        budgetShared: false,
        channelType: 'SEARCH',
        status: 'ENABLED',
      };
    });

    await withOrg(db, ORG_ID, async (tx) => {
      for (const row of rows) {
        await tx.insert(dailyMetrics).values(row).onConflictDoUpdate({
          target: [dailyMetrics.orgId, dailyMetrics.adAccountId, dailyMetrics.entityExternalId, dailyMetrics.date],
          set: {
            entityName: row.entityName,
            cost: row.cost,
            clicks: row.clicks,
            impressions: row.impressions,
            conversions: row.conversions,
            conversionsValue: row.conversionsValue,
            budgetAmount: row.budgetAmount,
            budgetResource: row.budgetResource,
            budgetShared: row.budgetShared,
            channelType: row.channelType,
            status: row.status,
            syncedAt: new Date(),
          },
        });
      }
    });

    console.log(JSON.stringify({ seeded: true, accountId: account.id, metrics: rows.length, from, to: today }));
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});