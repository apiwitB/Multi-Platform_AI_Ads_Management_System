import { z } from 'zod';

export const TIKTOK_ANALYSIS_SYSTEM = `You analyze TikTok Ads performance for a marketing operator. Use only the supplied facts: window, account totals (current and previous), campaigns_kpi, adgroups_kpi, candidates and protected. Do not invent numbers, causes, or platform facts, and do not compute numbers that are not in the input. Compare current metrics with the previous period and with the CPA/ROAS targets. Results can still grow after the fact, so say when spend or results are too low to be sure. TikTok has no learning flag; items in protected (learning, newly created, recently edited, Smart+ or auto-budget) must be explained and never suggested for change. You do not propose changes or write budget values; candidate_id is a reference only. Each finding's target_id is the campaign or ad group id it is about. Return JSON matching the schema, without markdown.`;
export const TIKTOK_ANALYSIS_SCHEMA_NAME = 'tiktok_analysis';
export const tiktokAnalysisJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'findings'],
  properties: {
    summary: { type: 'string' },
    findings: {
      type: 'array', maxItems: 12,
      items: {
        type: 'object', additionalProperties: false,
        required: ['target_id', 'finding', 'evidence'],
        properties: {
          target_id: { type: 'string' },
          finding: { type: 'string' },
          evidence: { type: 'array', maxItems: 8, items: { type: 'string' } },
        },
      },
    },
  },
} as const;

export const tiktokAnalysisZod = z.object({
  summary: z.string().min(1).max(1200),
  findings: z.array(z.object({
    target_id: z.string().min(1).max(80),
    finding: z.string().min(1).max(500),
    evidence: z.array(z.string().min(1).max(250)).max(8),
  })).max(12),
});

export type TiktokAnalysisOutput = z.infer<typeof tiktokAnalysisZod>;
