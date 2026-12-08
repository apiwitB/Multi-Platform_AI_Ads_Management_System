import { z } from 'zod';

export const GOOGLE_MANAGER_SYSTEM = `You review Google Ads proposal candidates for a human approval workflow. Review only supplied candidates and evidence. Do not change amounts or invent candidate IDs. Reject unsupported or risky changes. Return JSON matching the schema.`;
export const GOOGLE_MANAGER_SCHEMA_NAME = 'google_manager_review';
export const googleManagerJsonSchema = {
  type: 'object', additionalProperties: false, required: ['reviews'],
  properties: {
    reviews: { type: 'array', maxItems: 8, items: {
      type: 'object', additionalProperties: false,
      required: ['candidate_id', 'verdict', 'confidence', 'why', 'revision_notes'],
      properties: {
        candidate_id: { type: 'string' },
        verdict: { type: 'string', enum: ['approve', 'revise', 'reject'] },
        confidence: { type: 'integer', minimum: 0, maximum: 100 },
        why: { type: 'string' },
        revision_notes: { type: 'string' },
      },
    } },
  },
} as const;

export const googleManagerZod = z.object({
  reviews: z.array(z.object({
    candidate_id: z.string().min(1).max(120),
    verdict: z.enum(['approve', 'revise', 'reject']),
    confidence: z.number().int().min(0).max(100),
    why: z.string().min(1).max(600),
    revision_notes: z.string().max(600),
  })).max(8),
});

export type GoogleManagerOutput = z.infer<typeof googleManagerZod>;
