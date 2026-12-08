// The database is replaced by canned rows; the measure rules are the real ones.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleAdsClient } from '@ads/clients';
import type { AppDb } from '@ads/db';

const db = vi.hoisted(() => ({
  selects: [] as unknown[][],
  recordMeasurement: vi.fn(),
  enqueueOutbox: vi.fn(),
  upserts: 0,
}));

vi.mock('@ads/db', async (importOriginal) => {
  const tx = {
    select: () => ({ from: () => ({ where: async () => db.selects.shift() ?? [] }) }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: async () => { db.upserts++; } }) }),
  };
  return {
    ...(await importOriginal<typeof import('@ads/db')>()),
    withOrg: async (_db: unknown, _org: string, fn: (t: unknown) => unknown) => fn(tx),
    loadOrgSettings: async () => ({ target_roas: 4 }),
    recordMeasurement: db.recordMeasurement,
    enqueueOutbox: db.enqueueOutbox,
  };
});

const { runMeasureGoogle } = await import('./google.js');

const account = { id: 'acc', platform: 'google', enabled: true, isTest: true, externalId: '1234567890', overrides: {} };
// Changed on 1 Dec (Bangkok); day 7 is due from 11 Dec (3 days for late conversions).
const applied = (id: string, target: Record<string, unknown>, executedAt = new Date('2026-12-01T05:00:00Z')) =>
  ({ id, targetLabel: `งบ ${id}`, target, executedAt });

/** Flat campaign 42: 100 THB, 1 conversion, 400 THB value every day. */
function google(fail = false): GoogleAdsClient {
  return {
    search: async (_cid: string, query: string) => {
      if (fail) throw new Error('quota');
      const m = query.match(/BETWEEN '([^']+)' AND '([^']+)'/)!;
      const rows: unknown[] = [];
      for (let d = new Date(`${m[1]}T00:00:00Z`); d <= new Date(`${m[2]}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
        rows.push({
          campaign: { id: '42', name: 'Search A', status: 'ENABLED', campaignBudget: 'b' }, campaignBudget: { amountMicros: '100000000' },
          segments: { date: d.toISOString().slice(0, 10) }, metrics: { costMicros: '100000000', clicks: '10', impressions: '100', conversions: 1, conversionsValue: 400 },
        });
      }
      return rows;
    },
  } as unknown as GoogleAdsClient;
}
const measure = (client: GoogleAdsClient) =>
  runMeasureGoogle({ db: {} as AppDb, google: client, appMode: 'demo', now: () => new Date('2026-12-11T01:00:00Z') }, { orgId: 'org', adAccountId: 'acc' });

beforeEach(() => {
  vi.clearAllMocks();
  db.upserts = 0;
  db.recordMeasurement.mockResolvedValue(true);
});

describe('runMeasureGoogle', () => {
  it('records a due day-7 result and sends one message', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' })], []];
    expect(await measure(google())).toEqual({ measured: 1, skipped: 0, failed: false, messages: 1 });
    expect(db.recordMeasurement.mock.calls[0]![1]).toMatchObject({ proposalId: 'p1', dayOffset: 7, metric: 'roas', verdict: 'neutral' });
    expect(db.upserts).toBeGreaterThan(0);
  });

  it('is not due before late conversions had 3 days', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' }, new Date('2026-12-03T05:00:00Z'))], []];
    expect(await measure(google())).toMatchObject({ measured: 0, messages: 0 });
  });

  it('flags results when another change hit the same campaign in the period', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' }), applied('p2', { campaignId: '42' }, new Date('2026-12-04T05:00:00Z'))], []];
    await measure(google());
    expect(db.recordMeasurement.mock.calls[0]![1]).toMatchObject({ proposalId: 'p1', delta: { confounded: true } });
  });

  it('does not flag a change on another campaign', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' }), applied('p2', { campaignId: '43' }, new Date('2026-12-04T05:00:00Z'))], []];
    await measure(google());
    expect(db.recordMeasurement.mock.calls[0]![1]).toMatchObject({ delta: { confounded: false } });
  });

  it('skips a proposal without a campaign and still measures the next', async () => {
    db.selects = [[account], [applied('p0', {}), applied('p1', { campaignId: '42' })], []];
    expect(await measure(google())).toMatchObject({ measured: 1, skipped: 1 });
  });

  it('does not measure twice', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' })], [{ proposalId: 'p1', dayOffset: 7 }]];
    expect(await measure(google())).toMatchObject({ measured: 0, messages: 0 });
  });

  it('stores nothing when Google cannot be read', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' })], []];
    expect(await measure(google(true))).toEqual({ measured: 0, skipped: 0, failed: true, messages: 0 });
    expect(db.recordMeasurement).not.toHaveBeenCalled();
  });

  it('sends no message when another run already recorded the result', async () => {
    db.selects = [[account], [applied('p1', { campaignId: '42' })], []];
    db.recordMeasurement.mockResolvedValue(false);
    expect(await measure(google())).toMatchObject({ measured: 0, messages: 0 });
    expect(db.enqueueOutbox).not.toHaveBeenCalled();
  });
});
