import argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { Body, Controller, Get, Headers, HttpCode, Inject, Post, Req, Res, UnauthorizedException, UseGuards, BadRequestException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { sessions, users, withOrg, type DbHandle } from '@ads/db';
import { AuthConfig, AUTH_CONFIG, DB_HANDLE, REDIS_CLIENT } from '../tokens.js';
import { AuthRequest, newOpaqueToken, readCookie, requireRole, SessionGuard, sessionHash } from './session.js';

interface LoginBody { email?: unknown; password?: unknown }
const dummyHash = argon2.hash(randomBytes(32));

@Controller('api/v1/auth')
export class AuthController {
  constructor(
    @Inject(DB_HANDLE) private readonly handle: DbHandle,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: LoginBody, @Req() req: AuthRequest, @Headers('origin') origin: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    this.assertOrigin(origin);
    if (!body || typeof body.email !== 'string' || body.email.length > 254 || typeof body.password !== 'string' || body.password.length > 1024 || !this.config.orgId) {
      throw new BadRequestException({ error: 'invalid_login' });
    }
    const email = body.email.trim().toLowerCase();
    const key = `auth:login:${createHash('sha256').update(`${req.ip}:${email}`).digest('hex')}`;
    const attempts = await this.redis.incr(key);
    if (await this.redis.ttl(key) < 0) await this.redis.expire(key, 900);
    if (attempts > 5) throw new UnauthorizedException({ error: 'login_rate_limited' });

    const user = await withOrg(this.handle.db, this.config.orgId, async (tx) => {
      const [row] = await tx.select().from(users).where(and(eq(users.orgId, this.config.orgId!), eq(users.email, email), isNull(users.disabledAt))).limit(1);
      return row ?? null;
    });
    const passwordOk = await argon2.verify(user?.passwordHash ?? await dummyHash, body.password);
    if (!user || !passwordOk) throw new UnauthorizedException({ error: 'invalid_credentials' });

    const now = new Date();
    const rawSession = newOpaqueToken();
    const csrf = newOpaqueToken();
    await withOrg(this.handle.db, user.orgId, async (tx) => {
      await tx.insert(sessions).values({ idHash: sessionHash(rawSession), orgId: user.orgId, userId: user.id, expiresAt: new Date(now.getTime() + 8 * 60 * 60_000), ip: req.ip, userAgent: this.header(req, 'user-agent') });
      await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
    });
    const secure = this.config.secureCookie ? '; Secure' : '';
    reply.header('set-cookie', [
      `sid=${rawSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`,
      `csrf=${csrf}; Path=/; SameSite=Strict; Max-Age=604800${secure}`,
    ]);
    reply.header('cache-control', 'no-store');
    return { id: user.id, org_id: user.orgId, email: user.email, name: user.name, role: user.role };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async logout(@Req() req: AuthRequest, @Headers('origin') origin: string | undefined, @Headers('x-csrf-token') csrfHeader: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    this.assertOrigin(origin);
    const csrfCookie = readCookie(req.headers.cookie, 'csrf');
    if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) throw new UnauthorizedException({ error: 'csrf_failed' });
    const sid = readCookie(req.headers.cookie, 'sid');
    if (sid) await withOrg(this.handle.db, user.orgId, (tx) => tx.delete(sessions).where(eq(sessions.idHash, sessionHash(sid))));
    const secure = this.config.secureCookie ? '; Secure' : '';
    reply.header('set-cookie', [`sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`, `csrf=; Path=/; SameSite=Strict; Max-Age=0${secure}`]);
    reply.header('cache-control', 'no-store');
    return { ok: true };
  }

  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() req: AuthRequest) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    return { id: user.id, org_id: user.orgId, email: user.email, name: user.name, role: user.role };
  }

  private assertOrigin(origin: string | undefined): void {
    if (origin !== this.config.webOrigin) throw new UnauthorizedException({ error: 'origin_not_allowed' });
  }

  private header(req: AuthRequest, name: string): string | null {
    const raw = (req as unknown as { headers: Record<string, string | string[] | undefined> }).headers[name];
    return Array.isArray(raw) ? raw[0] ?? null : raw ?? null;
  }
}
