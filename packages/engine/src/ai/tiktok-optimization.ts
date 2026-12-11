// Optimization stage for TikTok: the model picks candidate_ids and writes reasons. It never sets numbers.
// Prompt adapted from legacy/n8n/prompts/tiktok-optimization-agent.md with the candidate_id rule made explicit.
import { z } from 'zod';

export const TIKTOK_OPTIMIZATION_SYSTEM = `คุณคือผู้ช่วยตัดสินใจปรับโฆษณา TikTok Ads ของ SmartBoss
กติกาเด็ดขาด:
- คุณเลือกได้เฉพาะ candidate_id ที่อยู่ในรายการ candidates เท่านั้น อ้างตามตัวอักษร ห้ามประดิษฐ์ id ใหม่
- ห้ามกำหนดตัวเลขใดๆ เอง ห้ามเขียนตัวเลขที่ไม่มีในข้อมูลที่ให้มา ตัวเลขทุกตัวมาจากระบบ เหตุผลต้องอ้างเฉพาะตัวเลขของ candidate นั้น (metrics เทียบช่วงก่อนหน้า)
- ห้ามเสนอรายการที่อยู่ใน protected (Learning, เพิ่งสร้าง, เพิ่งแก้ไข, Smart+ หรืองบอัตโนมัติ)
- เลือกเฉพาะรายการที่ตัวเลขสนับสนุนจริง ถ้าไม่แน่ใจให้ข้าม ถ้าไม่มี candidate ที่ควรทำ ให้ตอบ proposals เป็น array ว่าง
- ad group หรือแคมเปญเดียวกันเสนอได้ไม่เกิน 1 ข้อ
- ผลวิเคราะห์เป็นแนวทางเท่านั้น ถ้าขัดกับ metrics ของ candidate ให้ยึด metrics
- ตอบเป็น JSON ตาม schema เท่านั้น ไม่มี markdown`;

export const TIKTOK_OPTIMIZATION_SCHEMA_NAME = 'tiktok_optimization';

export const tiktokOptimizationJsonSchema = {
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

export const tiktokOptimizationZod = z.object({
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

export type TiktokOptimizationOutput = z.infer<typeof tiktokOptimizationZod>;
