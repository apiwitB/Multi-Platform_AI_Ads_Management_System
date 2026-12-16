// Store TikTok campaign / ad-group structure in ad_entities so entities with no spend still show in the performance page.
// Replaced on every sync (delete this account's TikTok rows, insert the current ones, one transaction).
import { and, eq } from 'drizzle-orm';
import type { TikTokAdGroup, TikTokCampaign } from '@ads/clients';
import { adEntities, type AppDb } from '@ads/db';

export interface AdEntityValues {
  orgId: string; adAccountId: string; platform: 'tiktok'; level: 'campaign' | 'ad_group'; externalId: string; parentExternalId: string | null;
  name: string; status: string; budget: string | null; budgetMode: string; isSmartPlus: boolean;
}

const fixed = (n: number): string | null => (Number.isFinite(n) ? n.toFixed(2) : null);

/** Pure mapping. Campaign budget only when its mode is not INFINITE; ad-group budget only for DAY / TOTAL modes (else null, never a made-up 0). */
export function tiktokEntityRows(orgId: string, adAccountId: string, campaigns: TikTokCampaign[], adGroups: TikTokAdGroup[]): AdEntityValues[] {
  const base = { orgId, adAccountId, platform: 'tiktok' as const };
  return [
    ...campaigns.map((c): AdEntityValues => ({
      ...base, level: 'campaign', externalId: c.campaignId, parentExternalId: null, name: c.campaignName || c.campaignId,
      status: c.operationStatus, budget: c.budgetMode && c.budgetMode !== 'BUDGET_MODE_INFINITE' ? fixed(c.budget) : null,
      budgetMode: c.budgetMode, isSmartPlus: c.isSmartPerformance || c.upgradedSmartPlus,
    })),
    ...adGroups.map((g): AdEntityValues => ({
      ...base, level: 'ad_group', externalId: g.adgroupId, parentExternalId: g.campaignId || null, name: g.adgroupName || g.adgroupId,
      status: g.operationStatus, budget: g.budgetMode === 'BUDGET_MODE_DAY' || g.budgetMode === 'BUDGET_MODE_TOTAL' ? fixed(g.budget) : null,
      budgetMode: g.budgetMode, isSmartPlus: g.isSmartPerformance || g.upgradedSmartPlus,
    })),
  ];
}

export async function replaceTikTokEntities(
  tx: Pick<AppDb, 'insert' | 'delete'>,
  orgId: string,
  adAccountId: string,
  campaigns: TikTokCampaign[],
  adGroups: TikTokAdGroup[],
): Promise<void> {
  await tx.delete(adEntities).where(and(eq(adEntities.orgId, orgId), eq(adEntities.adAccountId, adAccountId), eq(adEntities.platform, 'tiktok')));
  const rows = tiktokEntityRows(orgId, adAccountId, campaigns, adGroups);
  if (rows.length) await tx.insert(adEntities).values(rows);
}
