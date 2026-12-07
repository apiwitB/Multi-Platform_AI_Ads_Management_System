# @ads/clients: read-only HTTP clients

`google-ads`, `meta`, `tiktok`, `ga4`, `gsc`, `gtm`, `smartboss`, `openai`

- The ad-platform clients only **read** and dry-run (`validateOnly` / `validate_only`). They have no mutate methods. Writes live in `@ads/execute`.
- The `smartboss` client may create and update cards and send messages, which don't change ads. The worker's `outbox` job calls it.
- Every call is recorded in `platform_calls` with tokens redacted. Each client handles its own rate limits and backoff, and maps errors to `ErrorCode`.
- References: `legacy/n8n/requests/http-requests.json`, `legacy/docs/*-api-contract.md`, `.claude/skills/google-ads-api/`
