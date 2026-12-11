// One AI stage: OpenAI Responses API with a strict JSON schema, parsed and validated with Zod.
// Schema failure -> one retry with the error text, then give up. Never guess (iron rule #5).
import { z } from 'zod';

export interface StageUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface StageCall<T> {
  stage: string;
  model: string;
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  zod: z.ZodType<T>;
  apiKey: string;
  baseUrl?: string; // default https://api.openai.com
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
}

export type StageResult<T> =
  | { ok: true; data: T; usage: StageUsage; attempts: number; raw: string }
  | { ok: false; error: string; attempts: number; usage: StageUsage; lastText?: string };

export async function runStage<T>(call: StageCall<T>): Promise<StageResult<T>> {
  const fetchImpl = call.fetchImpl ?? fetch;
  const base = (call.baseUrl ?? 'https://api.openai.com').replace(/\/+$/, '');
  const max = call.maxAttempts ?? 2;
  const usage: StageUsage = { inputTokens: 0, outputTokens: 0 };
  let lastError = 'no attempt';
  let userText = call.user;
  let lastText: string | undefined; // last model text received, kept for the trust pages

  for (let attempt = 1; attempt <= max; attempt++) {
    let text: string;
    try {
      const res = await fetchImpl(`${base}/v1/responses`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${call.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: call.model,
          instructions: call.system,
          input: userText,
          text: { format: { type: 'json_schema', name: call.schemaName, schema: call.jsonSchema, strict: true } },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const body = (await res.json().catch(() => ({}))) as ResponsesBody;
      if (!res.ok) {
        lastError = `openai http ${res.status}: ${JSON.stringify(body).slice(0, 200)}`;
        if (res.status >= 500 || res.status === 429) continue; // transient: try again
        return { ok: false, error: lastError, attempts: attempt, usage, ...(lastText !== undefined ? { lastText } : {}) };
      }
      usage.inputTokens += body.usage?.input_tokens ?? 0;
      usage.outputTokens += body.usage?.output_tokens ?? 0;
      text = extractText(body);
      lastText = text;
    } catch (err) {
      lastError = `openai request failed: ${String(err)}`;
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      lastError = 'output is not JSON';
      userText = `${call.user}\n\nคำตอบก่อนหน้าไม่ใช่ JSON ตาม schema ตอบใหม่เป็น JSON อย่างเดียว`;
      continue;
    }
    const checked = call.zod.safeParse(parsed);
    if (checked.success) return { ok: true, data: checked.data, usage, attempts: attempt, raw: text };
    lastError = `schema: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`;
    userText = `${call.user}\n\nคำตอบก่อนหน้าไม่ผ่าน schema: ${lastError} ตอบใหม่ตาม schema เท่านั้น`;
  }
  return { ok: false, error: lastError, attempts: max, usage, ...(lastText !== undefined ? { lastText } : {}) };
}

interface ResponsesBody {
  output_text?: string;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

function extractText(body: ResponsesBody): string {
  if (typeof body.output_text === 'string') return body.output_text;
  const parts: string[] = [];
  for (const item of body.output ?? []) for (const c of item.content ?? []) if (c.type === 'output_text' && c.text) parts.push(c.text);
  return parts.join('');
}
