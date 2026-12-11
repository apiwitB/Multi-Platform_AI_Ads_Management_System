// Store TikTok ad-group daily rows in daily_metrics (upsert). Docs: spec 2026-12-11-tiktok-analyze §3.
import { sql } from 'drizzle-orm';
import type { TikTokAdGroup, TikTokAdGroupDay } from '@ads/clients';
import { dailyMetrics, type AppDb } from '@ads/db';

export async function upsertTikTokDaily(
  tx: Pick<AppDb, 'insert'>,
  orgId: string,
  adAccountId: string,
  days: TikTokAdGroupDay[],
  groups: TikTokAdGroup[],
): Promise<void> {
  const byId = new Map(groups.map((g) => [g.adgroupId, g]));
  for (const r of days) {
    const g = byId.get(r.adgroupId);
    const budgetAmount = (g && g.budgetMode === 'BUDGET_MODE_DAY' ? g.budget : 0).toFixed(2);
    const channelType = g?.budgetMode ?? '';
    const status = g ? `${g.operationStatus}/${g.secondaryStatus}` : '';
    // Each ad group has its own budget: key it by the ad-group id so dashboard pacing counts every ad group once.
    const budgetResource = r.adgroupId;
    const metrics = {
      cost: r.spend.toFixed(2), clicks: r.clicks, impressions: r.impressions,
      conversions: r.results.toFixed(2), conversionsValue: r.value.toFixed(2),
    };
    await tx
      .insert(dailyMetrics)
      .values({
        orgId, adAccountId, platform: 'tiktok', entityExternalId: r.adgroupId, entityLevel: 'adgroup', parentExternalId: r.campaignId,
        entityName: r.adgroupName, date: r.date, ...metrics, budgetAmount, budgetResource, channelType, status,
      })
      .onConflictDoUpdate({
        target: [dailyMetrics.orgId, dailyMetrics.adAccountId, dailyMetrics.entityExternalId, dailyMetrics.date],
        set: { ...metrics, entityName: r.adgroupName, parentExternalId: r.campaignId, budgetAmount, budgetResource, channelType, status, syncedAt: sql`now()` },
      });
  }
}
