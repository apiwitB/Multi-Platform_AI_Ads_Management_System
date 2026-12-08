import { describe, expect, it } from 'vitest';
import { guardAlertText, guardDecide, guardSkipReason, parseGuardRows, planGuard, type GuardBudget, type GuardInput, type OpenBudgetProposal } from './guard.js';

const budget: GuardBudget = { resource: 'b1', campaignId: '42', campaignName: 'Search A', amount: 500, referenceCount: 1, campaignCount: 1 };
// 15:00 Bangkok on 8 Dec: 24 days left including today.
const base: GuardInput = {
  now: new Date('2026-12-08T08:00:00Z'), monthlyBudget: 10000, spentBeforeToday: 700, spentToday: 100,
  budgets: [budget], maxChangePct: 30, fastPct: 50,
};
const run = (patch: Partial<GuardInput> = {}) => guardDecide({ ...base, ...patch });
const withBudget = (patch: Partial<GuardBudget>) => ({ budgets: [{ ...budget, ...patch }] });

describe('guardDecide', () => {
  it('cuts toward the recommended daily when the month would overshoot', () => {
    const d = run();
    expect(d).toMatchObject({ status: 'over', projected: 12700, recommendedDaily: 387.5, fast: null });
    expect(d.cuts).toMatchObject([{ target: 388, changePct: -22.4 }]);
  });
  it('caps one cut at 30%', () => {
    expect(run({ monthlyBudget: 3000 }).cuts).toMatchObject([{ target: 350, changePct: -30 }]);
  });
  it('never cuts more than 30% even if the setting says more', () => {
    expect(run({ monthlyBudget: 3000, maxChangePct: 90 }).cuts[0]?.target).toBe(350);
  });
  it('does nothing within 103% of the month', () => {
    expect(run({ monthlyBudget: 12400 })).toMatchObject({ status: 'ok', cuts: [] });
  });
  it('reports a used-up month without cuts', () => {
    expect(run({ spentBeforeToday: 9950 })).toMatchObject({ status: 'full', cuts: [], fast: null });
  });
  it('skips an account with no monthly budget', () => {
    expect(run({ monthlyBudget: 0 })).toMatchObject({ status: 'not_set', cuts: [], shared: [], fast: null });
  });
  it.each([{ campaignCount: 2 }, { referenceCount: 3 }])('only alerts for a shared budget %o', (patch) => {
    const d = run(withBudget(patch));
    expect(d.cuts).toEqual([]);
    expect(d.shared).toHaveLength(1);
  });
  it('flags fast spend after 10:00', () => {
    expect(run({ spentToday: 500 }).fast).toMatchObject({ overPct: 60, expectedByNow: 312.5 });
  });
  it('does not flag fast spend before 10:00', () => {
    expect(run({ now: new Date('2026-12-08T02:00:00Z'), spentToday: 500 }).fast).toBeNull();
  });
  it('counts the whole month on day 1', () => {
    expect(run({ now: new Date('2026-12-01T08:00:00Z'), spentBeforeToday: 0 }).projected).toBe(15500);
  });
  it('counts one day on the last day', () => {
    expect(run({ now: new Date('2026-12-31T08:00:00Z'), spentBeforeToday: 9800 })).toMatchObject({ projected: 10300, status: 'ok' });
  });
  it('uses the Bangkok month when UTC is still in the previous one', () => {
    expect(run({ now: new Date('2026-12-31T18:00:00Z'), spentBeforeToday: 0 }).projected).toBe(15500);
  });
  it('handles an account with no enabled campaigns', () => {
    expect(run({ budgets: [] })).toMatchObject({ status: 'ok', cuts: [], fast: null });
  });
  it('makes no card when rounding leaves a tiny budget unchanged', () => {
    expect(run({ ...withBudget({ amount: 1 }), monthlyBudget: 10, spentBeforeToday: 5 }).cuts).toEqual([]);
  });
  it('never proposes a raise', () => {
    const budgets = [budget, { ...budget, resource: 'b2', campaignId: '43', amount: 1.5 }];
    for (const monthlyBudget of [100, 3000, 10000, 12400, 100000]) {
      for (const cut of run({ budgets, monthlyBudget }).cuts) expect(cut.target).toBeLessThan(cut.amount);
    }
  });
});

