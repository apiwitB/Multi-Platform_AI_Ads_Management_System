// Store Google campaign daily rows in daily_metrics (upsert). Shared by analyze and measure.
import { sql } from 'drizzle-orm';
import type { CampaignDayRow } from '@ads/clients';
import { dailyMetrics, type AppDb } from '@ads/db';

export async function upsertCampaignDaily(tx: Pick<AppDb, 'insert'>, orgId: string, adAccountId: string, rows: CampaignDayRow[]): Promise<void> {
  for (const r of rows) {
    await tx
      .insert(dailyMetrics)
      .values({
        orgId, adAccountId, platform: 'google', entityExternalId: r.campaignId, entityName: r.campaignName, date: r.date,
        cost: r.cost.toFixed(2), clicks: r.clicks, impressions: r.impressions, conversions: r.conversions.toFixed(2), conversionsValue: r.conversionsValue.toFixed(2),
        budgetAmount: r.budgetAmount.toFixed(2), budgetResource: r.budgetResource, budgetShared: r.budgetShared, channelType: r.channelType, status: r.status,
      })
      .onConflictDoUpdate({
        target: [dailyMetrics.orgId, dailyMetrics.adAccountId, dailyMetrics.entityExternalId, dailyMetrics.date],
        set: { cost: r.cost.toFixed(2), clicks: r.clicks, impressions: r.impressions, conversions: r.conversions.toFixed(2), conversionsValue: r.conversionsValue.toFixed(2), budgetAmount: r.budgetAmount.toFixed(2), status: r.status, syncedAt: sql`now()` },
      });
  }
}
