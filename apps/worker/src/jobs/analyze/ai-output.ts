// What we keep of an AI stage answer in ai_calls.output (never the prompt). Spec: AI trust pages.
export const AI_OUTPUT_MAX_CHARS = 65536;
const PREVIEW_CHARS = 2000;

export function aiOutputForStorage(
  result: { ok: true; data: unknown } | { ok: false; lastText?: string },
): Record<string, unknown> | null {
  let out: Record<string, unknown>;
  if (result.ok) {
    const d = result.data;
    out = d !== null && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : { value: d };
  } else if (result.lastText !== undefined) {
    out = { raw: result.lastText };
  } else {
    return null;
  }
  const json = JSON.stringify(out);
  if (json.length > AI_OUTPUT_MAX_CHARS) return { truncated: true, preview: json.slice(0, PREVIEW_CHARS) };
  return out;
}
