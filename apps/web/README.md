# @ads/web: Next.js 16 admin UI

## Run locally

1. Start Postgres and Redis: `pnpm.cmd db:up`.
2. Start the API in another terminal: `pnpm.cmd --filter @ads/api dev`.
3. Start the web app: `pnpm.cmd --filter @ads/web dev`.
4. Open `http://localhost:3000` and sign in with the owner account from `.env`.

The web app sends `/api/v1/*` through a same-origin Next.js rewrite to the API at `http://127.0.0.1:4000` by default. Set `API_INTERNAL_URL` in the root `.env` only when the API uses a different internal address. Open the web app at `localhost` so the login Origin and cookie session match the API configuration.

To populate the dashboard without a live ad account, run `pnpm.cmd --filter @ads/db seed:demo-metrics` after the demo org/account seed has already run. This safely upserts 30 days of metrics for the test account.

## Current pages

- `/`: dashboard summary and a clear empty state before metrics exist.
- `/accounts`: org-scoped account list with platform, enabled, and test/live filters.
- `/proposals` and `/proposals/[id]`: proposal list, status filter, evidence and event history.
- `/runs` and `/runs/[id]`: run history, stage usage, findings, candidates and errors.
- `/login`: owner and team sign-in.

**Rules**
- Talks only to `@ads/api` over HTTP and never imports db, clients, engine or execute (dependency-cruiser enforces this).
- Approvals happen in SmartBoss. The web app has no approve button in phase 1.
- Internal use only. Do not expose it to the internet without proper auth.