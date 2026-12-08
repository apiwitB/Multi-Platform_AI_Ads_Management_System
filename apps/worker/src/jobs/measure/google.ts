// measure.google (daily 07:00): day 7/14 results of applied Google proposals (docs/superpowers/specs/2026-12-08-measure-design.md).
// Refreshes campaign daily metrics first, because analysis only syncs every cycle. Read-only toward Google.
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { AccountOverridesSchema, BLOCKED_GOOGLE_CUSTOMER_IDS } from '@ads/config';
import { fetchCampaignDaily, type CampaignDayRow, type GoogleAdsClient } from '@ads/clients';
import { adAccounts, enqueueOutbox, loadOrgSettings, measurements, proposals, recordMeasurement, withOrg, type AppDb } from '@ads/db';
import { inWindow, kpiOf, measureMessage, measureVerdict, measureWindows, type Kpi, type MeasureMetric, type MeasureOffset, type MeasureVerdict, type MeasureWindows } from '@ads/engine';
import { bangkokDay } from '../analyze/google.js';
import { upsertCampaignDaily } from '../sync/campaign-daily.js';

export interface MeasureDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  appMode: 'demo' | 'production';
  now?: () => Date;
}

export interface MeasureOutcome {
  measured: number;
  skipped: number;
  failed: boolean;
  messages: number;
}

const OFFSETS: readonly MeasureOffset[] = [7, 14];
/** Catch-up limit: a change older than this is not measured any more. */
const LOOKBACK_DAYS = 30;

interface Due {
  proposalId: string;
  label: string;
  campaignId: string;
  offset: MeasureOffset;
  w: MeasureWindows;
  /** Another applied change on the same campaign between baselineFrom and afterTo. */
  confounded: boolean;
}

export async function runMeasureGoogle(deps: MeasureDeps, args: { orgId: string; adAccountId: string }): Promise<MeasureOutcome> {
  const { orgId, adAccountId } = args;
  const out: MeasureOutcome = { measured: 0, skipped: 0, failed: false, messages: 0 };
  const today = bangkokDay(0, deps.now?.() ?? new Date());

  const [acc] = await withOrg(deps.db, orgId, (tx) =>
    tx.select().from(adAccounts).where(and(eq(adAccounts.id, adAccountId), eq(adAccounts.orgId, orgId))));
  if (!acc || acc.platform !== 'google' || !acc.enabled) return out;
  if ((BLOCKED_GOOGLE_CUSTOMER_IDS as readonly string[]).includes(acc.externalId.replace(/-/g, ''))) return out;
  if (deps.appMode === 'demo' && !acc.isTest) return out;

  const applied = await withOrg(deps.db, orgId, (tx) =>
    tx.select({ id: proposals.id, targetLabel: proposals.targetLabel, target: proposals.target, executedAt: proposals.executedAt })
      .from(proposals)
      .where(and(
        eq(proposals.orgId, orgId), eq(proposals.adAccountId, acc.id), eq(proposals.platform, 'google'), eq(proposals.status, 'applied'),
        gt(proposals.executedAt, sql`now() - make_interval(days => ${LOOKBACK_DAYS})`),
      )));
  if (!applied.length) return out;
  const done = await withOrg(deps.db, orgId, (tx) =>
    tx.select({ proposalId: measurements.proposalId, dayOffset: measurements.dayOffset })
      .from(measurements)
      .where(inArray(measurements.proposalId, applied.map((p) => p.id))));
  const measured = new Set(done.map((d) => `${d.proposalId}:${d.dayOffset}`));

  const due: Due[] = [];
  for (const p of applied) {
    if (!p.executedAt) continue;
    const offsets = OFFSETS.filter((o) => !measured.has(`${p.id}:${o}`)).map((o) => ({ o, w: measureWindows(p.executedAt!, o) })).filter((x) => x.w.dueOn <= today);
    if (!offsets.length) continue;
    const campaignId = (p.target as { campaignId?: unknown }).campaignId;
    if (typeof campaignId !== 'string' || !campaignId) {
      out.skipped++;
      continue;
    }
    for (const { o, w } of offsets) {
      const confounded = applied.some((q) => q.id !== p.id && q.executedAt
        && (q.target as { campaignId?: unknown }).campaignId === campaignId
        && inWindow(bangkokDay(0, q.executedAt), w.baselineFrom, w.afterTo));
      due.push({ proposalId: p.id, label: p.targetLabel, campaignId, offset: o, w, confounded });
    }
  }
  if (!due.length) return out;
  if (!deps.google) return { ...out, failed: true };

  let rows: CampaignDayRow[];
  try {
    const from = due.map((d) => d.w.baselineFrom).sort()[0]!;
    const to = due.map((d) => d.w.afterTo).sort().at(-1)!;
    rows = await fetchCampaignDaily(deps.google, acc.externalId, from, to);
  } catch (err) {
    // No numbers, no verdict (iron rule 6). Tomorrow tries again.
    console.error(JSON.stringify({ event: 'measure.error', adAccountId, error: String(err).slice(0, 300) }));
    return { ...out, failed: true };
  }
  await withOrg(deps.db, orgId, (tx) => upsertCampaignDaily(tx, orgId, acc.id, rows));

  const settings = await loadOrgSettings(deps.db, orgId);
  const targetRoas = AccountOverridesSchema.parse(acc.overrides ?? {}).target_roas ?? settings.target_roas;
  const metric: MeasureMetric = targetRoas > 0 ? 'roas' : 'cpa';
  const kpiFor = (campaignId: string, from: string, to: string): Kpi =>
    kpiOf(rows.filter((r) => r.campaignId === campaignId && inWindow(r.date, from, to)));

  const graded = due.map((d) => {
    const baseline = kpiFor(d.campaignId, d.w.baselineFrom, d.w.baselineTo);
    const after = kpiFor(d.campaignId, d.w.afterFrom, d.w.afterTo);
    return { d, baseline, after, ...measureVerdict(baseline, after, metric) };
  });

  // Results and their chat message in one transaction: never one without the other.
  const fresh = await withOrg(deps.db, orgId, async (tx) => {
    const lines: Array<{ label: string; offset: MeasureOffset; metric: MeasureMetric; verdict: MeasureVerdict; baseline: Kpi; after: Kpi; confounded: boolean }> = [];
    for (const g of graded) {
      const isNew = await recordMeasurement(tx, {
        orgId, proposalId: g.d.proposalId, dayOffset: g.d.offset, metric,
        baseline: { ...g.baseline, from: g.d.w.baselineFrom, to: g.d.w.baselineTo },
        after: { ...g.after, from: g.d.w.afterFrom, to: g.d.w.afterTo },
        delta: { ...g.delta, confounded: g.d.confounded }, verdict: g.verdict,
      });
      if (isNew) lines.push({ label: g.d.label, offset: g.d.offset, metric, verdict: g.verdict, baseline: g.baseline, after: g.after, confounded: g.d.confounded });
    }
    if (lines.length) await enqueueOutbox(tx, { orgId, kind: 'message', payload: { text: measureMessage(lines) } });
    return lines.length;
  });
  return { ...out, measured: fresh, messages: fresh ? 1 : 0 };
}