describe('parseGuardRows', () => {
  const spend = (date: string, costMicros?: string) => ({ segments: { date }, metrics: costMicros === undefined ? {} : { costMicros } });
  const camp = (id: string) => ({ campaign: { id, name: `C${id}`, campaignBudget: 'budgets/1' }, campaignBudget: { amountMicros: '500000000', referenceCount: '2' } });

  it('splits spend into before today and today, treating missing cost as 0', () => {
    const out = parseGuardRows([spend('2026-12-07', '100000000'), spend('2026-12-08', '100000000'), spend('2026-12-06')], [], '2026-12-08');
    expect(out).toMatchObject({ spentBeforeToday: 100, spentToday: 100, budgets: [] });
  });
  it('groups campaigns that share a budget', () => {
    expect(parseGuardRows([], [camp('1'), camp('2')], '2026-12-08').budgets).toEqual([
      { resource: 'budgets/1', campaignId: '1', campaignName: 'C1', amount: 500, referenceCount: 2, campaignCount: 2 },
    ]);
  });
});

describe('guardSkipReason', () => {
  const ok = { enabled: true, appMode: 'demo' as const, isTest: true, customerId: '1234567890', monthlyBudget: 10000 };
  it.each([
    [{}, null],
    [{ enabled: false }, 'disabled'],
    [{ appMode: 'production' as const, customerId: '896-928-8097' }, 'blocked_account'],
    [{ isTest: false }, 'demo_live'],
    [{ monthlyBudget: 0 }, 'no_monthly_budget'],
  ])('%o -> %s', (patch, expected) => {
    expect(guardSkipReason({ ...ok, ...patch })).toBe(expected);
  });
});

describe('planGuard', () => {
  const proposal = (patch: Partial<OpenBudgetProposal>): OpenBudgetProposal => ({ id: 'p1', entityKey: 'budget-42', status: 'pending', beforeAmount: 500, afterAmount: 600, ...patch });

  it('cancels a waiting increase and still makes the cut card', () => {
    const plan = planGuard(run(), [proposal({})]);
    expect(plan.cancel).toEqual([{ id: 'p1', from: 'pending' }]);
    expect(plan.cards).toHaveLength(1);
  });
  it('leaves an open decrease alone and adds no second card', () => {
    const plan = planGuard(run(), [proposal({ afterAmount: 400 })]);
    expect(plan).toMatchObject({ cancel: [], cards: [], stuckIncreases: [] });
  });
  it('reports an approved increase it cannot cancel', () => {
    const plan = planGuard(run(), [proposal({ status: 'approved' })]);
    expect(plan.stuckIncreases).toHaveLength(1);
    expect(plan).toMatchObject({ cancel: [], cards: [] });
  });
  it('cancels increases when the month is used up', () => {
    expect(planGuard(run({ spentBeforeToday: 9950 }), [proposal({ status: 'draft' })]).cancel).toEqual([{ id: 'p1', from: 'draft' }]);
  });
  it('skips the cut for a budget this system changed recently', () => {
    expect(planGuard(run(), [], ['budget-42']).cards).toEqual([]);
  });
  it('still cuts other budgets when one is cooling down', () => {
    expect(planGuard(run(), [], ['budget-99']).cards).toHaveLength(1);
  });
  it('does nothing while the account is within budget', () => {
    expect(planGuard(run({ monthlyBudget: 12400 }), [proposal({})])).toEqual({ cancel: [], cards: [], stuckIncreases: [] });
  });
});

describe('guardAlertText', () => {
  const ctx = { monthlyBudget: 10000, spent: 10050, topTerms: [], stuck: 0 };
  it('states spend against the month', () => {
    expect(guardAlertText('full', run(), ctx)).toContain('฿10,050 จาก ฿10,000');
  });
  it('omits the search term line when there are none', () => {
    expect(guardAlertText('fast', run({ spentToday: 500 }), ctx)).not.toContain('คำค้น');
  });
  it('lists top search terms', () => {
    expect(guardAlertText('fast', run({ spentToday: 500 }), { ...ctx, topTerms: [{ term: 'ฟรี', cost: 1500 }] })).toContain('ฟรี ฿1,500');
  });
  it('tells the reader to change a shared budget by hand', () => {
    expect(guardAlertText('shared', run(withBudget({ campaignCount: 2 })), ctx)).toContain('Search A: ควรลด ฿500 → ฿388');
  });
});
