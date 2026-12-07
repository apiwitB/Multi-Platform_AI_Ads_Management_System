import { describe, expect, it } from 'vitest';
import { GoogleAdsClient, assertCid, toPlatformError } from './google-ads.js';
import { readGoogleLive, readQueryFor } from './google-read.js';

/** Fake fetch: token endpoint + one search endpoint. Records calls for assertions. */
function fakeGoogle(handlers: { search?: (body: { query: string }) => { status: number; body: unknown } }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    if (u.includes('oauth2')) {
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':searchStream')) {
      const r = handlers.search?.(JSON.parse(String(init?.body))) ?? { status: 200, body: [{ results: [] }] };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const client = (fetchImpl: typeof fetch, login?: string) =>
  new GoogleAdsClient({ clientId: 'c', clientSecret: 's', refreshToken: 'r', fetchImpl, loginCustomerId: login, baseUrl: 'https://g.test/v26', tokenUrl: 'https://oauth2.test/token' });

describe('GoogleAdsClient', () => {
  it('sends bearer token and login-customer-id, no developer-token', async () => {
    const { calls, fetchImpl } = fakeGoogle({});
    await client(fetchImpl, '999-888-7777').search('123-456-7890', 'SELECT 1');
    const search = calls.find((c) => c.url.includes(':searchStream'))!;
    const headers = search.init.headers as Record<string, string>;
    expect(search.url).toBe('https://g.test/v26/customers/1234567890/googleAds:searchStream');
    expect(headers.Authorization).toBe('Bearer ya29.test');
    expect(headers['login-customer-id']).toBe('9998887777');
    expect(headers['developer-token']).toBeUndefined();
  });
  it('flattens searchStream chunks', async () => {
    const { fetchImpl } = fakeGoogle({
      search: () => ({ status: 200, body: [{ results: [{ a: 1 }] }, { results: [{ a: 2 }] }] }),
    });
    expect(await client(fetchImpl).search('1234567890', 'q')).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it('maps a 403 to PERMISSION with Google errorCode in detail', async () => {
    const body = { error: { details: [{ errors: [{ errorCode: { authorizationError: 'USER_PERMISSION_DENIED' }, message: 'no access' }] }] } };
    const { fetchImpl } = fakeGoogle({ search: () => ({ status: 403, body }) });
    await expect(client(fetchImpl).search('1234567890', 'q')).rejects.toMatchObject({ code: 'PERMISSION', status: 403 });
  });
});

describe('ids and errors', () => {
  it('assertCid strips dashes and rejects non-digits', () => {
    expect(assertCid('123-456-7890')).toBe('1234567890');
    expect(() => assertCid("1' OR '1")).toThrow();
  });
  it('429 is RATE_LIMIT and retriable; 401 is AUTH and not retriable', () => {
    expect(toPlatformError(429, '{}')).toMatchObject({ code: 'RATE_LIMIT', retriable: true });
    expect(toPlatformError(401, '{}')).toMatchObject({ code: 'AUTH', retriable: false });
  });
});

describe('read queries', () => {
  it('refuses non-numeric ids before building GAQL', () => {
    expect(() => readQueryFor('set_campaign_budget', { customerId: '1', campaignId: '1; DROP' })).toThrow(/numeric/);
  });
  it('budget read includes the reference count', () => {
    expect(readQueryFor('set_campaign_budget', { customerId: '1', campaignId: '42' })).toContain('reference_count');
  });
  it('readGoogleLive parses a budget row', async () => {
    const { fetchImpl } = fakeGoogle({
      search: () => ({
        status: 200,
        body: [{ results: [{ campaignBudget: { amountMicros: '500000000', referenceCount: '1' } }] }],
      }),
    });
    const live = await readGoogleLive(client(fetchImpl), 'set_campaign_budget', { customerId: '1234567890', campaignId: '42' });
    expect(live).toEqual({ exists: true, budgetAmount: 500, budgetReferenceCount: 1 });
  });
});
