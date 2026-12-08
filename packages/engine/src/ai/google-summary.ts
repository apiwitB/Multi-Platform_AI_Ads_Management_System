import { z } from 'zod';

export const GOOGLE_SUMMARY_SYSTEM = `Write a concise Thai-language summary of this Google Ads analysis for a SmartBoss chat. Use only supplied facts. Mention when no proposals were created. Do not add recommendations beyond supplied findings and proposals. Return JSON matching the schema.`;
export const GOOGLE_SUMMARY_SCHEMA_NAME = 'google_run_summary';
export const googleSummaryJsonSchema = {
  type: 'object', additionalProperties: false, required: ['summary'],
  properties: { summary: { type: 'string' } },
} as const;
export const googleSummaryZod = z.object({ summary: z.string().min(1).max(1600) });
export type GoogleSummaryOutput = z.infer<typeof googleSummaryZod>;
