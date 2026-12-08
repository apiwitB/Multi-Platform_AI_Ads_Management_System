// guard.google (hourly): read spend and budgets -> guardDecide -> alerts and budget-cut cards.
// Read-only toward Google: every change still needs an approved proposal (iron rules 1 and 2).
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { AccountOverridesSchema } from '@ads/config';
import type { GoogleAdsClient } from '@ads/clients';
import {
  adAccounts, claimGuardAlert, createProposalDraft, draftConflict, enqueueOutbox, loadOrgSettings, proposals, transition, withOrg,
  type AppDb,
} from '@ads/db';
import {
  guardAlertText, guardDecide, guardSkipReason, parseGuardRows, planGuard,
  type GuardAlertKind, type GuardCut, type GuardDecision, type OpenBudgetProposal,
} from '@ads/engine';
import { bangkokDay } from '../analyze/google.js';
import { cancelledCardPayload } from '../outbox/drain.js';

export interface GuardDeps {
  db: AppDb;
  google: GoogleAdsClient | null;
  appMode: 'demo' | 'production';
  now?: () => Date;
}

export interface GuardOutcome {
  status: 'ok' | 'skipped' | 'failed';
  reason?: string;
  cards: number;
  alerts: number;
  cancelled: number;
}

const stop = (status: 'skipped' | 'failed', reason: string): GuardOutcome => ({ status, reason, cards: 0, alerts: 0, cancelled: 0 });
const baht = (n: number): string => `฿${Math.round(n).toLocaleString('en-US')}`;

export async function runGuardGoogle(deps: GuardDeps, args: { orgId: string; adAccountId: string }): Promise<GuardOutcome> {
  const { orgId, adAccountId } = args;
  const now = deps.now?.() ?? new Date();
  const today = bangkokDay(0, now);

  const [acc] = await withOrg(deps.db, orgId, (tx) =>
    tx.select().from(adAccounts).where(and(eq(adAccounts.id, adAccountId), eq(adAccounts.orgId, orgId))));
  if (!acc || acc.platform !== 'google' || !acc.enabled) return stop('skipped', 'not_an_enabled_google_account');

  const settings = await loadOrgSettings(deps.db, orgId);
  const monthlyBudget = AccountOverridesSchema.parse(acc.overrides ?? {}).monthly_budget;
  const skip = guardSkipReason({
    enabled: settings.enable_budget_guard, appMode: deps.appMode, isTest: acc.isTest, customerId: acc.externalId, monthlyBudget,
  });
  if (skip) return stop('skipped', skip);
  const google = deps.google;
  if (!google) return stop('skipped', 'google_not_configured');
  const customerId = acc.externalId;

  let decision: GuardDecision;
  let spent: number;
  let spentBeforeToday: number;
  let topTerms: Array<{ term: string; cost: number }> = [];
  try {
    const spendRows = await google.search(customerId,
      `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${today.slice(0, 8)}01' AND '${today}'`);
    const budgetRows = await google.search(customerId,
      "SELECT campaign.id, campaign.name, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.reference_count FROM campaign WHERE campaign.status = 'ENABLED'");
    const rows = parseGuardRows(spendRows, budgetRows, today);
    spentBeforeToday = rows.spentBeforeToday;
    spent = rows.spentBeforeToday + rows.spentToday;
    decision = guardDecide({
      now, monthlyBudget, spentBeforeToday: rows.spentBeforeToday, spentToday: rows.spentToday, budgets: rows.budgets,
      maxChangePct: settings.max_budget_change_pct, fastPct: settings.guard_fast_pct,
    });
  } catch (err) {
    // No numbers, no decision (iron rule 6). The next hour tries again.
    console.error(JSON.stringify({ event: 'guard.error', adAccountId, error: String(err).slice(0, 300) }));
    return stop('failed', 'read_failed');
  }

  // The terms only decorate the fast alert, so a failure here must not hold back cards or alerts.
  if (decision.fast) topTerms = await readTopTerms(google, customerId, today, adAccountId);

  const openRows = await withOrg(deps.db, orgId, (tx) =>
    tx.select({ id: proposals.id, entityKey: proposals.entityKey, status: proposals.status, before: proposals.before, after: proposals.after })
      .from(proposals)
      .where(and(
        eq(proposals.orgId, orgId), eq(proposals.adAccountId, acc.id), eq(proposals.changeType, 'set_campaign_budget'),
        inArray(proposals.status, ['draft', 'pending', 'approved', 'executing']),
      )));
  const open: OpenBudgetProposal[] = openRows.map((p) => ({
    id: p.id,
    entityKey: p.entityKey,
    status: p.status as OpenBudgetProposal['status'],
    beforeAmount: Number((p.before as { amount?: number }).amount ?? 0),
    afterAmount: Number((p.after as { amount?: number }).amount ?? 0),
  }));
  // Budgets this system changed within the cooldown (iron rule 4). Edits made in Google Ads itself are not seen here.
  const recentRows = await withOrg(deps.db, orgId, (tx) =>
    tx.select({ entityKey: proposals.entityKey })
      .from(proposals)
      .where(and(
        eq(proposals.orgId, orgId), eq(proposals.adAccountId, acc.id), eq(proposals.changeType, 'set_campaign_budget'),
        eq(proposals.status, 'applied'),
        gt(proposals.executedAt, sql`now() - make_interval(hours => ${settings.guard_cooldown_hours})`),
      )));
  const plan = planGuard(decision, open, recentRows.map((r) => r.entityKey));

  let cancelled = 0;
  let stuck = plan.stuckIncreases.length;
  for (const c of plan.cancel) {
    if (await cancelProposal(deps.db, orgId, c.id, c.from)) cancelled++;
    else if (await wentAhead(deps.db, orgId, c.id)) stuck++;
  }

  let cards = 0;
  for (const cut of plan.cards) {
    try {
      await createProposalDraft(deps.db, cutDraft(cut, { orgId, adAccountId: acc.id, customerId, today, monthlyBudget, spentBeforeToday, decision }));
      cards++;
    } catch (err) {
      // Already open, or already asked today: nothing to do.
      if (!draftConflict(err)) console.error(JSON.stringify({ event: 'guard.error', adAccountId, error: String(err).slice(0, 300) }));
    }
  }

  const kinds: GuardAlertKind[] = [];
  if (decision.status === 'full') kinds.push('full');
  if (decision.fast) kinds.push('fast');
  if (decision.shared.length) kinds.push('shared');
  if (stuck) kinds.push('conflict');
  let alerts = 0;
  for (const kind of kinds) {
    const text = guardAlertText(kind, decision, { monthlyBudget, spent, topTerms, stuck });
    const sent = await withOrg(deps.db, orgId, async (tx) => {
      if (!(await claimGuardAlert(tx, { orgId, adAccountId: acc.id, date: today, kind }))) return false;
      await enqueueOutbox(tx, { orgId, kind: 'message', payload: { text } });
      return true;
    });
    if (sent) alerts++;
  }
  return { status: 'ok', cards, alerts, cancelled };
}

