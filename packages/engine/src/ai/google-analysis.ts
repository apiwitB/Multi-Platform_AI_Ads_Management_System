import { z } from 'zod';

export const GOOGLE_ANALYSIS_SYSTEM = `You analyze Google Ads performance for a marketing operator. Use only the supplied metrics and findings. Do not invent numbers, causes, or platform facts. Explain uncertainty. Return JSON matching the schema.`;
export const GOOGLE_ANALYSIS_SCHEMA_NAME = 'google_analysis';
export const googleAnalysisJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'findings'],
  properties: {
    summary: { type: 'string' },
    findings: {
      type: 'array', maxItems: 12,
      items: {
        type: 'object', additionalProperties: false,
        required: ['campaign_id', 'finding', 'evidence'],
        properties: {
          campaign_id: { type: 'string' },
          finding: { type: 'string' },
          evidence: { type: 'array', maxItems: 8, items: { type: 'string' } },
        },
      },
    },
  },
} as const;

export const googleAnalysisZod = z.object({
  summary: z.string().min(1).max(1200),
  findings: z.array(z.object({
    campaign_id: z.string().min(1).max(80),
    finding: z.string().min(1).max(500),
    evidence: z.array(z.string().min(1).max(250)).max(8),
  })).max(12),
});

export type GoogleAnalysisOutput = z.infer<typeof googleAnalysisZod>;
