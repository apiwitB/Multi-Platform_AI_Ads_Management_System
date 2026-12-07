import { BadRequestException, Body, Controller, Headers, HttpCode, Inject, Post, Req, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Queue } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import { transition, webhookEvents, type DbHandle } from '@ads/db';
import { DB_HANDLE, EXECUTE_QUEUE, WEBHOOK_CONFIG, type WebhookConfig } from '../tokens.js';
import { verifyWebhook } from './hmac.js';

interface DecidedPayload {
  event: 'proposal.decided';
  external_id: string;
  decision: 'approve' | 'reject';
  decided_by?: { id?: string; name?: string };
  decided_at?: string;
  reason?: string;
  edited_values?: unknown;
}

/**
 * POST /webhooks/smartboss. Only public route (docs/design/07 §3).
 * Order: HMAC + timestamp -> dedupe (webhook_events) -> state transition -> enqueue execute after commit.
 * Payload shape is an assumption until SmartBoss confirms the contract (docs/design/14).
 */
@Controller('webhooks')
export class WebhooksController {
  constructor(
    @Inject(DB_HANDLE) private readonly handle: DbHandle,
    @Inject(EXECUTE_QUEUE) private readonly executeQueue: Queue,
    @Inject(WEBHOOK_CONFIG) private readonly cfg: WebhookConfig,
  ) {}

  @Post('smartboss')
  @HttpCode(200)
  async smartboss(
    @Req() req: { rawBody?: Buffer },
    @Headers('x-smartboss-timestamp') timestamp: string | undefined,
    @Headers('x-smartboss-signature') signature: string | undefined,
    @Headers('x-smartboss-event-id') eventId: string | undefined,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!this.cfg.secret || !this.cfg.orgId) throw new ServiceUnavailableException('SmartBoss webhook not configured');
    const raw = req.rawBody;
    if (!raw) throw new ServiceUnavailableException('raw body not available; refusing to verify');

    const v = verifyWebhook({
      secret: this.cfg.secret,
      timestamp,
      signature,
      rawBody: raw,
      nowMs: Date.now(),
      maxSkewSec: this.cfg.maxSkewSec,
    });
    const rawHash = createHash('sha256').update(raw).digest('hex');
    const { db } = this.handle;

    if (!v.ok) {
      await db
        .insert(webhookEvents)
        .values({ source: 'smartboss', eventType: 'unverified', dedupeKey: `bad:${rawHash}`, signatureOk: false, payload: null, outcome: v.reason })
        .onConflictDoNothing();
      throw new UnauthorizedException({ error: 'bad_signature', reason: v.reason });
    }

    const eventType = String(body?.event ?? '');
    const dedupeKey = eventId ?? `${timestamp}:${rawHash}`;
    const inserted = await db
      .insert(webhookEvents)
      .values({ source: 'smartboss', eventType, dedupeKey, signatureOk: true, payload: body })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    if (inserted.length === 0) return { ok: true, duplicate: true };

    if (eventType === 'ping') return this.finish(dedupeKey, 'pong');
    if (eventType !== 'proposal.decided') return this.finish(dedupeKey, 'ignored_event');

    const p = body as unknown as DecidedPayload;
    if (p.edited_values !== undefined) {
      // Edits need policy re-validation first (docs/design/02 §5); not in M2.
      throw new UnprocessableEntityException({ error: 'edits_not_supported', detail: 'edited_values land in a later milestone' });
    }
    if (typeof p.external_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(p.external_id)) throw new BadRequestException('external_id must be a proposal uuid');
    if (p.decision !== 'approve' && p.decision !== 'reject') throw new BadRequestException('decision must be approve or reject');

    const orgId = this.cfg.orgId;
    const outcome = await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
      const updated = await transition(tx, {
        orgId,
        id: p.external_id,
        from: ['pending'],
        to: p.decision === 'approve' ? 'approved' : 'rejected',
        actor: {
          type: 'smartboss',
          ...(p.decided_by?.id ? { id: p.decided_by.id } : {}),
          ...(p.decided_by?.name ? { name: p.decided_by.name } : {}),
        },
        patch: {
          decidedById: p.decided_by?.id ?? null,
          decidedByName: p.decided_by?.name ?? null,
          decidedAt: p.decided_at ? new Date(p.decided_at) : new Date(),
          rejectReason: p.decision === 'reject' ? (p.reason ?? null) : null,
        },
      });
      await tx
        .update(webhookEvents)
        .set({ processedAt: sql`now()`, outcome: updated ? p.decision : 'ignored_state' })
        .where(eq(webhookEvents.dedupeKey, dedupeKey));
      return updated ? 'applied' : 'ignored_state';
    });

    if (outcome === 'applied' && p.decision === 'approve') {
      // Enqueue after commit. jobId makes a duplicate enqueue a no-op.
      // A failed enqueue must not fail the webhook: the state is already committed and reconcile re-enqueues approved rows.
      await this.executeQueue
        .add('execute', { orgId, proposalId: p.external_id }, { jobId: `exec-${p.external_id}`, attempts: 1, removeOnComplete: 500, removeOnFail: 500 })
        .catch((err: unknown) => console.error(JSON.stringify({ event: 'execute.enqueue_failed', proposalId: p.external_id, error: String(err) })));
    }
    return { ok: true, outcome };
  }

  private async finish(dedupeKey: string, outcome: string): Promise<Record<string, unknown>> {
    await this.handle.db.update(webhookEvents).set({ processedAt: sql`now()`, outcome }).where(eq(webhookEvents.dedupeKey, dedupeKey));
    return { ok: true, outcome };
  }
}
