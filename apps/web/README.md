# @ads/web: Next.js 16 admin UI (App Router, React 19, Tailwind 4)

Pages are listed in `docs/design/09-web-ui.md`: dashboard, proposals, run history, connections, settings with the kill switch, audit log, AI cost and users.

**Rules**
- Talks only to `@ads/api` over HTTP and never imports db, clients, engine or execute (dependency-cruiser enforces this).
- Approvals happen in SmartBoss. The web app has no approve button in phase 1.
- Internal use only. Do not expose it to the internet without proper auth.
