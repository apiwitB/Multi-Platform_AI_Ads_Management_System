import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runStage } from './run-stage.js';

describe('runStage', () => {
  it('failure keeps lastText of the final attempt', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ output_text: '{"bad":1}' }), { status: 200 })) as typeof fetch;
    const r = await runStage({
      stage: 's', model: 'm', system: 'sys', user: 'u', schemaName: 'n', jsonSchema: {},
      zod: z.object({ summary: z.string() }), apiKey: 'k', fetchImpl,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.lastText).toBe('{"bad":1}');
  });
});
