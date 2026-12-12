// Test-only in-memory stand-in for the parts of @ads/db the analyze jobs touch.
// Generic on purpose: tables are told apart by Drizzle's getTableName, so any platform's analyze test can reuse it.
import { getTableName } from 'drizzle-orm';
import type { AppDb } from '@ads/db';
import type * as AdsDb from '@ads/db';

export interface FakeLog {
  inserts: Array<{ table: string; values: unknown }>;
  updates: Array<{ table: string; set: unknown }>;
  deletes: string[];
  drafts: unknown[];
}

export interface FakeDbOptions {
  account: Record<string, unknown>;
  settings: Record<string, unknown>;
  recentRuns?: unknown[];
  /** Make every update to the `candidates` table throw. */
  failCandidateUpdate?: boolean;
  /** Make `createProposalDraft` throw for matching drafts. */
  failDraft?: (draft: Record<string, unknown>) => boolean;
}

export function makeFakeDb(opts: FakeDbOptions): { module: Partial<typeof AdsDb>; db: AppDb; log: FakeLog } {
  const log: FakeLog = { inserts: [], updates: [], deletes: [], drafts: [] };

  const rowsFor = (table: string, fields: Record<string, unknown> | undefined): unknown[] => {
    if (!fields) return table === 'ad_accounts' ? [opts.account] : [];
    if ('spent' in fields || 'total' in fields) return [{ spent: '0', total: '0' }];
    if (table === 'analysis_runs') return opts.recentRuns ?? [];
    return [];
  };

  const tx = {
    select: (fields?: Record<string, unknown>) => ({
      from: (t: Parameters<typeof getTableName>[0]) => {
        const rows = rowsFor(getTableName(t), fields);
        return { where: () => Object.assign(Promise.resolve(rows), { limit: async () => rows }) };
      },
    }),
    insert: (t: Parameters<typeof getTableName>[0]) => ({
      values: (values: unknown) => {
        const table = getTableName(t);
        log.inserts.push({ table, values });
        return Object.assign(Promise.resolve(), {
          returning: async () => (table === 'analysis_runs' ? [{ id: 'run-1' }] : []),
          onConflictDoUpdate: async () => undefined,
        });
      },
    }),
    delete: (t: Parameters<typeof getTableName>[0]) => ({
      where: async () => { log.deletes.push(getTableName(t)); },
    }),
    update: (t: Parameters<typeof getTableName>[0]) => ({
      set: (set: unknown) => ({
        where: async () => {
          if (opts.failCandidateUpdate && getTableName(t) === 'candidates') throw new Error('trace write failed');
          log.updates.push({ table: getTableName(t), set });
        },
      }),
    }),
  };

  const module = {
    withOrg: async (_db: unknown, _orgId: string, fn: (t: unknown) => unknown) => fn(tx),
    loadOrgSettings: async () => opts.settings,
    createProposalDraft: async (_db: unknown, draft: unknown) => {
      if (opts.failDraft?.(draft as Record<string, unknown>)) throw new Error('draft rejected');
      log.drafts.push(draft);
      return { id: `p-${log.drafts.length}` };
    },
  } as unknown as Partial<typeof AdsDb>;

  return { module, db: tx as unknown as AppDb, log };
}
