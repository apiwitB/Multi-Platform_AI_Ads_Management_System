# @ads/api: NestJS (Fastify)

**What it does**
- `POST /webhooks/smartboss`: reads the raw body, verifies HMAC and the timestamp, dedupes via `webhook_events`, enqueues work and answers 200 quickly. This is the **only route reachable from the internet**.
- `/api/v1/*`: REST for `apps/web`, behind a session cookie and role checks (see `docs/design/08-api-auth.md`).
- `/health`, `/ready`.

**M3 API routes**
- `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me` (Argon2id password hashes, hashed opaque sessions, 8-hour idle / 7-day absolute expiry, Redis login rate limit, origin and CSRF checks).
- `GET /api/v1/dashboard/summary`, `/api/v1/accounts`, `/api/v1/proposals`, `/api/v1/proposals/:id`, `/api/v1/runs`, `/api/v1/runs/:id` (organization scoped; cursor pages are limited to 100 rows).
- `POST /api/v1/runs/force` queues a Google analysis and requires operator or higher role.
- Set `AUTH_ORG_ID` to the tenant for login; if omitted, `SMARTBOSS_ORG_ID` is used. `pnpm --filter @ads/api seed:owner` creates the first owner only when the tenant has no users. Set `SEED_OWNER_ORG_ID`, `SEED_OWNER_EMAIL`, `SEED_OWNER_NAME`, and `SEED_OWNER_PASSWORD` in root `.env` for the one-time seed, then remove the password value.

**Must not**
- Call any platform mutate. It must not import `@ads/execute`, and lint enforces this.
- Run long jobs inside a request. Hand them to the queue.

Depends on `@ads/config`, `@ads/db`, `@ads/shared`, and the BullMQ producer.

The API, worker, migration config, and seed commands load the workspace-root `.env` automatically. Values already set in the shell or container take precedence. Docker Compose also reads the root `.env` for its variable substitutions.
