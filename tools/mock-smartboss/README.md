# @ads/mock-smartboss

A small HTTP server that pretends to be SmartBoss for dev and test while the new contract (`docs/design/07-smartboss-integration.md`) is still being agreed.

- Accepts `POST /cards`, `PATCH /cards/:external_id`, `GET /cards/:external_id`, `/messages`, `/typing`, `/group` and `/heartbeat`, and records every request.
- Can fire signed webhooks back (`proposal.decided`, `bot.message`, `ping`) to test HMAC and races.
- Reference: `legacy/tests/mock/smartboss.js`, `legacy/postman/`
