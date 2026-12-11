// Standard API rates per million tokens. Unknown/custom models are deliberately unpriced.
// Source checked 2026-12-08: https://platform.openai.com/pricing/
const rates: Record<string, { input: number; output: number }> = {
  'gpt-6.1-sol': { input: 2, output: 10 },
  'gpt-6-astra': { input: 10, output: 50 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
};

export function estimateAiCostUsd(model: string, inputTokens: number, outputTokens: number, freeModels: string[] = []): number | null {
  if (freeModels.includes(model)) return 0;
  const rate = rates[model];
  if (!rate) return null;
  return Math.round(((inputTokens * rate.input + outputTokens * rate.output) / 1_000_000) * 1_000_000) / 1_000_000;
}
