// Local Google Ads (REST + OAuth) and TikTok (see tiktok.ts: reads plus two ad-group write routes) stand-in; the OpenAI stand-in covers the four Google AI stages (analysis, optimization, manager review, summary). Dev and tests only.
// Stateful for budgets and keyword status, so an applied change reads back as applied.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { answerFor } from './ai.js';
import { bangkokDay, daysBetween } from './dates.js';
import { handleTikTok, resetTikTok } from './tiktok.js';
import { loadReplay, replaySearch, REPLAY_CUSTOMER } from './replay.js';

const PORT = Number(process.env.MOCK_PLATFORMS_PORT ?? 4020);
const CUSTOMER = '1234567890';
// Optional: replay a Google Ads export (read-only) under a fake customer id. See replay.ts.
const replay = loadReplay(process.env.MOCK_GOOGLE_REPLAY_DIR);

// ---- state -----------------------------------------------------------------
const state = {
  budgetMicros: 500_000_000, // campaign 42
  keywordStatus: 'ENABLED' as 'ENABLED' | 'PAUSED', // criterion 99 in ad group 7
  negatives: [] as string[],
};


// ---- Google rows -----------------------------------------------------------
function campaignRows(from: string, to: string): unknown[] {
  return daysBetween(from, to).map((date) => ({
    campaign: { id: '42', name: 'Search A', status: 'ENABLED', advertisingChannelType: 'SEARCH', campaignBudget: `customers/${CUSTOMER}/campaignBudgets/555` },
    campaignBudget: { amountMicros: String(state.budgetMicros), referenceCount: '1', explicitlyShared: false },
    segments: { date },
    // 100 THB spend and 3 conversions a day, 600 THB value: ROAS 6 (above target 4)
    metrics: { costMicros: '100000000', clicks: '10', impressions: '100', conversions: 3, conversionsValue: 600 },
  }));
}
const keywordRows = (): unknown[] => [
  { campaign: { id: '42' }, adGroup: { id: '7', name: 'G' }, adGroupCriterion: { criterionId: '99', status: state.keywordStatus, keyword: { text: 'ราคาถูก', matchType: 'BROAD' } }, metrics: { clicks: '40', costMicros: '1500000000', conversions: 0 } },
  { campaign: { id: '42' }, adGroup: { id: '7', name: 'G' }, adGroupCriterion: { criterionId: '100', status: 'ENABLED', keyword: { text: 'สินค้าดี', matchType: 'PHRASE' } }, metrics: { clicks: '20', costMicros: '200000000', conversions: 2 } },
];
const searchTermRows = (): unknown[] => [
  { campaign: { id: '42' }, searchTermView: { searchTerm: 'ฟรี', status: 'NONE' }, metrics: { clicks: '40', costMicros: '1500000000', conversions: 0 } },
];

