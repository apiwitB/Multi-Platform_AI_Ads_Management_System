// Budget Guard rules (docs/design/06). Pure. Ported from legacy/n8n/code/guard-decide.js.
// Deliberate change from the legacy node: monthly_budget 0 means "not set", not "used up".
// The guard may lower a budget, never raise it.
import { BLOCKED_GOOGLE_CUSTOMER_IDS } from '@ads/config';

/** Iron rule 4. Rules may not import policy/, so the ceiling is repeated here. */
const HARD_CAP_PCT = 30;

export interface GuardBudget {
  resource: string;
  campaignId: string;
  campaignName: string;
  amount: number;
  referenceCount: number;
  campaignCount: number;
}

export interface GuardInput {
  now: Date;
  monthlyBudget: number;
  spentBeforeToday: number;
  spentToday: number;
  budgets: GuardBudget[];
  maxChangePct: number;
  fastPct: number;
}

export interface GuardCut extends GuardBudget {
  target: number;
  changePct: number;
}

export interface GuardDecision {
  status: 'not_set' | 'ok' | 'full' | 'over';
  projected: number;
  recommendedDaily: number;
  /** Own budgets: these become approval cards. */
  cuts: GuardCut[];
  /** Shared budgets: alert only. */
  shared: GuardCut[];
  fast: { spentToday: number; expectedByNow: number; overPct: number } | null;
}

const BANGKOK_OFFSET_MS = 7 * 3600_000; // no DST

export function guardDecide(input: GuardInput): GuardDecision {
  const { monthlyBudget: month, spentBeforeToday: before, spentToday: today, budgets } = input;
  const local = new Date(input.now.getTime() + BANGKOK_OFFSET_MS);
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  const daysLeft = Math.max(1, daysInMonth - local.getUTCDate() + 1);
  const daily = budgets.reduce((sum, b) => sum + b.amount, 0);
  const recommendedDaily = Math.max(0, month - before) / daysLeft;
  const projected = before + daily * daysLeft;
  const decision: GuardDecision = { status: 'ok', projected, recommendedDaily, cuts: [], shared: [], fast: null };

  if (month <= 0) return { ...decision, status: 'not_set' };
  if (before + today >= month) return { ...decision, status: 'full' };

  if (daily > 0 && projected > month * 1.03) {
    decision.status = 'over';
    const cap = Math.min(input.maxChangePct, HARD_CAP_PCT) / 100;
    for (const b of budgets) {
      const target = Math.max(1, Math.ceil(Math.max((b.amount * recommendedDaily) / daily, b.amount * (1 - cap))));
      if (target >= b.amount) continue;
      const cut: GuardCut = { ...b, target, changePct: Math.round(((target - b.amount) / b.amount) * 10000) / 100 };
      (Math.max(b.referenceCount, b.campaignCount) > 1 ? decision.shared : decision.cuts).push(cut);
    }
  }

  const hour = local.getUTCHours();
  const expectedByNow = (daily * (hour + local.getUTCMinutes() / 60)) / 24;
  if (hour >= 10 && expectedByNow > 0 && today / expectedByNow > 1 + input.fastPct / 100) {
    decision.fast = { spentToday: today, expectedByNow, overPct: Math.round((today / expectedByNow - 1) * 100) };
  }
  return decision;
}

const num = (v: unknown): number => Number(v ?? 0) || 0;
const baht = (n: number): string => `฿${Math.round(n).toLocaleString('en-US')}`;

interface SpendRow {
  segments?: { date?: string };
  metrics?: { costMicros?: string };
}
interface BudgetRow {
  campaign: { id: string; name: string; campaignBudget: string };
  campaignBudget?: { amountMicros?: string; referenceCount?: string };
}

