import { z } from 'zod';

export const TIKTOK_MANAGER_SYSTEM = `You review TikTok Ads proposal candidates for a human approval workflow. TikTok has no validate-only call, so you are the main check before a card is sent; if in doubt, reject. Review only the supplied candidates and evidence. Do not change amounts, do not invent candidate IDs, and do not write any number that is not in the input. Check that every number in the reason matches the candidate metrics and the previous period, that the direction is supported by the evidence (raise budget only when results beat the target, pause only with clear waste), and that the item is not protected (learning, newly created, recently edited, Smart+ or auto-budget). Reject unsupported or risky changes. Return JSON matching the schema.`;
export const TIKTOK_MANAGER_SCHEMA_NAME = 'tiktok_manager_review';
export const tiktokManagerJsonSchema = {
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

export const tiktokManagerZod = z.object({
  reviews: z.array(z.object({
    candidate_id: z.string().min(1).max(120),
    verdict: z.enum(['approve', 'revise', 'reject']),
    confidence: z.number().int().min(0).max(100),
    why: z.string().min(1).max(600),
    revision_notes: z.string().max(600),
  })).max(8),
});

export type TiktokManagerOutput = z.infer<typeof tiktokManagerZod>;
