# @ads/api: NestJS (Fastify)

**What it does**
- `POST /webhooks/smartboss`: reads the raw body, verifies HMAC and the timestamp, dedupes via `webhook_events`, enqueues work and answers 200 quickly. This is the **only route reachable from the internet**.
- `/api/v1/*`: REST for `apps/web`, behind a session cookie and role checks (see `docs/design/08-api-auth.md`).
- `/health`, `/ready`.

**Must not**
- Call any platform mutate. It must not import `@ads/execute`, and lint enforces this.
- Run long jobs inside a request. Hand them to the queue.

Depends on `@ads/config`, `@ads/db`, `@ads/shared`, and the BullMQ producer.
