import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { createDb, orgs, users, withOrg } from '@ads/db';
import { loadEnvFile } from '@ads/config';

loadEnvFile();

async function main(): Promise<void> {
  const { DATABASE_URL, SEED_OWNER_ORG_ID, SEED_OWNER_EMAIL, SEED_OWNER_NAME, SEED_OWNER_PASSWORD } = process.env;
  if (!DATABASE_URL || !SEED_OWNER_ORG_ID || !SEED_OWNER_EMAIL || !SEED_OWNER_NAME || !SEED_OWNER_PASSWORD) {
    throw new Error('Set DATABASE_URL, SEED_OWNER_ORG_ID, SEED_OWNER_EMAIL, SEED_OWNER_NAME, and SEED_OWNER_PASSWORD');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(SEED_OWNER_EMAIL.trim()) || !SEED_OWNER_NAME.trim()) throw new Error('Set a valid SEED_OWNER_EMAIL and non-empty SEED_OWNER_NAME');
  if (SEED_OWNER_PASSWORD.length < 14 || SEED_OWNER_PASSWORD.length > 1024) throw new Error('SEED_OWNER_PASSWORD must be 14..1024 characters');
  const db = createDb(DATABASE_URL);
  try {
    const email = SEED_OWNER_EMAIL.trim().toLowerCase();
    await withOrg(db.db, SEED_OWNER_ORG_ID, async (tx) => {
      const [org] = await tx.select({ id: orgs.id }).from(orgs).where(eq(orgs.id, SEED_OWNER_ORG_ID)).limit(1);
      if (!org) throw new Error('Organization does not exist');
      const existing = await tx.select({ id: users.id }).from(users).where(eq(users.orgId, SEED_OWNER_ORG_ID)).limit(1);
      if (existing.length) throw new Error('Owner seed refused: organization already has a user');
      const passwordHash = await argon2.hash(SEED_OWNER_PASSWORD, { type: argon2.argon2id });
      await tx.insert(users).values({ orgId: SEED_OWNER_ORG_ID, email, name: SEED_OWNER_NAME.trim(), role: 'owner', passwordHash });
    });
    console.log(`Seeded first owner ${email} for organization ${SEED_OWNER_ORG_ID}`);
  } finally {
    await db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
