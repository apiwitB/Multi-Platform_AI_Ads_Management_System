import { BadRequestException, Controller, Get, Inject, NotFoundException, Query, Req, UseGuards } from '@nestjs/common';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { adAccounts, dailyMetrics, keywordStats, measurements, proposals, searchTermStats, withOrg, type DbHandle } from '@ads/db';
import { PLATFORMS } from '@ads/shared';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE } from '../tokens.js';
import { buildTrackRecord } from './track-record.js';
import {
  adGroupRows, applyFilters, byCostDesc, campaignNames, campaignRows, keywordRows, PERFORMANCE_LEVELS, searchTermRows, totalsOf,
  type PerformanceLevel, type PerformanceRow,
} from './performance-view.js';

const UUID = /^[0-9a-f-]{36}$/i;
/** Insight ranges: the last N days (campaign: up to the latest synced day; keyword / search term: the stored snapshot). */
const RANGES = [7, 30, 90] as const;
const ID = /^[\w.-]{1,64}$/;
const shiftDay = (d: string, n: number): string => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

@Controller('api/v1/insights')
@UseGuards(SessionGuard)
export class InsightsController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle) {}

  @Get('ai-track-record')
  async aiTrackRecord(@Req() req: AuthRequest, @Query('platform') platform?: string, @Query('days') daysValue?: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (platform && !PLATFORMS.includes(platform as (typeof PLATFORMS)[number])) throw new BadRequestException('invalid platform');
    const days = daysValue === undefined || daysValue === '' ? 90 : Number(daysValue);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new BadRequestException('invalid days');
    const since = new Date(Date.now() - days * 86_400_000);
    const record = await withOrg(this.handle.db, user.orgId, async (tx) => {
      const rows = await tx
        .select({ id: proposals.id, platform: proposals.platform, changeType: proposals.changeType, status: proposals.status, targetLabel: proposals.targetLabel, createdAt: proposals.createdAt })
        .from(proposals)
        .where(and(eq(proposals.source, 'ai'), gte(proposals.createdAt, since), ...(platform ? [eq(proposals.platform, platform as (typeof PLATFORMS)[number])] : [])));
      const ids = rows.map((r) => r.id);
      if (ids.length === 0) return buildTrackRecord([], [], new Set());
      const ms = await tx
        .select({ proposalId: measurements.proposalId, dayOffset: measurements.dayOffset, verdict: measurements.verdict, delta: measurements.delta, measuredAt: measurements.measuredAt })
        .from(measurements)
        .where(inArray(measurements.proposalId, ids));
      const undos = await tx
        .select({ undoOf: proposals.undoOf })
        .from(proposals)
        .where(and(eq(proposals.source, 'undo'), eq(proposals.status, 'applied'), inArray(proposals.undoOf, ids)));
      const undone = new Set(undos.flatMap((u) => (u.undoOf ? [u.undoOf] : [])));
      return buildTrackRecord(rows, ms, undone);
    });
    return { ...record, days, platform: platform ?? null };
  }

  /** Synced performance by level (campaign / ad group / keyword / search term) for one account, with filters. */
  @Get('performance')
  async performance(@Req() req: AuthRequest, @Query() query: Record<string, string | undefined>) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    const accountId = query.account_id ?? '';
    if (!UUID.test(accountId)) throw new BadRequestException('account_id must be a UUID');
    const level = (query.level || 'campaign') as PerformanceLevel;
    if (!PERFORMANCE_LEVELS.includes(level)) throw new BadRequestException('invalid level');
    const range = query.range === undefined || query.range === '' ? 30 : Number(query.range);
    if (!RANGES.includes(range as (typeof RANGES)[number])) throw new BadRequestException('range must be 7, 30 or 90');
    for (const k of ['campaign_id', 'ad_group_id', 'status', 'match_type'] as const) if (query[k] && !ID.test(query[k]!)) throw new BadRequestException(`invalid ${k}`);
    const q = (query.q ?? '').slice(0, 100);

    return withOrg(this.handle.db, user.orgId, async (tx) => {
      const [account] = await tx.select().from(adAccounts).where(eq(adAccounts.id, accountId)).limit(1);
      if (!account) throw new NotFoundException('account not found');
      const daily = await tx
        .select({
          entityExternalId: dailyMetrics.entityExternalId, entityName: dailyMetrics.entityName, date: dailyMetrics.date, status: dailyMetrics.status,
          channelType: dailyMetrics.channelType, cost: dailyMetrics.cost, clicks: dailyMetrics.clicks, impressions: dailyMetrics.impressions,
          conversions: dailyMetrics.conversions, conversionsValue: dailyMetrics.conversionsValue, budgetAmount: dailyMetrics.budgetAmount,
        })
        .from(dailyMetrics)
        .where(and(eq(dailyMetrics.adAccountId, accountId), eq(dailyMetrics.entityLevel, 'campaign')));
      const dates = daily.map((d) => d.date).sort();
      const available = dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null;
      const names = campaignNames(daily);

      let rows: PerformanceRow[];
      let window: { from: string; to: string } | null = null;
      /** Campaign level: how many of the range's days actually have synced data (shown next to the range, rule 6). */
      let daysWithData: number | null = null;
      if (level === 'campaign') {
        if (available) {
          window = { from: shiftDay(available.to, -(range - 1)), to: available.to };
          const inRange = daily.filter((d) => d.date >= window!.from && d.date <= window!.to);
          daysWithData = new Set(inRange.map((d) => d.date)).size;
          rows = campaignRows(inRange);
        } else rows = [];
      } else if (level === 'search_term') {
        const sts = await tx.select().from(searchTermStats).where(and(eq(searchTermStats.adAccountId, accountId), eq(searchTermStats.rangeDays, range)));
        window = sts[0] ? { from: sts[0].windowFrom, to: sts[0].windowTo } : null;
        rows = searchTermRows(sts, names);
      } else {
        const kws = await tx.select().from(keywordStats).where(and(eq(keywordStats.adAccountId, accountId), eq(keywordStats.rangeDays, range)));
        window = kws[0] ? { from: kws[0].windowFrom, to: kws[0].windowTo } : null;
        rows = level === 'ad_group' ? adGroupRows(kws, names) : keywordRows(kws, names);
      }

      // Filter options come from the unfiltered rows of this level (plus campaign names), so a filter never hides its own choices.
      const campaigns = [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
      const adGroups = level === 'keyword' || level === 'ad_group'
        ? [...new Map(rows.filter((r) => r.adGroupId).map((r) => [r.adGroupId!, { id: r.adGroupId!, name: r.adGroupName ?? r.adGroupId!, campaignId: r.campaignId }])).values()]
            .sort((a, b) => a.name.localeCompare(b.name))
        : [];
      const statuses = [...new Set(rows.map((r) => r.status).filter(Boolean))].sort();
      const matchTypes = [...new Set(rows.map((r) => r.matchType).filter((m): m is string => Boolean(m)))].sort();

      const filtered = applyFilters(rows, {
        campaignId: query.campaign_id, adGroupId: query.ad_group_id, status: query.status, matchType: query.match_type, q,
        waste: query.waste === '1',
      }).sort(byCostDesc);
      return {
        level, account: { id: account.id, name: account.name, externalId: account.externalId, platform: account.platform, currency: account.currency, isTest: account.isTest },
        range, window, daysWithData, available, options: { campaigns, adGroups, statuses, matchTypes },
        totals: totalsOf(filtered), count: filtered.length, total: rows.length, rows: filtered,
      };
    });
  }
}
