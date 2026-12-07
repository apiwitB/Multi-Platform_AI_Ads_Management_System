// SmartBoss client, write side only for cards/messages/heartbeat (docs/design/07-smartboss-integration.md §2).
// Auth: Bearer sbads_... ; base path /api/agent/ads.

export interface SmartBossClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type SmartBossResult<T = unknown> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number | null; error: string };

export class SmartBossClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: SmartBossClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '') + '/api/agent/ads';
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  heartbeat(body: Record<string, unknown> = {}): Promise<SmartBossResult> {
    return this.request('POST', '/heartbeat', body);
  }

  /** Create an approval card. Idempotent on external_id (docs/design/07 §2). */
  createCard(card: Record<string, unknown>): Promise<SmartBossResult<{ card_id?: string }>> {
    return this.request('POST', '/cards', card);
  }

  updateCard(externalId: string, patch: Record<string, unknown>): Promise<SmartBossResult> {
    return this.request('PATCH', `/cards/${encodeURIComponent(externalId)}`, patch);
  }

  sendMessage(text: string): Promise<SmartBossResult> {
    return this.request('POST', '/messages', { text });
  }

  private async request<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<SmartBossResult<T>> {
    try {
      const res = await this.fetchImpl(this.base + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.opts.token}`,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await res.text();
      const data = text ? (JSON.parse(text) as T) : (undefined as T);
      if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 200) };
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, status: null, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
