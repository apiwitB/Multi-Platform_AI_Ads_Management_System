// Mock SmartBoss for dev and tests (docs/design/07, 13 §3). Plain node:http, no deps.
// Records every request so tests can assert on what the app sent.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const PORT = Number(process.env.MOCK_SMARTBOSS_PORT ?? 4010);
const TOKEN = process.env.MOCK_SMARTBOSS_TOKEN ?? 'sbads_mock_dev_only';
const BASE = '/api/agent/ads';

interface Recorded {
  at: string;
  method: string;
  path: string;
  body: unknown;
  authOk: boolean;
}
const log: Recorded[] = [];

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const method = req.method ?? 'GET';

  if (url.pathname === '/__requests' && method === 'GET') return send(res, 200, log);
  if (url.pathname === '/__reset' && method === 'POST') {
    log.length = 0;
    return send(res, 200, { ok: true });
  }
  if (!url.pathname.startsWith(BASE + '/')) return send(res, 404, { error: 'not_found' });

  const authOk = req.headers.authorization === `Bearer ${TOKEN}`;
  const body = method === 'GET' ? undefined : await readJson(req).catch(() => '__invalid_json__');
  log.push({ at: new Date().toISOString(), method, path: url.pathname.slice(BASE.length), body, authOk });
  if (!authOk) return send(res, 401, { error: 'unauthorized' });

  const path = url.pathname.slice(BASE.length);
  if (method === 'POST' && path === '/heartbeat') return send(res, 200, { ok: true });
  if (method === 'POST' && (path === '/cards' || path === '/messages' || path === '/typing')) {
    return send(res, 200, { ok: true, received: true });
  }
  if (method === 'PATCH' && path.startsWith('/cards/')) return send(res, 200, { ok: true });
  if (method === 'GET' && path === '/group') {
    return send(res, 200, { members: [{ id: 'u_mock', name: 'Mock Approver' }] });
  }
  return send(res, 404, { error: 'not_found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock smartboss on http://127.0.0.1:${PORT}${BASE} (token from MOCK_SMARTBOSS_TOKEN)`);
});
