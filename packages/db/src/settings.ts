// Org settings loader: stored values merged over defaults, validated by @ads/config (docs/design/10 §2).
import { and, eq, isNull } from 'drizzle-orm';
import { OrgSettingsSchema, type OrgSettings } from '@ads/config';
import type { AppDb } from './client.js';
import { settings } from './schema.js';

export async function loadOrgSettings(db: AppDb, orgId: string): Promise<OrgSettings> {
  const rows = await db
    .select({ values: settings.values })
    .from(settings)
    .where(and(eq(settings.orgId, orgId), eq(settings.scope, 'org'), isNull(settings.adAccountId)));
  return OrgSettingsSchema.parse(rows[0]?.values ?? {});
}