async function readTopTerms(google: GoogleAdsClient, customerId: string, today: string, adAccountId: string) {
  try {
    const rows = (await google.search(customerId,
      `SELECT search_term_view.search_term, metrics.cost_micros FROM search_term_view WHERE segments.date = '${today}' ORDER BY metrics.cost_micros DESC LIMIT 5`)) as Array<{ searchTermView?: { searchTerm?: string }; metrics?: { costMicros?: string } }>;
    return rows.flatMap((r) =>
      r.searchTermView?.searchTerm ? [{ term: r.searchTermView.searchTerm, cost: Number(r.metrics?.costMicros ?? 0) / 1e6 }] : []);
  } catch (err) {
    console.error(JSON.stringify({ event: 'guard.terms_error', adAccountId, error: String(err).slice(0, 300) }));
    return [];
  }
}

/** True when the proposal was approved (or already applied) while we were trying to cancel it. */
async function wentAhead(db: AppDb, orgId: string, id: string): Promise<boolean> {
  const [p] = await withOrg(db, orgId, (tx) =>
    tx.select({ status: proposals.status }).from(proposals).where(and(eq(proposals.id, id), eq(proposals.orgId, orgId))));
  return p?.status === 'approved' || p?.status === 'executing' || p?.status === 'applied';
}

/** draft/pending -> cancelled. A draft may become pending while we look at it, so that case is retried. */
async function cancelProposal(db: AppDb, orgId: string, id: string, from: 'draft' | 'pending'): Promise<boolean> {
  for (const state of from === 'draft' ? (['draft', 'pending'] as const) : (['pending'] as const)) {
    const done = await withOrg(db, orgId, async (tx) => {
      const row = await transition(tx, { orgId, id, from: [state], to: 'cancelled', actor: { type: 'system' }, note: 'budget guard' });
      // An unsent draft has no card yet; the outbox drops its card.create.
      if (row && state === 'pending') await enqueueOutbox(tx, { orgId, kind: 'card.update', proposalId: id, payload: cancelledCardPayload(id) });
      return row !== null;
    });
    if (done) return true;
  }
  return false;
}

function cutDraft(
  cut: GuardCut,
  c: { orgId: string; adAccountId: string; customerId: string; today: string; monthlyBudget: number; spentBeforeToday: number; decision: GuardDecision },
) {
  return {
    orgId: c.orgId, adAccountId: c.adAccountId, platform: 'google' as const, source: 'guard' as const,
    changeType: 'set_campaign_budget', entityLevel: 'campaign', entityExternalId: cut.campaignId,
    entityKey: `budget-${cut.campaignId}`, dedupeKey: `guard-cut-${cut.resource}-${c.today}`,
    target: { customerId: c.customerId, campaignId: cut.campaignId, budgetResource: cut.resource },
    targetLabel: `งบรายวัน "${cut.campaignName}"`,
    before: { amount: cut.amount }, after: { amount: cut.target }, changePct: cut.changePct,
    reason: `คาดว่าทั้งเดือนใช้ ${baht(c.decision.projected)} เกินงบ ${baht(c.monthlyBudget)} จึงลดงบรายวัน`,
    evidence: [
      { label: 'ใช้ถึงเมื่อวาน', value: baht(c.spentBeforeToday) },
      { label: 'คาดใช้ทั้งเดือน', value: baht(c.decision.projected) },
      { label: 'งบรายวันรวมที่ควรตั้ง', value: baht(c.decision.recommendedDaily) },
    ],
    confidence: 100,
    expiresAt: new Date(`${c.today}T23:59:59+07:00`),
  };
}
