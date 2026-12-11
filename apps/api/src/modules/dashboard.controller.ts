import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, desc, eq, gte, lte, max } from 'drizzle-orm';
import { AccountOverridesSchema } from '@ads/config';
import { adAccounts, analysisRuns, dailyMetrics, withOrg, type DbHandle } from '@ads/db';
import { pacingFor, topCampaigns, type CampaignDayRow } from './dashboard-view.js';
import { Inject } from '@nestjs/common';
import { DB_HANDLE } from '../tokens.js';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';

function range(from?: string, to?: string): { from: string; to: string } {
  const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const end = to ?? today;
  if (!isDate(end)) throw new BadRequestException('invalid date range');
  const d = new Date(`${end}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 29);
  const start = from ?? d.toISOString().slice(0, 10);
  if (!isDate(start) || start > end) throw new BadRequestException('invalid date range');
  if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 >= 90) throw new BadRequestException('date range cannot exceed 90 days');
  return { from: start, to: end };
}

@Controller('api/v1/dashboard')
@UseGuards(SessionGuard)
export class DashboardController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle) {}

  @Get('summary')
  async summary(@Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string, @Query('platform') platform?: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (platform && !['google', 'meta', 'tiktok'].includes(platform)) throw new BadRequestException('invalid platform');
    const dates = range(from, to);
    const rows = await withOrg(this.handle.db, user.orgId, (tx) => tx
      .select({ accountId: adAccounts.id, accountName: adAccounts.name, currency: adAccounts.currency, platform: dailyMetrics.platform, date: dailyMetrics.date, cost: dailyMetrics.cost, clicks: dailyMetrics.clicks, impressions: dailyMetrics.impressions, conversions: dailyMetrics.conversions, value: dailyMetrics.conversionsValue })
      .from(dailyMetrics)
      .innerJoin(adAccounts, and(eq(adAccounts.id, dailyMetrics.adAccountId), eq(adAccounts.orgId, dailyMetrics.orgId)))
      .where(and(gte(dailyMetrics.date, dates.from), lte(dailyMetrics.date, dates.to), ...(platform ? [eq(dailyMetrics.platform, platform as 'google' | 'meta' | 'tiktok')] : []))));
    const accounts = new Map<string, { account_id: string; account_name: string; platform: string; currency: string; spend: number; clicks: number; impressions: number; conversions: number; value: number }>();
    const trend = new Map<string, { date: string; platform: string; spend: number; conversions: number; value: number }>();
    for (const row of rows) {
      const key = row.accountId;
      const a = accounts.get(key) ?? { account_id: key, account_name: row.accountName, platform: row.platform, currency: row.currency, spend: 0, clicks: 0, impressions: 0, conversions: 0, value: 0 };
      a.spend += Number(row.cost); a.clicks += row.clicks; a.impressions += row.impressions; a.conversions += Number(row.conversions); a.value += Number(row.value);
      accounts.set(key, a);
      const tk = `${row.date}:${row.platform}:${row.currency}`;
      const t = trend.get(tk) ?? { date: row.date, platform: row.platform, currency: row.currency, spend: 0, conversions: 0, value: 0 };
      t.spend += Number(row.cost); t.conversions += Number(row.conversions); t.value += Number(row.value);
      trend.set(tk, t);
    }
    const metrics = [...accounts.values()].map((a) => ({ ...a, cpa: a.conversions > 0 ? a.spend / a.conversions : null, roas: a.spend > 0 ? a.value / a.spend : 0, ctr: a.impressions > 0 ? (a.clicks / a.impressions) * 100 : 0 }));
    const extra = await this.campaignsAndPacing(user.orgId, dates, platform);
    return { range: dates, accounts: metrics, trend: [...trend.values()].sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform)), ...extra };
  }

  /** Top campaigns in the range, plus this month's pacing and last sync per account. */
  private async campaignsAndPacing(orgId: string, dates: { from: string; to: string }, platform?: string) {
    const now = new Date();
    const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    const monthStart = `${today.slice(0, 8)}01`;
    const from = dates.from < monthStart ? dates.from : monthStart;
    return withOrg(this.handle.db, orgId, async (tx) => {
      const accountRows = await tx.select().from(adAccounts).where(and(eq(adAccounts.orgId, orgId), ...(platform ? [eq(adAccounts.platform, platform as 'google' | 'meta' | 'tiktok')] : [])));
      const raw = await tx
        .select({ accountId: dailyMetrics.adAccountId, campaignId: dailyMetrics.entityExternalId, campaignName: dailyMetrics.entityName, date: dailyMetrics.date, cost: dailyMetrics.cost, conversions: dailyMetrics.conversions, value: dailyMetrics.conversionsValue, budgetAmount: dailyMetrics.budgetAmount, budgetResource: dailyMetrics.budgetResource, budgetShared: dailyMetrics.budgetShared, entityLevel: dailyMetrics.entityLevel, parentExternalId: dailyMetrics.parentExternalId })
        .from(dailyMetrics)
        .where(and(eq(dailyMetrics.orgId, orgId), gte(dailyMetrics.date, from), lte(dailyMetrics.date, dates.to > today ? dates.to : today)));
      const synced = await tx.select({ accountId: dailyMetrics.adAccountId, at: max(dailyMetrics.syncedAt) }).from(dailyMetrics).where(eq(dailyMetrics.orgId, orgId)).groupBy(dailyMetrics.adAccountId);
      const currency = new Map(accountRows.map((a) => [a.id, a.currency]));
      const rows: CampaignDayRow[] = raw.filter((r) => currency.has(r.accountId)).map((r) => ({
        accountId: r.accountId, currency: currency.get(r.accountId)!, campaignId: r.campaignId, campaignName: r.campaignName, date: r.date,
        cost: Number(r.cost), conversions: Number(r.conversions), value: Number(r.value),
        budgetAmount: Number(r.budgetAmount ?? 0), budgetResource: r.budgetResource || r.campaignId, budgetShared: r.budgetShared ?? false,
        // TikTok stores ad groups: the campaign list rolls them up to their campaign; pacing keeps one budget per ad group.
        ...(r.entityLevel === 'adgroup' && r.parentExternalId ? { parentCampaignId: r.parentExternalId } : {}),
      }));

      // Latest finding per campaign, from each account's latest completed analysis.
      const findings = new Map<string, string>();
      for (const a of accountRows) {
        const [run] = await tx.select({ findings: analysisRuns.findings }).from(analysisRuns)
          .where(and(eq(analysisRuns.adAccountId, a.id), eq(analysisRuns.status, 'completed'))).orderBy(desc(analysisRuns.startedAt)).limit(1);
        for (const f of (Array.isArray(run?.findings) ? run.findings : []) as Array<{ campaign_id?: string; finding?: string }>) {
          if (f.campaign_id && f.finding && !findings.has(f.campaign_id)) findings.set(f.campaign_id, f.finding);
        }
      }
      const syncedAt = new Map(synced.map((s) => [s.accountId, s.at]));
      return {
        campaigns: topCampaigns(rows.filter((r) => r.date >= dates.from && r.date <= dates.to), findings),
        pacing: accountRows.map((a) => ({
          account_id: a.id, account_name: a.name, platform: a.platform, currency: a.currency,
          last_synced_at: syncedAt.get(a.id) ?? null,
          ...pacingFor({ now, monthlyBudget: AccountOverridesSchema.parse(a.overrides ?? {}).monthly_budget, rows: rows.filter((r) => r.accountId === a.id && r.date >= monthStart) }),
        })),
      };
    });
  }
}