export function parseGuardRows(spendRows: unknown[], budgetRows: unknown[], today: string) {
  let spentBeforeToday = 0;
  let spentToday = 0;
  for (const r of spendRows as SpendRow[]) {
    const cost = num(r.metrics?.costMicros) / 1e6;
    if (r.segments?.date === today) spentToday += cost;
    else spentBeforeToday += cost;
  }
  const budgets = new Map<string, GuardBudget>();
  for (const r of budgetRows as BudgetRow[]) {
    const resource = r.campaign.campaignBudget;
    const seen = budgets.get(resource);
    if (seen) {
      seen.campaignCount++;
      continue;
    }
    budgets.set(resource, {
      resource,
      campaignId: String(r.campaign.id),
      campaignName: r.campaign.name,
      amount: num(r.campaignBudget?.amountMicros) / 1e6,
      referenceCount: num(r.campaignBudget?.referenceCount),
      campaignCount: 1,
    });
  }
  return { spentBeforeToday, spentToday, budgets: [...budgets.values()] };
}

export function guardSkipReason(i: { enabled: boolean; appMode: 'demo' | 'production'; isTest: boolean; customerId: string; monthlyBudget: number }) {
  if (!i.enabled) return 'disabled' as const;
  if ((BLOCKED_GOOGLE_CUSTOMER_IDS as readonly string[]).includes(i.customerId.replace(/-/g, ''))) return 'blocked_account' as const;
  if (i.appMode === 'demo' && !i.isTest) return 'demo_live' as const;
  if (i.monthlyBudget <= 0) return 'no_monthly_budget' as const;
  return null;
}

export interface OpenBudgetProposal {
  id: string;
  entityKey: string;
  status: 'draft' | 'pending' | 'approved' | 'executing';
  beforeAmount: number;
  afterAmount: number;
}

/**
 * What to do given the proposals already open on this account. Any open increase makes an overspend worse.
 * `recentlyChanged`: entity keys this system changed within the cooldown (iron rule 4). Their cuts wait.
 */
export function planGuard(decision: GuardDecision, open: OpenBudgetProposal[], recentlyChanged: readonly string[] = []) {
  const cancel: Array<{ id: string; from: 'draft' | 'pending' }> = [];
  const stuckIncreases: OpenBudgetProposal[] = [];
  if (decision.status !== 'full' && decision.status !== 'over') return { cancel, cards: [] as GuardCut[], stuckIncreases };

  for (const p of open) {
    if (p.afterAmount <= p.beforeAmount) continue;
    if (p.status === 'draft' || p.status === 'pending') cancel.push({ id: p.id, from: p.status });
    else stuckIncreases.push(p);
  }
  const cancelled = new Set(cancel.map((c) => c.id));
  const stillOpen = new Set([...open.filter((p) => !cancelled.has(p.id)).map((p) => p.entityKey), ...recentlyChanged]);
  const cards = decision.cuts.filter((c) => !stillOpen.has(`budget-${c.campaignId}`));
  return { cancel, cards, stuckIncreases };
}

export type GuardAlertKind = 'full' | 'fast' | 'shared' | 'conflict';

export function guardAlertText(
  kind: GuardAlertKind,
  d: GuardDecision,
  ctx: { monthlyBudget: number; spent: number; topTerms: Array<{ term: string; cost: number }>; stuck: number },
): string {
  switch (kind) {
    case 'full':
      return `⛔ ใช้ครบงบเดือนแล้ว ${baht(ctx.spent)} จาก ${baht(ctx.monthlyBudget)}\nระบบยังไม่ได้หยุดแคมเปญ กรุณาหยุดเองใน Google Ads`;
    case 'fast': {
      const f = d.fast!;
      const terms = ctx.topTerms.map((t) => `${t.term} ${baht(t.cost)}`).join(', ');
      return `⚠️ วันนี้ใช้เงินเร็วกว่าแผน ${f.overPct}%\nใช้แล้ว ${baht(f.spentToday)} / แผนถึงตอนนี้ ${baht(f.expectedByNow)}${terms ? `\nคำค้นที่ใช้เงินมากสุด: ${terms}` : ''}`;
    }
    case 'shared':
      return d.shared
        .map((c) => `⚠️ ${c.campaignName}: ควรลด ${baht(c.amount)} → ${baht(c.target)} แต่ระบบไม่แก้งบร่วม กรุณาปรับเองใน Google Ads`)
        .join('\n');
    case 'conflict':
      return `⚠️ มีข้อเสนอเพิ่มงบ ${ctx.stuck} รายการที่อนุมัติแล้ว ยกเลิกอัตโนมัติไม่ได้ ทั้งที่งบเดือนใกล้เกินหรือครบแล้ว`;
  }
}
