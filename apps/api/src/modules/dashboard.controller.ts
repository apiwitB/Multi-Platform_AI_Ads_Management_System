import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, eq, gte, lte } from 'drizzle-orm';
import { adAccounts, dailyMetrics, withOrg, type DbHandle } from '@ads/db';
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
    return { range: dates, accounts: metrics, trend: [...trend.values()].sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform)) };
  }
}
