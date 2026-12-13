// Read side for TikTok proposals (GET only): one adgroup/get/ call filtered by campaign.
import type { TikTokLive, TikTokTarget } from '@ads/shared';
import type { TikTokClient } from './tiktok.js';

/** Finds the target ad group and counts the enabled siblings in the same campaign. Not found = {exists:false}. */
export async function readTikTokLive(client: TikTokClient, target: TikTokTarget): Promise<TikTokLive> {
  const rows = await client.getAll('adgroup/get/', {
    advertiser_id: target.advertiserId,
    filtering: { campaign_ids: [target.campaignId] },
  });
  const mine = rows.find((r) => String(r.adgroup_id) === target.adgroupId);
  if (!mine) return { exists: false };
  const enabledSiblings = rows.filter((r) => String(r.adgroup_id) !== target.adgroupId && r.operation_status === 'ENABLE').length;
  const budget = mine.budget === undefined || mine.budget === null || mine.budget === '' ? NaN : Number(mine.budget);
  return {
    exists: true,
    ...(Number.isFinite(budget) ? { budget } : {}),
    ...(mine.budget_mode !== undefined ? { budgetMode: String(mine.budget_mode) } : {}),
    ...(mine.operation_status !== undefined ? { operationStatus: String(mine.operation_status) } : {}),
    ...(mine.modify_time !== undefined ? { modifyTime: String(mine.modify_time) } : {}),
    isSmartPlus: mine.is_smart_performance_campaign === true,
    enabledSiblings,
  };
}
