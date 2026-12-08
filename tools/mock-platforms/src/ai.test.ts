// Every mock AI answer must pass the real stage schema, so a schema change fails here and not in the demo.
import { describe, expect, it } from 'vitest';
import { googleAnalysisZod, googleManagerZod, googleOptimizationZod, googleSummaryZod } from '@ads/engine';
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
});
