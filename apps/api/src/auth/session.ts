import { createHash, randomBytes } from 'node:crypto';
import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { sessions, users, withOrg, type DbHandle } from '@ads/db';
import { DB_HANDLE } from '../tokens.js';
import { AUTH_CONFIG, type AuthConfig } from '../tokens.js';

export interface AuthUser {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: 'viewer' | 'operator' | 'admin' | 'owner';
}

export interface AuthRequest {
  headers: { cookie?: string | string[]; origin?: string };
  ip: string;
  method: string;
  user?: AuthUser;
}

export function readCookie(header: string | string[] | undefined, name: string): string | undefined {
  const text = Array.isArray(header) ? header.join(';') : header ?? '';
  for (const part of text.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

export const sessionHash = (id: string): string => createHash('sha256').update(id).digest('hex');
export const newOpaqueToken = (): string => randomBytes(32).toString('base64url');

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const raw = readCookie(req.headers.cookie, 'sid');
    const orgId = this.config.orgId;
    if (!raw || !orgId) throw new UnauthorizedException();
    const now = new Date();
    const hash = sessionHash(raw);
    const found = await withOrg(this.handle.db, orgId, async (tx) => {
      const [row] = await tx.select({ session: sessions, user: users })
        .from(sessions)
        .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.orgId, sessions.orgId)))
        .where(and(eq(sessions.idHash, hash), eq(sessions.orgId, orgId), gt(sessions.expiresAt, now), isNull(users.disabledAt)))
        .limit(1);
      if (!row) return null;
      const absoluteExpiry = new Date(row.session.createdAt.getTime() + 7 * 24 * 60 * 60_000);
      if (absoluteExpiry <= now) return null;
      const idleExpiry = new Date(Math.min(now.getTime() + 8 * 60 * 60_000, absoluteExpiry.getTime()));
      await tx.update(sessions).set({ expiresAt: idleExpiry }).where(eq(sessions.idHash, hash));
      return row.user;
    });
    if (!found) throw new UnauthorizedException();
    req.user = { id: found.id, orgId: found.orgId, email: found.email, name: found.name, role: found.role };
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) return true;
    const cookie = readCookie(req.headers.cookie, 'csrf');
    const header = (req as unknown as { headers: Record<string, string | string[] | undefined> }).headers['x-csrf-token'];
    if (req.headers.origin !== this.config.webOrigin || !cookie || header !== cookie) throw new UnauthorizedException({ error: 'csrf_failed' });
    return true;
  }
}

export function requireRole(user: AuthUser | undefined, roles: AuthUser['role'][]): AuthUser {
  if (!user) throw new UnauthorizedException();
  if (!roles.includes(user.role)) throw new ForbiddenException();
  return user;
}
