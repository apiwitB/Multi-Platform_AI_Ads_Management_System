import { z } from 'zod';

export const TIKTOK_SUMMARY_SYSTEM = `Write a concise Thai-language summary of this TikTok Ads analysis for a SmartBoss chat. Use only supplied facts and never write numbers that are not in the input. Mention when no proposals were created. Always state that no approval cards were sent, because TikTok writing is off. Do not add recommendations beyond supplied findings and proposals. Return JSON matching the schema.`;
export const TIKTOK_SUMMARY_SCHEMA_NAME = 'tiktok_run_summary';
export const tiktokSummaryJsonSchema = {
  type: 'object', additionalProperties: false, required: ['summary'],
  properties: { summary: { type: 'string' } },
} as const;
export const tiktokSummaryZod = z.object({ summary: z.string().min(1).max(1600) });
export type TiktokSummaryOutput = z.infer<typeof tiktokSummaryZod>;
