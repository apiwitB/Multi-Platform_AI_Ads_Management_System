import { BadRequestException, Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import { and, desc, eq, lt, or } from 'drizzle-orm';
import { adAccounts, withOrg, type DbHandle } from '@ads/db';
import { PLATFORMS } from '@ads/shared';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE } from '../tokens.js';

function cursor(value?: string): { createdAt: Date; id: string } | undefined {
  if (!value) return undefined;
  try {
    const [iso, id] = Buffer.from(value, 'base64url').toString().split('|');
    const createdAt = new Date(iso!);
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || Number.isNaN(createdAt.getTime())) throw new Error();
    return { createdAt, id };
  } catch {
    throw new BadRequestException('invalid cursor');
  }
}

function booleanFilter(value: string | undefined, name: string): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new BadRequestException(`${name} must be true or false`);
}

@Controller('api/v1/accounts')
@UseGuards(SessionGuard)
export class AccountsController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle) {}

  @Get()
  async list(
    @Req() req: AuthRequest,
    @Query('platform') platform?: string,
    @Query('enabled') enabledValue?: string,
    @Query('is_test') isTestValue?: string,
    @Query('cursor') cursorValue?: string,
    @Query('limit') limitValue?: string,
  ) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    if (platform && !PLATFORMS.includes(platform as (typeof PLATFORMS)[number])) throw new BadRequestException('invalid platform');
    const enabled = booleanFilter(enabledValue, 'enabled');
    const isTest = booleanFilter(isTestValue, 'is_test');
    const limit = Math.min(100, Math.max(1, Number(limitValue ?? 25)));
    if (!Number.isInteger(limit)) throw new BadRequestException('invalid limit');
    const after = cursor(cursorValue);
    const filters = [
      eq(adAccounts.orgId, user.orgId),
      ...(platform ? [eq(adAccounts.platform, platform as (typeof PLATFORMS)[number])] : []),
      ...(enabled === undefined ? [] : [eq(adAccounts.enabled, enabled)]),
      ...(isTest === undefined ? [] : [eq(adAccounts.isTest, isTest)]),
      ...(after ? [or(lt(adAccounts.createdAt, after.createdAt), and(eq(adAccounts.createdAt, after.createdAt), lt(adAccounts.id, after.id)))!] : []),
    ];
    const rows = await withOrg(this.handle.db, user.orgId, (tx) => tx
      .select({
        id: adAccounts.id,
        platform: adAccounts.platform,
        externalId: adAccounts.externalId,
        name: adAccounts.name,
        currency: adAccounts.currency,
        timezone: adAccounts.timezone,
        isTest: adAccounts.isTest,
        enabled: adAccounts.enabled,
        createdAt: adAccounts.createdAt,
      })
      .from(adAccounts)
      .where(and(...filters))
      .orderBy(desc(adAccounts.createdAt), desc(adAccounts.id))
      .limit(limit + 1));
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      next_cursor: hasMore && last ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url') : null,
    };
  }
}