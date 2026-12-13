import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { and, desc, eq, getTableColumns, inArray, lt, or } from 'drizzle-orm';
import { FORCE_RUN_PLATFORMS, runFunnel } from './run-view.js';
import { adAccounts, aiCalls, analysisRuns, candidates, withOrg, type DbHandle } from '@ads/db';
import type { Queue } from 'bullmq';
import { SYSTEM_QUEUE } from '../tokens.js';
import { AuthRequest, CsrfGuard, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE } from '../tokens.js';

function runCursor(value?: string): { startedAt: Date; id: string } | undefined {
  if (!value) return undefined;
  try {
    const [iso, id] = Buffer.from(value, 'base64url').toString().split('|');
    const startedAt = new Date(iso!);
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || Number.isNaN(startedAt.getTime())) throw new Error();
    return { startedAt, id };
  } catch { throw new BadRequestException('invalid cursor'); }
}

@Controller('api/v1/runs')
@UseGuards(SessionGuard, CsrfGuard)
export class RunsController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle, @Inject(SYSTEM_QUEUE) private readonly systemQueue: Queue) {}

  @Post('force')
  @HttpCode(202)
  async force(@Req() req: AuthRequest, @Body() body: { account_id?: unknown }) {
    const user = requireRole(req.user, ['operator', 'admin', 'owner']);
    if (!body || typeof body.account_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.account_id)) throw new BadRequestException('account_id must be a UUID');
    const accountId = body.account_id;
    const [account] = await withOrg(this.handle.db, user.orgId, (tx) => tx.select().from(adAccounts).where(and(eq(adAccounts.id, accountId), inArray(adAccounts.platform, [...FORCE_RUN_PLATFORMS]), eq(adAccounts.enabled, true))).limit(1));
    if (!account) throw new NotFoundException('account not found or platform has no analyzer');
    const job = await this.systemQueue.add('analysis.force', { orgId: user.orgId, adAccountId: account.id }, { removeOnComplete: 100, removeOnFail: 100 });
    return { queued: true, job_id: job.id };
  }

  @Get()
  async list(@Req() req: AuthRequest, @Query('platform') platform?: string, @Query('cursor') cursorValue?: string, @Query('limit') limitValue?: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (platform && !['google', 'meta', 'tiktok'].includes(platform)) throw new BadRequestException('invalid platform');
    const limit = Math.min(100, Math.max(1, Number(limitValue ?? 50)));
    if (!Number.isInteger(limit)) throw new BadRequestException('invalid limit');
    const after = runCursor(cursorValue);
    const filters = [
      ...(platform ? [eq(analysisRuns.platform, platform as 'google' | 'meta' | 'tiktok')] : []),
      ...(after ? [or(lt(analysisRuns.startedAt, after.startedAt), and(eq(analysisRuns.startedAt, after.startedAt), lt(analysisRuns.id, after.id)))!] : []),
    ];
    const rows = await withOrg(this.handle.db, user.orgId, (tx) => tx.select().from(analysisRuns).where(filters.length ? and(...filters) : undefined).orderBy(desc(analysisRuns.startedAt), desc(analysisRuns.id)).limit(limit + 1));
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page, next_cursor: hasMore && last ? Buffer.from(`${last.startedAt.toISOString()}|${last.id}`).toString('base64url') : null };
  }

  @Get(':id')
  async detail(@Req() req: AuthRequest, @Param('id') id: string, @Query('include') include?: string) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('invalid id');
    if (include !== undefined && include !== 'output') throw new BadRequestException('invalid include');
    const allCallColumns = getTableColumns(aiCalls);
    const { output, ...callColumnsWithoutOutput } = allCallColumns;
    const callColumns = include === 'output' ? { ...callColumnsWithoutOutput, output } : callColumnsWithoutOutput;
    const result = await withOrg(this.handle.db, user.orgId, async (tx) => {
      const [run] = await tx.select().from(analysisRuns).where(eq(analysisRuns.id, id)).limit(1);
      if (!run) return null;
      const [runCandidates, calls] = await Promise.all([
        tx.select().from(candidates).where(eq(candidates.runId, id)),
        tx.select(callColumns).from(aiCalls).where(eq(aiCalls.runId, id)).orderBy(aiCalls.createdAt),
      ]);
      return { ...run, candidates: runCandidates, ai_calls: calls, funnel: runFunnel(runCandidates, run.droppedUnknown) };
    });
    if (!result) throw new NotFoundException();
    return result;
  }
}
