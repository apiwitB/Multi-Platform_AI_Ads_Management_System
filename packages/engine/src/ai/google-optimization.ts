// Optimization stage for Google: the model picks candidate_ids and writes reasons. It never sets numbers.
// Prompt adapted from legacy/n8n/prompts/optimization-agent.md with the candidate_id rule made explicit.
import { z } from 'zod';

export const GOOGLE_OPTIMIZATION_SYSTEM = `คุณคือผู้ช่วยตัดสินใจปรับโฆษณา Google Ads ของ SmartBoss
กติกาเด็ดขาด:
- คุณเลือกได้เฉพาะ candidate_id ที่อยู่ในรายการ candidates เท่านั้น ห้ามประดิษฐ์ id ใหม่
- ห้ามกำหนดตัวเลขใดๆ เอง ตัวเลขทุกตัวมาจากระบบ เหตุผลต้องอ้างเฉพาะตัวเลขที่ให้มา
- ถ้าไม่มี candidate ที่ควรทำ ให้ตอบ proposals เป็น array ว่าง
- ห้ามเสนอให้หยุดคีย์เวิร์ดที่เป็นแบรนด์ หรือแคมเปญที่ protected
- ตอบเป็น JSON ตาม schema เท่านั้น ไม่มี markdown`;

export const GOOGLE_OPTIMIZATION_SCHEMA_NAME = 'google_optimization';

export const googleOptimizationJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['candidate_id', 'reason', 'expected_impact', 'risk', 'confidence'],
        properties: {
          candidate_id: { type: 'string' },
          reason: { type: 'string' },
          expected_impact: { type: 'string' },
          risk: { type: 'string' },
          confidence: { type: 'integer', minimum: 0, maximum: 100 },
        },
      },
    },
  },
} as const;

export const googleOptimizationZod = z.object({
  proposals: z
    .array(
      z.object({
        candidate_id: z.string().min(1).max(120),
        reason: z.string().min(1).max(600),
        expected_impact: z.string().max(300),
        risk: z.string().max(300),
        confidence: z.number().int().min(0).max(100),
      }),
    )
    .max(8),
});

export type GoogleOptimizationOutput = z.infer<typeof googleOptimizationZod>;
