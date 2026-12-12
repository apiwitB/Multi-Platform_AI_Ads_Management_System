// ---- OpenAI stand-in: picks from the candidates it is given ---------------------
export function pickFromInput(input: string): unknown {
  let candidates: Array<{ candidate_id: string; kind: string }> = [];
  try {
    candidates = (JSON.parse(input) as { candidates: typeof candidates }).candidates;
  } catch {
    /* not our payload */
  }
  const picks = candidates
    .filter((c) => ['budget-42-up', 'pause-7~99', 'neg-42-1'].includes(c.candidate_id))
    .map((c) => ({ candidate_id: c.candidate_id, reason: `เหตุผลทดสอบสำหรับ ${c.candidate_id}`, expected_impact: 'ทดสอบ', risk: 'ต่ำ', confidence: 82 }));
  return { proposals: picks };
}

function candidatesOf(input: string): Array<{ candidate_id: string; target_id?: string }> {
  try {
    const list = (JSON.parse(input) as { candidates?: unknown }).candidates;
    if (!Array.isArray(list)) return [];
    return list.filter((c): c is { candidate_id: string; target_id?: string } =>
      c !== null && typeof c === 'object' && typeof (c as { candidate_id?: unknown }).candidate_id === 'string');
  } catch {
    return [];
  }
}

// TikTok stand-in: picks every candidate it is given (the engine caps and validates later).
export function pickAllFromInput(input: string): unknown {
  const proposals = candidatesOf(input).slice(0, 8)
    .map((c) => ({ candidate_id: c.candidate_id, reason: `เหตุผลทดสอบสำหรับ ${c.candidate_id}`, expected_impact: 'ทดสอบ', risk: 'ต่ำ', confidence: 82 }));
  return { proposals };
}

function reviewsFor(parsed: { proposals?: unknown }): unknown {
  if (!Array.isArray(parsed.proposals)) return { reviews: [] };
  const reviews: Array<{ candidate_id: string; verdict: 'approve'; confidence: 80; why: string; revision_notes: '' }> = [];
  for (const item of parsed.proposals) {
    if (item === null || typeof item !== 'object') continue;
    const proposal = item as { candidate_id?: unknown; candidate?: { candidate_id?: unknown } | null };
    const id = proposal.candidate_id ?? proposal.candidate?.candidate_id;
    if (typeof id !== 'string' || id.length === 0) continue;
    reviews.push({ candidate_id: id, verdict: 'approve', confidence: 80, why: 'ทดสอบ', revision_notes: '' });
  }
  return { reviews };
}

export function answerFor(schemaName: string, input: string, opts: { pickAll?: boolean } = {}): unknown | null {
  let parsed: { proposals?: unknown } = {};
  try {
    const value = JSON.parse(input) as unknown;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      parsed = value as { proposals?: unknown };
    }
  } catch {
    parsed = {};
  }

  switch (schemaName) {
    case 'google_analysis':
      return {
        summary: '\u0e2a\u0e23\u0e38\u0e1b\u0e17\u0e14\u0e2a\u0e2d\u0e1a',
        findings: [{ campaign_id: '42', finding: '\u0e17\u0e14\u0e2a\u0e2d\u0e1a', evidence: ['ROAS 6'] }],
      };
    case 'google_optimization':
      // Replay data has real candidate ids, not the fixed test ids: pick what it is given.
      return opts.pickAll ? pickAllFromInput(input) : pickFromInput(input);
    case 'google_manager_review': {
      if (!Array.isArray(parsed.proposals)) return { reviews: [] };
      const reviews: Array<{
        candidate_id: string;
        verdict: 'approve';
        confidence: 80;
        why: string;
        revision_notes: '';
      }> = [];
      for (const item of parsed.proposals) {
        if (item === null || typeof item !== 'object') continue;
        const proposal = item as {
          candidate_id?: unknown;
          candidate?: { candidate_id?: unknown } | null;
        };
        const id = proposal.candidate_id ?? proposal.candidate?.candidate_id;
        if (typeof id !== 'string' || id.length === 0) continue;
        reviews.push({
          candidate_id: id,
          verdict: 'approve',
          confidence: 80,
          why: '\u0e17\u0e14\u0e2a\u0e2d\u0e1a',
          revision_notes: '',
        });
      }
      return { reviews };
    }
    case 'google_run_summary':
      return { summary: '\u0e2a\u0e23\u0e38\u0e1b\u0e1c\u0e25\u0e01\u0e32\u0e23\u0e27\u0e34\u0e40\u0e04\u0e23\u0e32\u0e30\u0e2b\u0e4c\u0e17\u0e14\u0e2a\u0e2d\u0e1a' };
    case 'tiktok_analysis':
      return {
        summary: 'สรุปทดสอบ TikTok',
        findings: [{ target_id: candidatesOf(input)[0]?.target_id ?? 'tt-test-1', finding: 'ทดสอบ', evidence: ['ROAS 6'] }],
      };
    case 'tiktok_optimization':
      return pickAllFromInput(input);
    case 'tiktok_manager_review':
      return reviewsFor(parsed);
    case 'tiktok_run_summary':
      return { summary: 'สรุปผลการวิเคราะห์ TikTok ทดสอบ ไม่มีการส่งการ์ดเพราะการเขียน TikTok ปิดอยู่' };
    default:
      return null;
  }
}
