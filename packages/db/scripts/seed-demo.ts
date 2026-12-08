// Dev seed: one org, one TEST account, one draft budget proposal -> prints its id.
// Run: DATABASE_URL=... pnpm --filter @ads/db seed:demo
// Only touches demo data. Refuses to run unless the account is marked is_test.
import { and, eq } from 'drizzle-orm';
import { createDb } from '../src/client.js';
import { adAccounts, orgs } from '../src/schema.js';
import { createProposalDraft } from '../src/proposals.js';
import { loadEnvFile } from '@ads/config';

loadEnvFile();

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const TEST_CUSTOMER = '1234567890';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { db, close } = createDb(url);
  try {
    await db
      .insert(orgs)
      .values({ id: ORG_ID, name: 'Demo org', slug: 'demo' })
      .onConflictDoNothing();

    let [acc] = await db
      .select()
      .from(adAccounts)
      .where(and(eq(adAccounts.platform, 'google'), eq(adAccounts.externalId, TEST_CUSTOMER)));
    if (!acc) {
      [acc] = await db
        .insert(adAccounts)
        .values({ orgId: ORG_ID, platform: 'google', externalId: TEST_CUSTOMER, name: 'Demo test account', isTest: true })
        .returning();
    }
    if (!acc || !acc.isTest) throw new Error('refusing: demo account must be is_test=true');

    const p = await createProposalDraft(db, {
      orgId: ORG_ID,
      adAccountId: acc.id,
      platform: 'google',
      source: 'ai',
      changeType: 'set_campaign_budget',
      entityLevel: 'campaign',
      entityExternalId: '42',
      entityKey: 'budget-42',
      target: { customerId: TEST_CUSTOMER, campaignId: '42', budgetResource: `customers/${TEST_CUSTOMER}/campaignBudgets/555` },
      targetLabel: 'แคมเปญ "Demo" (ทดสอบ)',
      before: { amount: 500 },
      after: { amount: 600 },
      changePct: 20,
      reason: 'ทดสอบ pipeline: ROAS เกินเป้า (ข้อมูลจำลอง)',
      evidence: [{ label: 'ROAS 7 วัน', value: '5.2 เท่า' }],
      confidence: 82,
      expiresAt: new Date(Date.now() + 48 * 3600 * 1000),
    });
    console.log(JSON.stringify({ seeded: true, proposalId: p.id, status: p.status, note: 'card.create is in the outbox; the worker drain moves it to pending' }));

  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
