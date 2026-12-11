// Oracle: the legacy n8n Code node (legacy/n8n/code/tiktok-build-candidates.js, read-only) run on the shared fixture
// must give the same candidates and protected list as buildTikTokCandidates. Only legacy-compatible cases are in the
// fixture; the intentional changes (Upgraded Smart+, budget_auto_adjust, dynamic budget) are in tiktok-candidates.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEGACY_CFG, RAW_ADGROUPS, RAW_CAMPAIGNS, RAW_REPORT, TODAY, rulesFrom, structuredInput, type LegacyCfg } from './__fixtures__/tiktok.js';
import { buildTikTokCandidates } from './tiktok-candidates.js';

const LEGACY_SRC = readFileSync(new URL('../../../../legacy/n8n/code/tiktok-build-candidates.js', import.meta.url), 'utf8');

// Minimal luxon stand-in: only the methods the legacy file calls. A value is a Bangkok calendar day.
class BkkDay {
  constructor(readonly iso: string) {}
  static fromISO(s: string): BkkDay {
    return new BkkDay(s.slice(0, 10));
  }
  setZone(): BkkDay {
    return this;
  }
  startOf(unit: string): BkkDay {
    if (unit !== 'day') throw new Error('stub supports startOf("day") only');
    return this;
  }
  minus(o: { days: number }): BkkDay {
    return new BkkDay(new Date(Date.parse(this.iso + 'T00:00:00Z') - o.days * 864e5).toISOString().slice(0, 10));
  }
  toISODate(): string {
    return this.iso;
  }
  diff(other: BkkDay, unit: string): { days: number } {
    if (unit !== 'days') throw new Error('stub supports diff(…, "days") only');
    return { days: (Date.parse(this.iso + 'T00:00:00Z') - Date.parse(other.iso + 'T00:00:00Z')) / 864e5 };
  }
}

type Item = { json: Record<string, unknown> };
type Legacy = {
  candidates: Array<Record<string, unknown>>;
  protected: Array<Record<string, unknown>>;
  account_totals: unknown;
  account_totals_prev: unknown;
  campaigns_kpi: unknown[];
  adgroups_kpi: unknown[];
};

function runLegacy(cfg: LegacyCfg): Legacy | null {
  const page = (list: unknown[]): Item[] => [{ json: { code: 0, message: 'OK', data: { list } } }];
  const nodes: Record<string, Item[]> = {
    'Workflow Config': [{ json: cfg }],
    'TikTok Fetch Campaigns': page(RAW_CAMPAIGNS),
    'TikTok Fetch Ad Groups': page(RAW_ADGROUPS),
    'TikTok Fetch Report 30 Days': page(RAW_REPORT),
  };
  const $ = (name: string) => {
    const items = nodes[name];
    if (!items) throw new Error('no stub for node ' + name);
    return { first: () => items[0], all: () => items };
  };
  const fn = new Function('$', '$now', 'DateTime', '$getWorkflowStaticData', LEGACY_SRC) as (...a: unknown[]) => Item[];
  const out = fn($, new BkkDay(TODAY), BkkDay, () => ({}));
  const first = out[0];
  return first ? (first.json as unknown as Legacy) : null;
}

// Legacy names the candidate type `action` and carries display strings the new candidate leaves to the card layer.
const fromLegacy = (c: Record<string, unknown>) => {
  const { action, ...rest } = c;
  delete rest.before_value;
  delete rest.after_value;
  return { ...rest, kind: action };
};

describe('TikTok candidates vs legacy oracle', () => {
  const modes: Array<[string, LegacyCfg]> = [
    ['CPA target', LEGACY_CFG],
    ['ROAS target (no CPA target)', { ...LEGACY_CFG, tiktok_target_cpa: 0 }],
  ];
  for (const [label, cfg] of modes) {
    it(`matches legacy tiktok-build-candidates.js on the shared fixture (${label})`, () => {
      const legacy = runLegacy(cfg);
      expect(legacy).not.toBeNull();
      const got = buildTikTokCandidates(structuredInput(), rulesFrom(cfg));
      expect(got.candidates).toEqual(legacy!.candidates.map(fromLegacy));
      expect(got.protected).toEqual(legacy!.protected);
      expect(got.accountTotals).toEqual(legacy!.account_totals);
      expect(got.accountTotalsPrev).toEqual(legacy!.account_totals_prev);
      expect(got.campaignsKpi).toEqual(legacy!.campaigns_kpi);
      expect(got.adgroupsKpi).toEqual(legacy!.adgroups_kpi);
      // Every fixture case shows up.
      expect(got.candidates.map((c) => c.candidate_id).sort()).toEqual(['budget-ag-bad-down', 'budget-ag-good-up', 'cbudget-c4-up', 'pause-ag-zero']);
      expect(got.protected.map((p) => p.target_id).sort()).toEqual(['ag-edited', 'ag-last', 'ag-learning', 'ag-smart', 'ag-young', 'c3']);
    });
  }
});
