// The database is replaced by canned rows; the guard rules are the real ones.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleAdsClient } from '@ads/clients';
import type { AppDb } from '@ads/db';

const db = vi.hoisted(() => ({
  selects: [] as unknown[][],
  transition: vi.fn(),
  createProposalDraft: vi.fn(),
  claimGuardAlert: vi.fn(),
  enqueueOutbox: vi.fn(),
}));

vi.mock('@ads/db', async (importOriginal) => {
  const tx = { select: () => ({ from: () => ({ where: async () => db.selects.shift() ?? [] }) }) };
  return {
    ...(await importOriginal<typeof import('@ads/db')>()),
    withOrg: async (_db: unknown, _org: string, fn: (t: unknown) => unknown) => fn(tx),
    loadOrgSettings: async () => ({ enable_budget_guard: true, max_budget_change_pct: 30, guard_fast_pct: 50, guard_cooldown_hours: 24 }),
    transition: db.transition,
    createProposalDraft: db.createProposalDraft,
    claimGuardAlert: db.claimGuardAlert,
    enqueueOutbox: db.enqueueOutbox,
  };
});

const { runGuardGoogle } = await import('./google.js');

const account = { id: 'acc', platform: 'google', enabled: true, isTest: true, externalId: '1234567890', overrides: { monthly_budget: 10000 } };
const budgetRows = [{ campaign: { id: '42', name: 'Search A', campaignBudget: 'budgets/1' }, campaignBudget: { amountMicros: '500000000', referenceCount: '1' } }];

/** 8 Dec, 15:00 Bangkok. 500 THB spent today against 312.5 planned: over pace and fast. */
function google(terms: () => unknown[]): GoogleAdsClient {
  return {
    search: async (_cid: string, query: string) => {
      if (query.includes('FROM customer')) return [{ segments: { date: '2026-12-08' }, metrics: { costMicros: '500000000' } }];
      if (query.includes('FROM campaign')) return budgetRows;
      return terms();
    },
  } as unknown as GoogleAdsClient;
}
const guard = (client: GoogleAdsClient) =>
  runGuardGoogle({ db: {} as AppDb, google: client, appMode: 'demo', now: () => new Date('2026-12-08T08:00:00Z') }, { orgId: 'org', adAccountId: 'acc' });
const alertKinds = () => db.claimGuardAlert.mock.calls.map((c) => (c[1] as { kind: string }).kind);

beforeEach(() => {
  vi.clearAllMocks();
  db.selects = [[account], [], []];
  db.claimGuardAlert.mockResolvedValue(true);
  db.createProposalDraft.mockResolvedValue({});
});

describe('runGuardGoogle', () => {
  it('still sends the cut card and the fast alert when the search term query fails', async () => {
    const out = await guard(google(() => { throw new Error('quota'); }));
    expect(out).toMatchObject({ status: 'ok', cards: 1, alerts: 1 });
    expect(alertKinds()).toEqual(['fast']);
  });

  it('tolerates a search term row without a term', async () => {
    expect(await guard(google(() => [{ metrics: { costMicros: '1' } }]))).toMatchObject({ status: 'ok', cards: 1 });
  });

  it('makes no cut card for a budget it changed within the cooldown', async () => {
    db.selects = [[account], [], [{ entityKey: 'budget-42' }]];
    expect(await guard(google(() => []))).toMatchObject({ status: 'ok', cards: 0 });
    expect(db.createProposalDraft).not.toHaveBeenCalled();
  });

  it('warns when an increase is approved before it can be cancelled', async () => {
    const pending = { id: 'p1', entityKey: 'budget-42', status: 'pending', before: { amount: 500 }, after: { amount: 600 } };
    db.selects = [[account], [pending], [], [{ status: 'approved' }]];
    db.transition.mockResolvedValue(null);
    const out = await guard(google(() => []));
    expect(out.cancelled).toBe(0);
    expect(alertKinds()).toContain('conflict');
  });
});
