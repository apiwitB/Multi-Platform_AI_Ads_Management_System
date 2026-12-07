// Google Ads REST client (docs/design/04 §3, .claude/skills/google-ads-api).
// Headers: Authorization Bearer (OAuth refresh) + login-customer-id when going through a manager.
// developer-token is optional and ignored by Google, so it is not sent.
import { PlatformError, type ErrorCode } from '@ads/shared';

export interface GoogleAdsClientOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  loginCustomerId?: string | undefined;
  apiVersion?: string; // default v26
  baseUrl?: string; // override for tests
  tokenUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DIGITS = /^\d+$/;

export class GoogleAdsClient {
  private readonly base: string;
  private readonly tokenUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(private readonly opts: GoogleAdsClientOptions) {
    const v = opts.apiVersion ?? 'v26';
    this.base = opts.baseUrl ?? `https://googleads.googleapis.com/${v}`;
    this.tokenUrl = opts.tokenUrl ?? 'https://oauth2.googleapis.com/token';
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  /** searchStream: returns all rows across chunks. */
  async search(customerId: string, query: string): Promise<unknown[]> {
    const cid = assertCid(customerId);
    const chunks = await this.call<Array<{ results?: unknown[] }>>('POST', `/customers/${cid}/googleAds:searchStream`, { query });
    return chunks.flatMap((c) => c.results ?? []);
  }

  /** `:mutate` on one collection. Body is the envelope from the skill: {operations, validateOnly?}. */
  mutate(customerId: string, collection: string, body: Record<string, unknown>): Promise<unknown> {
    const cid = assertCid(customerId);
    if (!/^[A-Za-z]+$/.test(collection)) throw new Error(`bad collection name: ${collection}`);
    return this.call('POST', `/customers/${cid}/${collection}:mutate`, body);
  }

  /** Account sanity check for the connection test button. */
  testAccess(customerId: string): Promise<unknown[]> {
    return this.search(customerId, 'SELECT customer.id, customer.test_account FROM customer LIMIT 1');
  }

  private async accessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedToken && this.cachedToken.expiresAt > now + 60_000) return this.cachedToken.value;
    const body = new URLSearchParams({
      client_id: this.opts.clientId,
      client_secret: this.opts.clientSecret,
      refresh_token: this.opts.refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await this.fetchImpl(this.tokenUrl, { method: 'POST', body, signal: AbortSignal.timeout(this.timeoutMs) });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !json.access_token) {
      throw new PlatformError('AUTH', 'google', res.status, `token refresh failed: ${json.error ?? res.status}`, false);
    }
    this.cachedToken = { value: json.access_token, expiresAt: now + (json.expires_in ?? 3600) * 1000 };
    return json.access_token;
  }

  private async call<T>(method: 'POST', path: string, body: unknown): Promise<T> {
    const token = await this.accessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    if (this.opts.loginCustomerId) headers['login-customer-id'] = assertCid(this.opts.loginCustomerId);

    const res = await this.fetchImpl(this.base + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw toPlatformError(res.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export function assertCid(value: string): string {
  const digits = value.replace(/-/g, '');
  if (!DIGITS.test(digits)) throw new Error(`customer id must be digits: ${value}`);
  return digits;
}

/** Maps HTTP + Google error body to our error codes. Keeps Google's errorCode in the detail. */
export function toPlatformError(status: number, text: string): PlatformError {
  let code: ErrorCode = 'PLATFORM_REJECTED';
  let retriable = false;
  let detail = text.slice(0, 300);
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; status?: string; details?: Array<{ errors?: Array<{ errorCode?: Record<string, string>; message?: string }> }> } };
    const first = parsed.error?.details?.[0]?.errors?.[0];
    const gCode = first?.errorCode ? Object.entries(first.errorCode).map(([k, v]) => `${k}=${v}`).join(',') : parsed.error?.status ?? '';
    detail = `${gCode} ${first?.message ?? parsed.error?.message ?? ''}`.trim().slice(0, 300);
  } catch {
    /* not JSON: keep raw text */
  }
  if (status === 401) code = 'AUTH';
  else if (status === 403) code = 'PERMISSION';
  else if (status === 429) {
    code = 'RATE_LIMIT';
    retriable = true;
  } else if (status >= 500) {
    retriable = true;
  }
  return new PlatformError(code, 'google', status, detail, retriable);
}
