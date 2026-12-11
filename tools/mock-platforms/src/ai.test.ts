// Every mock AI answer must pass the real stage schema, so a schema change fails here and not in the demo.
import { describe, expect, it } from 'vitest';
import {
  googleAnalysisZod, googleManagerZod, googleOptimizationZod, googleSummaryZod,
  tiktokAnalysisZod, tiktokManagerZod, tiktokOptimizationZod, tiktokSummaryZod,
} from '@ads/engine';
import { answerFor } from './ai.js';

describe('mock OpenAI answers', () => {
  it('analysis passes the schema', () => {
    expect(() => googleAnalysisZod.parse(answerFor('google_analysis', '{}'))).not.toThrow();
  });

  it('optimization picks only known candidates', () => {
    const input = JSON.stringify({ candidates: [{ candidate_id: 'budget-42-up', kind: 'budget' }, { candidate_id: 'other-1', kind: 'budget' }] });
    const out = googleOptimizationZod.parse(answerFor('google_optimization', input));
    expect(out.proposals.map((p) => p.candidate_id)).toEqual(['budget-42-up']);
  });

  it('manager approves exactly the proposals it was given', () => {
    const input = JSON.stringify({ proposals: [{ candidate_id: 'a' }, { candidate: { candidate_id: 'b' } }, { foo: 1 }] });
    const out = googleManagerZod.parse(answerFor('google_manager_review', input));
    expect(out.reviews.map((r) => [r.candidate_id, r.verdict])).toEqual([['a', 'approve'], ['b', 'approve']]);
  });

  it('manager answers no reviews for input that is not JSON', () => {
    expect(googleManagerZod.parse(answerFor('google_manager_review', 'not json')).reviews).toEqual([]);
  });

  it('summary passes the schema', () => {
    expect(() => googleSummaryZod.parse(answerFor('google_run_summary', '{}'))).not.toThrow();
  });

  it('unknown schema name returns null', () => {
    expect(answerFor('something_else', '{}')).toBeNull();
  });

  describe('TikTok', () => {
    const candidates = [
      { candidate_id: 'tt-budget-1', kind: 'tiktok_set_adgroup_budget', target_id: 'ag-77' },
      { candidate_id: 'tt-pause-2', kind: 'tiktok_pause_adgroup', target_id: 'ag-88' },
    ];
    const input = JSON.stringify({ candidates });

    it('analysis passes the schema and references an input target', () => {
      const out = tiktokAnalysisZod.parse(answerFor('tiktok_analysis', input));
      expect(out.findings[0]?.target_id).toBe('ag-77');
      expect(() => tiktokAnalysisZod.parse(answerFor('tiktok_analysis', '{}'))).not.toThrow();
    });

    it('optimization picks from the input candidates', () => {
      const out = tiktokOptimizationZod.parse(answerFor('tiktok_optimization', input));
      expect(out.proposals.map((p) => p.candidate_id)).toEqual(['tt-budget-1', 'tt-pause-2']);
      expect(tiktokOptimizationZod.parse(answerFor('tiktok_optimization', 'not json')).proposals).toEqual([]);
    });

    it('manager echoes exactly the given candidate ids', () => {
      const given = JSON.stringify({ proposals: [{ candidate_id: 'tt-budget-1' }, { candidate: { candidate_id: 'tt-pause-2' } }, { foo: 1 }] });
      const out = tiktokManagerZod.parse(answerFor('tiktok_manager_review', given));
      expect(out.reviews.map((r) => r.candidate_id)).toEqual(['tt-budget-1', 'tt-pause-2']);
    });

    it('summary passes the schema', () => {
      expect(() => tiktokSummaryZod.parse(answerFor('tiktok_run_summary', '{}'))).not.toThrow();
    });
  });
});
