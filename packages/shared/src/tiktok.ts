// TikTok shared types: change types, the live state the rules compare against, and the target ids.
// Scope: manual (non Smart+) ad group level only. Spec: docs/superpowers/specs/2026-12-13-tiktok-writer.md

export type TikTokChangeType = 'tiktok_set_adgroup_budget' | 'tiktok_pause_adgroup' | 'tiktok_enable_adgroup';

export const TIKTOK_CHANGE_TYPES: readonly TikTokChangeType[] = [
  'tiktok_set_adgroup_budget',
  'tiktok_pause_adgroup',
  'tiktok_enable_adgroup',
];

export interface TikTokTarget {
  advertiserId: string;
  campaignId: string;
  adgroupId: string;
}

export interface TikTokLive {
  exists: boolean;
  budget?: number;
  budgetMode?: string;
  operationStatus?: string;
  modifyTime?: string;
  isSmartPlus?: boolean;
  /** Other ad groups of the same campaign whose operation_status is ENABLE. */
  enabledSiblings?: number;
}
