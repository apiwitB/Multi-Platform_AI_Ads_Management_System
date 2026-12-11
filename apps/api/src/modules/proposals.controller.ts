import { BadRequestException, Controller, Get, Inject, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lt, lte, ne, or } from 'drizzle-orm';
import { measurements, proposalEvents, proposals, withOrg, type DbHandle } from '@ads/db';
import { PLATFORMS, PROPOSAL_STATUSES } from '@ads/shared';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE } from '../tokens.js';
import { jsonSafe } from './json-safe.js';
import { buildTrackRecord } from './track-record.js';

function cursor(value?: string): { createdAt: Date; id: string } | undefined {
  if (!value) return undefined;
  try {
    const [iso, id] = Buffer.from(value, 'base64url').toString().split('|');
    const createdAt = new Date(iso!);
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || Number.isNaN(createdAt.getTime())) throw new Error();
    return { createdAt, id };
  } catch { throw new BadRequestException('invalid cursor'); }
}

@Controller('api/v1/proposals')
@UseGuards(SessionGuard)
export class ProposalsController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle) {}

  @Get()
  async list(@Req() req: AuthRequest, @Query('status') status?: string, @Query('platform') platform?: string, @Query('account') account?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('cursor') cursorValue?: string, @Query('limit') limitValue?: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (status && !PROPOSAL_STATUSES.includes(status as (typeof PROPOSAL_STATUSES)[number])) throw new BadRequestException('invalid status');
    if (platform && !PLATFORMS.includes(platform as (typeof PLATFORMS)[number])) throw new BadRequestException('invalid platform');
    if (account && !/^[0-9a-f-]{36}$/i.test(account)) throw new BadRequestException('invalid account');
    const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if ((from && !isDate(from)) || (to && !isDate(to)) || (from && to && from > to)) throw new BadRequestException('invalid date range');
    const limit = Math.min(100, Math.max(1, Number(limitValue ?? 50)));
    if (!Number.isInteger(limit)) throw new BadRequestException('invalid limit');
    const after = cursor(cursorValue);
    const filters = [
      ...(status ? [eq(proposals.status, status as (typeof PROPOSAL_STATUSES)[number])] : []),
      ...(platform ? [eq(proposals.platform, platform as (typeof PLATFORMS)[number])] : []),
      ...(account ? [eq(proposals.adAccountId, account)] : []),
      ...(from ? [gte(proposals.createdAt, new Date(`${from}T00:00:00+07:00`))] : []),
      ...(to ? [lte(proposals.createdAt, new Date(`${to}T23:59:59.999+07:00`))] : []),
      ...(after ? [or(lt(proposals.createdAt, after.createdAt), and(eq(proposals.createdAt, after.createdAt), lt(proposals.id, after.id)))!] : []),
    ];
    const rows = await withOrg(this.handle.db, user.orgId, (tx) => tx.select().from(proposals).where(filters.length ? and(...filters) : undefined).orderBy(desc(proposals.createdAt), desc(proposals.id)).limit(limit + 1));
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page, next_cursor: hasMore && last ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url') : null };
  }

  @Get(':id')
  async detail(@Req() req: AuthRequest, @Param('id') id: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('invalid id');
    const result = await withOrg(this.handle.db, user.orgId, async (tx) => {
      const [proposal] = await tx.select().from(proposals).where(eq(proposals.id, id)).limit(1);
      if (!proposal) return null;
      const events = await tx.select().from(proposalEvents).where(eq(proposalEvents.proposalId, id)).orderBy(desc(proposalEvents.at));
      const results = await tx.select().from(measurements).where(eq(measurements.proposalId, id)).orderBy(measurements.dayOffset);
      let trackRecord = null;
      if (proposal.source === 'ai') {
        const history = await tx
          .select({ id: proposals.id, platform: proposals.platform, changeType: proposals.changeType, status: proposals.status, targetLabel: proposals.targetLabel, createdAt: proposals.createdAt })
          .from(proposals)
          .where(and(eq(proposals.source, 'ai'), eq(proposals.platform, proposal.platform), eq(proposals.changeType, proposal.changeType), ne(proposals.id, id)));
        const ids = history.map((h) => h.id);
        const ms = ids.length === 0 ? [] : await tx
          .select({ proposalId: measurements.proposalId, dayOffset: measurements.dayOffset, verdict: measurements.verdict, delta: measurements.delta, measuredAt: measurements.measuredAt })
          .from(measurements)
          .where(inArray(measurements.proposalId, ids));
        trackRecord = buildTrackRecord(history, ms, new Set()).totals;
      }
      return { ...proposal, events: jsonSafe(events), measurements: results, track_record: trackRecord };
    });
    if (!result) throw new NotFoundException();
    return result;
  }
}