// ---- HTTP ------------------------------------------------------------------
const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const raw = await readBody(req);
  // The OAuth token call is form-encoded; everything else is JSON.
  const isJson = String(req.headers['content-type'] ?? '').includes('json');
  const body = raw && isJson ? (JSON.parse(raw) as Record<string, unknown>) : {};

  if (url.pathname === '/__state') return send(res, 200, { ...state });

  if (url.pathname === '/oauth2/token') return send(res, 200, { access_token: 'ya29.mock', expires_in: 3600 });

  if (replay && url.pathname === `/v26/customers/${REPLAY_CUSTOMER}/googleAds:searchStream`) {
    return send(res, 200, [{ results: replaySearch(replay, String(body.query ?? '')) }]);
  }
  if (url.pathname.startsWith(`/v26/customers/${REPLAY_CUSTOMER}/`)) {
    return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'replay account is read-only' } });
  }

  if (url.pathname === `/v26/customers/${CUSTOMER}/googleAds:searchStream`) {
    const q = String(body.query ?? '');
    let rows: unknown[] = [];
    if (q.includes('FROM customer WHERE segments.date')) {
      // Budget Guard: 100 THB spent every day of the month so far, today included.
      const m = q.match(/BETWEEN '([^']+)' AND '([^']+)'/);
      rows = m ? daysBetween(m[1]!, m[2]!).map((date) => ({ segments: { date }, metrics: { costMicros: '100000000' } })) : [];
    } else if (q.includes('FROM campaign WHERE campaign.status')) {
      rows = [{ campaign: { id: '42', name: 'Search A', campaignBudget: `customers/${CUSTOMER}/campaignBudgets/555` }, campaignBudget: { amountMicros: String(state.budgetMicros), referenceCount: '1' } }];
    } else if (q.includes('FROM campaign WHERE segments.date')) {
      const m = q.match(/BETWEEN '([^']+)' AND '([^']+)'/);
      rows = m ? campaignRows(m[1]!, m[2]!) : [];
    } else if (q.includes('FROM campaign WHERE campaign.id')) {
      rows = [{ campaign: { id: '42', campaignBudget: `customers/${CUSTOMER}/campaignBudgets/555` }, campaignBudget: { amountMicros: String(state.budgetMicros), referenceCount: '1' } }];
    } else if (q.includes('FROM keyword_view')) rows = keywordRows();
    else if (q.includes('FROM ad_group_criterion WHERE ad_group.id')) rows = keywordRows().filter((r) => (r as { adGroupCriterion: { criterionId: string } }).adGroupCriterion.criterionId === '99' || true);
    else if (q.includes('FROM search_term_view')) rows = searchTermRows();
    else if (q.includes('FROM campaign_criterion')) rows = state.negatives.map((t) => ({ campaignCriterion: { keyword: { text: t, matchType: 'EXACT' } } }));
    return send(res, 200, [{ results: rows }]);
  }

  if (url.pathname === `/v26/customers/${CUSTOMER}/campaignBudgets:mutate`) {
    const op = (body.operations as Array<{ update: { amountMicros: string; resourceName: string } }>)[0]!;
    state.budgetMicros = Number(op.update.amountMicros);
    return send(res, 200, { results: [{ resourceName: op.update.resourceName }] });
  }
  if (url.pathname === `/v26/customers/${CUSTOMER}/adGroupCriteria:mutate`) {
    const op = (body.operations as Array<{ update: { status?: 'ENABLED' | 'PAUSED' } }>)[0]!;
    if (op.update.status) state.keywordStatus = op.update.status;
    return send(res, 200, { results: [{ resourceName: 'x' }] });
  }
  if (url.pathname === `/v26/customers/${CUSTOMER}/campaignCriteria:mutate`) {
    for (const op of body.operations as Array<{ create: { keyword: { text: string } } }>) state.negatives.push(op.create.keyword.text);
    return send(res, 200, { results: [{ resourceName: 'y' }] });
  }

  if (url.pathname === '/v1/responses') {
    const payload = body as { input?: string };
    const name = (body.text as { format?: { name?: string } } | undefined)?.format?.name ?? '';
    const result = answerFor(name, String(payload.input ?? ''), { pickAll: replay !== null });
    if (result === null) return send(res, 400, { error: 'unknown_schema', name });
    const text = JSON.stringify(result);
    return send(res, 200, { output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 100, output_tokens: 40 } });
  }

  if (url.pathname === '/__reset') {
    state.budgetMicros = 500_000_000;
    state.keywordStatus = 'ENABLED';
    state.negatives = [];
    resetTikTok();
    return send(res, 200, { ok: true });
  }
  const tiktok = handleTikTok(url, req.headers, req.method ?? 'GET', body);
  if (tiktok) return send(res, tiktok.status, tiktok.body);

  return send(res, 404, { error: 'not_found', path: url.pathname });
});

server.listen(PORT, '127.0.0.1', () => console.log(`mock platforms on http://127.0.0.1:${PORT} (day ${bangkokDay(-1)})`));
