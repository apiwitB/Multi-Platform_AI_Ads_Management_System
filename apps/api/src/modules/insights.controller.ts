import { BadRequestException, Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { measurements, proposals, withOrg, type DbHandle } from '@ads/db';
import { PLATFORMS } from '@ads/shared';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE } from '../tokens.js';
import { buildTrackRecord } from './track-record.js';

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
}
